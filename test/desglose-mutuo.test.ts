import { calcularDesgloseMutuo } from '../src/modules/pagos/desglose-mutuo';

/** Semana 12 · calcularDesgloseMutuo (función pura extraída de debtHistory). */
const fila = (debtor_id: string, amount_cents: number, receipt_description: string | null = 'Cena') => ({
  id: `${debtor_id}-${amount_cents}`,
  debtor_id,
  creditor_id: 'otro',
  amount_cents: String(amount_cents), // el driver pg devuelve bigint como string
  receipt_description,
});

describe('calcularDesgloseMutuo', () => {
  test('separa consumos por persona y calcula la deuda neta', () => {
    const r = calcularDesgloseMutuo([fila('A', 5000), fila('A', 2000, null), fila('B', 3000)], 'A', 'B');
    expect(r.debtorConsumptions).toEqual([
      { description: 'Cena', amountCents: 5000 },
      { description: null, amountCents: 2000 },
    ]);
    expect(r.creditorConsumptions).toEqual([{ description: 'Cena', amountCents: 3000 }]);
    expect(r.totalDebtorConsumedCents).toBe(7000);
    expect(r.totalCreditorConsumedCents).toBe(3000);
    expect(r.netDebtCents).toBe(4000);
  });

  test('la deuda neta nunca es negativa (el acreedor consumió más)', () => {
    const r = calcularDesgloseMutuo([fila('A', 1000), fila('B', 9000)], 'A', 'B');
    expect(r.netDebtCents).toBe(0);
  });

  test('frontera: consumos iguales → neto 0 (mata el mutante `>` por `>=`)', () => {
    expect(calcularDesgloseMutuo([fila('A', 500), fila('B', 500)], 'A', 'B').netDebtCents).toBe(0);
  });

  test('sin deudas cruzadas devuelve todo en cero', () => {
    expect(calcularDesgloseMutuo([], 'A', 'B')).toEqual({
      totalDebtorConsumedCents: 0,
      totalCreditorConsumedCents: 0,
      netDebtCents: 0,
      debtorConsumptions: [],
      creditorConsumptions: [],
    });
  });

  test('ignora filas de terceros', () => {
    const r = calcularDesgloseMutuo([fila('C', 9999)], 'A', 'B');
    expect(r.totalDebtorConsumedCents + r.totalCreditorConsumedCents).toBe(0);
  });
});
