/**
 * Semana 12 · Extract Method — desglose de consumos mutuos entre deudor y acreedor.
 * Función pura: antes vivía mezclada con las consultas SQL de `debtHistory`.
 */
export interface ConsumoMutuo {
  description: string | null;
  amountCents: number;
}

export interface DesgloseMutuo {
  totalDebtorConsumedCents: number;
  totalCreditorConsumedCents: number;
  netDebtCents: number;
  debtorConsumptions: ConsumoMutuo[];
  creditorConsumptions: ConsumoMutuo[];
}

const aConsumo = (m: Record<string, unknown>): ConsumoMutuo => ({
  description: m.receipt_description as string | null,
  amountCents: Number(m.amount_cents),
});

const sumar = (consumos: ConsumoMutuo[]): number => consumos.reduce((acc, c) => acc + c.amountCents, 0);

/** Separa las deudas cruzadas por quién consumió y calcula la deuda neta (nunca negativa). */
export function calcularDesgloseMutuo(
  mutualDebts: Record<string, unknown>[],
  debtorId: unknown,
  creditorId: unknown,
): DesgloseMutuo {
  const debtorConsumptions = mutualDebts.filter((m) => m.debtor_id === debtorId).map(aConsumo);
  const creditorConsumptions = mutualDebts.filter((m) => m.debtor_id === creditorId).map(aConsumo);
  const totalDebtorConsumedCents = sumar(debtorConsumptions);
  const totalCreditorConsumedCents = sumar(creditorConsumptions);
  return {
    totalDebtorConsumedCents,
    totalCreditorConsumedCents,
    netDebtCents: Math.max(0, totalDebtorConsumedCents - totalCreditorConsumedCents),
    debtorConsumptions,
    creditorConsumptions,
  };
}
