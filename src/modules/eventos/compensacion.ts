/**
 * Semana 12 · Extract Method — compensación de deudas cruzadas.
 * `liquidarTramoDeudas` elimina la duplicación de los bucles A→B y B→A.
 */
export interface EjecutorSql {
  query(sql: string, params?: unknown[]): Promise<any>;
}

export interface DeudaDisponible {
  id: string;
  debtor_id: string;
  creditor_id: string;
  amount_cents: number;
  confirmed_cents: number;
  reserved_cents: number;
  available: number;
}

/** Clave de idempotencia única para el pago de compensación de una deuda. */
export function claveCompensacion(deudaId: string): string {
  return `comp-${deudaId.slice(0, 8)}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * Descuenta `monto` centavos de la lista de deudas (en orden), actualizando `confirmed_cents`
 * y registrando un pago CONFIRMADO de método OTRO / referencia COMPENSACION por cada deuda tocada.
 * Muta `available` y `confirmed_cents` de cada deuda en memoria, igual que el código original.
 */
export async function liquidarTramoDeudas(
  em: EjecutorSql,
  deudas: DeudaDisponible[],
  monto: number,
): Promise<void> {
  let restante = monto;
  for (const d of deudas) {
    if (restante <= 0) break;
    const take = Math.min(d.available, restante);
    d.available -= take;
    d.confirmed_cents += take;
    restante -= take;

    await em.query(`UPDATE debts SET confirmed_cents = confirmed_cents + $2 WHERE id = $1`, [d.id, take]);
    await em.query(
      `INSERT INTO payments (debt_id, payer_id, amount_cents, method, reference, status, idempotency_key, created_at, resolved_at)
       VALUES ($1, $2, $3, 'OTRO', 'COMPENSACION', 'CONFIRMADO', $4, now(), now())`,
      [d.id, d.debtor_id, take, claveCompensacion(d.id)],
    );
  }
}

/** Bloquea (FOR UPDATE) y carga las deudas del evento con saldo disponible. */
export async function cargarDeudasDisponibles(em: EjecutorSql, eventId: string): Promise<DeudaDisponible[]> {
  const rawDebts = await em.query(
    `SELECT id, debtor_id, creditor_id, amount_cents, confirmed_cents, reserved_cents
     FROM debts
     WHERE event_id = $1 AND (amount_cents - confirmed_cents - reserved_cents) > 0
     ORDER BY created_at ASC
     FOR UPDATE`,
    [eventId],
  );
  return rawDebts.map((r: Record<string, unknown>) => ({
    id: r.id as string,
    debtor_id: r.debtor_id as string,
    creditor_id: r.creditor_id as string,
    amount_cents: Number(r.amount_cents),
    confirmed_cents: Number(r.confirmed_cents),
    reserved_cents: Number(r.reserved_cents),
    available: Number(r.amount_cents) - Number(r.confirmed_cents) - Number(r.reserved_cents),
  }));
}

const sumaDisponible = (ds: DeudaDisponible[]) => ds.reduce((acc, d) => acc + d.available, 0);

/**
 * Compensa el tramo común entre dos usuarios (neteo entre pares): liquida primero todo A→B y
 * luego B→A, por el mínimo de ambos totales. Devuelve los centavos compensados (0 si no hay).
 */
export async function compensarPar(
  em: EjecutorSql,
  deudas: DeudaDisponible[],
  uA: string,
  uB: string,
): Promise<number> {
  const debtsAtoB = deudas.filter((d) => d.debtor_id === uA && d.creditor_id === uB && d.available > 0);
  const debtsBtoA = deudas.filter((d) => d.debtor_id === uB && d.creditor_id === uA && d.available > 0);

  const maxComp = Math.min(sumaDisponible(debtsAtoB), sumaDisponible(debtsBtoA));
  if (maxComp <= 0) return 0;

  await liquidarTramoDeudas(em, debtsAtoB, maxComp);
  await liquidarTramoDeudas(em, debtsBtoA, maxComp);
  return maxComp;
}
