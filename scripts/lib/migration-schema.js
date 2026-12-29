/*
 * migration-schema.js — what supabase/migrations builds, read from the files.
 *
 * supabase-js does not throw when code names a table or a column that isn't
 * there: it hands back an `error`, and code that doesn't look at it carries on
 * as if the record had been saved. The TypeScript types can't catch that either,
 * because most of the write helpers cast around them. So the migrations are read
 * as the one true list of tables and columns, by check-db-columns.js and by the
 * strict stand-in database the recording tests run against.
 *
 * It understands the statements the migrations use: create table, alter table
 * (add/drop/rename column, set/drop not null, set/drop default, add unique or a
 * primary key), create unique index, create type … as enum, alter type … add
 * value, and drop table.
 */

const fs = require("fs");
const path = require("path");

const MIGRATIONS = path.resolve(__dirname, "..", "..", "supabase", "migrations");
const NAME = String.raw`(?:"?public"?\.)?"?([a-z_][a-z0-9_]*)"?`;
const NOT_A_COLUMN = /^(constraint|primary\s+key|unique|foreign\s+key|check|exclude|like)\b/i;

/** Without comments, and with the insides of quoted text blanked, so that a
 *  bracket, comma or semicolon inside a string is never mistaken for syntax. */
function withoutComments(sql) {
  let out = "";
  for (let i = 0; i < sql.length; ) {
    if (sql.startsWith("--", i)) {
      while (i < sql.length && sql[i] !== "\n") i++;
    } else if (sql.startsWith("/*", i)) {
      const end = sql.indexOf("*/", i + 2);
      i = end < 0 ? sql.length : end + 2;
      out += " ";
    } else if (sql[i] === "'") {
      let j = i + 1;
      while (j < sql.length && (sql[j] !== "'" || sql[j + 1] === "'")) j += sql[j] === "'" ? 2 : 1;
      out += `'${sql.slice(i + 1, j).replace(/[(),;]/g, " ")}'`;
      i = j + 1;
    } else {
      out += sql[i++];
    }
  }
  return out;
}

/** From an opening bracket to the one that closes it: [what's inside, where it ends]. */
function insideBrackets(text, open) {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === "(") depth++;
    if (text[i] === ")" && --depth === 0) return [text.slice(open + 1, i), i + 1];
  }
  return [text.slice(open + 1), text.length];
}

function splitTopLevel(text) {
  const parts = [];
  let depth = 0, current = "";
  for (const ch of text) {
    if (ch === "(") depth++;
    if (ch === ")") depth--;
    if (ch === "," && depth === 0) { parts.push(current.trim()); current = ""; } else current += ch;
  }
  if (current.trim()) parts.push(current.trim());
  return parts;
}

