// ══════════════════════════════════════════════════════════════════════════════
// Cara — SAFEGUARDING SCAN LIVE SERVICE
//
// The live-tenant counterpart to the persistence side of
// lib/cara/cara-safeguarding-patterns.ts (the in-memory engine). The store is
// emptied on a live tenant, so the structured scan's output — detected patterns
// and the early warnings raised from them — is persisted here to
// cara_safeguarding_patterns / cara_early_warnings instead.
//
// The engine picks the path (createServerClient() → here, else in-memory) and
// hands us a non-null client, so every function below takes `sb: SB`.
//
// Honest-absence rule (copied from the suggested-records / Annex A services): a
// read or write that ERRORS throws, so a storage failure surfaces as a 503 rather
// than silently reading as "no patterns". An empty result with no error is a
// genuine zero.
//
// Idempotency is DB-enforced by two partial unique indexes (see the migration):
//   • one OPEN pattern per (home, pattern_type, child);
//   • one ACTIVE warning per (home, warning_type, child).
// A unique violation under a concurrent scan / auto-run is caught and merged into
// the row that won, so repeated scans never duplicate.
// ══════════════════════════════════════════════════════════════════════════════

import type { SB } from "@/lib/supabase/loose-client";
import type {
  CaraEarlyWarning,
  CaraPatternSeverity,
  CaraSafeguardingEvidenceRef,
  CaraSafeguardingPattern,
  CaraSafeguardingPatternType,
} from "@/types/cara-studio";

const PATTERNS = "cara_safeguarding_patterns";
const WARNINGS = "cara_early_warnings";

type Row = Record<string, unknown>;

const str = (v: unknown): string => (v == null ? "" : String(v));
const nullableStr = (v: unknown): string | null => (v == null ? null : String(v));
const errCode = (e: { code?: string; message?: string } | null): string =>
  (e && (e.code ?? e.message)) || "unknown";
const isUniqueViolation = (e: { code?: string } | null): boolean =>
  Boolean(e) && e!.code === "23505";

// ── Row ↔ type mappers ────────────────────────────────────────────────────────

function mapPatternRow(r: Row): CaraSafeguardingPattern {
  return {
    id: str(r.id),
    home_id: str(r.home_id),
    child_id: nullableStr(r.child_id),
    pattern_type: str(r.pattern_type) as CaraSafeguardingPatternType,
    title: str(r.title),
    description: str(r.description),
    severity: (str(r.severity) || "low") as CaraPatternSeverity,
    window_start: str(r.window_start),
    window_end: str(r.window_end),
    evidence_refs: Array.isArray(r.evidence_refs)
      ? (r.evidence_refs as CaraSafeguardingEvidenceRef[])
      : [],
    reflective_prompt: str(r.reflective_prompt),
    status: (str(r.status) || "open") as CaraSafeguardingPattern["status"],
    acknowledged_by: nullableStr(r.acknowledged_by),
    acknowledged_at: nullableStr(r.acknowledged_at),
    resolution_note: nullableStr(r.resolution_note),
    is_ai_draft: r.is_ai_draft !== false,
    detected_at: str(r.detected_at),
  };
}

function mapWarningRow(r: Row): CaraEarlyWarning {
  return {
    id: str(r.id),
    home_id: str(r.home_id),
    child_id: nullableStr(r.child_id),
    source_pattern_id: nullableStr(r.source_pattern_id),
    warning_type: str(r.warning_type) as CaraSafeguardingPatternType,
    title: str(r.title),
    rationale: str(r.rationale),
    severity: (str(r.severity) || "low") as CaraPatternSeverity,
    recommended_action: str(r.recommended_action),
    status: (str(r.status) || "active") as CaraEarlyWarning["status"],
    acknowledged_by: nullableStr(r.acknowledged_by),
    acknowledged_at: nullableStr(r.acknowledged_at),
    closed_by: nullableStr(r.closed_by),
    closed_at: nullableStr(r.closed_at),
    closure_note: nullableStr(r.closure_note),
    is_ai_draft: r.is_ai_draft !== false,
    created_at: str(r.created_at),
  };
}

