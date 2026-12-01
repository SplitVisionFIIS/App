import { validatePaymentByRules, PAYMENT_RULES_TABLE } from '../src/modules/pagos/payment-rules';

describe('Semana 9 · Construcción Dirigida por Tablas (Table-Driven Design)', () => {
  test('Búsqueda directa en O(1) en PAYMENT_RULES_TABLE para todos los métodos soportados', () => {
    expect(PAYMENT_RULES_TABLE['EFECTIVO'].requiresEvidence).toBe(false);
    expect(PAYMENT_RULES_TABLE['YAPE'].requiresEvidence).toBe(true);
    expect(PAYMENT_RULES_TABLE['PLIN'].requiresEvidence).toBe(true);
    expect(PAYMENT_RULES_TABLE['TRANSFERENCIA'].requiresEvidence).toBe(true);
  });

  test('Efectivo no exige evidencia, pero Yape sí', () => {
    // Efectivo sin evidencia pasa
    const reglaEfectivo = validatePaymentByRules({
      metodo: 'EFECTIVO',
      montoCentavos: 5000,
      referencia: null,
      tieneEvidencia: false,
      metodoActivo: true,
    });
    expect(reglaEfectivo.method).toBe('EFECTIVO');

    // Yape sin evidencia arroja error de validación
    expect(() => {
      validatePaymentByRules({
        metodo: 'YAPE',
        montoCentavos: 5000,
        referencia: null,
        tieneEvidencia: false,
        metodoActivo: true,
      });
    }).toThrow(/evidencia: es obligatoria/);

    // Yape con evidencia pasa
    const reglaYape = validatePaymentByRules({
      metodo: 'YAPE',
      montoCentavos: 5000,
      referencia: 'ABC1234',
      tieneEvidencia: true,
      metodoActivo: true,
    });
    expect(reglaYape.method).toBe('YAPE');
  });

  test('Valida límites máximos definidos en la matriz de reglas', () => {
    // PLIN límite 1,500 soles (150,000 centavos)
    expect(() => {
      validatePaymentByRules({
        metodo: 'PLIN',
        montoCentavos: 200000,
        referencia: 'REF1',
        tieneEvidencia: true,
        metodoActivo: true,
      });
    }).toThrow(/excede el límite máximo/);
  });

  test('Kill switch desactiva un método en caliente sin recompilar', () => {
    // Si metodoActivo es false (kill switch disparado)
    expect(() => {
      validatePaymentByRules({
        metodo: 'PLIN',
        montoCentavos: 5000,
        referencia: 'REF1',
        tieneEvidencia: true,
        metodoActivo: false,
      });
    }).toThrow(/temporalmente deshabilitado/);
  });
});
