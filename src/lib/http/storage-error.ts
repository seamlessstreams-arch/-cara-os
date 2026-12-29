// ─────────────────────────────────────────────────────────────────────────────
// Honest failure for a storage read/write that the database rejected.
//
// The routes that persist to Supabase used to answer a failed query with a bare
//   { error: "A server error occurred." }  → 500
// which tells the manager nothing and, on a page with several such calls, takes
// the whole screen down with no clue which feature is unavailable or why.
//
// The one thing this must never do is answer with empty data. An empty list
// renders as "nothing recorded yet", which is a claim about the home — the
// fabricated-absence prohibition. A failed read means we could not look, and
// the response has to say exactly that.
//
// So: 503 (the storage is unavailable, the code is fine), no data field at all,
// and flags the UI can branch on — `storage_unavailable` to distinguish this
// from a genuine fault, `storage_missing` when Postgres says the table or
// column simply is not there (the usual cause: a migration applied to one
// environment but not another).
// ─────────────────────────────────────────────────────────────────────────────

import { NextResponse } from "next/server";
import { isMissingTableError } from "@/lib/supabase/table-probe";
import { databaseErrorCode, logRecordingFailure, recordingFailureReason } from "@/lib/supabase/recording";
import { errorMessage } from "@/lib/http/error-message";
import { InputError } from "@/lib/http/input-error";

/** Postgres / PostgREST codes meaning "the thing you queried does not exist". */
const MISSING_STORAGE_CODES = new Set([
  "42P01", // undefined_table
  "42703", // undefined_column
  "PGRST202", // schema cache: function not found
  "PGRST204", // schema cache: column not found
  "PGRST205", // schema cache: table not found
]);

export type StorageQueryError = {
  message?: string;
  code?: string;
  details?: string;
  hint?: string;
} | null;

/**
 * Build the response for a storage read/write the database refused.
 *
 * `feature` names the thing the caller was trying to read, in the manager's
 * words ("manager attention items"), so the message is actionable on screen.
 * The Postgres code travels with it because it is machine-readable and carries
 * no record content; the full error is logged server-side only.
 */
export function storageFailure(feature: string, error: StorageQueryError): NextResponse {
  const code = error?.code ?? null;
  // "Missing" means the relation is not set up here, not that the server broke.
  // Detect it by code OR by message: a service that flattens a PostgREST error
  // to its `.message` string drops the code, but the message still says "could
  // not find the table …" — and without this the manager would see that as a
  // generic failure rather than the actionable "not set up in this environment".
  const missing =
    (code !== null && MISSING_STORAGE_CODES.has(code)) || isMissingTableError(error);

  console.error(`[api] storage failure — ${feature}:`, error);

  return NextResponse.json(
    {
      ok: false,
      error: missing
        ? `${feature} could not be loaded: its storage is not set up in this environment.`
        : `${feature} could not be loaded: the storage request failed.`,
      storage_unavailable: true,
      storage_missing: missing,
      code,
      feature,
    },
    { status: 503 },
  );
}

/** The same, from whatever a failed read threw. */
export function loadFailure(feature: string, err: unknown): NextResponse {
  return storageFailure(feature, { message: errorMessage(err), code: databaseErrorCode(err) ?? undefined });
}

/** A handler that shows something: whatever goes wrong is answered as "could not be loaded". */
export function loading<A extends unknown[]>(feature: string, handler: (...args: A) => Promise<Response>) {
  return async (...args: A): Promise<Response> => {
    try {
      return await handler(...args);
    } catch (err) {
      return loadFailure(feature, err);
    }
  };
}

/**
 * The same, for something staff were trying to SAVE. Screens show `error` as it
 * stands, so it opens with the one thing that matters: this is not stored.
 *
 * `what` starts the sentence ("This entry"). The reason names a database code
 * but never the record's contents, and neither does the log.
 *
 * Something the person can put right themselves (InputError) is not a storage
 * failure: it goes back as a 400 in its own words.
 */
export function saveFailure(what: string, err: unknown): NextResponse {
  if (err instanceof InputError) return NextResponse.json({ error: err.message }, { status: 400 });
  logRecordingFailure(`${what} not saved`, err);
  return NextResponse.json(
    {
      ok: false,
      error: `${what} has not been saved. ${recordingFailureReason(err)} Keep a copy of what you typed and tell your manager.`,
      storage_unavailable: true,
      code: databaseErrorCode(err),
    },
    { status: 503 },
  );
}

/** A handler that saves something: whatever goes wrong is answered as "not saved". */
export function saving<A extends unknown[]>(what: string, handler: (...args: A) => Promise<Response>) {
  return async (...args: A): Promise<Response> => {
    try {
      return await handler(...args);
    } catch (err) {
      return saveFailure(what, err);
    }
  };
}