function toPatternRow(data: Omit<CaraSafeguardingPattern, "id">): Row {
  return {
    home_id: data.home_id,
    child_id: data.child_id,
    pattern_type: data.pattern_type,
    title: data.title,
    description: data.description,
    severity: data.severity,
    window_start: data.window_start,
    window_end: data.window_end,
    evidence_refs: data.evidence_refs,
    reflective_prompt: data.reflective_prompt,
    status: data.status,
    acknowledged_by: data.acknowledged_by,
    acknowledged_at: data.acknowledged_at,
    resolution_note: data.resolution_note,
    is_ai_draft: data.is_ai_draft,
    detected_at: data.detected_at,
  };
}

// ── Safeguarding patterns ─────────────────────────────────────────────────────

/** Every pattern for a home, newest-detected first. The route filters by
 *  status/severity/child in memory (volumes are small). */
export async function loadPatternsLive(
  sb: SB,
  homeId: string,
): Promise<CaraSafeguardingPattern[]> {
  const { data, error } = await sb
    .from(PATTERNS)
    .select("*")
    .eq("home_id", homeId)
    .order("detected_at", { ascending: false });
  if (error) throw new Error(`[safeguarding-scan] list patterns failed: ${errCode(error)}`);
  return ((data ?? []) as Row[]).map(mapPatternRow);
}

export async function findOpenPatternsLive(
  sb: SB,
  homeId: string,
): Promise<CaraSafeguardingPattern[]> {
  const { data, error } = await sb
    .from(PATTERNS)
    .select("*")
    .eq("home_id", homeId)
    .eq("status", "open");
  if (error) throw new Error(`[safeguarding-scan] list open patterns failed: ${errCode(error)}`);
  return ((data ?? []) as Row[]).map(mapPatternRow);
}

export async function findPatternByIdLive(
  sb: SB,
  id: string,
): Promise<CaraSafeguardingPattern | null> {
  const { data, error } = await sb.from(PATTERNS).select("*").eq("id", id).limit(1);
  if (error) throw new Error(`[safeguarding-scan] get pattern failed: ${errCode(error)}`);
  const row = Array.isArray(data) ? (data[0] as Row | undefined) : undefined;
  return row ? mapPatternRow(row) : null;
}

async function findOpenPatternLive(
  sb: SB,
  homeId: string,
  patternType: string,
  childId: string | null,
): Promise<CaraSafeguardingPattern | null> {
  let query = sb
    .from(PATTERNS)
    .select("*")
    .eq("home_id", homeId)
    .eq("pattern_type", patternType)
    .eq("status", "open");
  query = childId == null ? query.is("child_id", null) : query.eq("child_id", childId);
  const { data, error } = await query.limit(1);
  if (error) throw new Error(`[safeguarding-scan] find open pattern failed: ${errCode(error)}`);
  const row = Array.isArray(data) ? (data[0] as Row | undefined) : undefined;
  return row ? mapPatternRow(row) : null;
}

export async function createPatternLive(
  sb: SB,
  data: Omit<CaraSafeguardingPattern, "id">,
): Promise<CaraSafeguardingPattern> {
  const { data: ins, error } = await sb
    .from(PATTERNS)
    .insert(toPatternRow(data))
    .select("*")
    .single();
  if (error) {
    // A concurrent scan inserted the same open (home, type, child) first — merge
    // the fresh evidence into the row that won instead of duplicating.
    if (isUniqueViolation(error)) {
      const existing = await findOpenPatternLive(
        sb,
        data.home_id,
        data.pattern_type,
        data.child_id,
      );
      if (existing) {
        const merged = await patchPatternLive(sb, existing.id, {
          title: data.title,
          description: data.description,
          severity: data.severity,
          evidence_refs: data.evidence_refs,
          window_start: data.window_start,
          window_end: data.window_end,
          detected_at: data.detected_at,
        });
        if (merged) return merged;
      }
    }
    throw new Error(`[safeguarding-scan] create pattern failed: ${errCode(error)}`);
  }
  return mapPatternRow(ins as Row);
}

export async function patchPatternLive(
  sb: SB,
  id: string,
  patch: Partial<CaraSafeguardingPattern>,
): Promise<CaraSafeguardingPattern | null> {
  const { data, error } = await sb
    .from(PATTERNS)
    .update(patch as Row)
    .eq("id", id)
    .select("*");
  if (error) throw new Error(`[safeguarding-scan] patch pattern failed: ${errCode(error)}`);
  const row = Array.isArray(data) ? (data[0] as Row | undefined) : undefined;
  return row ? mapPatternRow(row) : null;
}

