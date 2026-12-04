#!/usr/bin/env node
// Coverage gate ("regla del guardián"): la cobertura no puede bajar respecto a la línea base.
// Uso:  node scripts/coverage-gate.mjs                 → verifica contra coverage-baseline.json
//       node scripts/coverage-gate.mjs --write-baseline → fija la línea base con la cobertura actual
// Tolerancia: una caída >= COVERAGE_MAX_DROP (por defecto 0.1 puntos) rechaza el commit.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

const SUMMARY = 'coverage/coverage-summary.json';
const BASELINE = 'coverage-baseline.json';
const METRICS = ['lines', 'statements', 'functions', 'branches'];
const MAX_DROP = Number(process.env.COVERAGE_MAX_DROP ?? 0.1);

function fail(msg) {
  console.error(`✖ ${msg}`);
  process.exit(1);
}

if (!existsSync(SUMMARY)) {
  fail(`No existe ${SUMMARY}. Ejecuta primero "npm run test:cov".`);
}
const total = JSON.parse(readFileSync(SUMMARY, 'utf8')).total;
const current = Object.fromEntries(METRICS.map((m) => [m, Number(total?.[m]?.pct)]));
if (METRICS.some((m) => !Number.isFinite(current[m]))) {
  fail('El reporte de cobertura no tiene el formato esperado (json-summary).');
}

if (process.argv.includes('--write-baseline')) {
  writeFileSync(BASELINE, `${JSON.stringify(current, null, 2)}\n`);
  console.log(`✔ Línea base escrita en ${BASELINE}:`, current);
  process.exit(0);
}

if (!existsSync(BASELINE)) {
  fail(`Falta ${BASELINE}. Genera una con "npm run coverage:baseline" y súbela al repo.`);
}
const baseline = JSON.parse(readFileSync(BASELINE, 'utf8'));

let rejected = false;
console.log('Métrica      Base     Actual   Resultado');
for (const m of METRICS) {
  const base = Number(baseline[m] ?? 0);
  const drop = base - current[m];
  const bad = drop >= MAX_DROP;
  if (bad) rejected = true;
  console.log(
    `${m.padEnd(12)} ${base.toFixed(2).padStart(6)}%  ${current[m].toFixed(2).padStart(6)}%  ${
      bad ? `✖ bajó ${drop.toFixed(2)} pts` : '✔'
    }`,
  );
}
if (rejected) {
  fail(`Coverage gate: la cobertura bajó ${MAX_DROP} pts o más respecto a ${BASELINE}. Agrega pruebas al código nuevo.`);
}
console.log('✔ Coverage gate superado.');
