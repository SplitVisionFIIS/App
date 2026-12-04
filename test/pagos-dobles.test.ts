import { createHash } from 'crypto';
import { PagosService } from '../src/modules/pagos/pagos.service';

/**
 * Semana 13 · Pirámide de Pruebas, Criterios FIRST, Patrón AAA
 * y los 5 Dobles de Prueba (Dummy, Stub, Spy, Mock, Fake) sin tocar PostgreSQL.
 */

// 1. DUMMY: Pieza inerte que rellena el constructor; solo reenvía la función.
const TelemetriaDummy = {
  traceSpan: (_nombre: string, _atributos: unknown, fn: () => unknown) => fn(),
};

// 2. STUB: Respuestas predefinidas (hardcoded) para aserciones de estado.
class BanderasStub {
  constructor(private readonly valores: Record<string, boolean>) {}
  isEnabled(clave: string, defecto = false): boolean {
    return clave in this.valores ? this.valores[clave] : defecto;
  }
}

// 5. FAKE: Simulador funcional en memoria que reemplaza el disco real.
class AlmacenamientoEnMemoriaFake {
  readonly archivos = new Map<string, Buffer>();

  saveImage(contenido: Buffer, prefijo: string) {
    const hash = createHash('sha256').update(contenido).digest('hex');
    const ruta = `memoria/${prefijo}-${hash.slice(0, 8)}.png`;
    this.archivos.set(ruta, contenido);
    return { path: ruta, hash };
  }

  delete(ruta: string) {
    this.archivos.delete(ruta);
  }
}

describe('Semana 13 · Dobles de Prueba y Patrón AAA en PagosService', () => {
  test('DUMMY + STUB (Aserción de Estado): rechaza PLIN cuando el kill switch está apagado', async () => {
    // Arrange (Preparar)
    const banderasStub = new BanderasStub({ enable_plin_payments: false });
    const almacenamientoFake = new AlmacenamientoEnMemoriaFake();
    const bdInerte = {} as never;
    const servicio = new PagosService(
      bdInerte,
      almacenamientoFake as never,
      banderasStub as never,
      TelemetriaDummy as never,
    );

    // Act & Assert (Actuar y Verificar)
    await expect(
      servicio.createPayment(
        'deuda-1',
        'usuario-1',
        { amount: '25.00', method: 'PLIN', reference: 'REF01' },
        undefined,
        Buffer.from('captura-plin'),
      ),
    ).rejects.toThrow(/temporalmente deshabilitado/);
  });

  test('FAKE + SPY (Aserción de Comportamiento): borra la imagen en memoria si falla la transacción', async () => {
    // Arrange (Preparar)
    const almacenamientoFake = new AlmacenamientoEnMemoriaFake();
    // 3. SPY: envuelve el objeto funcional para registrar llamadas a delete()
    const espiaBorrar = jest.spyOn(almacenamientoFake, 'delete');
    const banderasStub = new BanderasStub({ enable_yape_payments: true });
    const bdQueFalla = {
      createQueryRunner: () => ({
        connect: jest.fn().mockRejectedValue(new Error('Fallo de conexión')),
        release: jest.fn(),
      }),
    };
    const servicio = new PagosService(
      bdQueFalla as never,
      almacenamientoFake as never,
      banderasStub as never,
      TelemetriaDummy as never,
    );

    // Act (Actuar)
    await expect(
      servicio.createPayment(
        'deuda-2',
        'usuario-2',
        { amount: '30.00', method: 'YAPE', reference: 'YAPE99' },
        undefined,
        Buffer.from('voucher-yape'),
      ),
    ).rejects.toThrow('Fallo de conexión');

    // Assert (Verificar interacción y estado limpio)
    expect(espiaBorrar).toHaveBeenCalledTimes(1);
    expect(almacenamientoFake.archivos.size).toBe(0);
  });

  test('MOCK (Aserción de Comportamiento Estricto): verifica llamada exacta a saveImage', async () => {
    // Arrange (Preparar)
    // 4. MOCK: objeto pre-configurado para exigir parámetros exactos
    const mockAlmacenamiento = {
      saveImage: jest.fn().mockReturnValue({ path: 'mock/evidencia.png', hash: 'abc123' }),
      delete: jest.fn(),
    };
    const banderasStub = new BanderasStub({ enable_yape_payments: true });
    const bdQueFalla = {
      createQueryRunner: () => ({
        connect: jest.fn().mockRejectedValue(new Error('Error simulado')),
        release: jest.fn(),
      }),
    };
    const servicio = new PagosService(
      bdQueFalla as never,
      mockAlmacenamiento as never,
      banderasStub as never,
      TelemetriaDummy as never,
    );
    const evidencia = Buffer.from('imagen-real');

    // Act (Actuar)
    await expect(
      servicio.createPayment(
        'deuda-3',
        'usuario-3',
        { amount: '15.00', method: 'YAPE' },
        undefined,
        evidencia,
      ),
    ).rejects.toThrow('Error simulado');

    // Assert (Verificar comportamiento exacto)
    expect(mockAlmacenamiento.saveImage).toHaveBeenCalledTimes(1);
    expect(mockAlmacenamiento.saveImage).toHaveBeenCalledWith(evidencia, 'evidencia');
    expect(mockAlmacenamiento.delete).toHaveBeenCalledWith('mock/evidencia.png');
  });
});
