/**
 * Semana 12 · Extract Method — proyección del balance de un evento.
 * Funciones puras: separan el mapeo de filas SQL del cálculo de saldos netos.
 */
export interface ParticipanteBalance {
  userId: unknown;
  username: unknown;
  paidCents: number;
  debtCents: number;
  receivedCents: number;
  netCents: number;
  underReviewCents: number;
}

export interface TotalesBalance {
  spentCents: number;
  settledCents: number;
  underReviewCents: number;
  outstandingCents: number;
  grossOutstandingCents: number;
}

/** Fila SQL → participante con saldo neto (recibido − adeudado). */
export function proyectarBalanceParticipantes(rows: Record<string, unknown>[]): ParticipanteBalance[] {
  return rows.map((r) => ({
    userId: r.id,
    username: r.username,
    paidCents: Number(r.paid_cents),
    debtCents: Number(r.debt_cents),
    receivedCents: Number(r.received_cents),
    netCents: Number(r.received_cents) - Number(r.debt_cents),
    underReviewCents: Number(r.pending_payment_cents),
  }));
}

/**
 * Monto neto pendiente para saldar el evento: suma de los saldos netos positivos
 * (el dinero real que debe transferirse entre participantes para que todos queden en cero).
 */
export function calcularNetoPendiente(participantes: { netCents: number }[]): number {
  return participantes.reduce((acc, p) => (p.netCents > 0 ? acc + p.netCents : acc), 0);
}

/** Fila de totales SQL + neto pendiente → objeto `totals` de la respuesta. */
export function proyectarTotales(row: Record<string, unknown>, netoPendienteCents: number): TotalesBalance {
  return {
    spentCents: Number(row.spent_cents),
    settledCents: Number(row.settled_cents),
    underReviewCents: Number(row.under_review_cents),
    outstandingCents: netoPendienteCents,
    grossOutstandingCents: Number(row.outstanding_cents),
  };
}
