// ══════════════════════════════════════════════════════════════════════════════
// A stand-in for live storage that refuses what live storage refuses.
//
// fake-supabase.ts answers "saved" to anything, so a test against it can't show a
// record being lost. This one keeps the rows it is given, and knows every table,
// column, required column, list of allowed values and no-duplicates rule from
// supabase/migrations. A write the real database would turn down is turned down
// here with the same code, and handed back in `error` rather than thrown.
//
//   vi.mock("@/lib/supabase/server", async () => (await import("@/lib/test-utils/strict-supabase")).strictSupabase());
//   import { storage } from "@/lib/test-utils/strict-supabase";
//
//   storage.add("staff_members", { … });     // what is there to begin with
//   storage.rows("incidents");               // what was really stored
//   storage.refuse.add("tasks");             // what staff are told when a table fails
//
// Not modelled: CHECK rules, foreign keys, triggers, and reads that follow a link
// to another table (those throw, so a test can't pass by accident).
// ══════════════════════════════════════════════════════════════════════════════

import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";

type Row = Record<string, unknown>;
interface Column { type: string; nullable: boolean; filled: boolean; default: string | null; computed: boolean }
interface Schema { tables: Map<string, { columns: Map<string, Column>; unique: string[][] }>; enums: Map<string, Set<string>> }
interface Refusal { code: string; message: string; details: null; hint: null }

const { readMigrationSchema } = createRequire(import.meta.url)("../../../scripts/lib/migration-schema.js") as { readMigrationSchema: () => Schema };
const schema = readMigrationSchema();
const kept = new Map<string, Row[]>();

class Refused extends Error {
  constructor(readonly code: string, message: string) { super(message); }
}

/** Postgres takes the hyphens or leaves them. */
const UUID = /^[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}$/i;

function tableOf(name: string) {
  const table = schema.tables.get(name);
  if (!table) throw new Refused("PGRST205", `Could not find the table 'public.${name}' in the schema cache`);
  return table;
}

function columnOf(table: string, path: string): Column {
  const name = path.split("->")[0].split("::")[0].trim();
  const column = tableOf(table).columns.get(name);
  if (!column) throw new Refused("42703", `column ${table}.${name} does not exist`);
  return column;
}

/** Would the database read this value as this type? */
function fits(type: string, value: unknown): boolean {
  if (type.endsWith("[]")) return Array.isArray(value) && value.every((v) => fits(type.slice(0, -2), v));
  if (schema.enums.has(type)) return schema.enums.get(type)!.has(String(value));
  if (type === "uuid") return UUID.test(String(value));
  if (type === "date") return /^\d{4}-\d{2}-\d{2}/.test(String(value)) && !Number.isNaN(Date.parse(String(value)));
  if (type.startsWith("timestamp")) return !Number.isNaN(Date.parse(String(value)));
  if (type.startsWith("time")) return /^([01]?\d|2[0-4]):[0-5]\d/.test(String(value));
  if (/^(big|small)?int/.test(type)) return value !== "" && Number.isInteger(Number(value));
  if (/^(numeric|decimal|real|double|float)/.test(type)) return value !== "" && !Number.isNaN(Number(value));
  if (type === "boolean" || type === "bool") return typeof value === "boolean" || value === "true" || value === "false";
  return true;
}

function filledIn({ type, default: written }: Column): unknown {
  if (written === null || /^null$/i.test(written)) return null;
  if (/^(now|transaction_timestamp|clock_timestamp)/i.test(written)) return new Date().toISOString();
  if (/^current_date/i.test(written)) return new Date().toISOString().slice(0, 10);
  if (/uuid/i.test(written)) return randomUUID();
  if (!written.startsWith("'")) return /^(true|false)$/i.test(written) ? written.toLowerCase() === "true" : Number.isNaN(Number(written)) ? written : Number(written);
  const text = written.slice(1, -1);
  if (type.endsWith("[]")) return [];
  return type === "json" || type === "jsonb" ? JSON.parse(text) : text;
}

