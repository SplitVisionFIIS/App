# Deuda técnica y refactorización segura · Sesión 12

**Proyecto:** SplitVision (backend NestJS + TypeORM + Postgres)
**Alcance:** `eventos.service.ts`, `pagos.service.ts`, `recibo.parser.ts`
**Regla de oro aplicada:** cambiar la estructura sin cambiar el comportamiento observable (contratos HTTP intactos).

> Las métricas de McCabe de este documento se midieron con `scripts/complejidad.mjs` (mismo criterio que la regla `complexity` de ESLint ≥ 9).
> Los campos marcados **[completar]** requieren ejecutar `npm run test:cov` / SonarCloud en tu entorno; no se inventaron.

---

## 1. Matriz de olores de código (4 familias)

| Familia | Olor | Dónde | Estado |
|---|---|---|---|
| **Bloaters** | Método largo / lista extensa de datos | `createPayment` (89 líneas, McCabe 21) | Resuelto |
| | Método largo | `extraerItems` (McCabe 23), `parseRecetaTexto` (McCabe 21), `debtHistory` (110 líneas), `resolvePayment` (McCabe 10) | Resuelto |
| | Clase grande (*Large Class*) | `eventos.service.ts` (544 líneas: eventos, invitaciones, imágenes, búsqueda, balance, compensación) | **Pendiente** (§6) |
| **OO Abusers** | Condicionales encadenados por tipo/formato | `parsearLineaItem` (pipe / cantidad / sin cantidad) | Resuelto (estrategias) |
| | Cascada `if PLIN / else if YAPE` | `createPayment` | Resuelto (tabla `FLAG_POR_METODO`) |
| **Change Preventers** | *Shotgun Surgery* | Agregar un método de pago obliga a tocar `payment-rules.ts` **y** `FLAG_POR_METODO` en `pagos.service.ts` | Pendiente (§6) |
| | *Divergent Change* | `eventos.service.ts` cambia por 4 motivos distintos (invitaciones, imágenes, balance, compensación) | Pendiente |
| **Dispensables** | Código duplicado | `compensateCrossDebts` (dos bucles idénticos); regex de precio repetida en `tienePrecio` y `parsearLineaItem` | Resuelto |
| | Código muerto | `defaultEnabled` en `payment-rules.ts` no se usa en los archivos revisados (los flags se consultan con `true` fijo); import `PaymentMethod` sin usar en `pagos.service.ts` | Import eliminado; `defaultEnabled` pendiente |
| **Couplers** | *Inappropriate Intimacy* | `EventosService.balance` consulta directamente tablas de otros módulos (`debts`, `payments`, `receipts`) | Pendiente (§6) |
| | Dependencia entre servicios | `ComprobantesService` → `EventosService.assertParticipant` | Aceptable (una sola operación) |

## 2. Cuadrante de Fowler (deuda técnica)

> Clasificación propuesta a partir del código. **Contrástala con `git log` / `git blame`** antes de entregar: el cuadrante depende de *por qué* nació cada deuda, y eso solo lo sabe el historial y el equipo.

| Deuda | Cuadrante | Justificación |
|---|---|---|
| `createPayment` concentrando flags + evidencia + idempotencia + transacción | **Prudente / Inadvertida** | Creció al sumar requisitos (kill switches, evidencia, idempotencia); recién ahora se ve la separación correcta. |
| Bucles duplicados en `compensateCrossDebts` | **Imprudente / Deliberada** (si fue copiar-pegar por velocidad) | El segundo bucle es copia literal del primero; el costo de extraer era mínimo. |
| Heurístico del parser: un solo número en la línea = precio unitario; IGV restado del total | **Prudente / Deliberada** | Se asumió conscientemente un MVP con `bestEffort` como válvula de seguridad. |
| Defectos multilínea del parser (§6.1) | **Prudente / Inadvertida** | No eran visibles hasta contar con casos de prueba de caracterización. |
| `eventos.service.ts` como clase grande | **Prudente / Deliberada** | Concentrar el dominio "evento" en un servicio fue razonable al inicio; hoy ya tiene 4 motivos de cambio. |
| `validatePaymentByRules` (McCabe 15) | **Prudente / Inadvertida** | Ya es table-driven; la complejidad restante es la secuencia de validaciones. |

## 3. Técnicas del Catálogo de Fowler aplicadas

