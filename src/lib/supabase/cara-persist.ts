// ══════════════════════════════════════════════════════════════════════════════
// CARA — Cara Studio's log: each thing it wrote, and each safety flag it raised
//
// Both tables (migration 411) are only ever added to. A failed read throws, so
// the screen says it couldn't look rather than "no flags". A refused entry goes
// in the server log: what Cara wrote is stored by then, and staff should get it.
// ══════════════════════════════════════════════════════════════════════════════

import { isSupabaseEnabled, createServerClient } from "./server";
import { idOrNull, logRecordingFailure, RecordingError } from "./recording";
import { toUUID } from "./id-mapping";
import { tenantHomeId } from "./tenant";
import type { CaraAiRun, CaraGuardrailEvent } from "@/lib/cara-studio/cara-types";
import type { RawClient } from "@/lib/supabase/loose-client";

/** The generated types don't know these two tables. Null in the demo. */
const database = () => (isSupabaseEnabled() ? (createServerClient() as unknown as RawClient | null) : null);

/** These columns only take a uuid. Live ids are; the demo's are mapped. */
const uuidOf = (id: string | null) => idOrNull(toUUID(id));

/** Recent guardrail events for the home (live only), newest first. */
export async function getRecentCaraGuardrailEvents(limit = 30): Promise<CaraGuardrailEvent[]> {
  const db = database();
  if (!db) return [];
  const { data, error } = await db
    .from("cara_guardrail_events")
    .select("id, module, risk_type, severity, flagged_text, action_taken, user_id, child_id, created_at")
    .eq("home_id", tenantHomeId())
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) throw new RecordingError("cara_guardrail_events", error);
  return ((data ?? []) as Record<string, unknown>[]).map((r) => ({
    id: String(r.id ?? ""),
    user_id: (r.user_id as string) ?? "",
    child_id: (r.child_id as string | null) ?? null,
    module: r.module as CaraGuardrailEvent["module"],
    risk_type: String(r.risk_type ?? ""),
    severity: r.severity as CaraGuardrailEvent["severity"],
    flagged_text: String(r.flagged_text ?? ""),
    action_taken: r.action_taken as CaraGuardrailEvent["action_taken"],
    created_at: String(r.created_at ?? ""),
  }));
}

/** Recent AI runs for the home (live only), newest first. The stored row packs
 *  identity/summary into input_context and the output id into output, so this
 *  reverses that mapping; llm_used isn't persisted and is inferred from the model. */
export async function getRecentCaraAiRuns(limit = 30): Promise<CaraAiRun[]> {
  const db = database();
  if (!db) return [];
  const { data, error } = await db
    .from("cara_ai_runs")
    .select("id, module, prompt_type, input_context, output, safety_flags, model_used, human_review_required, created_at")
    .eq("home_id", tenantHomeId())
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) throw new RecordingError("cara_ai_runs", error);
  return ((data ?? []) as Record<string, unknown>[]).map((r) => {
    const ctx = (r.input_context ?? {}) as { summary?: string; user?: string; child?: string | null };
    const out = (r.output ?? {}) as { output_id?: string | null };
    const model = String(r.model_used ?? "");
    return {
      id: String(r.id ?? ""),
      user_id: ctx.user ?? "",
      child_id: ctx.child ?? null,
      module: r.module as CaraAiRun["module"],
      prompt_type: String(r.prompt_type ?? ""),
      input_summary: ctx.summary ?? "",
      output_id: out.output_id ?? null,
      safety_flags: (r.safety_flags as string[]) ?? [],
      model_used: model,
      llm_used: model !== "" && model !== "stub" && model !== "deterministic",
      human_review_required: Boolean(r.human_review_required),
      created_at: String(r.created_at ?? ""),
    };
  });
}

export async function persistCaraAiRun(r: CaraAiRun): Promise<void> {
  const { error } = (await database()?.from("cara_ai_runs").insert({
    home_id: tenantHomeId(),
    user_id: uuidOf(r.user_id),
    child_id: uuidOf(r.child_id),
    module: r.module,
    prompt_type: r.prompt_type,
    input_context: { summary: r.input_summary, user: r.user_id, child: r.child_id },
    output: { output_id: r.output_id },
    safety_flags: r.safety_flags,
    model_used: r.model_used,
    human_review_required: r.human_review_required,
    created_at: r.created_at,
  })) ?? { error: null };
  if (error) logRecordingFailure("Cara run not logged", new RecordingError("cara_ai_runs", error));
}

/** The text keeps the ids too, so a flag about a child can be found either way. */
export async function persistCaraGuardrailEvent(e: CaraGuardrailEvent): Promise<void> {
  const { error } = (await database()?.from("cara_guardrail_events").insert({
    home_id: tenantHomeId(),
    user_id: uuidOf(e.user_id),
    child_id: uuidOf(e.child_id),
    module: e.module,
    risk_type: e.risk_type,
    severity: e.severity,
    flagged_text: `${e.flagged_text} [user:${e.user_id}${e.child_id ? ` child:${e.child_id}` : ""}]`,
    action_taken: e.action_taken,
    created_at: e.created_at,
  })) ?? { error: null };
  if (error) logRecordingFailure("Cara safety flag not logged", new RecordingError("cara_guardrail_events", error));
}
