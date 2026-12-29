#!/usr/bin/env node
/*
 * check-db-columns.js — a column the app names must exist, and a new row must
 * carry the columns its table insists on.
 *
 * The class this guards: `sb.from("incidents").insert({ happened_on })` where the
 * column is really called `date`. Live storage refuses the whole row, supabase-js
 * hands the refusal back instead of throwing, and code that doesn't look at it
 * tells staff their record was saved. That is how records came to be lost in
 * December 2026: the types file was right, but most write helpers cast around it,
 * and every test ran against a stand-in that accepts anything.
 *
 * check-storage-migrations.js asks whether the TABLE exists. This asks about the
 * columns, reading them from supabase/migrations (scripts/lib/migration-schema.js),
 * so a new migration is picked up without touching this file.
 *
 * WHAT IT READS: every `.from("table")` chain under src/ — select, the filters,
 * order, insert, upsert, update and on-conflict keys. Rows built in a variable or
 * a .map() in the same function are followed. A row it can't read (built somewhere
 * else) is counted, not guessed at.
 *
 * This is a RATCHET: scripts/db-columns-baseline.json lists what was already wrong
 * when it landed, all of it in endpoints no screen calls. A new one fails, and one
 * that has been fixed must be taken off the list.
 */

const fs = require("fs");
const path = require("path");
const ts = require("typescript6");
const { readMigrationSchema } = require("./lib/migration-schema");

const ROOT = path.resolve(__dirname, "..");
const BASELINE_PATH = path.join(__dirname, "db-columns-baseline.json");
const FILTERS = new Set(["eq", "neq", "gt", "gte", "lt", "lte", "in", "is", "not", "like", "ilike", "contains", "containedBy", "overlaps", "order"]);

function fail(msg) {
  console.error(`check-db-columns: ${msg}`);
  process.exit(1);
}

function* walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== "node_modules" && entry.name !== "__tests__") yield* walk(full);
    } else if (/\.tsx?$/.test(entry.name) && !/\.(test|spec)\.tsx?$/.test(entry.name)) {
      yield full;
    }
  }
}

/** Without the casts, brackets and `!` around it. */
function bare(node) {
  while (node && (ts.isAsExpression(node) || ts.isParenthesizedExpression(node) || ts.isNonNullExpression(node) || ts.isSatisfiesExpression(node) || ts.isTypeAssertionExpression(node))) node = node.expression;
  return node;
}

/** What a name was given where it was declared, in this function or one around it. */
function declared(identifier) {
  for (let scope = identifier.parent; scope; scope = scope.parent) {
    if (!ts.isBlock(scope) && !ts.isSourceFile(scope)) continue;
    for (const statement of scope.statements) {
      if (!ts.isVariableStatement(statement)) continue;
      const found = statement.declarationList.declarations.find((d) => ts.isIdentifier(d.name) && d.name.text === identifier.text);
      if (found) return { value: bare(found.initializer), scope };
    }
  }
  return null;
}

function text(node) {
  node = bare(node);
  if (!node) return null;
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
  if (ts.isIdentifier(node)) { const found = declared(node)?.value; return found && (ts.isStringLiteral(found) || ts.isNoSubstitutionTemplateLiteral(found)) ? found.text : null; }
  return null;
}

/** The columns a row names: { keys, open } (open = something in it couldn't be read), or null. */
function rowKeys(node, depth = 0) {
  node = bare(node);
  if (!node || depth > 5) return null;
  if (ts.isArrayLiteralExpression(node)) return node.elements.length ? rowKeys(node.elements[0], depth + 1) : null;
  if (ts.isObjectLiteralExpression(node)) {
    const keys = [];
    let open = false;
    for (const p of node.properties) {
      if (ts.isSpreadAssignment(p)) {
        const inner = bare(p.expression);
        if (ts.isConditionalExpression(inner)) for (const side of [inner.whenTrue, inner.whenFalse]) keys.push(...(rowKeys(side, depth + 1)?.keys ?? []));
        else if (ts.isBinaryExpression(inner)) keys.push(...(rowKeys(inner.right, depth + 1)?.keys ?? []));
        else { const read = rowKeys(inner, depth + 1); if (read) { keys.push(...read.keys); open = open || read.open; } else open = true; }
        if (ts.isConditionalExpression(inner) || ts.isBinaryExpression(inner)) open = true; // sometimes there, sometimes not
      } else if (p.name && ts.isComputedPropertyName(p.name)) open = true;
      else keys.push(p.name.text);
    }
    return { keys, open };
  }
  if (ts.isIdentifier(node)) {
    const found = declared(node);
    const read = found && rowKeys(found.value, depth + 1);
    if (!read) return null;
    const assigned = (n) => { // row.column = …, further down
      if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isPropertyAccessExpression(n.left) && ts.isIdentifier(n.left.expression) && n.left.expression.text === node.text) read.keys.push(n.left.name.text);
      ts.forEachChild(n, assigned);
    };
    assigned(found.scope);
    return read;
  }
  if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === "map") {
    const fn = bare(node.arguments[0]);
    if (!fn || !(ts.isArrowFunction(fn) || ts.isFunctionExpression(fn))) return null;
    return rowKeys(ts.isBlock(fn.body) ? fn.body.statements.find(ts.isReturnStatement)?.expression : fn.body, depth + 1);
  }
  return null;
}

