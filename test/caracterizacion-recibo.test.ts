import { parseRecetaTexto, parseMonto } from '../src/modules/ocr/recibo.parser';

/**
 * Semana 12 · Pruebas de Caracterización (ampliadas)
 * Los valores esperados fueron CAPTURADOS ejecutando el parser ANTES del refactor
 * (scripts/generar-caracterizacion.ts del sandbox). Congelan el comportamiento actual,
 * incluidos sus defectos conocidos (ver docs/DEUDA-TECNICA-S12.md §6).
 */
const boleta = (...lineas: string[]) => lineas.join('\n');

describe('Semana 12 · Caracterización del parser OCR (boletas completas)', () => {
  test("igv_no_cuadra · IGV aparte: 60 + 2x10 = 80 ≠ 82.60 − 12.60 = 70 → cae en bestEffort (deuda conocida)", () => {
    // Salida capturada del código original
    expect(parseRecetaTexto(boleta("POLLERIA EL SABOR", "RUC 20123456789", "1 Pollo a la Brasa 60.00", "2 Inka Kola 10.00", "IGV 12.60", "TOTAL S/ 82.60"))).toEqual({
          "total": 82.6,
          "tax": 12.6,
          "tip": 0,
          "discount": 0,
          "description": "POLLERIA EL SABOR",
          "items": [
                {
                      "description": "Pollo a la Brasa",
                      "quantity": 1,
                      "unit_price": 60
                },
                {
                      "description": "Inka Kola",
                      "quantity": 2,
                      "unit_price": 10
                }
          ],
          "bestEffort": true
    });
  });

  test("cuadra_simple · Caso feliz: los ítems suman exactamente el total", () => {
    // Salida capturada del código original
    expect(parseRecetaTexto(boleta("RESTAURANTE DEMO", "1 Pollo a la Brasa 60.00", "2 Inka Kola 10.00", "TOTAL S/ 80.00"))).toEqual({
          "total": 80,
          "tax": 0,
          "tip": 0,
          "discount": 0,
          "description": "RESTAURANTE DEMO",
          "items": [
                {
                      "description": "Pollo a la Brasa",
                      "quantity": 1,
                      "unit_price": 60
                },
                {
                      "description": "Inka Kola",
                      "quantity": 2,
                      "unit_price": 10
                }
          ]
    });
  });

  test("pipes · Formato tabular con pipes: \"(2) | desc P.UNIT IMPORTE\" y cabecera de tabla ignorada", () => {
    // Salida capturada del código original
    expect(parseRecetaTexto(boleta("CEVICHERIA MAR", "| CANT | DESCRIPCION | P.UNIT | IMPORTE |", "(2) | Ceviche Mixto 18.00 36.00", "1 | Chicha Morada 8.00", "TOTAL S/ 44.00"))).toEqual({
          "total": 44,
          "tax": 0,
          "tip": 0,
          "discount": 0,
          "description": "CEVICHERIA MAR",
          "items": [
                {
                      "description": "Ceviche Mixto",
                      "quantity": 2,
                      "unit_price": 18
                },
                {
                      "description": "Chicha Morada",
                      "quantity": 1,
                      "unit_price": 8
                }
          ]
    });
  });

  test("pipes_corchete · Pipe con cantidad entre corchetes", () => {
    // Salida capturada del código original
    expect(parseRecetaTexto(boleta("CEVICHERIA MAR", "[2] | Ceviche Mixto 18.00 36.00", "TOTAL 36.00"))).toEqual({
          "total": 36,
          "tax": 0,
          "tip": 0,
          "discount": 0,
          "description": "CEVICHERIA MAR",
          "items": [
                {
                      "description": "Ceviche Mixto",
                      "quantity": 2,
                      "unit_price": 18
                }
          ]
    });
  });

  test("x_cantidad · Cantidad con \"x\" pegada y separada", () => {
    // Salida capturada del código original
    expect(parseRecetaTexto(boleta("BAR LIMA", "2x Cerveza 12.00", "3 x Pisco Sour 15.00", "TOTAL 69.00"))).toEqual({
          "total": 69,
          "tax": 0,
          "tip": 0,
          "discount": 0,
          "description": "BAR LIMA",
          "items": [
                {
                      "description": "Cerveza",
                      "quantity": 2,
                      "unit_price": 12
                },
                {
                      "description": "Pisco Sour",
                      "quantity": 3,
                      "unit_price": 15
                }
          ]
    });
  });

  test("parentesis · Cantidad entre paréntesis", () => {
    // Salida capturada del código original
    expect(parseRecetaTexto(boleta("CAFE CENTRAL", "(1) Cafe 8.00", "(2) Torta 9.50", "TOTAL 27.00"))).toEqual({
          "total": 27,
          "tax": 0,
          "tip": 0,
          "discount": 0,
          "description": "CAFE CENTRAL",
          "items": [
                {
                      "description": "Cafe",
                      "quantity": 1,
                      "unit_price": 8
                },
                {
                      "description": "Torta",
                      "quantity": 2,
                      "unit_price": 9.5
                }
          ]
    });
  });

  test("sin_cantidad · Sin cantidad explícita: asume cantidad 1", () => {
    // Salida capturada del código original
    expect(parseRecetaTexto(boleta("CAFETERIA UNO", "Cafe Americano 8.00", "Sandwich Mixto 12.50", "TOTAL 20.50"))).toEqual({
          "total": 20.5,
          "tax": 0,
          "tip": 0,
          "discount": 0,
          "description": "CAFETERIA UNO",
          "items": [
                {
                      "description": "Cafe Americano",
                      "quantity": 1,
                      "unit_price": 8
                },
                {
                      "description": "Sandwich Mixto",
                      "quantity": 1,
                      "unit_price": 12.5
                }
          ]
    });
  });

  test("moneda · Sin cantidad, precio con símbolo S/", () => {
    // Salida capturada del código original
    expect(parseRecetaTexto(boleta("TIENDA", "Agua S/ 3.50", "Galleta S/ 2.50", "TOTAL S/ 6.00"))).toEqual({
          "total": 6,
          "tax": 0,
          "tip": 0,
          "discount": 0,
          "description": "TIENDA",
          "items": [
                {
                      "description": "Agua",
                      "quantity": 1,
                      "unit_price": 3.5
                },
                {
                      "description": "Galleta",
                      "quantity": 1,
                      "unit_price": 2.5
                }
          ]
    });
  });

  test("multilinea_continua · Descripción que continúa en la fila siguiente (precio en la 1ra fila)", () => {
    // Salida capturada del código original
    expect(parseRecetaTexto(boleta("POLLERIA", "1 Pollo a la brasa 65.00", "fritas y ensalada", "TOTAL 65.00"))).toEqual({
          "total": 65,
          "tax": 0,
          "tip": 0,
          "discount": 0,
          "description": "POLLERIA",
          "items": [
                {
                      "description": "Pollo a la brasa fritas y ensalada",
                      "quantity": 1,
                      "unit_price": 65
                }
          ]
    });
  });

  test("multilinea_inicio_nuevo · Una línea que parece ítem nuevo (\"2 fritas\") sin precio NO se absorbe como continuación", () => {
    // Salida capturada del código original
    expect(parseRecetaTexto(boleta("LOCAL", "1 Pollo a la brasa 65.00", "2 fritas", "TOTAL 65.00"))).toEqual({
          "total": 65,
          "tax": 0,
          "tip": 0,
          "discount": 0,
          "description": "LOCAL",
          "items": [
                {
                      "description": "Pollo a la brasa",
                      "quantity": 1,
                      "unit_price": 65
                }
          ]
    });
  });

  test("multilinea_cont_corta · Continuación de menos de 2 letras se ignora", () => {
    // Salida capturada del código original
    expect(parseRecetaTexto(boleta("LOCAL", "1 Pollo a la brasa 65.00", "a", "TOTAL 65.00"))).toEqual({
          "total": 65,
          "tax": 0,
          "tip": 0,
          "discount": 0,
          "description": "LOCAL",
          "items": [
                {
                      "description": "Pollo a la brasa",
                      "quantity": 1,
                      "unit_price": 65
                }
          ]
    });
  });

  test("multilinea_titulo · DEFECTO CONOCIDO: el nombre del local se pega al ítem y el precio queda en 1 (con qty=1 toma el primer número)", () => {
    // Salida capturada del código original
    expect(parseRecetaTexto(boleta("PIZZERIA", "Pizza Familiar", "Pepperoni Extra", "1 45.00", "TOTAL 45.00"))).toEqual({
          "total": 45,
          "tax": 0,
          "tip": 0,
          "discount": 0,
          "description": "PIZZERIA",
          "items": [
                {
                      "description": "PIZZERIA Pizza Familiar Pepperoni Extra",
                      "quantity": 1,
                      "unit_price": 1
                }
          ],
          "bestEffort": true
    });
  });

  test("multilinea_titulo_precio · DEFECTO CONOCIDO: el título previo se descarta porque la línea con precio ya es un ítem válido por sí sola", () => {
    // Salida capturada del código original
    expect(parseRecetaTexto(boleta("RESTO", "Lomo saltado", "con arroz 28.00", "TOTAL 28.00"))).toEqual({
          "total": 28,
          "tax": 0,
          "tip": 0,
          "discount": 0,
          "description": "RESTO",
          "items": [
                {
                      "description": "con arroz",
                      "quantity": 1,
                      "unit_price": 28
                }
          ]
    });
  });

  test("propina_desc · Propina y descuento ajustan el objetivo de cuadre", () => {
    // Salida capturada del código original
    expect(parseRecetaTexto(boleta("RESTO BAR", "2 Cerveza 10.00", "1 Causa 15.00", "SERVICIO 3.50", "DESCUENTO 2.00", "TOTAL 36.50"))).toEqual({
          "total": 36.5,
          "tax": 0,
          "tip": 3.5,
          "discount": 2,
          "description": "RESTO BAR",
          "items": [
                {
                      "description": "Cerveza",
                      "quantity": 2,
                      "unit_price": 10
                },
                {
                      "description": "Causa",
                      "quantity": 1,
                      "unit_price": 15
                }
          ]
    });
  });

  test("decimal_perdido · reconciliar: 1950 leído por 19.50", () => {
    // Salida capturada del código original
    expect(parseRecetaTexto(boleta("LOCAL", "1 Menu Ejecutivo 1950", "1 Gaseosa 3.00", "TOTAL 22.50"))).toEqual({
          "total": 22.5,
          "tax": 0,
          "tip": 0,
          "discount": 0,
          "description": "LOCAL",
          "items": [
                {
                      "description": "Menu Ejecutivo",
                      "quantity": 1,
                      "unit_price": 19.5
                },
                {
                      "description": "Gaseosa",
                      "quantity": 1,
                      "unit_price": 3
                }
          ]
    });
  });

  test("item_espurio · reconciliar: descarta un ítem espurio para cuadrar", () => {
    // Salida capturada del código original
    expect(parseRecetaTexto(boleta("LOCAL", "1 Menu 20.00", "1 Cuenta 5.00", "TOTAL 20.00"))).toEqual({
          "total": 20,
          "tax": 0,
          "tip": 0,
          "discount": 0,
          "description": "LOCAL",
          "items": [
                {
                      "description": "Menu",
                      "quantity": 1,
                      "unit_price": 20
                }
          ]
    });
  });

  test("guion_ocr · Artefacto OCR 6-50 → 6.50", () => {
    // Salida capturada del código original
    expect(parseRecetaTexto(boleta("LOCAL", "1 Cafe 6-50", "TOTAL 6-50"))).toEqual({
          "total": 6.5,
          "tax": 0,
          "tip": 0,
          "discount": 0,
          "description": "LOCAL",
          "items": [
                {
                      "description": "Cafe",
                      "quantity": 1,
                      "unit_price": 6.5
                }
          ]
    });
  });

  test("coma_decimal · Formato 1.234,56", () => {
    // Salida capturada del código original
    expect(parseRecetaTexto(boleta("LOCAL", "1 Plato 1.234,56", "TOTAL 1.234,56"))).toEqual({
          "total": 1234.56,
          "tax": 0,
          "tip": 0,
          "discount": 0,
          "description": "LOCAL",
          "items": [
                {
                      "description": "Plato",
                      "quantity": 1,
                      "unit_price": 1234.56
                }
          ]
    });
  });

  test("metadatos · RUC, dirección, mesa y fecha no son ítems", () => {
    // Salida capturada del código original
    expect(parseRecetaTexto(boleta("LOCAL SAC", "AV. LOS OLIVOS 123", "MESA 4", "FECHA 10/12/2026 14:30", "1 Pollo 30.00", "TOTAL 30.00"))).toEqual({
          "total": 30,
          "tax": 0,
          "tip": 0,
          "discount": 0,
          "description": "LOCAL SAC",
          "items": [
                {
                      "description": "Pollo",
                      "quantity": 1,
                      "unit_price": 30
                }
          ]
    });
  });

  test("subtotal · SUBTOTAL corta la zona de detalle y no se toma como total", () => {
    // Salida capturada del código original
    expect(parseRecetaTexto(boleta("LOCAL", "1 Pollo 30.00", "SUBTOTAL 30.00", "IGV 5.40", "TOTAL 35.40"))).toEqual({
          "total": 35.4,
          "tax": 5.4,
          "tip": 0,
          "discount": 0,
          "description": "LOCAL",
          "items": [
                {
                      "description": "Pollo",
                      "quantity": 1,
                      "unit_price": 30
                }
          ]
    });
  });

  test("sin_items · Total sin ítems detectables", () => {
    // Salida capturada del código original
    expect(parseRecetaTexto(boleta("LOCAL", "TOTAL 10.00"))).toEqual({
          "total": 10,
          "tax": 0,
          "tip": 0,
          "discount": 0,
          "description": "LOCAL",
          "items": []
    });
  });

  test("sin_total · lanza error", () => {
    expect(() => parseRecetaTexto(boleta("LOCAL", "1 Cafe 8.00"))).toThrow("no se pudo detectar el total en el comprobante");
  });

  test("vacio · lanza error", () => {
    expect(() => parseRecetaTexto(boleta(""))).toThrow("el OCR no devolvió texto legible del comprobante");
  });

  test("total_cero · lanza error", () => {
    expect(() => parseRecetaTexto(boleta("LOCAL", "TOTAL 0.00"))).toThrow("no se pudo detectar el total en el comprobante");
  });

});

