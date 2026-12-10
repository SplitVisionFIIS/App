import { proyectarBalanceParticipantes, calcularNetoPendiente, proyectarTotales } from '../src/modules/eventos/balance';
import { compensarPar, liquidarTramoDeudas, DeudaDisponible } from '../src/modules/eventos/compensacion';

/** Semana 12 · Balance y compensación de deudas (funciones extraídas de eventos.service). */
const deuda = (id: string, debtor: string, creditor: string, available: number): DeudaDisponible => ({
  id,
  debtor_id: debtor,
  creditor_id: creditor,
  amount_cents: available,
  confirmed_cents: 0,
  reserved_cents: 0,
  available,
});

function emFalso() {
  const llamadas: { sql: string; params: unknown[] }[] = [];
  return { llamadas, query: async (sql: string, params: unknown[] = []) => (llamadas.push({ sql, params }), []) };
}
const updates = (em: ReturnType<typeof emFalso>) => em.llamadas.filter((c) => c.sql.includes('UPDATE debts'));
const inserts = (em: ReturnType<typeof emFalso>) => em.llamadas.filter((c) => c.sql.includes('INSERT INTO payments'));

describe('proyectarBalanceParticipantes / calcularNetoPendiente', () => {
  const filas = [
    { id: 'u1', username: 'ana', paid_cents: '9000', debt_cents: '1000', received_cents: '4000', pending_payment_cents: '0' },
    { id: 'u2', username: 'beto', paid_cents: 0, debt_cents: 3000, received_cents: 0, pending_payment_cents: 500 },
    { id: 'u3', username: 'caro', paid_cents: 0, debt_cents: 0, received_cents: 0, pending_payment_cents: 0 },
  ];

  test('neto = recibido − adeudado, y convierte strings a número', () => {
    const p = proyectarBalanceParticipantes(filas);
    expect(p.map((x) => x.netCents)).toEqual([3000, -3000, 0]);
    expect(p[0]).toEqual({ userId: 'u1', username: 'ana', paidCents: 9000, debtCents: 1000, receivedCents: 4000, netCents: 3000, underReviewCents: 0 });
    expect(p[1].underReviewCents).toBe(500);
  });

  test('invariante: si todas las deudas son entre participantes, la suma de netos es 0', () => {
    const p = proyectarBalanceParticipantes(filas);
    expect(p.reduce((a, x) => a + x.netCents, 0)).toBe(0);
  });

  test('neto pendiente = suma de netos positivos (el 0 no cuenta)', () => {
    expect(calcularNetoPendiente(proyectarBalanceParticipantes(filas))).toBe(3000);
    expect(calcularNetoPendiente([])).toBe(0);
    expect(calcularNetoPendiente([{ netCents: 0 }, { netCents: -5 }])).toBe(0);
  });

  test('proyectarTotales conserva el bruto y usa el neto calculado como outstanding', () => {
    expect(
      proyectarTotales({ spent_cents: '100', settled_cents: 20, under_review_cents: 5, outstanding_cents: '75' }, 60),
    ).toEqual({ spentCents: 100, settledCents: 20, underReviewCents: 5, outstandingCents: 60, grossOutstandingCents: 75 });
  });
});

describe('liquidarTramoDeudas', () => {
  test('consume las deudas en orden, tomando solo lo necesario', async () => {
    const em = emFalso();
    const ds = [deuda('aaaaaaaa-1', 'A', 'B', 300), deuda('bbbbbbbb-2', 'A', 'B', 500)];
    await liquidarTramoDeudas(em, ds, 400);
    expect(updates(em).map((c) => c.params)).toEqual([['aaaaaaaa-1', 300], ['bbbbbbbb-2', 100]]);
    expect(ds.map((d) => d.available)).toEqual([0, 400]);
    expect(ds.map((d) => d.confirmed_cents)).toEqual([300, 100]);
  });

  test('registra un pago CONFIRMADO de compensación por cada deuda tocada', async () => {
    const em = emFalso();
    await liquidarTramoDeudas(em, [deuda('aaaaaaaa-1', 'A', 'B', 300)], 300);
    const [ins] = inserts(em);
    expect(ins.sql).toContain("'OTRO', 'COMPENSACION', 'CONFIRMADO'");
    expect(ins.params.slice(0, 3)).toEqual(['aaaaaaaa-1', 'A', 300]);
    expect(String(ins.params[3])).toMatch(/^comp-aaaaaaaa-\d+-[a-z0-9]+$/);
  });

  test('con monto 0 no toca nada (frontera `restante <= 0`)', async () => {
    const em = emFalso();
    await liquidarTramoDeudas(em, [deuda('x', 'A', 'B', 100)], 0);
    expect(em.llamadas).toHaveLength(0);
  });
});

describe('compensarPar', () => {
  test('netea por el mínimo: A debe 50, B debe 30 → compensa 30 en ambos sentidos', async () => {
    const em = emFalso();
    const ds = [deuda('d1', 'A', 'B', 5000), deuda('d2', 'B', 'A', 3000)];
    expect(await compensarPar(em, ds, 'A', 'B')).toBe(3000);
    expect(ds.map((d) => d.available)).toEqual([2000, 0]); // queda A→B por S/ 20
    expect(updates(em)).toHaveLength(2);
  });

  test('orden de ejecución: primero todo A→B y luego B→A', async () => {
    const em = emFalso();
    await compensarPar(em, [deuda('ab', 'A', 'B', 100), deuda('ba', 'B', 'A', 100)], 'A', 'B');
    expect(updates(em).map((c) => c.params[0])).toEqual(['ab', 'ba']);
  });

  test('sin deuda en uno de los sentidos no compensa nada', async () => {
    const em = emFalso();
    expect(await compensarPar(em, [deuda('d1', 'A', 'B', 5000)], 'A', 'B')).toBe(0);
    expect(em.llamadas).toHaveLength(0);
  });

  test('la compensación conserva el neto de cada usuario (A debía 50 y B 30 → A sigue debiendo 20)', async () => {
    const em = emFalso();
    const ds = [deuda('d1', 'A', 'B', 5000), deuda('d2', 'B', 'A', 3000)];
    const antes = ds.reduce((a, d) => a + (d.debtor_id === 'A' ? d.available : -d.available), 0);
    await compensarPar(em, ds, 'A', 'B');
    const despues = ds.reduce((a, d) => a + (d.debtor_id === 'A' ? d.available : -d.available), 0);
    expect(despues).toBe(antes);
  });
});
