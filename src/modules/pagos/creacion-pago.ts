import { sha256 } from '../../common/util';

/**
 * Semana 12 · Introduce Parameter Object
 * Agrupa lo que `createPayment` necesita para persistir un pago, en lugar de 7+ variables sueltas.
 * Se construye DENTRO de `createPayment`: la firma pública (consumida por el controlador) no cambia.
 */
export interface ContextoCreacionPago {
  debtId: string;
  userId: string;
  amountCents: number;
  /** Método ya validado y normalizado (EFECTIVO, YAPE, ...). */
  metodo: string;
  referencia: string | null;
  /** Evidencia ya guardada en disco (se borra si el pago no se persiste). */
  imagen: { path: string; hash: string } | null;
  claveIdempotencia: string;
}

/** Referencia opcional: `null` si viene vacía o solo con espacios. */
export function normalizarReferencia(referencia: unknown): string | null {
  if (referencia === undefined || referencia === null) return null;
  const texto = String(referencia).trim();
  return texto === '' ? null : texto;
}

/**
 * Usa la cabecera `Idempotency-Key` si viene (máx. 120 caracteres); si no, deriva una clave
 * determinista del contenido del pago para que reintentos idénticos no dupliquen la reserva.
 */
export function generarClaveIdempotencia(
  c: Omit<ContextoCreacionPago, 'claveIdempotencia'>,
  cabecera?: string,
): string {
  return (
    (cabecera && cabecera.trim().slice(0, 120)) ||
    sha256(
      `${c.debtId}|${c.userId}|${c.amountCents}|${c.metodo}|${c.referencia ?? ''}|${c.imagen?.hash ?? ''}`,
    ).slice(0, 120)
  );
}
