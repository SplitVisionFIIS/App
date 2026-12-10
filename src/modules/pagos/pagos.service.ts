import { Injectable } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { PaymentStatus } from '../../db/entities';
import { validation, conflict, notFound } from '../../common/errors';
import { toCents, formatCents } from '../../common/money';
import { withTx, audit } from '../../common/db';
import { StorageService } from '../comprobantes/storage.service';
import { PAYMENT_FSM } from '../../common/fsm';
import { validatePaymentByRules } from './payment-rules';
import { FeatureFlagsService } from '../../common/feature-flags.service';
import { TelemetryService } from '../../common/telemetry.service';
import { calcularDesgloseMutuo } from './desglose-mutuo';
import { ContextoCreacionPago, generarClaveIdempotencia, normalizarReferencia } from './creacion-pago';

type Fila = Record<string, any>;

/** Kill switches por método de pago (late binding): método → nombre del feature flag. */
const FLAG_POR_METODO = new Map<string, string>([
  ['PLIN', 'enable_plin_payments'],
  ['YAPE', 'enable_yape_payments'],
]);

@Injectable()
export class PagosService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly storage: StorageService,
    private readonly featureFlags: FeatureFlagsService,
    private readonly telemetry: TelemetryService,
  ) {}

  async createPayment(
    debtId: string,
    userId: string,
    body: {
      amount: string | number;
      method: string;
      reference?: string;
    },
    idempotencyKeyHeader?: string,
    evidenceBuffer?: Buffer,
  ) {
    return this.telemetry.traceSpan(
      'pagos.createPayment',
      { debtId, userId, method: body?.method, amount: body?.amount },
      async () => {
        const contexto = this.prepararContextoCreacion(
          debtId,
          userId,
          body,
          idempotencyKeyHeader,
          evidenceBuffer,
        );
        return this.persistirPagoConReserva(contexto);
      },
    );
  }

  /**
   * Valida la solicitud (monto → método/flags → evidencia/referencia, en ese orden), guarda la
   * evidencia en disco y arma el Parameter Object. Debe llamarse antes de abrir la transacción.
   */
  private prepararContextoCreacion(
    debtId: string,
    userId: string,
    body: { amount: string | number; method: string; reference?: string },
    idempotencyKeyHeader?: string,
    evidenceBuffer?: Buffer,
  ): ContextoCreacionPago {
    const amountCents = toCents(body?.amount, 'monto');
    const hasEvidence = Boolean(evidenceBuffer && evidenceBuffer.length > 0);

    // Validación basada en tablas (Table-Driven) + Parameter Object (Semana 12)
    const rule = validatePaymentByRules({
      metodo: body?.method,
      montoCentavos: amountCents,
      referencia: body?.reference,
      tieneEvidencia: hasEvidence,
      metodoActivo: this.resolverEstadoMetodoPago(body?.method),
    });

    const referencia = normalizarReferencia(body?.reference);
    const imagen = hasEvidence ? this.storage.saveImage(evidenceBuffer!, 'evidencia') : null;
    const base = { debtId, userId, amountCents, metodo: rule.method, referencia, imagen };
    return { ...base, claveIdempotencia: generarClaveIdempotencia(base, idempotencyKeyHeader) };
  }

  /** Kill switch: ¿está habilitado el método? Los métodos sin flag siempre están activos. */
  private resolverEstadoMetodoPago(metodo: unknown): boolean {
    const flag = FLAG_POR_METODO.get(String(metodo ?? '').trim().toUpperCase());
    return flag === undefined ? true : this.featureFlags.isEnabled(flag, true);
  }

  /**
   * Transacción de creación: bloquea la deuda, respeta la idempotencia, reserva el monto
   * y registra el pago PENDIENTE. Si algo falla, borra la evidencia ya guardada.
   */
  private async persistirPagoConReserva(ctx: ContextoCreacionPago) {
    try {
      return await withTx(this.dataSource, async (em) => {
        const debt = await this.bloquearDeudaDelDeudor(em, ctx.debtId, ctx.userId);

        const existing = await em.query(
          `SELECT * FROM payments WHERE debt_id = $1 AND idempotency_key = $2`,
          [ctx.debtId, ctx.claveIdempotencia],
        );
        if (existing.length > 0) {
          if (ctx.imagen) this.storage.delete(ctx.imagen.path);
          return this.mapPayment(existing[0], true);
        }

        this.validarSaldoDisponible(debt, ctx.amountCents);

        const inserted = await em.query(
          `INSERT INTO payments (debt_id, payer_id, amount_cents, method, reference, evidence_path,
                                 status, idempotency_key, created_at)
           VALUES ($1, $2, $3, $4, $5, $6, 'PENDIENTE', $7, now())
           RETURNING *`,
          [
            ctx.debtId,
            ctx.userId,
            ctx.amountCents,
            ctx.metodo,
            ctx.referencia,
            ctx.imagen?.path ?? null,
            ctx.claveIdempotencia,
          ],
        );
        await em.query(`UPDATE debts SET reserved_cents = reserved_cents + $2 WHERE id = $1`, [
          ctx.debtId,
          ctx.amountCents,
        ]);
        await audit(em, {
          userId: ctx.userId,
          operation: 'payment.create',
          resource: `payment:${inserted[0].id}`,
          result: 'ok',
        });

        return this.mapPayment(inserted[0], false);
      });
    } catch (e) {
      if (ctx.imagen) this.storage.delete(ctx.imagen.path);
      throw e;
    }
  }

  private async bloquearDeudaDelDeudor(em: EntityManager, debtId: string, userId: string): Promise<Fila> {
    const debts = await em.query(`SELECT * FROM debts WHERE id = $1 FOR UPDATE`, [debtId]);
    if (debts.length === 0 || debts[0].debtor_id !== userId) throw notFound('deuda no encontrada');
    return debts[0];
  }

  private validarSaldoDisponible(debt: Fila, amountCents: number): void {
    const available = Number(debt.amount_cents) - Number(debt.confirmed_cents) - Number(debt.reserved_cents);
    if (available <= 0) throw conflict('la deuda ya está saldada');
    if (amountCents > available) {
      throw conflict(`el monto excede el saldo disponible de S/ ${formatCents(available)}`);
    }
  }

  async cancel(paymentId: string, userId: string) {
    return this.resolvePayment(paymentId, userId, 'CANCELADO', null, 'deudor');
  }

  async confirm(paymentId: string, userId: string) {
    return this.resolvePayment(paymentId, userId, 'CONFIRMADO', null, 'acreedor');
  }

  async reject(paymentId: string, userId: string, reasonRaw: string) {
    const reason = String(reasonRaw ?? '').trim();
    if (!reason) throw validation('motivo: es obligatorio indicar el motivo del rechazo');
    if (reason.length > 200) throw validation('motivo: máximo 200 caracteres');
    return this.resolvePayment(paymentId, userId, 'RECHAZADO', reason, 'acreedor');
  }

  private async resolvePayment(
    paymentId: string,
    userId: string,
    target: Extract<PaymentStatus, 'CANCELADO' | 'CONFIRMADO' | 'RECHAZADO'>,
    reason: string | null,
    role: 'deudor' | 'acreedor',
  ) {
    return this.telemetry.traceSpan(
      `pagos.resolvePayment.${target}`,
      { paymentId, userId, target, role },
      async () => {
        return withTx(this.dataSource, async (em) => {
          // Orden de bloqueo fijo: primero la deuda, después el pago (ADR-07)
          const ref = await em.query(`SELECT debt_id FROM payments WHERE id = $1`, [paymentId]);
          if (ref.length === 0) throw notFound('pago no encontrado');
          const debts = await em.query(`SELECT * FROM debts WHERE id = $1 FOR UPDATE`, [ref[0].debt_id]);
          if (debts.length === 0) throw notFound('pago no encontrado');
          const debt = debts[0];
          const expected = role === 'deudor' ? debt.debtor_id : debt.creditor_id;
          if (expected !== userId) throw notFound('pago no encontrado');

          const payments = await em.query(`SELECT * FROM payments WHERE id = $1 FOR UPDATE`, [paymentId]);
          if (payments.length === 0) throw notFound('pago no encontrado');
          const payment = payments[0];

          // Validación matemática de FSM
          if (payment.status !== 'PENDIENTE') {
            PAYMENT_FSM.assertTransition(payment.status, target, paymentId);
            throw conflict(`el pago ya fue resuelto con estado ${payment.status}; ya no admite cambios`);
          }

          await this.aplicarResolucion(em, target, payment, debt, reason);

          await audit(em, {
            userId,
            operation: `payment.${target.toLowerCase()}`,
            resource: `payment:${paymentId}`,
            result: 'ok',
          });

          return this.leerRespuestaResolucion(em, paymentId, debt.id);
        });
      },
    );
  }

  /** Mueve la reserva de la deuda según el destino: CONFIRMADO la consolida; el resto la libera. */
  private async aplicarResolucion(
    em: EntityManager,
    target: 'CANCELADO' | 'CONFIRMADO' | 'RECHAZADO',
    payment: Fila,
    debt: Fila,
    reason: string | null,
  ): Promise<void> {
    const amount = Number(payment.amount_cents);
    if (Number(debt.reserved_cents) < amount) {
      throw conflict(
        target === 'CONFIRMADO'
          ? 'el pago no puede confirmarse porque su reserva ya no existe'
          : `el pago ya no está pendiente; su estado actual es ${payment.status}`,
      );
    }
    if (target === 'CONFIRMADO') {
      await em.query(`UPDATE payments SET status = 'CONFIRMADO', resolved_at = now() WHERE id = $1`, [payment.id]);
      await em.query(
        `UPDATE debts SET reserved_cents = reserved_cents - $2, confirmed_cents = confirmed_cents + $2
         WHERE id = $1`,
        [debt.id, amount],
      );
      return;
    }
    await em.query(`UPDATE payments SET status = $2, reject_reason = $3, resolved_at = now() WHERE id = $1`, [
      payment.id,
      target,
      reason,
    ]);
    await em.query(`UPDATE debts SET reserved_cents = reserved_cents - $2 WHERE id = $1`, [debt.id, amount]);
  }

  private async leerRespuestaResolucion(em: EntityManager, paymentId: string, debtId: string) {
    const after = await em.query(`SELECT * FROM payments WHERE id = $1`, [paymentId]);
    const debtAfter = await em.query(
      `SELECT amount_cents, confirmed_cents, reserved_cents FROM debts WHERE id = $1`,
      [debtId],
    );
    const amountCents = Number(debtAfter[0].amount_cents);
    const confirmedCents = Number(debtAfter[0].confirmed_cents);
    const reservedCents = Number(debtAfter[0].reserved_cents);
    return {
      ...this.mapPayment(after[0], false),
      debt: {
        amountCents,
        confirmedCents,
        reservedCents,
        availableCents: amountCents - confirmedCents - reservedCents,
      },
    };
  }

  async listPendingFor(creditorId: string) {
    const rows = await this.dataSource.query(
      `SELECT p.id, p.amount_cents, p.method, p.reference, p.created_at, p.reject_reason,
              d.id AS debt_id, d.amount_cents AS debt_amount, d.confirmed_cents, d.reserved_cents,
              u.username AS debtor, e.id AS event_id, e.name AS event_name, r.id AS receipt_id, r.description AS receipt_description
       FROM payments p
       JOIN debts d ON d.id = p.debt_id
       JOIN users u ON u.id = d.debtor_id
       JOIN events e ON e.id = d.event_id
       JOIN receipts r ON r.id = d.receipt_id
       WHERE d.creditor_id = $1 AND p.status = 'PENDIENTE'
       ORDER BY p.created_at ASC`,
      [creditorId],
    );
    return rows.map((r: Record<string, unknown>) => ({
      id: r.id,
      debtId: r.debt_id,
      debtor: r.debtor,
      amountCents: Number(r.amount_cents),
      method: r.method,
      reference: r.reference,
      createdAt: r.created_at,
      eventId: r.event_id,
      eventName: r.event_name,
      receiptId: r.receipt_id,
      receiptDescription: r.receipt_description,
    }));
  }

  async readEvidence(paymentId: string, userId: string): Promise<Buffer> {
    const rows = await this.dataSource.query(
      `SELECT p.evidence_path, d.debtor_id, d.creditor_id
       FROM payments p JOIN debts d ON d.id = p.debt_id
       WHERE p.id = $1`,
      [paymentId],
    );
    if (rows.length === 0) throw notFound('pago no encontrado');
    const r = rows[0];
    if (r.debtor_id !== userId && r.creditor_id !== userId) throw notFound('pago no encontrado');
    if (!r.evidence_path) throw notFound('este pago no tiene evidencia');
    return this.storage.read(r.evidence_path);
  }

  async debtHistory(debtId: string, userId: string) {
    const rows = await this.dataSource.query(
      `SELECT d.*, e.name AS event_name, r.description AS receipt_description, r.total_cents AS receipt_total,
              cu.username AS creditor, cu.id AS creditor_id, cu.phone AS creditor_phone,
              cu.preferred_wallet AS creditor_preferred_wallet,
              cu.bank_name AS creditor_bank_name, cu.account_number AS creditor_account_number,
              cu.cci AS creditor_cci,
              (cu.qr_image_path IS NOT NULL) AS creditor_has_qr,
              du.username AS debtor
       FROM debts d
       JOIN events e ON e.id = d.event_id
       JOIN receipts r ON r.id = d.receipt_id
       JOIN users cu ON cu.id = d.creditor_id
       JOIN users du ON du.id = d.debtor_id
       WHERE d.id = $1`,
      [debtId],
    );
    if (rows.length === 0) throw notFound('deuda no encontrada');
    const d = rows[0];
    if (d.debtor_id !== userId && d.creditor_id !== userId) throw notFound('deuda no encontrada');

    const payments = await this.dataSource.query(
      `SELECT p.id, p.amount_cents, p.method, p.reference, p.status, p.reject_reason, p.created_at,
              p.resolved_at, p.evidence_path, u.username AS payer
       FROM payments p JOIN users u ON u.id = p.payer_id
       WHERE p.debt_id = $1 ORDER BY p.created_at ASC`,
      [debtId],
    );

    const mutualDebts = await this.dataSource.query(
      `SELECT d.id, d.amount_cents, d.debtor_id, d.creditor_id, r.description AS receipt_description
       FROM debts d
       JOIN receipts r ON r.id = d.receipt_id
       WHERE d.event_id = $1
         AND ((d.debtor_id = $2 AND d.creditor_id = $3) OR (d.debtor_id = $3 AND d.creditor_id = $2))`,
      [d.event_id, d.debtor_id, d.creditor_id],
    );

    const desglose = calcularDesgloseMutuo(mutualDebts, d.debtor_id, d.creditor_id);

    const amount = Number(d.amount_cents);
    const confirmed = Number(d.confirmed_cents);
    const reserved = Number(d.reserved_cents);
    return {
      debtId,
      eventId: d.event_id,
      eventName: d.event_name,
      receiptId: d.receipt_id,
      receiptDescription: d.receipt_description,
      creditor: d.creditor,
      creditorId: d.creditor_id,
      creditorPaymentInfo: this.mapInfoPagoAcreedor(d),
      debtor: d.debtor,
      amountCents: amount,
      confirmedCents: confirmed,
      reservedCents: reserved,
      pendingCents: amount - confirmed,
      availableCents: amount - confirmed - reserved,
      settled: amount - confirmed === 0,
      payments: payments.map((p: Fila) => this.mapPagoHistorial(p)),
      eventBreakdown: desglose,
    };
  }

  private mapInfoPagoAcreedor(d: Fila) {
    return {
      phone: (d.creditor_phone as string) ?? null,
      preferredWallet: (d.creditor_preferred_wallet as string) ?? 'YAPE',
      bankName: (d.creditor_bank_name as string) ?? null,
      accountNumber: (d.creditor_account_number as string) ?? null,
      cci: (d.creditor_cci as string) ?? null,
      hasQr: Boolean(d.creditor_has_qr),
      qrUrl: d.creditor_has_qr ? `/api/auth/users/${d.creditor_id}/qr` : null,
    };
  }

  private mapPagoHistorial(p: Fila) {
    return {
      id: p.id,
      amountCents: Number(p.amount_cents),
      method: p.method,
      reference: p.reference,
      status: p.status,
      rejectReason: p.reject_reason,
      payer: p.payer,
      createdAt: p.created_at,
      resolvedAt: p.resolved_at,
      hasEvidence: Boolean(p.evidence_path),
    };
  }

  private mapPayment(row: Record<string, unknown>, idempotent: boolean) {
    return {
      id: row.id,
      debtId: row.debt_id,
      payerId: row.payer_id,
      amountCents: Number(row.amount_cents),
      method: row.method,
      reference: row.reference,
      status: row.status,
      rejectReason: row.reject_reason,
      createdAt: row.created_at,
      resolvedAt: row.resolved_at,
      hasEvidence: Boolean(row.evidence_path),
      idempotent,
    };
  }
}