/** Column names in a select list, leaving out what comes from linked tables. */
function selected(list) {
  let flat = list;
  for (let before = ""; before !== flat; ) { before = flat; flat = flat.replace(/[\w:!]*\([^()]*\)/g, ""); }
  return flat.split(",").map((c) => c.trim().split(":").pop().split("->")[0].split("::")[0].trim()).filter((c) => c && c !== "*" && c !== "count");
}

const schema = readMigrationSchema();
const wrong = new Map(); // finding -> where it was first seen
let scanned = 0, calls = 0, rows = 0, unread = 0;

function checkChain(call, table, file) {
  const columns = schema.tables.get(table)?.columns;
  if (!columns) return; // no such table: check-storage-migrations.js reports it
  calls++;
  const report = (what, node) => {
    const key = `${file} ${what}`;
    if (!wrong.has(key)) wrong.set(key, `${file}:${node.getSourceFile().getLineAndCharacterOfPosition(node.getStart()).line + 1}  ${what}`);
  };
  const known = (names, method, node) => { for (const n of new Set(names)) if (!columns.has(n)) report(`${table}.${n} (${method}) is not a column`, node); };

  for (let node = call; ; ) {
    let up = node.parent;
    while (up && (ts.isAsExpression(up) || ts.isParenthesizedExpression(up) || ts.isNonNullExpression(up))) { node = up; up = up.parent; }
    if (!up || !ts.isPropertyAccessExpression(up) || up.expression !== node || !ts.isCallExpression(up.parent) || up.parent.expression !== up) return;
    const method = up.name.text, [first, options] = up.parent.arguments;
    node = up.parent;

    if (method === "select" && first) { const list = text(first); if (list !== null) known(selected(list), method, node); }
    else if (FILTERS.has(method)) { const column = text(first); if (column !== null && !column.includes(".")) known([column.split("->")[0].split("::")[0].trim()], method, node); }
    else if (method === "insert" || method === "upsert" || method === "update") {
      rows++;
      const row = rowKeys(first);
      if (!row) { unread++; continue; }
      known(row.keys, method, node);
      for (const k of row.keys) if (columns.get(k)?.computed) report(`${table}.${k} (${method}) is worked out by the database and can't be written`, node);
      if (method !== "update" && !row.open) for (const [name, c] of columns) if (!c.nullable && !c.filled && !row.keys.includes(name)) report(`${table}.${name} (${method}) is required and left out`, node);
      const on = method === "upsert" && options && ts.isObjectLiteralExpression(bare(options)) ? bare(options).properties.find((p) => p.name?.text === "onConflict") : null;
      const keys = on && ts.isPropertyAssignment(on) ? text(on.initializer) : null;
      if (keys && !schema.tables.get(table).unique.some((u) => [...u].sort().join() === keys.split(",").map((k) => k.trim()).sort().join())) report(`${table} has no no-duplicates rule on (${keys}), so this upsert is refused`, node);
    }
  }
}

for (const full of walk(path.join(ROOT, "src"))) {
  scanned++;
  const source = fs.readFileSync(full, "utf8");
  if (!source.includes(".from(")) continue;
  const tree = ts.createSourceFile(full, source, ts.ScriptTarget.Latest, true, full.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const file = path.relative(ROOT, full);
  const visit = (node) => {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === "from" && node.arguments.length === 1) {
      const receiver = bare(node.expression.expression);
      const other = (ts.isIdentifier(receiver) && ["Array", "Buffer", "Object"].includes(receiver.text)) || (ts.isPropertyAccessExpression(receiver) && receiver.name.text === "storage");
      const table = other ? null : text(node.arguments[0]);
      if (table) checkChain(node, table, file);
    }
    ts.forEachChild(node, visit);
  };
  visit(tree);
}

// A broken scan must not pass.
if (scanned < 2000) fail(`only ${scanned} source files scanned: the walk is broken, not the code clean.`);
if (schema.tables.size < 500) fail(`only ${schema.tables.size} tables read from supabase/migrations: the reader is broken.`);
if (calls < 1000) fail(`only ${calls} database calls found: the .from() matcher is broken.`);
if (unread > rows / 2) fail(`${unread} of ${rows} rows couldn't be read: the row reader is broken.`);

const baseline = new Set(fs.existsSync(BASELINE_PATH) ? JSON.parse(fs.readFileSync(BASELINE_PATH, "utf8")) : []);
if (process.argv.includes("--update")) {
  fs.writeFileSync(BASELINE_PATH, `${JSON.stringify([...wrong.keys()].sort(), null, 1)}\n`);
  console.log(`check-db-columns: baseline written, ${wrong.size} entries`);
  process.exit(0);
}

const added = [...wrong].filter(([key]) => !baseline.has(key));
const fixed = [...baseline].filter((key) => !wrong.has(key));
if (added.length) {
  console.error(
    `\ncheck-db-columns: ${added.length} database call(s) that live storage would refuse.\n` +
      `The record would not be saved, or the list would not load, and supabase-js does not throw.\n` +
      `Use the column's real name, or add it in a migration under supabase/migrations/.\n`,
  );
  for (const [, where] of added) console.error(`  ${where}`);
  process.exit(1);
}
if (fixed.length) {
  console.error(`\ncheck-db-columns: ${fixed.length} baselined call(s) are now right. Take them off scripts/db-columns-baseline.json (--update):\n`);
  for (const key of fixed) console.error(`  ${key}`);
  process.exit(1);
}
console.log(`check-db-columns: ${calls} database call(s) checked, ${rows - unread} of ${rows} rows read, ${baseline.size} baselined ✓`);