// ── Early warnings ────────────────────────────────────────────────────────────

export async function loadWarningsLive(
  sb: SB,
  homeId: string,
): Promise<CaraEarlyWarning[]> {
  const { data, error } = await sb
    .from(WARNINGS)
    .select("*")
    .eq("home_id", homeId)
    .order("created_at", { ascending: false });
  if (error) throw new Error(`[safeguarding-scan] list warnings failed: ${errCode(error)}`);
  return ((data ?? []) as Row[]).map(mapWarningRow);
}

export async function findActiveWarningsLive(
  sb: SB,
  homeId: string,
): Promise<CaraEarlyWarning[]> {
  const { data, error } = await sb
    .from(WARNINGS)
    .select("*")
    .eq("home_id", homeId)
    .eq("status", "active");
  if (error) throw new Error(`[safeguarding-scan] list active warnings failed: ${errCode(error)}`);
  return ((data ?? []) as Row[]).map(mapWarningRow);
}

export async function findWarningByIdLive(
  sb: SB,
  id: string,
): Promise<CaraEarlyWarning | null> {
  const { data, error } = await sb.from(WARNINGS).select("*").eq("id", id).limit(1);
  if (error) throw new Error(`[safeguarding-scan] get warning failed: ${errCode(error)}`);
  const row = Array.isArray(data) ? (data[0] as Row | undefined) : undefined;
  return row ? mapWarningRow(row) : null;
}

async function findActiveWarningLive(
  sb: SB,
  homeId: string,
  warningType: string,
  childId: string | null,
): Promise<CaraEarlyWarning | null> {
  let query = sb
    .from(WARNINGS)
    .select("*")
    .eq("home_id", homeId)
    .eq("warning_type", warningType)
    .eq("status", "active");
  query = childId == null ? query.is("child_id", null) : query.eq("child_id", childId);
  const { data, error } = await query.limit(1);
  if (error) throw new Error(`[safeguarding-scan] find active warning failed: ${errCode(error)}`);
  const row = Array.isArray(data) ? (data[0] as Row | undefined) : undefined;
  return row ? mapWarningRow(row) : null;
}

export async function createWarningLive(
  sb: SB,
  data: Omit<CaraEarlyWarning, "id" | "created_at">,
): Promise<CaraEarlyWarning> {
  const { data: ins, error } = await sb
    .from(WARNINGS)
    .insert({
      home_id: data.home_id,
      child_id: data.child_id,
      source_pattern_id: data.source_pattern_id,
      warning_type: data.warning_type,
      title: data.title,
      rationale: data.rationale,
      severity: data.severity,
      recommended_action: data.recommended_action,
      status: data.status,
      acknowledged_by: data.acknowledged_by,
      acknowledged_at: data.acknowledged_at,
      closed_by: data.closed_by,
      closed_at: data.closed_at,
      closure_note: data.closure_note,
      is_ai_draft: data.is_ai_draft,
    })
    .select("*")
    .single();
  if (error) {
    // One active warning per (home, type, child): a concurrent scan already raised
    // it — return the existing one rather than duplicating.
    if (isUniqueViolation(error)) {
      const existing = await findActiveWarningLive(
        sb,
        data.home_id,
        data.warning_type,
        data.child_id,
      );
      if (existing) return existing;
    }
    throw new Error(`[safeguarding-scan] create warning failed: ${errCode(error)}`);
  }
  return mapWarningRow(ins as Row);
}

export async function patchWarningLive(
  sb: SB,
  id: string,
  patch: Partial<CaraEarlyWarning>,
): Promise<CaraEarlyWarning | null> {
  const { data, error } = await sb
    .from(WARNINGS)
    .update(patch as Row)
    .eq("id", id)
    .select("*");
  if (error) throw new Error(`[safeguarding-scan] patch warning failed: ${errCode(error)}`);
  const row = Array.isArray(data) ? (data[0] as Row | undefined) : undefined;
  return row ? mapWarningRow(row) : null;
}
