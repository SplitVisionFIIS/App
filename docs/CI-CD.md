# CI/CD · Pipeline de integración continua

Implementa la "cadena de montaje" de la Sesión 14. Un solo workflow (`.github/workflows/ci.yml`) con regla **fail-fast**: si un eslabón falla, los siguientes no corren y la rama se rechaza.

```
push / pull_request ─▶ 1-2 Build + Test ─▶ 3 Análisis estático (Sonar) ─▶ 4 Seguridad (CVEs) ─▶ 5 Imagen Docker
```

| Job | Qué hace | Falla si… |
|---|---|---|
| `build-test` | `npm ci`, typecheck, build backend y frontend, pruebas backend con cobertura, **coverage gate**, pruebas frontend | no compila, falla una prueba o la cobertura baja ≥ 0.1 pts |
| `static-analysis` | SonarCloud (SAST, smells, duplicación) con **quality gate** | el Quality Gate de Sonar no se cumple |
| `security` | `npm audit --omit=dev --audit-level=high` en backend y frontend | hay CVEs de severidad alta o crítica |
| `publish-image` | Construye la imagen del `Dockerfile`; en `push` a `develop`/`main` la publica en GHCR (`sha` y rama) | no construye |

Los runners (`ubuntu-latest`) son efímeros: nacen limpios, ejecutan y se destruyen. Las dependencias salen del lockfile (`npm ci`), así que el entorno se reproduce desde cero.

## Coverage gate ("regla del guardián")
`scripts/coverage-gate.mjs` compara `coverage/coverage-summary.json` contra `coverage-baseline.json`. Una caída de **0.1 puntos o más** en líneas, sentencias, funciones o ramas rechaza el commit (`COVERAGE_MAX_DROP` ajusta el umbral).

**La línea base inicial es 0** (no hay medición previa). Fíjala una vez, con el código actual de `develop`:
```bash
npm run test:cov
npm run coverage:baseline   # escribe coverage-baseline.json
git add coverage-baseline.json && git commit -m "chore(ci): fijar línea base de cobertura"
```
Cuando el equipo mejore la cobertura, vuelve a correr `coverage:baseline` para subir el piso.

## Configuración única (manual, fuera del código)
1. **SonarCloud:** importa el repo, desactiva *Automatic Analysis* (el análisis lo hace el CI), y crea el token. En GitHub → Settings → Secrets and variables → Actions: secreto `SONAR_TOKEN`; variables `SONAR_ORGANIZATION` y `SONAR_PROJECT_KEY`.
2. **Quality Gate en Sonar** (política de la clase): bloquear si hay `> 0` bugs críticos, duplicación `> 3 %` o calificación de seguridad peor que `A`. Se configura en la interfaz de SonarCloud, no en el repo.
3. **Protección de rama** (`develop` y `main`): exigir PR y que pasen los checks `1-2 · Build y pruebas`, `3 · Análisis estático y SAST (SonarCloud)` y `4 · Escaneo de seguridad (CVEs)`.
4. **Actions → General → Workflow permissions:** permitir lectura/escritura de paquetes para publicar en GHCR.

Sin `SONAR_TOKEN` el job de Sonar emite una advertencia y **omite** el análisis: el quality gate no se aplica hasta configurarlo.

## Política de ramas (Trunk-Based Development)
- `develop` es el tronco. Ramas cortas (`ci/…`, `feat/…`, `fix/…`) que viven horas o pocos días y entran por PR pequeño.
- Trabajo incompleto entra **apagado** detrás de un feature flag (ya existe `FeatureFlagsService`), no en ramas largas.
- Evitar GitFlow con ramas de larga vida (aislamiento prolongado y "merge hell").

## Las 3 reglas de oro
1. **Ready for prod:** `develop` siempre desplegable; un PR en rojo no se fusiona.
2. **Prioridad máxima:** si el build se rompe, repararlo va antes que cualquier funcionalidad.
3. **Efimeridad total:** todo se reproduce desde cero con `npm ci` y `docker build .`.

## Reproducir el pipeline en local
```bash
npm ci && npm --prefix frontend ci
npm run typecheck && npm run build && npm run build:fe
npm run test:cov && npm run coverage:gate
npm run test:fe
npm audit --omit=dev --audit-level=high && npm --prefix frontend audit --omit=dev --audit-level=high
docker build .
```
(`npm test` usa testcontainers: requiere Docker en marcha.)

## Limitaciones conocidas
- **Sin linter:** el repo no tiene ESLint. Añadirlo exige instalar devDependencies y actualizar los lockfiles; queda como siguiente paso. Mientras tanto `typecheck` y Sonar cubren el análisis estático.
- **Cobertura del frontend** no se mide (haría falta `@vitest/coverage-v8`); el gate aplica al backend.
- El primer `npm audit` puede fallar si ya hay CVEs altas: se corrigen o se justifica la excepción en el PR.
- Verifica periódicamente las versiones de las actions (`checkout`, `setup-node`, `sonarqube-scan-action`, `docker/*`).