describe('Semana 12 · Caracterización de parseMonto', () => {
  test.each([
    ["S/ 57.50", 57.5],
    ["1.234,56", 1234.56],
    ["1,234.56", 1234.56],
    ["57,50", 57.5],
    ["1,234", 1234],
    ["1.234.567", 1234567],
    ["12.5.3", 1253],
    ["abc", null],
    ["", null],
    ["0,5", 0.5],
    ["100.000,00", 100000],
  ])('parseMonto(%j) = %j', (entrada, esperado) => {
    expect(parseMonto(entrada)).toBe(esperado);
  });
});

describe('Semana 12 · Orden de prioridad de las estrategias de línea', () => {
  test('línea con pipe se interpreta como columnas (cantidad | descripción precio)', () => {
    const r = parseRecetaTexto(boleta('LOCAL', '2 | Cerveza 12.00', 'TOTAL 12.00'));
    expect(r.items).toEqual([{"description":"Cerveza","quantity":2,"unit_price":12}]);
  });
  test('sin-cantidad va al final: "2 Cerveza 12.00" conserva cantidad 2 (no cae en cantidad = 1)', () => {
    const r = parseRecetaTexto(boleta('LOCAL', '2 Cerveza 12.00', 'TOTAL 24.00'));
    expect(r.items).toEqual([{"description":"Cerveza","quantity":2,"unit_price":12}]);
  });
  test('si la estrategia pipe no logra armar el ítem, se prueba la siguiente (fallthrough)', () => {
    const r = parseRecetaTexto(boleta('LOCAL', '2 | 12.00', 'TOTAL 12.00'));
    expect(r.items).toEqual([{"description":"LOCAL","quantity":1,"unit_price":2}]);
  });
});