/** The row as it would be stored, or the refusal the database would answer with. */
function accept(table: string, given: Row, isNew: boolean): Row {
  const { columns } = tableOf(table);
  const row: Row = {};
  for (const [name, value] of Object.entries(given)) {
    const column = columns.get(name);
    if (!column) throw new Refused("PGRST204", `Could not find the '${name}' column of '${table}' in the schema cache`);
    if (column.computed) throw new Refused("428C9", `column "${name}" can only be updated to DEFAULT`);
    if (value !== null && !fits(column.type, value)) throw new Refused("22P02", `invalid input value for ${column.type}: "${String(value)}"`);
    row[name] = value;
  }
  if (isNew) for (const [name, column] of columns) if (!(name in row)) row[name] = filledIn(column);
  for (const [name, column] of columns) {
    if (name in row && row[name] === null && !column.nullable && !(isNew && column.filled && !(name in given))) {
      throw new Refused("23502", `null value in column "${name}" of relation "${table}" violates not-null constraint`);
    }
  }
  return worked(row);
}

/** The one column the database works out for itself: a person's full name. */
const worked = (row: Row): Row => ("full_name" in row && "first_name" in row ? { ...row, full_name: `${row.first_name} ${row.last_name}` } : row);

const same = (a: Row, b: Row, keys: string[]) => keys.every((k) => a[k] != null && String(a[k]) === String(b[k]));

function refuseDuplicate(table: string, row: Row, others: Row[]) {
  for (const keys of tableOf(table).unique) {
    if (others.some((other) => other !== row && same(other, row, keys))) {
      throw new Refused("23505", `duplicate key value violates unique constraint on ${table}(${keys.join(", ")})`);
    }
  }
}

function valueAt(row: Row, path: string): unknown {
  const [first, ...steps] = path.split("::")[0].split(/->>?/);
  return steps.reduce<unknown>((value, step) => (value as Row | null)?.[step] ?? null, row[first.trim()]);
}

const compare = (a: unknown, b: unknown) =>
  typeof a === "number" ? a - Number(b) : String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0;

function contains(stored: unknown, wanted: unknown): boolean {
  const want = typeof wanted === "string" ? JSON.parse(wanted) : wanted;
  if (Array.isArray(want)) return Array.isArray(stored) && want.every((w) => stored.some((s) => JSON.stringify(s) === JSON.stringify(w)));
  return !!stored && Object.entries(want as Row).every(([k, v]) => JSON.stringify((stored as Row)[k]) === JSON.stringify(v));
}

function test(op: string, stored: unknown, value: unknown): boolean {
  if (op === "is") return value === null || value === "null" ? stored == null : String(stored) === String(value);
  if (op === "in") return (value as unknown[]).some((v) => stored != null && String(v) === String(stored));
  if (stored == null) return false; // nothing compares with null
  if (op === "eq") return String(stored) === String(value);
  if (op === "neq") return String(stored) !== String(value);
  if (op === "gt") return compare(stored, value) > 0;
  if (op === "gte") return compare(stored, value) >= 0;
  if (op === "lt") return compare(stored, value) < 0;
  if (op === "lte") return compare(stored, value) <= 0;
  if (op === "contains" || op === "cs") return contains(stored, value);
  if (op === "like" || op === "ilike") {
    const pattern = String(value).replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/[%*]/g, "[\\s\\S]*").replace(/_/g, ".");
    return new RegExp(`^${pattern}$`, op === "ilike" ? "i" : "").test(String(stored));
  }
  throw new Error(`strict-supabase: "${op}" is not supported yet`);
}

interface Answer { data: unknown; error: Refusal | null; count: number | null; status: number }

class Query implements PromiseLike<Answer> {
  private op: "select" | "insert" | "upsert" | "update" | "delete" = "select";
  private payload: unknown = null;
  private columns: string | null = null;
  private where: ((row: Row) => boolean)[] = [];
  private sort: { path: string; up: boolean }[] = [];
  private from = 0;
  private to = 999; // the real one never answers with more than 1,000
  private one: "exactly" | "at most" | null = null;
  private counting = false;
  private headOnly = false;
  private onConflict: string[] = ["id"];
  private skipExisting = false;
  private problem: Refused | null = null;

  constructor(private readonly table: string) {}

