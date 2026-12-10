import { validation } from '../../common/errors';
import { crearEstrategiasLinea, RE_PRECIO } from './estrategias-linea';

/** Ítem crudo tal como lo espera `validateOcrPayload` (montos en soles). */
export interface RawOcrItem {
  description: string;
  quantity: number;
  unit_price: number;
}

/** Respuesta cruda que luego pasa por `validateOcrPayload` (RNF-10). */
export interface RawOcrPayload {
  total: number;
  tax: number;
  tip: number;
  discount: number;
  description: string | null;
  items: RawOcrItem[];
  /** `true` cuando los ítems no cuadran exactamente y se conservan como mejor esfuerzo. */
  bestEffort?: boolean;
}

const MONEY = /(\d[\d.,]*\d|\d)/g;

/** Normaliza una cadena con solo dígitos, comas y puntos al formato decimal de JS. */
function normalizarSeparadores(s: string): string {
  const hasComma = s.includes(',');
  const hasDot = s.includes('.');
  if (hasComma && hasDot) {
    // El separador decimal es el que aparece al final.
    return s.lastIndexOf(',') > s.lastIndexOf('.') ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  }
  if (hasComma) {
    const parts = s.split(',');
    return parts.length === 2 && parts[1].length <= 2 ? s.replace(',', '.') : s.replace(/,/g, '');
  }
  if (hasDot && s.split('.').length > 2) return s.split('.').join('');
  return s;
}

/** Convierte un texto monetario (S/ 57.50, 1.234,56, 57,50) a número. */
export function parseMonto(raw: string): number | null {
  const s = String(raw).replace(/[^\d.,]/g, '').trim();
  if (!s) return null;
  const n = Number(normalizarSeparadores(s));
  return Number.isFinite(n) ? n : null;
}

function numeros(linea: string): number[] {
  const out: number[] = [];
  for (const m of linea.matchAll(MONEY)) {
    const v = parseMonto(m[0]);
    if (v !== null) out.push(v);
  }
  return out;
}

/** Normaliza artefactos típicos del OCR (p. ej. `6-50` por `6.50`). */
function normalizar(text: string): string {
  return text.replace(/(\d)\s*[-–—]\s*(\d{2})(?!\d)/g, '$1.$2');
}

const ES_TOTAL = /(\bTOTAL\b|A\s*PAGAR|IMPORTE\s*(TOTAL|A\s*PAGAR|FINAL)?|MONTO\s*TOTAL|VENTA\s*TOTAL|TOTAL\s*VENTA|IMPORTE\s*TOTAL|CONSUMO)/i;
const ES_SUBTOTAL = /\bSUB\s*-?\s*TOTAL\b/i;
const ES_TAX = /(\bI\.?G\.?V\.?\b|\bI\.?V\.?A\.?\b|IMPUESTO)/i;
const ES_TIP = /(\bSERVICIO\b|\bPROPINA\b|\bTIP\b)/i;
const ES_DESCUENTO = /\bDESCUENTO\b/i;
const CONTIENE_METADATO =
  /(?:\b(RUC|DNI|TEL[EÉ]FONO|TELFS?|HORA|EMISI[OÓ]N|FEC\b|CAJA|CAJERO|SERIE|BOLETA|FACTURA|DOCUMENTO|CIUDAD|DIRECCI[OÓ]N|DOMICILIO|CALLE|AVENIDA|AVDA|JIR[OÓ]N|PASAJE|MESA|MOZO|MESERO|ATENDI[DO]?|CLIENTE|NOMBRE|PEDIDO|ORDEN|TICKET|SUB-?TOTAL|OP\.?\s*GRAV|OP\.?\s*INAF|OP\.?\s*EXON|IGV|IVA|ICBPER?|PAGO|PAGADO|VISA|MASTERCARD|EFECTIVO|VUELTO|GRACIAS|SON\s*:)\b|\bDOM\.?\s*[HF]ISCAL|\bLOCAL\s*:|\bAV[D.]?,?\s+[A-Z]|\bJR[.]?,?\s+[A-Z]|\bMZ[.]?\s*[A-Z0-9]|\bLOTE\s*\d|\bREF(?:ERENCIA)?[.]?\s*:|\bSR[.]?\(?A\)?|\bMESA\s*:?\s*\d|\bFORMA\s+DE\s+PAGO|\bPAGO\s+CON)/i;

