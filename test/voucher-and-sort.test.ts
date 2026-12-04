import { ESTRATEGIAS_REPARTO } from '../src/modules/reparto/split-calculator';
import { parseVoucherText } from '../src/modules/ocr/voucher.parser';

describe('SplitCalculator tieBreakOrder vacío y VoucherParser', () => {
  it('BY_ITEM ordena alfabéticamente cuando tieBreakOrder está vacío', () => {
    const partes = ESTRATEGIAS_REPARTO.BY_ITEM.calcular({
      mode: 'BY_ITEM',
      totalCents: 2001,
      taxCents: 1,
      tipCents: 0,
      discountCents: 0,
      participantIds: ['u2', 'u1'],
      items: [
        {
          id: 'i1',
          description: 'Entradas',
          quantity: 2,
          unitPriceCents: 1000,
        },
      ],
      assignments: [
        { itemId: 'i1', unitIndex: 1, userId: 'u2' },
        { itemId: 'i1', unitIndex: 2, userId: 'u1' },
      ],
      tieBreakOrder: [],
    });

    expect(partes.map((p) => p.userId)).toEqual(['u1', 'u2']);
    expect(partes.reduce((s, p) => s + p.cents, 0)).toBe(2001);
  });

  it('parseVoucherText extrae datos de captura Yape', () => {
    const res = parseVoucherText(
      '¡Yapeaste!\nS/ 42.50\nPara: Angel Perez\n12 nov 2026 - 08:15 pm\nNro. de operación: 01234567',
    );
    expect(res.wallet).toBe('YAPE');
    expect(res.amount).toBe(42.5);
    expect(res.operationCode).toBe('01234567');
    expect(res.recipient).toBe('Angel Perez');
    expect(res.dateText).toContain('12 nov 2026');
  });

  it('parseVoucherText detecta Plin y Transferencia con fallback numérico', () => {
    const plin = parseVoucherText('Plin Interbank\nS/ 15,00\n98765432\n03/12/2026 10:30');
    expect(plin.wallet).toBe('PLIN');
    expect(plin.amount).toBe(15);
    expect(plin.operationCode).toBe('98765432');
    expect(plin.dateText).toBe('03/12/2026 10:30');

    const transf = parseVoucherText('Transferencia CCI\nPEN 100.00\nConstancia: TRX-9911');
    expect(transf.wallet).toBe('TRANSFERENCIA');
    expect(transf.amount).toBe(100);
    expect(transf.operationCode).toBe('TRX-9911');
  });
});
