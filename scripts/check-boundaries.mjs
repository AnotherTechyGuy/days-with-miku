import { readdirSync, readFileSync } from 'node:fs';
import { dirname, relative, resolve, sep } from 'node:path';
import ts from 'typescript';

const root = resolve(process.argv[2] ?? 'src');
const files = [];
function walk(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const file = resolve(dir, entry.name);
    if (entry.isDirectory()) walk(file);
    else if (entry.name.endsWith('.ts')) files.push(file);
  }
}
walk(root);
const graph = new Map(files.map(file => [file, []]));
const errors = [];
const moduleOf = file => relative(root, file).split(sep)[0];
for (const file of files) {
  const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
  const inspect = node => {
    let specifier;
    let typeOnly = false;
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      specifier = node.moduleSpecifier;
      typeOnly = node.isTypeOnly || node.importClause?.isTypeOnly;
    } else if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword || node.expression.getText(source) === 'require')) specifier = node.arguments[0];
    if (specifier && ts.isStringLiteral(specifier)) {
      const path = specifier.text;
      if (path.startsWith('@earendil-works/pi-tui')) {
        if (moduleOf(file) !== 'terminal' || path !== '@earendil-works/pi-tui') errors.push(`${relative(root, file)} imports Pi TUI outside the terminal presentation module or bypasses its public entry`);
      } else if (/^@earendil-works\/pi-/.test(path) && moduleOf(file) !== 'harness') errors.push(`${relative(root, file)} directly imports Pi execution SDK`);
      if (moduleOf(file) === 'terminal' && /^node:(fs|sqlite|child_process)/.test(path)) errors.push(`${relative(root, file)} bypasses the client transport`);
      if (path.startsWith('.')) {
        const target = resolve(dirname(file), path.replace(/\.js$/, '.ts'));
        const from = moduleOf(file), to = moduleOf(target);
        if (['work', 'harness', 'companion', 'workspace', 'skills', 'terminal'].includes(to) && from !== to && !target.endsWith(`${sep}index.ts`)) errors.push(`${relative(root, file)} bypasses ${to}'s public entry`);
        const frontend = ['client.ts', 'cli.ts', 'terminal'];
        const backend = ['work', 'harness', 'companion', 'workspace', 'skills', 'server.ts'];
        if (frontend.includes(from) && backend.includes(to)) errors.push(`${from} imports backend ${to}; use protocol types and client transport`);
        if (backend.includes(from) && frontend.includes(to)) errors.push(`${from} imports frontend ${to}`);
        if (['protocol.ts', 'preview.ts'].includes(from) && !typeOnly) errors.push(`${from} must not import runtime implementation`);
        if (!typeOnly && graph.has(target)) graph.get(file).push(target);
      }
    }
    ts.forEachChild(node, inspect);
  };
  inspect(source);
}
const visited = new Set();
function visit(file, chain = []) {
  if (chain.includes(file)) { errors.push(`cycle: ${[...chain, file].map(x => relative(root, x)).join(' -> ')}`); return; }
  if (visited.has(file)) return;
  visited.add(file);
  for (const target of graph.get(file)) visit(target, [...chain, file]);
}
for (const file of files) visit(file);
if (errors.length) { console.error(errors.join('\n')); process.exitCode = 1; }
else console.log(`Module boundaries checked (${files.length} source files).`);