const ES_RUIDO = CONTIENE_METADATO;

const ES_FECHA_O_HORA = /(?:\b\d{1,2}[/-]\d{1,2}[/-]\d{2,4}\b|\b\d{1,2}:\d{2}(?::\d{2})?\b)/;

function esCabeceraTabla(linea: string): boolean {
  const palabras = linea.match(/\b(PRODUCTO|DESCRIPCI[OÓ]N|CANT|CANTIDAD|P\.?\s*UNIT|PRECIO|IMPORTE|TOTAL)\b/gi) || [];
  return palabras.length >= 2;
}

function limpiarDescripcion(raw: string): string {
  return raw
    .replace(/[^\p{L}\p{N} .,%°/-]/gu, ' ')
    .replace(/\s{2,}/g, ' ')
    .replace(/^[\s.,\-=|]+|[\s.,\-=|]+$/g, '')
    .trim()
    .slice(0, 200);
}

/** Quita del texto únicamente la columna de precios y símbolos al final. */
function textoDescripcion(descRaw: string): string {
  let s = descRaw;
  if (s.includes('|')) {
    s = s.replace(/\s*[|].*$/u, '');
  }
  // Quita importes y monedas al final de la línea sin comerse la 's' final de palabras (como "Papas")
  return s
    .replace(/(?:(?:S\s*\/\.?|S\/|\$|PEN|USD)\s*)?(?:\d[\d.,]*\d|\d)(?:\s+(?:(?:S\s*\/\.?|S\/|\$|PEN|USD)\s*)?(?:\d[\d.,]*\d|\d))*\s*$/u, ' ')
    .trim();
}

function sumaCents(items: RawOcrItem[]): number {
  return Math.round(items.reduce((acc, i) => acc + i.quantity * i.unit_price * 100, 0));
}

/**
 * Intenta cuadrar los ítems con el total corrigiendo errores típicos del OCR:
 * un importe con el punto decimal perdido (`19.50` leído `1950`) o un ítem
 * espurio. Devuelve los ítems corregidos solo si el cuadre es exacto y único.
 */
export function reconciliar(items: RawOcrItem[], objetivoCents: number): RawOcrItem[] | null {
  const base = sumaCents(items);

  const porDecimal: { items: RawOcrItem[] }[] = [];
  for (let i = 0; i < items.length; i++) {
    for (const factor of [0.01, 100]) {
      const unit = items[i].unit_price * factor;
      if (!(unit > 0)) continue;
      const delta = Math.round(unit * 100) * items[i].quantity - Math.round(items[i].unit_price * 100) * items[i].quantity;
      if (base + delta !== objetivoCents) continue;
      const corregidos = items.map((it, j) => (j === i ? { ...it, unit_price: unit } : it));
      porDecimal.push({ items: corregidos });
    }
  }
  if (porDecimal.length === 1) return porDecimal[0].items;

  for (let i = 0; i < items.length; i++) {
    if (base - Math.round(items[i].quantity * items[i].unit_price * 100) === objetivoCents) {
      return items.filter((_, j) => j !== i);
    }
  }
  return null;
}

function tienePrecio(linea: string): boolean {
  return RE_PRECIO.test(linea);
}

function esInicioDeNuevoItem(linea: string): boolean {
  return /^(?:[(\[])?\d{1,3}[)\]]?\s*(?:[xX*|]\s*|\s+)[a-zA-Z\p{L}]/u.test(linea.trim());
}

/** Fin de la zona de detalle: línea con monto que es TOTAL o SUBTOTAL. */
function esLineaDeCorte(linea: string): boolean {
  return numeros(linea).length > 0 && (ES_TOTAL.test(linea) || ES_SUBTOTAL.test(linea));
}

/** Línea de impuestos, propina o descuento: no es un ítem. */
function esLineaDeExtras(linea: string): boolean {
  return ES_TAX.test(linea) || ES_TIP.test(linea) || ES_DESCUENTO.test(linea);
}

