// Semana 12 · Criterio de aceptación "McCabe < 10" hecho verificable.
// Solo se aplica a los archivos intervenidos en la refactorización (no al resto del repo).
import tseslint from 'typescript-eslint';

export default tseslint.config({
  files: [
    'src/modules/eventos/eventos.service.ts',
    'src/modules/eventos/balance.ts',
    'src/modules/eventos/compensacion.ts',
    'src/modules/pagos/pagos.service.ts',
    'src/modules/pagos/desglose-mutuo.ts',
    'src/modules/pagos/creacion-pago.ts',
    'src/modules/ocr/recibo.parser.ts',
    'src/modules/ocr/estrategias-linea.ts',
  ],
  languageOptions: { parser: tseslint.parser },
  // `complexity: 9` falla con complejidad ≥ 10, es decir, exige McCabe < 10.
  rules: { complexity: ['error', 9] },
});
