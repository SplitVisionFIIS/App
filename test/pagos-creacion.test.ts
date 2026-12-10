/**
 * Semana 12 · createPayment tras Extract Method + Parameter Object.
 * Unitario (sin Postgres): se simulan `withTx`/`audit` y las consultas SQL.
 * Congela: orden de validación, kill switches, idempotencia y limpieza de la evidencia en disco.
 */
const auditLog: unknown[] = [];
let em: { query: (sql: string, p?: any[]) => Promise<any[]> };

jest.mock('../src/common/db', () => ({
  withTx: async (_ds: unknown, fn: (e: unknown) => Promise<unknown>) => fn(em),
  audit: async (_em: unknown, rec: unknown) => void auditLog.push(rec),
}));

type Deuda = { id: string; debtor_id: string; amount_cents: number; confirmed_cents: number; reserved_cents: number };

function entorno(opts: { deuda?: Partial<Deuda> | null; flags?: Record<string, boolean> } = {}) {
  const deuda: Deuda | null =
    opts.deuda === null ? null : { id: 'd1', debtor_id: 'u1', amount_cents: 10000, confirmed_cents: 0, reserved_cents: 0, ...opts.deuda };
  const pagos: any[] = [];
  const archivos: string[][] = [];
  auditLog.length = 0;

  em = {
    async query(sql: string, p: any[] = []) {
      const q = sql.replace(/\s+/g, ' ');
      if (q.startsWith('SELECT * FROM debts')) return deuda ? [{ ...deuda }] : [];
      if (q.startsWith('SELECT * FROM payments WHERE debt_id')) return pagos.filter((x) => x.idempotency_key === p[1]);
      if (q.startsWith('INSERT INTO payments')) {
        const fila = { id: `p${pagos.length + 1}`, debt_id: p[0], payer_id: p[1], amount_cents: p[2], method: p[3], reference: p[4], evidence_path: p[5], status: 'PENDIENTE', idempotency_key: p[6] };
        pagos.push(fila);
        return [fila];
      }
      if (q.startsWith('UPDATE debts SET reserved_cents = reserved_cents + $2') && deuda) deuda.reserved_cents += p[1];
      return [];
    },
  };
  const storage = {
    saveImage: (b: Buffer, tipo: string) => (archivos.push(['save', tipo]), { path: `img-${b.length}`, hash: `h${b.length}` }),
    delete: (path: string) => void archivos.push(['delete', path]),
  };
  const flags = { isEnabled: (f: string, def: boolean) => opts.flags?.[f] ?? def };
  const telemetry = { traceSpan: (_n: string, _a: unknown, fn: () => Promise<unknown>) => fn() };

  return {
    deuda, pagos, archivos,
    async crear(body: any, userId = 'u1', header?: string, evidencia?: Buffer, debtId = 'd1') {
      const { PagosService } = await import('../src/modules/pagos/pagos.service');
      return new PagosService({} as any, storage as any, flags as any, telemetry as any).createPayment(debtId, userId, body, header, evidencia);
    },
  };
}

const yape = { amount: '25.50', method: 'YAPE', reference: ' ABC123 ' };
const captura = Buffer.alloc(5);

describe('createPayment · camino feliz', () => {
  test('reserva el monto, normaliza la referencia y guarda la evidencia', async () => {
    const e = entorno();
    const r: any = await e.crear(yape, 'u1', undefined, captura);
    expect(r.status).toBe('PENDIENTE');
    expect(r.amountCents).toBe(2550);
    expect(r.method).toBe('YAPE');
    expect(r.reference).toBe('ABC123');
    expect(r.hasEvidence).toBe(true);
    expect(r.idempotent).toBe(false);
    expect(e.deuda!.reserved_cents).toBe(2550);
    expect(auditLog).toHaveLength(1);
  });

  test('EFECTIVO no exige evidencia ni guarda imagen', async () => {
    const e = entorno();
    const r: any = await e.crear({ amount: '10', method: 'efectivo' });
    expect(r.method).toBe('EFECTIVO');
    expect(e.archivos).toEqual([]);
  });
});

describe('createPayment · idempotencia', () => {
  test('el mismo pedido repetido devuelve el pago original y borra la imagen duplicada', async () => {
    const e = entorno();
    const a: any = await e.crear(yape, 'u1', undefined, captura);
    const b: any = await e.crear(yape, 'u1', undefined, captura);
    expect(b.id).toBe(a.id);
    expect(b.idempotent).toBe(true);
    expect(e.pagos).toHaveLength(1);
    expect(e.deuda!.reserved_cents).toBe(2550); // no se reserva dos veces
    expect(e.archivos.filter(([accion]) => accion === 'delete')).toEqual([['delete', 'img-5']]);
  });

  test('usa la cabecera Idempotency-Key cuando viene', async () => {
    const e = entorno();
    await e.crear({ amount: '10', method: 'EFECTIVO' }, 'u1', 'clave-fija');
    expect(e.pagos[0].idempotency_key).toBe('clave-fija');
  });
});

describe('createPayment · errores y limpieza', () => {
  test('método deshabilitado por feature flag → validation y NO se guarda imagen', async () => {
    const e = entorno({ flags: { enable_yape_payments: false } });
    await expect(e.crear(yape, 'u1', undefined, captura)).rejects.toThrow(/temporalmente deshabilitado/);
    expect(e.archivos).toEqual([]);
  });

  test('PLIN deshabilitado no afecta a YAPE (flags independientes)', async () => {
    const e = entorno({ flags: { enable_plin_payments: false } });
    const r: any = await e.crear(yape, 'u1', undefined, captura);
    expect(r.status).toBe('PENDIENTE');
  });

  test('orden de validación: monto inválido antes que método inválido', async () => {
    const e = entorno();
    await expect(e.crear({ amount: 'abc', method: 'BITCOIN' })).rejects.toThrow(/monto/);
  });

  test('método con evidencia obligatoria sin imagen → error', async () => {
    const e = entorno();
    await expect(e.crear(yape)).rejects.toThrow(/evidencia/);
  });

  test('deuda ajena → notFound y borra la imagen ya guardada', async () => {
    const e = entorno();
    await expect(e.crear(yape, 'u9', undefined, captura)).rejects.toThrow(/deuda no encontrada/);
    expect(e.archivos).toEqual([['save', 'evidencia'], ['delete', 'img-5']]);
  });

  test('deuda inexistente → notFound', async () => {
    const e = entorno({ deuda: null });
    await expect(e.crear({ amount: '10', method: 'EFECTIVO' })).rejects.toThrow(/deuda no encontrada/);
  });

  test('deuda saldada → conflict', async () => {
    const e = entorno({ deuda: { confirmed_cents: 10000 } });
    await expect(e.crear({ amount: '10', method: 'EFECTIVO' })).rejects.toThrow(/ya está saldada/);
  });

  test('frontera: monto igual al disponible pasa; 1 centavo más falla', async () => {
    const ok = entorno({ deuda: { amount_cents: 1000 } });
    expect(((await ok.crear({ amount: '10.00', method: 'EFECTIVO' })) as any).amountCents).toBe(1000);
    const mal = entorno({ deuda: { amount_cents: 1000 } });
    await expect(mal.crear({ amount: '10.01', method: 'EFECTIVO' })).rejects.toThrow(/excede el saldo disponible de S\/ 10\.00/);
  });

  test('el saldo disponible descuenta lo ya reservado', async () => {
    const e = entorno({ deuda: { amount_cents: 1000, reserved_cents: 600 } });
    await expect(e.crear({ amount: '5.00', method: 'EFECTIVO' })).rejects.toThrow(/excede/);
  });
});
