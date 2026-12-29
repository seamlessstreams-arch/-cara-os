/**
 * Wording Cara has drafted for a manager to decide on: oversight reviews and
 * summaries of a child's voice. Server only.
 *
 * Cara's wording is never final by itself. A manager approves it, rewords it,
 * rejects it or asks for it to be rewritten, and every step is kept with who and
 * when. Approved and rejected are final.
 */

import { NextResponse } from "next/server";
import { InputError } from "@/lib/http/input-error";
import { readChoice, textOf } from "@/lib/recording/read-input";
import type { RawClient } from "@/lib/supabase/loose-client";
import { createServerClient, isSupabaseEnabled } from "@/lib/supabase/server";
import { generateId } from "@/lib/utils";

// These tables are not in the generated Database type, so the client is untyped
// and their own rules are what a row is checked against.
export type DraftRow = Record<string, unknown>;

export interface Actor { userId: string; role: string }

export interface DraftKind {
  table: string;
  history: string;
  /** The history column naming the draft. */
  key: string;
  /** How the screen names each piece of wording, and the column it is kept in. */
  wording: Record<string, string>;
}

/** The database, or null in the demo, where a draft is shown but not kept. */
export const draftDatabase = () => (isSupabaseEnabled() ? (createServerClient() as RawClient | null) : null);

export const notKept = (what: string) => NextResponse.json(
  { error: `${what} are not kept in the demo.`, configured: false, supabaseRequired: true }, { status: 503 },
);

/** The rows a query gave back, or the database's refusal thrown. */
export async function run(query: PromiseLike<{ data: DraftRow[] | null; error: unknown }>): Promise<DraftRow[]> {
  const { data, error } = await query;
  if (error) throw error;
  return data ?? [];
}

export async function logDraftEvent(
  db: RawClient, kind: DraftKind, id: string, actor: Actor, eventType: string, detail: Record<string, unknown>,
) {
  await run(db.from(kind.history).insert({
    id: generateId("aud"), [kind.key]: id, actor_user_id: actor.userId, actor_role: actor.role,
    event_type: eventType, event_detail: detail,
  }));
}

const DECISIONS = ["approve", "edit", "reject", "request_rewrite"] as const;
const OPEN = ["draft", "rewrite_requested"];

/** Keeps a manager's decision on a draft, and answers with the draft as it now stands. */
export async function decideDraft(
  db: RawClient, kind: DraftKind, id: string, actor: Actor, body: Record<string, unknown>,
): Promise<NextResponse> {
  const decision = readChoice(body.decision, DECISIONS, "decision");
  const wording: Record<string, string> = {};
  for (const [name, column] of Object.entries(kind.wording)) {
    const text = textOf(body[name]);
    if (text) wording[column] = text;
  }
  const reworded = Object.keys(wording);
  const now = new Date().toISOString();
  let changes: DraftRow;
  let event: string;
  const detail: DraftRow = { decision };

  switch (decision) {
    case "approve":
      changes = { status: "approved", approved_at: now, approved_by: actor.userId, ...wording };
      event = "approved";
      if (reworded.length > 0) detail.editedOnApproval = true;
      break;
    case "edit":
      if (reworded.length === 0) throw new InputError("There is no new wording to save.");
      changes = { status: "draft", ...wording };
      event = "edited";
      detail.editedFields = reworded;
      break;
    case "reject": {
      const reason = textOf(body.rejectionReason);
      if (!reason) throw new InputError("Please say why you are rejecting it.");
      changes = { status: "rejected", rejection_reason: reason, rejected_at: now, rejected_by: actor.userId };
      event = "rejected";
      detail.rejectionReason = reason;
      break;
    }
    case "request_rewrite": {
      const instructions = textOf(body.rewriteInstructions);
      if (!instructions) throw new InputError("Please say what needs to be rewritten.");
      changes = { status: "rewrite_requested", rewrite_instructions: instructions };
      event = "rewrite_requested";
      detail.rewriteInstructions = instructions;
      break;
    }
  }

  const [draft] = await run(
    db.from(kind.table).update({ ...changes, updated_at: now }).eq("id", id).in("status", OPEN).select(),
  );
  if (!draft) {
    const [found] = await run(db.from(kind.table).select("*").eq("id", id));
    return found
      ? NextResponse.json({ error: `This has already been ${found.status}.` }, { status: 409 })
      : NextResponse.json({ error: "Not found." }, { status: 404 });
  }

  // The decision stands, with who and when on the draft, even if this entry is refused.
  const not_updated: string[] = [];
  await logDraftEvent(db, kind, id, actor, event, detail).catch(() => {
    not_updated.push("The decision could not be added to its history.");
  });
  return NextResponse.json({ data: { draft, decision }, not_updated });
}
