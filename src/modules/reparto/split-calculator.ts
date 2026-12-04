import { validation } from '../../common/errors';

export type SplitMode = 'EQUITATIVE' | 'BY_ITEM';

export interface CalcItem {
  id: string;
  description: string;
  quantity: number;
  unitPriceCents: number;
}

export interface CalcAssignment {
  itemId: string;
  unitIndex: number;
  userId: string;
}

export interface CalcInput {
  mode: SplitMode;
  totalCents: number;
  taxCents: number;
  tipCents: number;
  discountCents: number;
  items: CalcItem[];
  /** Para EQUITATIVE: participantes seleccionados (orden no relevante). */
  participantIds: string[];
  /** Para BY_ITEM: una asignación por unidad. */
  assignments: CalcAssignment[];
  /** Orden determinista de desempate (ids de participantes). */
  tieBreakOrder: string[];
}

export interface SplitPart {
  userId: string;
  cents: number;
}

/**
 * Distribuye `amount` (entero, puede ser negativo) entre `weights`
 * con método del mayor residuo y desempate por id ascendente.
 * Invariante: la suma de resultados es exactamente `amount` (RNF-02).
 */
export function distribute(
  amount: number,
  weights: Map<string, number>,
  tieBreakOrder: string[],
): Map<string, number> {
  const result = new Map<string, number>();
  const ids = [...weights.keys()].sort((a, b) => {
    const ia = tieBreakOrder.indexOf(a);
    const ib = tieBreakOrder.indexOf(b);
    return (ia === -1 ? Number.MAX_SAFE_INTEGER : ia) - (ib === -1 ? Number.MAX_SAFE_INTEGER : ib);
  });
  if (ids.length === 0) return result;

  const totalWeight = ids.reduce((acc, id) => acc + (weights.get(id) ?? 0), 0);
  if (totalWeight === 0) {
    for (const id of ids) result.set(id, 0);
    return result;
  }

  const floors = new Map<string, number>();
  const remainders: { id: string; rem: bigint }[] = [];
  let assigned = 0;

  const amountB = BigInt(amount);
  const totalWeightB = BigInt(totalWeight);

  for (const id of ids) {
    const w = BigInt(weights.get(id) ?? 0);
    const numerator = amountB * w;
    let q = numerator / totalWeightB; // truncamiento hacia cero
    const r = numerator - q * totalWeightB;
    if (r !== 0n && numerator < 0n) q -= 1n; // piso exacto para negativos
    const floor = Number(q);
    const rem = numerator - BigInt(floor) * totalWeightB;
    floors.set(id, floor);
    assigned += floor;
    remainders.push({ id, rem });
  }

  let leftover = amount - assigned;
  remainders.sort((a, b) => (b.rem > a.rem ? 1 : b.rem < a.rem ? -1 : a.id.localeCompare(b.id)));
  for (let i = 0; leftover > 0; i = (i + 1) % remainders.length) {
    const id = remainders[i].id;
    floors.set(id, (floors.get(id) ?? 0) + 1);
    leftover -= 1;
  }

  return floors;
}

/**
 * Semana 12 · Replace Conditional with Polymorphism
 * Estrategia polimórfica para calcular el reparto según el modo.
 */
export interface EstrategiaReparto {
  calcular(entrada: CalcInput): SplitPart[];
}

class EstrategiaEquitativa implements EstrategiaReparto {
  calcular(entrada: CalcInput): SplitPart[] {
    const seleccionados = [...new Set(entrada.participantIds)].sort((a, b) => a.localeCompare(b));
    if (seleccionados.length === 0) {
      throw validation('selecciona al menos un participante para el reparto equitativo');
    }
    const pesos = new Map<string, number>();
    for (const id of seleccionados) pesos.set(id, 1);
    const partes = distribute(entrada.totalCents, pesos, entrada.tieBreakOrder);
    return [...partes.entries()].map(([userId, cents]) => ({ userId, cents }));
  }
}

class EstrategiaPorItems implements EstrategiaReparto {
  calcular(entrada: CalcInput): SplitPart[] {
    const { totalCents, taxCents, tipCents, discountCents, items, assignments, tieBreakOrder } = entrada;

    if (items.length === 0) {
      throw validation('el comprobante no tiene ítems; usa el reparto equitativo o agrega ítems');
    }

    const porItem = new Map<string, CalcItem>(items.map((i) => [i.id, i]));
    const base = new Map<string, number>();
    for (const id of new Set(assignments.map((a) => a.userId))) base.set(id, 0);

    const vistos = new Set<string>();
    for (const asignacion of assignments) {
      const item = porItem.get(asignacion.itemId);
      if (!item) throw validation('la asignación hace referencia a un ítem inexistente');
      if (asignacion.unitIndex < 1 || asignacion.unitIndex > item.quantity) {
        throw validation(`unidad inválida en el ítem "${item.description}"`);
      }
      const clave = `${asignacion.itemId}:${asignacion.unitIndex}`;
      if (vistos.has(clave)) {
        throw validation(`la unidad ${asignacion.unitIndex} del ítem "${item.description}" está asignada más de una vez`);
      }
      vistos.add(clave);
      base.set(asignacion.userId, (base.get(asignacion.userId) ?? 0) + item.unitPriceCents);
    }

    for (const item of items) {
      let faltantes = 0;
      for (let u = 1; u <= item.quantity; u++) {
        if (!vistos.has(`${item.id}:${u}`)) faltantes++;
      }
      if (faltantes > 0) {
        throw validation(
          faltantes === 1
            ? `Falta asignar 1 unidad del ítem "${item.description}"`
            : `Faltan asignar ${faltantes} unidades del ítem "${item.description}"`,
        );
      }
    }

    const sumaItems = items.reduce((acc, i) => acc + i.quantity * i.unitPriceCents, 0);
    const extras = taxCents + tipCents - discountCents;
    const esperado = sumaItems + extras;
    if (esperado !== totalCents) {
      const diferencia = totalCents - esperado;
      throw validation(
        `Los ítems + impuestos + propina − descuentos no coinciden con el total: diferencia de S/ ${format(diferencia)}`,
      );
    }

    const orden =
      tieBreakOrder.length > 0
        ? tieBreakOrder
        : [...base.keys()].sort((a, b) => a.localeCompare(b));
    const repartoExtras = distribute(extras, base, orden);

    const partes: SplitPart[] = [];
    for (const [userId, montoBase] of base.entries()) {
      partes.push({ userId, cents: montoBase + (repartoExtras.get(userId) ?? 0) });
    }

    const sumaTotal = partes.reduce((acc, p) => acc + p.cents, 0);
    if (sumaTotal !== totalCents) {
      throw validation('no se pudo calcular un reparto que sume exactamente el total');
    }
    return partes.sort((a, b) => a.userId.localeCompare(b.userId));
  }
}

export const ESTRATEGIAS_REPARTO: Record<SplitMode, EstrategiaReparto> = {
  EQUITATIVE: new EstrategiaEquitativa(),
  BY_ITEM: new EstrategiaPorItems(),
};

/**
 * Calcula la parte de cada participante (RF-16) delegando a la estrategia correspondiente.
 */
export function computeSplit(input: CalcInput): SplitPart[] {
  const estrategia = ESTRATEGIAS_REPARTO[input.mode];
  if (!estrategia) {
    throw validation(`modo de reparto no soportado: ${String(input.mode)}`);
  }
  return estrategia.calcular(input);
}

function format(cents: number): string {
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(cents);
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
}