/** Línea administrativa (RUC, fecha, cabecera de tabla...): además corta un título pendiente. */
function esLineaAdministrativa(linea: string): boolean {
  return CONTIENE_METADATO.test(linea) || ES_FECHA_O_HORA.test(linea) || esCabeceraTabla(linea);
}

/**
 * Caso 1 de ítems multilínea: la fila es continuación de la descripción del ítem anterior
 * (el precio apareció en la primera fila, ej. "1 Pollo a la brasa 65.00" seguido de "fritas y ensalada").
 * Muta la descripción del último ítem y devuelve `true` si la línea fue absorbida.
 */
function aplicarContinuacionMultilinea(linea: string, items: RawOcrItem[]): boolean {
  if (items.length === 0 || esInicioDeNuevoItem(linea)) return false;
  const descCont = limpiarDescripcion(linea);
  if (descCont.length < 2) return false;
  const ultimo = items[items.length - 1];
  ultimo.description = limpiarDescripcion(`${ultimo.description} ${descCont}`);
  return true;
}

/**
 * Procesa una línea de detalle y devuelve el nuevo `pendingPrefix` (título que continúa
 * en la siguiente línea con el precio).
 */
function procesarLineaDetalle(linea: string, items: RawOcrItem[], pendingPrefix: string): string {
  // Si la línea es por sí sola un ítem válido, un pendingPrefix anterior era un
  // encabezado/nombre de local y se descarta.
  const itemSolo = parsearLineaItem(linea);
  if (itemSolo) {
    items.push(itemSolo);
    return '';
  }

  const conPrefijo = pendingPrefix ? `${pendingPrefix} ${linea}` : linea;
  const item = parsearLineaItem(conPrefijo);
  if (item) {
    items.push(item);
    return '';
  }

  if (tienePrecio(linea)) return pendingPrefix;
  if (aplicarContinuacionMultilinea(linea, items)) return pendingPrefix;
  // Caso 2: es el título que continúa en la siguiente línea con el precio.
  return conPrefijo;
}

/** Cuadra los ítems con el total (exacto, o corrigiendo errores típicos del OCR). */
function cuadrarConTotal(
  items: RawOcrItem[],
  total: number,
  extras: number,
): { items: RawOcrItem[]; reconciled: boolean } {
  if (items.length === 0) return { items: [], reconciled: true };
  const objetivoCents = Math.round((total - extras) * 100);
  if (sumaCents(items) === objetivoCents) return { items, reconciled: true };
  const arreglados = reconciliar(items, objetivoCents);
  if (arreglados) return { items: arreglados, reconciled: true };
  return { items, reconciled: false };
}

/**
 * Extrae ítems de las líneas de detalle con soporte para descripciones
 * partidas en múltiples líneas y filtrado riguroso de metadatos administrativos.
 */
function extraerItems(
  lineas: string[],
  total: number,
  extras: number,
): { items: RawOcrItem[]; reconciled: boolean } {
  const items: RawOcrItem[] = [];
  let pendingPrefix = '';

  for (const linea of lineas) {
    if (esLineaDeCorte(linea)) break;
    if (esLineaDeExtras(linea)) continue;
    if (esLineaAdministrativa(linea)) {
      pendingPrefix = '';
      continue;
    }
    pendingPrefix = procesarLineaDetalle(linea, items, pendingPrefix);
  }

  return cuadrarConTotal(items, total, extras);
}

/**
 * Estrategias de formato de línea, en orden de prioridad (pipe → cantidad → sin cantidad).
 * Se crean tras declarar `armarItem` (function declaration, hoisted).
 */
const ESTRATEGIAS_LINEA = crearEstrategiasLinea((qty, cuerpo) => armarItem(qty, cuerpo));

function parsearLineaItem(linea: string): RawOcrItem | null {
  const l = linea.trim();
  if (!l || esLineaAdministrativa(l)) return null;
  for (const estrategia of ESTRATEGIAS_LINEA) {
    const item = estrategia.intentar(l);
    if (item) return item;
  }
  return null;
}