  private filter_(path: string, op: string, value: unknown, not = false) {
    try {
      const type = columnOf(this.table, path).type;
      const values = op === "in" ? (value as unknown[]) : [value];
      if (!path.includes("->") && ["eq", "neq", "gt", "gte", "lt", "lte", "in"].includes(op)) {
        for (const v of values) if (v !== null && !fits(type, v)) throw new Refused("22P02", `invalid input syntax for type ${type}: "${String(v)}"`);
      }
      this.where.push((row) => test(op, valueAt(row, path), value) !== not);
    } catch (err) {
      if (!(err instanceof Refused)) throw err;
      this.problem ??= err;
    }
    return this;
  }
  eq(path: string, value: unknown) { return this.filter_(path, "eq", value); }
  neq(path: string, value: unknown) { return this.filter_(path, "neq", value); }
  gt(path: string, value: unknown) { return this.filter_(path, "gt", value); }
  gte(path: string, value: unknown) { return this.filter_(path, "gte", value); }
  lt(path: string, value: unknown) { return this.filter_(path, "lt", value); }
  lte(path: string, value: unknown) { return this.filter_(path, "lte", value); }
  in(path: string, value: unknown[]) { return this.filter_(path, "in", value); }
  is(path: string, value: unknown) { return this.filter_(path, "is", value); }
  like(path: string, value: string) { return this.filter_(path, "like", value); }
  ilike(path: string, value: string) { return this.filter_(path, "ilike", value); }
  contains(path: string, value: unknown) { return this.filter_(path, "contains", value); }
  not(path: string, op: string, value: unknown) { return this.filter_(path, op, value, true); }
  filter(path: string, op: string, value: unknown) { return this.filter_(path, op, value); }
  match(values: Row) { for (const [k, v] of Object.entries(values)) this.eq(k, v); return this; }
  or(list: string) {
    const parts = list.split(",").map((part) => part.trim().match(/^([^.]+)\.(not\.)?([a-z]+)\.([\s\S]*)$/));
    if (parts.some((p) => !p)) throw new Error(`strict-supabase: can't read or(${list})`);
    const before = this.where;
    const any = parts.map((p) => { this.where = []; this.filter_(p![1], p![3], p![3] === "is" && p![4] === "null" ? null : p![4], !!p![2]); return this.where[0]; });
    this.where = [...before, (row) => any.some((passes) => passes?.(row))];
    return this;
  }
  order(path: string, options?: { ascending?: boolean }) {
    try { columnOf(this.table, path); this.sort.push({ path, up: options?.ascending !== false }); } catch (err) { this.problem ??= err as Refused; }
    return this;
  }
  limit(n: number) { this.to = Math.min(this.to, this.from + n - 1); return this; }
  range(from: number, to: number) { this.from = from; this.to = Math.min(to, from + 999); return this; }
  single() { this.one = "exactly"; return this; }
  maybeSingle() { this.one = "at most"; return this; }
  select(columns = "*", options?: { count?: string; head?: boolean }) {
    if (columns.includes("(")) throw new Error(`strict-supabase: "${columns}" follows a link to another table, which isn't supported yet`);
    this.columns = columns;
    this.counting = !!options?.count;
    this.headOnly = !!options?.head;
    return this;
  }
  insert(payload: unknown) { this.op = "insert"; this.payload = payload; return this; }
  update(payload: unknown) { this.op = "update"; this.payload = payload; return this; }
  delete() { this.op = "delete"; return this; }
  upsert(payload: unknown, options?: { onConflict?: string; ignoreDuplicates?: boolean }) {
    this.op = "upsert";
    this.payload = payload;
    this.onConflict = (options?.onConflict ?? "id").split(",").map((c) => c.trim());
    this.skipExisting = !!options?.ignoreDuplicates;
    return this;
  }