const columnNames = (list) => splitTopLevel(list).map((c) => c.replace(/"/g, "").trim().toLowerCase());

/** `name type …rules…` → what a write has to know about the column. */
function readColumn(definition) {
  const [, name, rest] = definition.match(/^"?([a-z_][a-z0-9_]*)"?\s+([\s\S]*)$/i) ?? [];
  if (!name) return null;
  const type = rest.match(/^(?:"?public"?\.)?"?([a-z_][a-z0-9_]*(?:\s+with(?:out)?\s+time\s+zone|\s+precision)?)"?(?:\s*\([^)]*\))?(\s*\[\])?/i);
  const byDefault = rest.match(/\bdefault\s+('[^']*'|[a-z_0-9.-]+(?:\s*\(\s*\))?)/i)?.[1] ?? null;
  const filled = /\bdefault\b/i.test(rest) || /\bgenerated\s+(always|by\s+default)\b/i.test(rest) || /\b(big|small)?serial\b/i.test(rest);
  return {
    name: name.toLowerCase(),
    column: {
      type: `${(type?.[1] ?? "").toLowerCase()}${type?.[2] ? "[]" : ""}`,
      nullable: !/\bnot\s+null\b/i.test(rest) && !/\bprimary\s+key\b/i.test(rest),
      filled,
      default: byDefault, // as written: 'draft', now(), true
      computed: /\bgenerated\s+always\s+as\s*\(/i.test(rest),
    },
    unique: /\bunique\b/i.test(rest) || /\bprimary\s+key\b/i.test(rest),
  };
}

/**
 * @returns {{ tables: Map<string, { columns: Map<string, { type: string, nullable: boolean, filled: boolean, default: string | null, computed: boolean }>, unique: string[][] }>,
 *             enums: Map<string, Set<string>>, views: Set<string>, files: number }}
 */
function readMigrationSchema(dir = MIGRATIONS) {
  const tables = new Map(), enums = new Map(), views = new Set();
  const files = fs.readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();

  const addColumn = (table, definition) => {
    const read = readColumn(definition);
    if (!read || table.columns.has(read.name)) return;
    table.columns.set(read.name, read.column);
    if (read.unique) table.unique.push([read.name]);
  };
  const addRule = (table, rule) => {
    const keys = rule.match(/\b(?:unique|primary\s+key)\s*(?:nulls\s+(?:not\s+)?distinct\s*)?\(/i);
    if (!keys) return;
    const [list] = insideBrackets(rule, keys.index + keys[0].length - 1);
    table.unique.push(columnNames(list));
    if (/primary\s+key/i.test(keys[0])) for (const c of columnNames(list)) if (table.columns.has(c)) table.columns.get(c).nullable = false;
  };

  const alter = (table, name, action) => {
    let m;
    if ((m = action.match(/^add\s+(?:column\s+)?(?:if\s+not\s+exists\s+)?([\s\S]*)$/i))) {
      if (NOT_A_COLUMN.test(m[1])) addRule(table, m[1]); else addColumn(table, m[1]);
    } else if ((m = action.match(/^drop\s+(?:column\s+)?(?:if\s+exists\s+)?"?([a-z0-9_]+)"?/i)) && !/^drop\s+constraint/i.test(action)) {
      table.columns.delete(m[1].toLowerCase());
    } else if ((m = action.match(/^rename\s+to\s+"?([a-z0-9_]+)"?/i))) {
      tables.delete(name);
      tables.set(m[1].toLowerCase(), table);
    } else if ((m = action.match(/^rename\s+(?:column\s+)?"?([a-z0-9_]+)"?\s+to\s+"?([a-z0-9_]+)"?/i))) {
      const column = table.columns.get(m[1].toLowerCase());
      if (column) { table.columns.delete(m[1].toLowerCase()); table.columns.set(m[2].toLowerCase(), column); }
    } else if ((m = action.match(/^alter\s+(?:column\s+)?"?([a-z0-9_]+)"?\s+(set|drop)\s+(not\s+null|default)/i))) {
      const column = table.columns.get(m[1].toLowerCase()), on = m[2].toLowerCase() === "set";
      if (column && /default/i.test(m[3])) Object.assign(column, { filled: on, default: on ? action.slice(m[0].length).trim().split("::")[0] : null });
      else if (column) column.nullable = !on;
    }
  };

  const STATEMENT = new RegExp([
    String.raw`create\s+table\s+(?:if\s+not\s+exists\s+)?${NAME}\s*\(`,
    String.raw`alter\s+table\s+(?:if\s+exists\s+)?(?:only\s+)?${NAME}\s+([^;]*)`,
    String.raw`create\s+unique\s+index\s+(?:concurrently\s+)?(?:if\s+not\s+exists\s+)?"?[a-z0-9_]+"?\s+on\s+${NAME}\s*(?:using\s+btree\s*)?\(`,
    String.raw`create\s+type\s+${NAME}\s+as\s+enum\s*\(`,
    String.raw`alter\s+type\s+${NAME}\s+add\s+value\s+(?:if\s+not\s+exists\s+)?'([^']*)'`,
    String.raw`drop\s+table\s+(?:if\s+exists\s+)?${NAME}`,
    String.raw`create\s+(?:or\s+replace\s+)?view\s+${NAME}`,
  ].join("|"), "gi");

  for (const file of files) {
    const sql = withoutComments(fs.readFileSync(path.join(dir, file), "utf8"));
    for (const m of sql.matchAll(STATEMENT)) {
      const [, created, altered, actions, indexed, enumName, extended, value, dropped, view] = m;
      const end = m.index + m[0].length;
      if (created) {
        const name = created.toLowerCase();
        if (tables.has(name)) continue; // "if not exists": the first one stands
        const table = { columns: new Map(), unique: [] };
        tables.set(name, table);
        const parts = splitTopLevel(insideBrackets(sql, end - 1)[0]);
        for (const part of parts) if (!NOT_A_COLUMN.test(part)) addColumn(table, part);
        for (const part of parts) if (NOT_A_COLUMN.test(part)) addRule(table, part);
      } else if (altered) {
        const name = altered.toLowerCase(), table = tables.get(name);
        if (table) for (const action of splitTopLevel(actions)) alter(table, name, action);
      } else if (indexed) {
        const [list, after] = insideBrackets(sql, end - 1);
        // A rule that covers only some rows can't be named by an upsert.
        if (!/^\s*(?:nulls\s+(?:not\s+)?distinct\s*)?where\b/i.test(sql.slice(after))) tables.get(indexed.toLowerCase())?.unique.push(columnNames(list));
      } else if (enumName) {
        if (!enums.has(enumName.toLowerCase())) enums.set(enumName.toLowerCase(), new Set([...insideBrackets(sql, end - 1)[0].matchAll(/'([^']*)'/g)].map((v) => v[1])));
      } else if (extended) enums.get(extended.toLowerCase())?.add(value);
      else if (dropped) tables.delete(dropped.toLowerCase());
      else if (view) views.add(view.toLowerCase());
    }
  }
  return { tables, enums, views, files: files.length };
}

module.exports = { readMigrationSchema };