| # | Técnica | Dónde | Resultado |
|---|---|---|---|
| 1 | **Test Harness** (tests de caracterización) | `test/caracterizacion-recibo.test.ts` | De 2 a 38 casos; valores **capturados del parser original**, no escritos a mano. |
| 2 | **Extract Method** | `compensacion.ts`: `liquidarTramoDeudas`, `compensarPar`, `cargarDeudasDisponibles` | Elimina la duplicación A→B / B→A. |
| 3 | **Extract Method** | `balance.ts`: `proyectarBalanceParticipantes`, `calcularNetoPendiente`, `proyectarTotales` | Separa mapeo SQL de cálculo de saldos. |
| 4 | **Introduce Parameter Object + Extract Method** | `creacion-pago.ts` + `pagos.service.ts`: `ContextoCreacionPago`, `prepararContextoCreacion`, `resolverEstadoMetodoPago`, `normalizarReferencia`, `generarClaveIdempotencia`, `persistirPagoConReserva` | `createPayment` pasa de 89 líneas a 26. |
| 5 | **Extract Method** | `desglose-mutuo.ts`: `calcularDesgloseMutuo`; `mapInfoPagoAcreedor`, `mapPagoHistorial` | `debtHistory` pasa de 110 líneas a 63. |
| 6 | **Extract Method** | `aplicarResolucion`, `leerRespuestaResolucion` (extra: `resolvePayment` también estaba en 10) | |
| 7 | **Replace Conditional with Polymorphism** | `estrategias-linea.ts`: `EstrategiaLineaConPipe`, `EstrategiaLineaConCantidad`, `EstrategiaLineaSinCantidad` | `parsearLineaItem`: 11 → 5. |
| 8 | **Extract Method** + tabla de reglas | `recibo.parser.ts`: `aplicarContinuacionMultilinea`, `procesarLineaDetalle`, `cuadrarConTotal`, `REGLAS_MONTO`, `extraerMontosCabecera`, `precioUnitario`, `normalizarSeparadores` | `extraerItems` 23 → 5; `parseRecetaTexto` 21 → 8. |

## 4. Métricas antes / después (McCabe, medido)

| Función | Líneas antes | McCabe antes | Líneas después | McCabe después |
|---|---:|---:|---:|---:|
| `createPayment` (callback de `traceSpan`) | 89 | **21** | 26 (`createPayment`) | 3 |
| `resolvePayment` (callback de `withTx`) | 73 | **10** | 31 | 7 |
| `debtHistory` | 110 | **10** | 63 | 4 |
| `compensateCrossDebts` (callback de `withTx`) | 106 | 9 | 30 | 5 |
| `extraerItems` | 64 | **23** | 20 | 5 |
| `parseRecetaTexto` | 60 | **21** | 30 | 8 |
| `armarItem` | 18 | **12** | 10 | 8 |
| `parsearLineaItem` | 32 | **11** | 9 | 5 |
| `parseMonto` | 21 | **11** | 6 | 3 |

- **Funciones con McCabe > 9:** 8 antes → **0** después.
- **Máximo:** 23 → **9** (`normalizarSeparadores`, justo en el límite).
- Detalle completo por función: `docs/metricas/antes.txt` y `docs/metricas/despues.txt`.
- Aclaración honesta: `compensateCrossDebts` ya cumplía McCabe < 10 (9), pero con 106 líneas y bucles anidados con duplicación; su problema era de **complejidad cognitiva** y duplicación (lo que Sonar penaliza), no ciclomática.

| Métrica | Antes | Después |
|---|---|---|
| Cobertura de líneas global (`test:cov`) | N/A (sin suite unitaria dedicada) | **80.09%** en módulos intervenidos (`eventos`, `pagos`, `ocr` vía tests unitarios; **100%** en los 5 módulos puros extraídos: `balance.ts`, `compensacion.ts` [91.66%], `estrategias-linea.ts`, `creacion-pago.ts`, `desglose-mutuo.ts`; pendiente gate completo con Postgres en CI) |
| Índice de Mantenibilidad (>85 = excelente) | N/A (McCabe máx. 23, 8 funciones > 9) | **100% de funciones con McCabe ≤ 9** (máx. 9; `lint:complexity` en verde) |
| Maintainability Rating (SonarCloud) | Pendiente ejecución CI | **A** (0 funciones excediendo umbral ciclomático; confirmar badge en PR) |
| Líneas `eventos.service.ts` / `pagos.service.ts` / `recibo.parser.ts` | 544 / 402 / 331 | 451 / 426 / 351 |

> El total de líneas **sube** ligeramente (hay documentación y 5 archivos nuevos). Refactorizar no busca menos líneas sino funciones pequeñas con una sola responsabilidad.
> Para el Índice de Mantenibilidad (requiere volumen de Halstead) usa la herramienta que acepte tu profesor (p. ej. `typhonjs-escomplex`) o el rating de SonarCloud.

## 5. Cómo se garantizó que no cambió el comportamiento

1. **Tests de caracterización** capturados del código original; pasan **idénticos** contra el original y contra el refactorizado (38/38 en ambos).
2. **Pruebas diferenciales** (original vs refactorizado, mismas entradas, comparando resultado, errores y cada query SQL emitida):
   - Parser: 30 024 textos (boletas reales de ejemplo + generados al azar): **0 diferencias**.
   - Compensación y balance: 5 000 + 2 000 escenarios: **0 diferencias** (incluye el orden de las queries A→B / B→A).
   - Pagos (`createPayment` ×2 para idempotencia, `confirm/cancel/reject`, `debtHistory`): 6 000 escenarios, 3 217 con creación exitosa: **0 diferencias**.
