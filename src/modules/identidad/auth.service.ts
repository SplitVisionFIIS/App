import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { hash as argonHash, verify as argonVerify } from '@node-rs/argon2';
import { randomBytes } from 'crypto';
import { User, Session, LoginAttempt } from '../../db/entities';
import { validation, conflict, unauthorized, notFound } from '../../common/errors';
import { withTx, audit } from '../../common/db';
import { StorageService } from '../comprobantes/storage.service';

const USERNAME_RE = /^[A-Za-z0-9_]{3,20}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const DNI_RE = /^\d{8}$/;
const PHONE_RE = /^\+?\d{7,15}$/;

export interface LoginResult {
  sessionId: string;
  csrf: string;
  username: string;
  phone?: string | null;
}

@Injectable()
export class AuthService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly storage: StorageService,
  ) {}

  async register(input: {
    username: string;
    email?: string;
    dni?: string;
    phone?: string;
    password: string;
  }): Promise<LoginResult> {
    const rawName = String(input.username ?? '').trim();
    const displayName = rawName.slice(0, 60);
    const normalizedHandle = rawName
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^A-Za-z0-9_]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 16);
    const dni = input.dni ? String(input.dni).trim() : null;
    const phone = input.phone ? String(input.phone).replace(/\s+/g, '').trim() : null;
    const rawEmail = String(input.email ?? '').trim().toLowerCase();
    const email = rawEmail || (dni ? `${dni}@migasto.local` : '');
    const password = String(input.password ?? '');

    let username = dni ? normalizedHandle : rawName;
    if (dni && username.length < 3) {
      username = `u_${dni.slice(-4)}`;
    }
    if (!USERNAME_RE.test(username)) {
      throw validation('username: debe tener 3 a 20 caracteres alfanuméricos o guion bajo');
    }
    if (dni !== null && !DNI_RE.test(dni)) {
      throw validation('dni: debe tener exactamente 8 dígitos');
    }
    if (phone !== null && phone.length > 0 && !PHONE_RE.test(phone)) {
      throw validation('teléfono: ingresa un número de teléfono válido');
    }
    if (!EMAIL_RE.test(email) || email.length > 255) {
      throw validation('correo: formato de correo inválido');
    }
    if (password.length < 6) {
      throw validation('contraseña: debe tener al menos 6 caracteres');
    }

    const passwordHash = await argonHash(password);
    let user: User;
    try {
      user = await withTx(this.dataSource, async (em) => {
        if (dni) {
          const dupIdentity = await em.query(
            `SELECT id FROM users WHERE dni = $1 OR lower(email) = lower($2)`,
            [dni, email],
          );
          if (dupIdentity.length > 0) {
            throw conflict('el DNI o correo ya están registrados');
          }
          const dupHandle = await em.query(
            `SELECT id FROM users WHERE lower(username) = lower($1)`,
            [username],
          );
          if (dupHandle.length > 0) {
            const suffix = (phone && phone.length >= 3 ? phone.slice(-3) : dni.slice(-3));
            const base = username.slice(0, 16);
            username = `${base}_${suffix}`;
            const dupSecond = await em.query(
              `SELECT id FROM users WHERE lower(username) = lower($1)`,
              [username],
            );
            if (dupSecond.length > 0) {
              username = `${base.slice(0, 13)}_${randomBytes(2).toString('hex')}`;
            }
          }
        } else {
          const existing = await em.query(
            `SELECT id FROM users
             WHERE lower(username) = lower($1)
                OR lower(email) = lower($2)`,
            [username, email],
          );
          if (existing.length > 0) {
            throw conflict('el username o correo ya están registrados');
          }
        }

        const saved = await em.getRepository(User).save(
          em.getRepository(User).create({
            username,
            displayName: displayName || username,
            email,
            dni,
            phone: phone && phone.length > 0 ? phone : null,
            passwordHash,
          }),
        );
        await audit(em, { userId: saved.id, operation: 'register', resource: `user:${saved.id}`, result: 'ok' });
        return saved;
      });
    } catch (e) {
      if (e && typeof e === 'object' && (e as { code?: string }).code === '23505') {
        throw conflict('el DNI, username o correo ya están registrados');
      }
      throw e;
    }

    return this.startSession(user);
  }

  async login(identifierRaw: string, password: string): Promise<LoginResult> {
    const identifier = String(identifierRaw ?? '').trim().toLowerCase();
    if (!identifier || !password) throw validation('credenciales: completa todos los campos');

    const maxAttempts = Number(process.env.LOGIN_MAX_ATTEMPTS ?? 5);
    const windowMin = Number(process.env.LOGIN_WINDOW_MIN ?? 10);
    const since = new Date(Date.now() - windowMin * 60_000);
    const attempts = await this.dataSource
      .getRepository(LoginAttempt)
      .createQueryBuilder('a')
      .where('a.identifier = :identifier', { identifier })
      .andWhere('a.attemptedAt > :since', { since })
      .getCount();
    if (attempts >= maxAttempts) {
      throw conflict(`demasiados intentos fallidos; espera ${windowMin} minutos antes de reintentar`);
    }

    const user = await this.dataSource
      .getRepository(User)
      .createQueryBuilder('u')
      .where('lower(u.username) = :id OR lower(u.email) = :id OR u.dni = :id', { id: identifier })
      .getOne();

    let ok = false;
    if (user) {
      try {
        ok = await argonVerify(user.passwordHash, password);
      } catch {
        ok = false;
      }
    }

    if (!ok) {
      await this.dataSource.getRepository(LoginAttempt).insert({ identifier });
      const qr = this.dataSource.createQueryRunner();
      await qr.connect();
      try {
        await audit(qr.manager, {
          userId: user?.id ?? null,
          operation: 'login',
          resource: `identifier:${identifier}`,
          result: 'fallido',
        });
      } finally {
        await qr.release();
      }
      throw unauthorized('credenciales inválidas');
    }

    await this.dataSource.getRepository(LoginAttempt).delete({ identifier });
    if (!user) throw unauthorized('credenciales inválidas');
    return this.startSession(user);
  }

  async logout(sessionId: string): Promise<void> {
    await this.dataSource.getRepository(Session).delete({ id: sessionId });
  }

  private async startSession(user: User): Promise<LoginResult> {
    const hours = Number(process.env.SESSION_HOURS ?? 8);
    const csrf = randomBytes(24).toString('hex');
    const session = await this.dataSource.getRepository(Session).save({
      userId: user.id,
      csrf,
      createdAt: new Date(),
      lastSeenAt: new Date(),
      expiresAt: new Date(Date.now() + hours * 3600_000),
    });
    return { sessionId: session.id, csrf, username: user.username, phone: user.phone ?? null };
  }

  async getProfile(user: { id: string; username: string }): Promise<{
    username: string;
    hasImage: boolean;
    phone: string | null;
    preferredWallet: string | null;
    bankName: string | null;
    accountNumber: string | null;
    cci: string | null;
    hasQr: boolean;
  }> {
    const rows = await this.dataSource.query(
      `SELECT image_path, phone, preferred_wallet, bank_name, account_number, cci, qr_image_path FROM users WHERE id = $1`,
      [user.id],
    );
    if (rows.length === 0) {
      return {
        username: user.username,
        hasImage: false,
        phone: null,
        preferredWallet: 'YAPE',
        bankName: null,
        accountNumber: null,
        cci: null,
        hasQr: false,
      };
    }
    const r = rows[0];
    return {
      username: user.username,
      hasImage: Boolean(r.image_path),
      phone: r.phone ?? null,
      preferredWallet: r.preferred_wallet ?? 'YAPE',
      bankName: r.bank_name ?? null,
      accountNumber: r.account_number ?? null,
      cci: r.cci ?? null,
      hasQr: Boolean(r.qr_image_path),
    };
  }

  async updatePaymentProfile(
    userId: string,
    input: {
      phone?: string | null;
      preferredWallet?: string | null;
      bankName?: string | null;
      accountNumber?: string | null;
      cci?: string | null;
    },
  ): Promise<{ ok: true }> {
    const phone = input.phone !== undefined ? (input.phone ? String(input.phone).trim() : null) : undefined;
    const preferredWallet =
      input.preferredWallet !== undefined
        ? (input.preferredWallet ? String(input.preferredWallet).trim() : 'YAPE')
        : undefined;
    const bankName = input.bankName !== undefined ? (input.bankName ? String(input.bankName).trim() : null) : undefined;
    const accountNumber = input.accountNumber !== undefined ? (input.accountNumber ? String(input.accountNumber).trim() : null) : undefined;
    const cci = input.cci !== undefined ? (input.cci ? String(input.cci).trim() : null) : undefined;

    if (phone && !/^[0-9+ \-]{6,20}$/.test(phone)) {
      throw validation('teléfono: formato de número inválido');
    }
    if (cci && !/^[0-9\- ]{10,30}$/.test(cci)) {
      throw validation('CCI: formato inválido');
    }

    await this.dataSource.query(
      `UPDATE users SET
         phone = COALESCE($1, phone),
         preferred_wallet = COALESCE($2, preferred_wallet),
         bank_name = COALESCE($3, bank_name),
         account_number = COALESCE($4, account_number),
         cci = COALESCE($5, cci)
       WHERE id = $6`,
      [phone, preferredWallet, bankName, accountNumber, cci, userId],
    );
    await audit(this.dataSource.manager, {
      userId,
      operation: 'user.payment_profile',
      resource: `user:${userId}`,
      result: 'ok',
    });
    return { ok: true };
  }

  async setImage(userId: string, buffer: Buffer): Promise<{ hasImage: true }> {
    const saved = this.storage.saveImage(buffer, `usuario-${userId}`);
    const rows = await this.dataSource.query(`SELECT image_path FROM users WHERE id = $1`, [userId]);
    if (rows.length === 0) {
      this.storage.delete(saved.path);
      throw notFound('usuario no encontrado');
    }
    await this.dataSource.query(`UPDATE users SET image_path = $1 WHERE id = $2`, [saved.path, userId]);
    await audit(this.dataSource.manager, {
      userId,
      operation: 'user.image',
      resource: `user:${userId}`,
      result: 'ok',
    });
    if (rows[0].image_path) this.storage.delete(rows[0].image_path);
    return { hasImage: true };
  }

  async readImage(userId: string): Promise<Buffer> {
    const rows = await this.dataSource.query(`SELECT image_path FROM users WHERE id = $1`, [userId]);
    if (rows.length === 0 || !rows[0].image_path) throw notFound('el usuario no tiene imagen');
    return this.storage.read(rows[0].image_path);
  }

  async setQrImage(userId: string, buffer: Buffer): Promise<{ hasQr: true }> {
    const saved = this.storage.saveImage(buffer, `usuario-qr-${userId}`);
    const rows = await this.dataSource.query(`SELECT qr_image_path FROM users WHERE id = $1`, [userId]);
    if (rows.length === 0) {
      this.storage.delete(saved.path);
      throw notFound('usuario no encontrado');
    }
    await this.dataSource.query(`UPDATE users SET qr_image_path = $1 WHERE id = $2`, [saved.path, userId]);
    await audit(this.dataSource.manager, {
      userId,
      operation: 'user.qr_image',
      resource: `user:${userId}`,
      result: 'ok',
    });
    if (rows[0].qr_image_path) this.storage.delete(rows[0].qr_image_path);
    return { hasQr: true };
  }

  async readQrImage(userId: string): Promise<Buffer> {
    const rows = await this.dataSource.query(`SELECT qr_image_path FROM users WHERE id = $1`, [userId]);
    if (rows.length === 0 || !rows[0].qr_image_path) throw notFound('el usuario no tiene código QR');
    return this.storage.read(rows[0].qr_image_path);
  }

  async deleteQrImage(userId: string): Promise<{ ok: true }> {
    const rows = await this.dataSource.query(`SELECT qr_image_path FROM users WHERE id = $1`, [userId]);
    if (rows.length > 0 && rows[0].qr_image_path) {
      this.storage.delete(rows[0].qr_image_path);
      await this.dataSource.query(`UPDATE users SET qr_image_path = NULL WHERE id = $1`, [userId]);
      await audit(this.dataSource.manager, {
        userId,
        operation: 'user.delete_qr',
        resource: `user:${userId}`,
        result: 'ok',
      });
    }
    return { ok: true };
  }

  async changePassword(
    userId: string,
    currentRaw: string,
    newRaw: string,
  ): Promise<{ ok: true }> {
    const current = String(currentRaw ?? '');
    const next = String(newRaw ?? '');
    if (next.length < 8) {
      throw validation('nueva contraseña: debe tener al menos 8 caracteres');
    }
    const user = await this.dataSource.getRepository(User).findOne({ where: { id: userId } });
    if (!user) throw notFound('usuario no encontrado');
    let ok = false;
    try {
      ok = await argonVerify(user.passwordHash, current);
    } catch {
      ok = false;
    }
    if (!ok) throw unauthorized('la contraseña actual no es correcta');
    const passwordHash = await argonHash(next);
    await this.dataSource.getRepository(User).update({ id: userId }, { passwordHash });
    await audit(this.dataSource.manager, {
      userId,
      operation: 'user.password',
      resource: `user:${userId}`,
      result: 'ok',
    });
    return { ok: true };
  }
}