/** Deduce el precio unitario a partir de la cantidad y los dos últimos montos de la línea. */
function precioUnitario(qty: number, ns: number[]): number {
  const b = ns[ns.length - 1];
  if (ns.length < 2) return b;
  const a = ns[ns.length - 2];
  if (Math.abs(a * qty - b) <= 0.011) return a;
  if (Math.abs(b * qty - a) <= 0.011) return b;
  return qty === 1 ? a : b / qty;
}

/** Arma un ítem calculando precio unitario y extrayendo descripción limpia. */
function armarItem(qty: number, descRaw: string): RawOcrItem | null {
  if (!Number.isInteger(qty) || qty < 1 || qty > 999) return null;
  const ns = numeros(descRaw);
  if (ns.length < 1) return null;
  const unit = precioUnitario(qty, ns);
  if (!(unit > 0) || unit > 10_000) return null;
  const desc = limpiarDescripcion(textoDescripcion(descRaw));
  if (desc.replace(/[^\p{L}]/gu, '').length < 2) return null;
  return { description: desc, quantity: qty, unit_price: unit };
}

function ultimoMontoDe(linea: string): number | null {
  const ns = numeros(linea);
  return ns.length > 0 ? ns[ns.length - 1] : null;
}

type CampoMonto = 'total' | 'tax' | 'tip' | 'discount';

/**
 * Tabla de reglas (orden = prioridad): qué regex identifica cada monto de cabecera y qué
 * valores acepta. Reemplaza la cascada de `if` de `parseRecetaTexto`.
 */
const REGLAS_MONTO: { regex: RegExp; campo: CampoMonto; valido: (v: number) => boolean }[] = [
  { regex: ES_TOTAL, campo: 'total', valido: (v) => v > 0 },
  { regex: ES_TAX, campo: 'tax', valido: (v) => v >= 0 },
  { regex: ES_TIP, campo: 'tip', valido: (v) => v >= 0 },
  { regex: ES_DESCUENTO, campo: 'discount', valido: (v) => v >= 0 },
];

/** Recorre las líneas y detecta total, impuesto, propina y descuento (gana la última aparición). */
function extraerMontosCabecera(lineas: string[]): Record<CampoMonto, number | null> {
  const montos: Record<CampoMonto, number | null> = { total: null, tax: null, tip: null, discount: null };
  for (const linea of lineas) {
    if (ES_SUBTOTAL.test(linea)) continue;
    const regla = REGLAS_MONTO.find((r) => r.regex.test(linea));
    if (!regla) continue;
    const v = ultimoMontoDe(linea);
    if (v !== null && regla.valido(v)) montos[regla.campo] = v;
  }
  return montos;
}

/** Nombre del local: primera línea con letras, sin dígitos ni metadatos. */
function extraerDescripcion(lineas: string[]): string | null {
  return (
    lineas
      .find((l) => /[A-Za-zÁÉÍÓÚÑ]{3}/.test(l) && !ES_RUIDO.test(l) && !/\d/.test(l))
      ?.replace(/[^\p{L}\p{N} .,&°-]/gu, ' ')
      .replace(/\s{2,}/g, ' ')
      .replace(/^[\s.,\-=|]+|[\s.,\-=|]+$/g, '')
      .trim()
      .slice(0, 200) || null
  );
}

/**
 * Heurística ES/PE: convierte el texto plano del OCR en un payload estructurado.
 * Lanza `validation` si no logra detectar un total positivo.
 */
export function parseRecetaTexto(text: string): RawOcrPayload {
  const lineas = normalizar(String(text))
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lineas.length === 0) {
    throw validation('el OCR no devolvió texto legible del comprobante');
  }

  const montos = extraerMontosCabecera(lineas);
  if (montos.total === null) {
    throw validation('no se pudo detectar el total en el comprobante');
  }
  const total = montos.total;
  const tax = montos.tax ?? 0;
  const tip = montos.tip ?? 0;
  const discount = montos.discount ?? 0;

  const extrasCents = Math.round((tax + tip - discount) * 100);
  const { items, reconciled } = extraerItems(lineas, total, extrasCents / 100);
  return {
    total,
    tax,
    tip,
    discount,
    description: extraerDescripcion(lineas),
    items,
    ...(items.length > 0 && !reconciled ? { bestEffort: true } : {}),
  };
}
