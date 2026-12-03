import { Inject, Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { promises as fs } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { randomUUID, createHash } from 'crypto';
import type CircuitBreaker from 'opossum';
import { OCR_BREAKER, validateOcrPayload } from '../ocr/ocr.client';
import { extractRawOcrText } from '../ocr/tesseract.client';
import { parseVoucherText } from '../ocr/voucher.parser';
import { conflict, notFound, validation } from '../../common/errors';

export interface MobileSyncPayload {
  id: string;
  title: string;
  merchant?: string;
  created_at: number;
  state?: string;
  tip_percent?: number;
  participants_json?: string;
  items_json?: string;
  receipt_path?: string | null;
}

@Injectable()
export class MobileService {
  constructor(
    private readonly dataSource: DataSource,
    @Inject(OCR_BREAKER)
    private readonly ocrBreaker: CircuitBreaker<[string], unknown>,
  ) {}

  async health() {
    await this.dataSource.query('SELECT 1');
    return {
      status: 'ok',
      service: 'splitvision-api',
      db: 'up',
      timestamp: new Date().toISOString(),
    };
  }

  async extractReceipt(file?: Express.Multer.File) {
    if (!file || !file.buffer || file.buffer.length === 0) {
      throw validation('Debes adjuntar una imagen de boleta en el campo "file".');
    }

    const maxBytes = Number(process.env.MAX_UPLOAD_MB ?? 5) * 1024 * 1024;
    if (file.buffer.length > maxBytes) {
      throw validation(`La imagen supera el máximo permitido de ${process.env.MAX_UPLOAD_MB ?? 5} MB.`);
    }

    const ext = file.mimetype === 'image/png' ? '.png' : file.mimetype === 'image/webp' ? '.webp' : '.jpg';
    const tmpPath = join(tmpdir(), `splitvision-ocr-${randomUUID()}${ext}`);
    await fs.writeFile(tmpPath, file.buffer);

    try {
      const raw = await this.ocrBreaker.fire(tmpPath);
      const parsed = validateOcrPayload(raw);

      return {
        merchant: parsed.description ?? '',
        total: Number((parsed.totalCents / 100).toFixed(2)),
        tax: Number((parsed.taxCents / 100).toFixed(2)),
        tip: Number((parsed.tipCents / 100).toFixed(2)),
        discount: Number((parsed.discountCents / 100).toFixed(2)),
        items: parsed.items.map((item) => ({
          name: item.description,
          description: item.description,
          quantity: item.quantity,
          unitPrice: Number((item.unitPriceCents / 100).toFixed(2)),
        })),
      };
    } finally {
      await fs.unlink(tmpPath).catch(() => {});
    }
  }

  async extractAndVerifyVoucher(
    file?: Express.Multer.File,
    expectedAmountRaw?: string,
  ) {
    if (!file || !file.buffer || file.buffer.length === 0) {
      throw validation('Debes adjuntar la captura del pago en el campo "file".');
    }

    const maxBytes = Number(process.env.MAX_UPLOAD_MB ?? 5) * 1024 * 1024;
    if (file.buffer.length > maxBytes) {
      throw validation(`La imagen supera el máximo permitido de ${process.env.MAX_UPLOAD_MB ?? 5} MB.`);
    }

    const imageHash = createHash('sha256').update(file.buffer).digest('hex');
    const ext = file.mimetype === 'image/png' ? '.png' : file.mimetype === 'image/webp' ? '.webp' : '.jpg';
    const tmpPath = join(tmpdir(), `splitvision-voucher-${randomUUID()}${ext}`);
    await fs.writeFile(tmpPath, file.buffer);

    try {
      const rawText = await extractRawOcrText(tmpPath);
      const parsed = parseVoucherText(rawText);

      let isDuplicate = false;
      let duplicateReason: string | null = null;

      const existing = await this.dataSource.query(
        `SELECT operation_code, image_hash, created_at
         FROM verified_vouchers
         WHERE image_hash = $1
            OR ($2::varchar IS NOT NULL AND $2 <> '' AND lower(operation_code) = lower($2))
         LIMIT 1`,
        [imageHash, parsed.operationCode ?? ''],
      );
      if (existing.length > 0) {
        isDuplicate = true;
        duplicateReason =
          existing[0].image_hash === imageHash
            ? 'Esta captura de pago ya fue registrada anteriormente.'
            : `El código de operación ${parsed.operationCode} ya fue usado en otro pago.`;
      }

      const expectedAmount = expectedAmountRaw ? Number(expectedAmountRaw) : null;
      const amountMatches =
        expectedAmount !== null &&
        Number.isFinite(expectedAmount) &&
        parsed.amount !== null &&
        Math.abs(parsed.amount - expectedAmount) <= 0.1;

      const verified =
        !isDuplicate &&
        Boolean(parsed.operationCode || parsed.amount !== null) &&
        (expectedAmount === null || parsed.amount === null || amountMatches);

      return {
        wallet: parsed.wallet,
        amount: parsed.amount,
        operationCode: parsed.operationCode,
        dateText: parsed.dateText,
        recipient: parsed.recipient,
        imageHash,
        isDuplicate,
        duplicateReason,
        amountMatches,
        verified,
      };
    } finally {
      await fs.unlink(tmpPath).catch(() => {});
    }
  }

  async registerVerifiedVoucher(body: {
    operationCode?: string;
    wallet?: string;
    amount?: number;
    sessionId?: string;
    imageHash?: string;
  }) {
    const operationCode = String(body?.operationCode ?? '').trim().toUpperCase();
    const imageHash = body?.imageHash ? String(body.imageHash).trim() : null;
    if (!operationCode && !imageHash) {
      throw validation('Se requiere código de operación o hash de imagen.');
    }

    const wallet = String(body?.wallet ?? 'YAPE').trim().toUpperCase().slice(0, 20);
    const amountCents = Math.max(0, Math.round((Number(body?.amount ?? 0) || 0) * 100));
    const sessionId = body?.sessionId ? String(body.sessionId).trim().slice(0, 64) : null;

    try {
      await this.dataSource.query(
        `INSERT INTO verified_vouchers (operation_code, wallet, amount_cents, session_id, image_hash)
         VALUES ($1, $2, $3, $4, $5)`,
        [operationCode, wallet, amountCents, sessionId, imageHash],
      );
      return { ok: true };
    } catch (e) {
      if (e && typeof e === 'object' && (e as { code?: string }).code === '23505') {
        throw conflict('Este comprobante o código de operación ya fue registrado anteriormente.');
      }
      throw e;
    }
  }

  private deriveShareCode(sessionId: string): string {
    return createHash('sha256').update(sessionId).digest('hex').slice(0, 6).toUpperCase();
  }

  async syncSession(body: MobileSyncPayload) {
    if (!body || typeof body.id !== 'string' || !body.id.trim()) {
      throw validation('El campo "id" de la sesión es obligatorio.');
    }
    const id = body.id.trim();
    const title = typeof body.title === 'string' && body.title.trim() ? body.title.trim() : 'Cuenta compartida';
    const merchant = typeof body.merchant === 'string' ? body.merchant.trim() : '';
    const createdAt = Number.isFinite(body.created_at) ? Math.trunc(body.created_at) : Date.now();
    const state = typeof body.state === 'string' && body.state.trim() ? body.state.trim() : 'EXTRAIDO';
    const tipPercent = typeof body.tip_percent === 'number' && Number.isFinite(body.tip_percent) ? body.tip_percent : 10;
    const participantsJson = typeof body.participants_json === 'string' ? body.participants_json : '[]';
    const itemsJson = typeof body.items_json === 'string' ? body.items_json : '[]';
    const receiptPath = typeof body.receipt_path === 'string' ? body.receipt_path : null;
    const code = this.deriveShareCode(id);

    await this.dataSource.query(
      `INSERT INTO mobile_rooms
        (id, code, title, merchant, created_at, state, tip_percent, participants_json, items_json, receipt_path, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, now())
       ON CONFLICT (id) DO UPDATE SET
        title = EXCLUDED.title,
        merchant = EXCLUDED.merchant,
        state = EXCLUDED.state,
        tip_percent = EXCLUDED.tip_percent,
        participants_json = EXCLUDED.participants_json,
        items_json = EXCLUDED.items_json,
        receipt_path = EXCLUDED.receipt_path,
        updated_at = now()`,
      [id, code, title, merchant, createdAt, state, tipPercent, participantsJson, itemsJson, receiptPath],
    );

    return { ok: true, id, code };
  }

  async joinSession(codeOrId: string) {
    const key = codeOrId?.trim();
    if (!key) {
      throw validation('Debes indicar un código de sala.');
    }

    const rows = await this.dataSource.query(
      `SELECT id, code, title, merchant, created_at, state, tip_percent, participants_json, items_json, receipt_path
       FROM mobile_rooms
       WHERE UPPER(code) = UPPER($1) OR id = $1
       LIMIT 1`,
      [key],
    );

    if (!rows || rows.length === 0) {
      throw notFound('No se encontró ninguna cuenta compartida con ese código.');
    }

    const row = rows[0];
    return {
      id: row.id,
      code: row.code,
      title: row.title,
      merchant: row.merchant,
      created_at: Number(row.created_at),
      state: row.state,
      tip_percent: Number(row.tip_percent),
      participants_json: row.participants_json,
      items_json: row.items_json,
      receipt_path: row.receipt_path,
    };
  }
}
