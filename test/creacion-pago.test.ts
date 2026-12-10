import { generarClaveIdempotencia, normalizarReferencia } from '../src/modules/pagos/creacion-pago';

/** Semana 12 · Funciones puras extraídas de createPayment. */
describe('normalizarReferencia', () => {
  test.each([
    [undefined, null],
    [null, null],
    ['', null],
    ['   ', null],
    ['ABC123', 'ABC123'],
    ['  ABC123  ', 'ABC123'],
    [12345, '12345'],
  ])('normalizarReferencia(%j) = %j', (entrada, esperado) => {
    expect(normalizarReferencia(entrada)).toBe(esperado);
  });
});

describe('generarClaveIdempotencia', () => {
  const base = {
    debtId: 'd1',
    userId: 'u1',
    amountCents: 1000,
    metodo: 'YAPE',
    referencia: 'ABC' as string | null,
    imagen: { path: 'p', hash: 'h1' } as { path: string; hash: string } | null,
  };

  test('usa la cabecera Idempotency-Key recortada a 120 caracteres', () => {
    expect(generarClaveIdempotencia(base, '  mi-clave  ')).toBe('mi-clave');
    expect(generarClaveIdempotencia(base, 'x'.repeat(200))).toHaveLength(120);
  });

  test('cabecera vacía o en blanco → clave derivada del contenido (sha256, 64 hex)', () => {
    const derivada = generarClaveIdempotencia(base);
    expect(derivada).toMatch(/^[0-9a-f]{64}$/);
    expect(generarClaveIdempotencia(base, '')).toBe(derivada);
    expect(generarClaveIdempotencia(base, '   ')).toBe(derivada);
  });

  test('la clave derivada es determinista y cambia si cambia cualquier campo', () => {
    const k = generarClaveIdempotencia(base);
    expect(generarClaveIdempotencia({ ...base })).toBe(k);
    expect(generarClaveIdempotencia({ ...base, amountCents: 1001 })).not.toBe(k);
    expect(generarClaveIdempotencia({ ...base, referencia: null })).not.toBe(k);
    expect(generarClaveIdempotencia({ ...base, imagen: null })).not.toBe(k);
    expect(generarClaveIdempotencia({ ...base, metodo: 'PLIN' })).not.toBe(k);
  });
});
