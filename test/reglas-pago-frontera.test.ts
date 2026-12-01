import { validatePaymentByRules } from '../src/modules/pagos/payment-rules';

/**
 * Semana 13 · Cobertura de Ramas y Pruebas de Mutación (Casos Límite)
 * Estas pruebas matan mutantes típicos como cambiar `>` por `>=` o `<=` por `<`.
 */
describe('Semana 13 · Casos Límite (Cobertura de Ramas y Mutación)', () => {
  test('Frontera exacta: permite el monto igual al límite máximo de YAPE (S/ 2,000.00)', () => {
    // Arrange: si un mutante cambia `montoCentavos > limite` por `>=`, esta prueba falla y lo mata
    const limiteExactoYape = 2000_00;

    // Act
    const regla = validatePaymentByRules({
      metodo: 'YAPE',
      montoCentavos: limiteExactoYape,
      tieneEvidencia: true,
    });

    // Assert
    expect(regla.method).toBe('YAPE');
  });

  test('Frontera exacta: rechaza 1 centavo por encima del límite de YAPE (S/ 2,000.01)', () => {
    // Arrange
    const unCentavoDeMas = 2000_01;

    // Act & Assert
    expect(() =>
      validatePaymentByRules({
        metodo: 'YAPE',
        montoCentavos: unCentavoDeMas,
        tieneEvidencia: true,
      }),
    ).toThrow(/excede el límite máximo/);
  });

  test('Frontera inferior: rechaza monto igual a 0 y montos negativos', () => {
    // Mata mutante que cambia `montoCentavos <= 0` por `montoCentavos < 0`
    expect(() =>
      validatePaymentByRules({ metodo: 'EFECTIVO', montoCentavos: 0 }),
    ).toThrow(/debe ser mayor a 0/);

    expect(() =>
      validatePaymentByRules({ metodo: 'EFECTIVO', montoCentavos: -100 }),
    ).toThrow(/debe ser mayor a 0/);
  });

  test('Rama de validación de método desconocido y referencia con caracteres inválidos', () => {
    expect(() =>
      validatePaymentByRules({ metodo: 'BITCOIN', montoCentavos: 1000 }),
    ).toThrow(/no válido/);

    expect(() =>
      validatePaymentByRules({
        metodo: 'YAPE',
        montoCentavos: 1000,
        referencia: 'REF CON ESPACIOS ###',
        tieneEvidencia: true,
      }),
    ).toThrow(/alfanuméricos/);
  });
});
