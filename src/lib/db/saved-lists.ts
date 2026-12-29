// ══════════════════════════════════════════════════════════════════════════════
// CARA — LISTS THAT SAVE THEMSELVES (server only)
//
// Parts of Cara work on a plain list in memory: staying safe plans, complaints,
// care plans, shift patterns. In the demo that list is the data. On a live home
// it starts empty and is gone at the next restart, so what staff wrote was lost
// while the screen said it was saved.
//
// The code that works on these lists stays as it is. This loads the saved list
// first, and stores whatever changed before anyone is told it worked.
// ══════════════════════════════════════════════════════════════════════════════

import { tenantHomeId } from "@/lib/supabase/tenant";
import { changeLists, readList, type RecordItem } from "@/lib/supabase/recording";
import { isSupabaseEnabled } from "@/lib/supabase/server";
import { getStore } from "./store";

interface List {
  /** The object holding the list, and the list's name on it. */
  holder: object;
  name: string;
  /** What it is saved as (see readList). */
  recordType: string;
  /** The work only adds to the end, so what is already there needn't be read. */
  addOnly?: boolean;
}

/**
 * Run `work` on these lists and store what it changed. Throws when they can't be
 * read or a change can't be stored, so nobody is told something saved when it didn't.
 *
 * `work` must not wait for anything before it changes a list. While it waited,
 * another request could load the list afresh, and the change would be missed.
 */
export async function withSaved<T>(lists: List[], work: () => T): Promise<Awaited<T>> {
  if (!isSupabaseEnabled()) return await work();

  const saved = await Promise.all(lists.map((list) => (list.addOnly ? [] : readList(list.recordType))));
  const before = saved.map((items) => new Map(items.map((item) => [item.id, JSON.stringify(item)])));

  // From here to the last line of `changes` nothing waits, so no other request can
  // see these lists. What was in memory goes back afterwards: a report reading
  // memory by mistake finds nothing, as it always has, and not somebody's half list.
  const inMemory = lists.map(({ holder, name }) => (holder as Record<string, RecordItem[]>)[name]);
  lists.forEach(({ holder, name }, i) => { (holder as Record<string, RecordItem[]>)[name] = saved[i]; });
  const result = work();
  const changes = lists.map(({ holder, name, recordType }, i) => {
    const now = (holder as Record<string, RecordItem[]>)[name];
    (holder as Record<string, RecordItem[]>)[name] = inMemory[i];
    const kept = new Set(now.map((item) => item.id));
    return {
      list: recordType,
      added: now.filter((item) => !before[i].has(item.id)),
      changed: now.filter((item) => before[i].has(item.id) && before[i].get(item.id) !== JSON.stringify(item)),
      removedIds: [...before[i].keys()].filter((id) => !kept.has(id)),
    };
  });

  const answer = await result;
  await changeLists(changes);
  return answer;
}

type AnyFunction = (...args: never[]) => unknown;
export type Awaitable<T> = { [K in keyof T]: T[K] extends (...args: infer A) => infer R ? (...args: A) => Promise<Awaited<R>> : never };

/** What these lists call the functions that only ever add to the end. */
const ADDS = new Set(["create", "append"]);

/** The functions that work on a list, each reading and storing it as it runs. */
export function savedFunctions<T extends Record<keyof T, AnyFunction>>(list: List, functions: T): Awaitable<T> {
  const wrapped = Object.entries<AnyFunction>(functions).map(([key, run]) => {
    const lists = [{ ...list, addOnly: ADDS.has(key) }];
    return [key, (...args: never[]) => withSaved(lists, () => run(...args))];
  });
  return Object.fromEntries(wrapped) as Awaitable<T>;
}

// ── Lists in the main store ───────────────────────────────────────────────────

type Store = ReturnType<typeof getStore>;

/** The main store's lists whose items each have an id. */
export type SavedList = { [K in keyof Store]-?: NonNullable<Store[K]> extends { id: string }[] ? K : never }[keyof Store];

const inStore = (name: SavedList): List => ({ holder: getStore(), name, recordType: name });

export async function withSavedLists<T>(names: SavedList[], work: () => T): Promise<Awaited<T>> {
  return withSaved(names.map(inStore), work);
}

/** A `dal` entry for one of these lists, made from the functions that work on it. */
export function savedList<T extends Record<keyof T, AnyFunction>>(name: SavedList, functions: T): Awaitable<T> {
  return savedFunctions(inStore(name), functions);
}

// ── Settings kept as one object rather than a list ────────────────────────────

/** Null until somebody has saved some. */
export async function readSavedSettings<T extends object>(name: string): Promise<T | null> {
  const [settings] = await readList(name);
  return (settings as T | undefined) ?? null;
}

export async function saveSettings(name: string, settings: object): Promise<void> {
  const [existing] = await readList(name);
  const item = { ...settings, id: existing?.id ?? `${name}:${tenantHomeId()}` }; // one per home
  await changeLists([{ list: name, added: existing ? [] : [item], changed: existing ? [item] : [], removedIds: [] }]);
}