  private write(rows: Row[]): Row[] {
    if (storage.refuse.has(this.table)) throw new Refused("42501", `permission denied for table ${this.table}`);
    // What travels is JSON: anything undefined never arrives.
    const sent = this.payload === null ? null : (JSON.parse(JSON.stringify(this.payload)) as Row | Row[]);
    const matching = rows.filter((row) => this.where.every((passes) => passes(row)));

    if (this.op === "delete") {
      kept.set(this.table, rows.filter((row) => !matching.includes(row)));
      return matching;
    }
    if (this.op === "update") {
      const change = accept(this.table, sent as Row, false);
      const after = matching.map((row) => worked({ ...row, ...change }));
      const others = rows.filter((row) => !matching.includes(row));
      after.forEach((row, i) => refuseDuplicate(this.table, row, [...others, ...after.slice(0, i)]));
      matching.forEach((row, i) => Object.assign(row, after[i]));
      return matching;
    }

    // In a list, a field only some rows have is sent as null for the others.
    const list = [sent].flat() as Row[];
    const keys = Array.isArray(sent) ? [...new Set(list.flatMap((row) => Object.keys(row)))] : null;
    if (this.op === "upsert" && !tableOf(this.table).unique.some((u) => [...u].sort().join() === [...this.onConflict].sort().join())) {
      throw new Refused("42P10", "there is no unique or exclusion constraint matching the ON CONFLICT specification");
    }
    const next = [...rows], written: Row[] = [];
    for (const item of list) {
      const given = keys ? Object.fromEntries(keys.map((k) => [k, item[k] ?? null])) : item;
      const row = accept(this.table, given, true);
      const existing = this.op === "upsert" ? next.findIndex((other) => same(other, row, this.onConflict)) : -1;
      if (existing >= 0 && this.skipExisting) continue;
      const stored = existing >= 0 ? { ...next[existing], ...given } : row;
      refuseDuplicate(this.table, stored, next.filter((_, i) => i !== existing));
      if (existing >= 0) next[existing] = stored; else next.push(stored);
      written.push(stored);
    }
    kept.set(this.table, next);
    return written;
  }

  private shown(row: Row): Row {
    const copy = structuredClone(row);
    if (!this.columns || this.columns.trim() === "*") return copy;
    return Object.assign({}, ...this.columns.split(",").map((part) => {
      if (part.trim() === "*") return copy;
      const [alias, path] = part.includes(":") && !part.includes("::") ? part.split(":").map((p) => p.trim()) : [null, part.trim()];
      columnOf(this.table, path);
      return { [alias ?? path.split("::")[0].split(/->>?/).at(-1)!]: valueAt(copy, path) };
    }));
  }

  private answer(): Answer {
    try {
      if (this.problem) throw this.problem;
      tableOf(this.table);
      const rows = kept.get(this.table) ?? [];
      let found: Row[];
      if (this.op === "select") {
        if (storage.unreadable.has(this.table)) throw new Refused("57014", "canceling statement due to statement timeout");
        found = rows.filter((row) => this.where.every((passes) => passes(row)));
        for (const { path, up } of [...this.sort].reverse()) {
          found = [...found].sort((a, b) => { const x = valueAt(a, path), y = valueAt(b, path); return x == null || y == null ? (x == null ? 1 : 0) - (y == null ? 1 : 0) : compare(x, y) * (up ? 1 : -1); });
        }
      } else found = this.write(rows);

      const count = this.counting ? found.length : null;
      if (this.op !== "select" && this.columns === null) return { data: null, error: null, count, status: 204 };
      const data = found.slice(this.from, this.to + 1).map((row) => this.shown(row));
      if (this.headOnly) return { data: null, error: null, count, status: 200 };
      if (!this.one) return { data, error: null, count, status: 200 };
      if (data.length > 1 || (data.length === 0 && this.one === "exactly")) throw new Refused("PGRST116", `The result contains ${data.length} rows`);
      return { data: data[0] ?? null, error: null, count, status: 200 };
    } catch (err) {
      if (!(err instanceof Refused)) throw err;
      return { data: null, error: { code: err.code, message: err.message, details: null, hint: null }, count: null, status: 400 };
    }
  }

  then<A = Answer, B = never>(done?: ((value: Answer) => A | PromiseLike<A>) | null, failed?: ((reason: unknown) => B | PromiseLike<B>) | null): Promise<A | B> {
    return new Promise<Answer>((resolve) => resolve(this.answer())).then(done, failed);
  }
}

export const storage = {
  /** Tables whose writes are turned down, and whose reads fail. */
  refuse: new Set<string>(),
  unreadable: new Set<string>(),
  /** What is stored now. */
  rows: (table: string): Row[] => { tableOf(table); return structuredClone(kept.get(table) ?? []); },
  /** Puts rows in directly, through the same checks as any other write. */
  add(table: string, ...rows: Row[]) {
    for (const given of rows) {
      const row = accept(table, given, true);
      refuseDuplicate(table, row, kept.get(table) ?? []);
      kept.set(table, [...(kept.get(table) ?? []), row]);
    }
  },
  clear() { kept.clear(); this.refuse.clear(); this.unreadable.clear(); },
};

/** What to hand vi.mock for "@/lib/supabase/server". */
export const strictSupabase = () => ({
  createServerClient: () => ({ from: (table: string) => new Query(table) }),
  isSupabaseEnabled: () => true,
});
