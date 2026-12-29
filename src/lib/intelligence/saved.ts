// ══════════════════════════════════════════════════════════════════════════════
// CARA — COMPLAINTS, CARE PLANS, FAMILY CONTACT, DEBRIEFS (server only)
//
// These have an in-memory store of their own (intelligenceDb). This is the same
// set of functions reading from and writing to the live record, so routes use
// this and not intelligenceDb: that one alone loses everything at a restart.
// ══════════════════════════════════════════════════════════════════════════════

import { savedFunctions, type Awaitable } from "@/lib/db/saved-lists";
import { intelligenceDb, intelligenceStore } from "./store";
import { homeFor } from "@/lib/supabase/tenant";

type Db = typeof intelligenceDb;

/** The three whose list goes by another name. */
const LIST_NAME: Partial<Record<keyof Db, keyof typeof intelligenceStore>> = {
  patterns: "patternAlerts",
  relational: "relationalRecords",
  voice: "voiceRecords",
};

/** Changing a record can't move it to another home or alter who wrote it. */
type Patch = (id: string, changes: Record<string, unknown>) => unknown;
const keepingAuthor = (patch: Patch): Patch => (id, { id: _id, home_id: _home, created_at: _at, created_by: _by, ...changes }) => patch(id, changes);

/** Kept under this home, whatever the screen called it, or it would never be found again. */
type Create = (record: { home_id?: unknown }) => unknown;
const atThisHome = (create: Create): Create => (record) => create({ ...record, home_id: homeFor(record.home_id) });

function saved(name: keyof Db) {
  const list = LIST_NAME[name] ?? name;
  const functions = { ...intelligenceDb[name] } as Record<string, (...args: never[]) => unknown>;
  if (functions.patch) functions.patch = keepingAuthor(functions.patch as Patch);
  if (functions.create) functions.create = atThisHome(functions.create as Create);
  // Filed apart from the main store's lists: both have one called "complaints", and the two aren't alike.
  return savedFunctions({ holder: intelligenceStore, name: list, recordType: `intelligence:${list}` }, functions);
}

export const intelligenceDal = Object.fromEntries(
  (Object.keys(intelligenceDb) as (keyof Db)[]).map((name) => [name, saved(name)]),
) as { [K in keyof Db]: Awaitable<Db[K]> };
