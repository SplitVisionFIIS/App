import { parseRecetaTexto } from '../src/modules/ocr/recibo.parser';

/**
 * Semana 12 · Pruebas de Caracterización (Characterization Tests)
 * Congelan el comportamiento actual del parser OCR antes de cualquier refactorización.
 */
describe('Semana 12 · Pruebas de Caracterización del Parser OCR', () => {
  test('Congela la salida exacta de una boleta peruana típica con IGV', () => {
    // Arrange (Preparar)
    const textoBoleta = [
      'POLLERIA EL SABOR',
      'RUC 20123456789',
      '1 Pollo a la Brasa 60.00',
      '2 Inka Kola 10.00',
      'IGV 12.60',
      'TOTAL S/ 82.60',
    ].join('\n');

    // Act (Actuar)
    const resultado = parseRecetaTexto(textoBoleta);

    // Assert (Verificar estado resultante)
    expect(resultado.total).toBe(82.6);
    expect(resultado.tax).toBe(12.6);
    expect(resultado.description).toBe('POLLERIA EL SABOR');
    expect(resultado.items).toHaveLength(2);
    expect(resultado.items[0]).toEqual({
      description: 'Pollo a la Brasa',
      quantity: 1,
      unit_price: 60,
    });
  });

  test('Congela el comportamiento cuando el texto no contiene un total legible', () => {
    // Arrange
    const textoIncompleto = 'RESTAURANTE DEMO\n1 Cafe 8.00';

    // Act & Assert
    expect(() => parseRecetaTexto(textoIncompleto)).toThrow(
      /no se pudo detectar el total/,
    );
  });
});
