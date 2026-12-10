import type { RawOcrItem } from './recibo.parser';

/**
 * Semana 12 · Replace Conditional with Polymorphism
 *
 * Cada formato de línea de ítem es una estrategia. `intentar` devuelve el ítem o `null`
 * (nunca lanza): si una estrategia no logra armar el ítem, el recorrido continúa con la
 * siguiente, igual que el antiguo encadenado de `if` (comportamiento "fallthrough").
 *
 * El ORDEN de `crearEstrategiasLinea` es parte del contrato: pipe → cantidad inicial → sin cantidad.
 * - `ConPipe` y `ConCantidad` son en la práctica excluyentes ("2 | Cerveza 12.00" deja una
 *   descripción vacía en `ConCantidad`, que devuelve null), pero se conserva el orden original.
 * - `SinCantidad` DEBE ir al final: asume cantidad 1 y taparía a las otras ("2 Cerveza 12.00"
 *   perdería su cantidad). Verificado por mutación: moverla al inicio altera ~0.8 % de las boletas.
 */
export interface EstrategiaLineaItem {
  readonly nombre: string;
  intentar(linea: string): RawOcrItem | null;
}

/** Función que arma el ítem a partir de cantidad + texto (inyectada para evitar import circular). */
export type ArmarItem = (qty: number, cuerpo: string) => RawOcrItem | null;

const RE_CON_PIPE = /^(?:[^|\d]*[(\[])?(\d{1,3})[)\]]?\s*\|[ \t]*(.+)$/;
const RE_CON_CANTIDAD = /^(?:[(\[])?(\d{1,3})[)\]]?(?:\s*[xX*][ \t]*|\s+)(.+)$/;
/** Precio decimal (45.00) o símbolo de moneda: evita confundir números de calle con precios. */
export const RE_PRECIO = /(?:[sS$€£](?:\s*[/.][ \t]*|\s*)\d|\d+[.,]\d{2}(?!\d))/;

abstract class EstrategiaConCantidad implements EstrategiaLineaItem {
  abstract readonly nombre: string;
  protected abstract readonly patron: RegExp;
  constructor(private readonly armarItem: ArmarItem) {}

  intentar(linea: string): RawOcrItem | null {
    const m = linea.match(this.patron);
    if (!m) return null;
    return this.armarItem(Number(m[1]), m[2].trim());
  }
}

/** Formato tabular con pipe (columnas): "<=. (2) | Desc ... 18.00 36.00". */
export class EstrategiaLineaConPipe extends EstrategiaConCantidad {
  readonly nombre = 'con-pipe';
  protected readonly patron = RE_CON_PIPE;
}

/** Formato estándar: "2 Ceviche Mixto 45.00", "2x Cerveza 12.00", "(1) Cafe 8.00". */
export class EstrategiaLineaConCantidad extends EstrategiaConCantidad {
  readonly nombre = 'con-cantidad';
  protected readonly patron = RE_CON_CANTIDAD;
}

/** Sin cantidad explícita (asume 1). Exige precio decimal o moneda para no tomar números de calle. */
export class EstrategiaLineaSinCantidad implements EstrategiaLineaItem {
  readonly nombre = 'sin-cantidad';
  constructor(private readonly armarItem: ArmarItem) {}

  intentar(linea: string): RawOcrItem | null {
    return RE_PRECIO.test(linea) ? this.armarItem(1, linea) : null;
  }
}

/** Construye la cadena de estrategias en su orden de prioridad. */
export function crearEstrategiasLinea(armarItem: ArmarItem): readonly EstrategiaLineaItem[] {
  return [
    new EstrategiaLineaConPipe(armarItem),
    new EstrategiaLineaConCantidad(armarItem),
    new EstrategiaLineaSinCantidad(armarItem),
  ];
}
