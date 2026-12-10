#!/usr/bin/env node
// Mide la complejidad ciclomática (McCabe) por función, con el mismo criterio que la
// regla `complexity` de ESLint ≥ 9: 1 + if/for/while/do/case/catch/?:/&&/||/??/?./valores por defecto.
// Sirve como respaldo cuando aún no hay ESLint instalado (p. ej. para generar la línea base).
// Uso: node scripts/complejidad.mjs <archivo.ts...> [--max=9]
// Sale con código 1 si alguna función supera --max (por defecto 9, es decir < 10).
import { createRequire } from 'node:module';
import { existsSync, readFileSync } from 'node:fs';
const require = createRequire(import.meta.url);
const ts = require(process.env.TS_PATH || 'typescript');

const args = process.argv.slice(2);
const max = Number((args.find((a) => a.startsWith('--max=')) || '--max=9').split('=')[1]);
const files = args.filter((a) => !a.startsWith('--'));
let excedidas = 0;

const K = ts.SyntaxKind;
const esFuncion = (n) =>
  ts.isFunctionDeclaration(n) || ts.isMethodDeclaration(n) || ts.isArrowFunction(n) ||
  ts.isFunctionExpression(n) || ts.isConstructorDeclaration(n);

function nombreDe(n, sf) {
  if (n.name) return n.name.getText(sf);
  const p = n.parent;
  if (p && ts.isVariableDeclaration(p)) return p.name.getText(sf);
  if (p && ts.isPropertyAssignment(p)) return p.name.getText(sf);
  return `<anónima:${sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1}>`;
}

function complejidad(fn) {
  let c = 1;
  const visitar = (n) => {
    if (n !== fn && esFuncion(n)) return; // las funciones anidadas se miden aparte
    switch (n.kind) {
      case K.IfStatement: case K.ForStatement: case K.ForInStatement: case K.ForOfStatement:
      case K.WhileStatement: case K.DoStatement: case K.CaseClause: case K.CatchClause:
      case K.ConditionalExpression: c++; break;
      case K.BinaryExpression: {
        const op = n.operatorToken.kind;
        if (op === K.AmpersandAmpersandToken || op === K.BarBarToken || op === K.QuestionQuestionToken) c++;
        break;
      }
      case K.QuestionDotToken: c++; break;
      case K.Parameter: case K.BindingElement: if (n.initializer) c++; break; // valores por defecto (ESLint ≥ 9)
      default:
    }
    ts.forEachChild(n, visitar);
  };
  ts.forEachChild(fn, visitar);
  return c;
}

console.log('archivo\tfuncion\tlineas\tmcCabe');
for (const f of files) {
  if (!existsSync(f)) continue;
  const sf = ts.createSourceFile(f, readFileSync(f, 'utf8'), ts.ScriptTarget.Latest, true);
  const visitar = (n) => {
    if (esFuncion(n) && n.body) {
      const nombre = nombreDe(n, sf);
      const ini = sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1;
      const fin = sf.getLineAndCharacterOfPosition(n.getEnd()).line + 1;
      const cc = complejidad(n);
      const marca = cc > max ? '\tEXCEDE' : '';
      if (cc > max) excedidas++;
      console.log(`${f}\t${nombre}\t${fin - ini + 1}\t${cc}${marca}`);
    }
    ts.forEachChild(n, visitar);
  };
  visitar(sf);
}
if (excedidas > 0) {
  console.error(`\n${excedidas} función(es) con McCabe > ${max}`);
  process.exit(1);
}