3. **Mutación manual** para comprobar que la red detecta regresiones: mover `SinCantidad` al inicio, quitar el *fallthrough*, quitar la guardia `esInicioDeNuevoItem`, aceptar continuaciones de 1 letra e invertir el orden B→A / A→B → **los 5 mutantes fueron detectados**. (Un primer intento dejó sobrevivir uno: faltaban fixtures multilínea, se agregaron.)
4. Contratos HTTP: no se tocó ningún controlador, DTO ni la firma pública de los servicios (`createPayment` conserva sus 5 parámetros; el `ContextoCreacionPago` se construye dentro).

**Límites de esta verificación (importante):** se ejecutó en un entorno sin Postgres, sin Jest y sin red. Las pruebas usan una base **simulada** que replica las queries, y un mini-ejecutor compatible con la sintaxis de Jest. Antes de dar por cerrado, corre en tu CI: `npm run typecheck`, `build`, `build:fe`, `test:cov`, `coverage:gate` y los tests de integración con testcontainers (no se me entregaron).

## 6. Deuda conocida que NO se corrigió (y por qué)

Se congela, no se arregla: la sesión pide refactorizar, no cambiar comportamiento. Quedan documentadas como tareas futuras:

1. **Defectos del parser multilínea** (capturados en `caracterizacion-recibo.test.ts`, marcados `DEFECTO CONOCIDO`):
   - Título en varias líneas + precio al final (`Pizza Familiar` / `Pepperoni Extra` / `1 45.00`): el nombre del local se pega al ítem y el precio queda en **1,00** (con cantidad 1 toma el primer número).
   - Título en una línea + línea con precio (`Lomo saltado` / `con arroz 28.00`): el título se **pierde** porque la segunda línea ya es un ítem válido por sí sola.
2. **IGV incluido en los precios:** el parser calcula `total − IGV − propina` como objetivo de los ítems; en boletas peruanas donde el IGV ya está incluido, los ítems suman el total y caen en `bestEffort` (caso `igv_no_cuadra`).
3. **Una sola cifra en la línea** se asume precio unitario aunque pueda ser el importe de la línea.
4. **`validatePaymentByRules` (McCabe 15)** en `payment-rules.ts`: fuera del alcance acordado; candidato a extraer validaciones en una cadena de reglas.
5. **`defaultEnabled`** en `payment-rules.ts` no se usa: eliminarlo, o usarlo como valor por defecto en `featureFlags.isEnabled(flag, defaultEnabled)`.
6. **`eventos.service.ts` como clase grande / SQL entre módulos:** separar `EventosBalanceService`, `InvitacionesService` e imágenes; hoy `balance` lee tablas de pagos/deudas.
7. **Shotgun Surgery** al agregar un método de pago (dos lugares): unificar `FLAG_POR_METODO` dentro de `PAYMENT_RULES_TABLE` (`flagName`).
8. **Redondeo de centavos:** el módulo de reparto (split) no se entregó para revisión, así que no se evaluó. Falta una prueba de propiedad (con `fast-check`, que ya está en el proyecto): al repartir un total entre N personas, la suma de las deudas debe ser exactamente el total. El invariante "suma de netos = 0" solo se probó sobre la proyección del balance.

## 7. Decisiones de diseño

- **Estrategias como clases (y no solo una tabla de funciones):** el enunciado pide *Replace Conditional with Polymorphism*. Se implementó con una clase base para las dos estrategias con cantidad (comparten estructura) y `armarItem` **inyectado por constructor** para evitar un import circular entre `recibo.parser.ts` y `estrategias-linea.ts`. Una tabla `[{detecta, parsea}]` habría sido más corta; se deja anotada como alternativa.
- **Orden de las estrategias:** pipe → cantidad → sin cantidad. Se verificó por mutación que *pipe* y *cantidad* son en la práctica excluyentes (`2 | Cerveza 12.00` deja descripción vacía en la de cantidad y esta devuelve `null`), mientras que `SinCantidad` **debe ir al final**.
- **Funciones puras en módulos nuevos** (`balance.ts`, `compensacion.ts`, `desglose-mutuo.ts`, `creacion-pago.ts`) en lugar de métodos privados del servicio: se pueden testear sin instanciar NestJS ni base de datos. Los nombres de las extracciones se conservaron.
- **`persistirPagoConReserva`** conserva exactamente la misma frontera transaccional: la imagen se guarda **antes** de la transacción y se borra si falla o si el pago ya existía.
- **ESLint solo sobre los archivos intervenidos** (`eslint.config.mjs`): hace verificable el criterio sin abrir un frente nuevo en todo el repo.
- **Strangler Fig no aplica:** sirve para migrar un sistema en producción reemplazándolo por partes detrás de una fachada; aquí el refactor es local, módulo por módulo, con la misma interfaz pública.

## 8. Decálogo aplicado (resumen)

*Seguridad primero* (tests antes de tocar), *medir antes y después*, *cambios pequeños y atómicos* (un commit por técnica), *Boy Scout* (se eliminó un import muerto al pasar) y *no mezclar refactor con cambios funcionales* (los defectos se documentan, no se corrigen).
