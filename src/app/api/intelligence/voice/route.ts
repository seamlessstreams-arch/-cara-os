import { readJsonBody } from "@/lib/http/read-json";
import { NextRequest, NextResponse } from "next/server";
import { saving, storageFailure } from "@/lib/http/storage-error";
import { readPastDate, requireChild, requireText, textOf } from "@/lib/recording/read-input";
import { tenantHomeId } from "@/lib/supabase/tenant";
import { createServerClient, isSupabaseEnabled } from "@/lib/supabase/server";
import { writeIntelligenceAudit } from "@/lib/intelligence/audit";
import { intelligenceScope } from "@/lib/intelligence/request-scope";
import { voiceEntries, nextFallbackId } from "@/lib/intelligence/fallback-store";

import type { SB as LooseSupabase } from "@/lib/supabase/loose-client";

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const childId = searchParams.get("childId");
  // Live: the session's home, never ?homeId= (see request-scope.ts).
  const scope = await intelligenceScope(request, { homeId: searchParams.get("homeId") });
  if (scope instanceof NextResponse) return scope;
  const { homeId } = scope;
  const category = searchParams.get("category");

  if (!isSupabaseEnabled()) {
    let rows = [...voiceEntries];
    if (childId) rows = rows.filter((r) => r.child_id === childId);
    if (homeId) rows = rows.filter((r) => r.home_id === homeId);
    if (category) rows = rows.filter((r) => r.category === category);
    rows.sort((a, b) => b.entry_date.localeCompare(a.entry_date));
    return NextResponse.json({ ok: true, entries: rows, persisted: true });
  }

  const supabase = createServerClient() as unknown as LooseSupabase;
  let query = supabase.from("child_voice_entries").select("*").order("entry_date", { ascending: false });

  if (childId) query = query.eq("child_id", childId);
  if (homeId) query = query.eq("home_id", homeId);
  if (category) query = query.eq("category", category);

  const { data, error } = await query.limit(100);
  if (error) return storageFailure("Child voice records", error);

  return NextResponse.json({ ok: true, entries: data ?? [], persisted: true });
}

export const POST = saving("This voice entry", async (request: NextRequest) => {
  const parsed = await readJsonBody(request);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;
  const scope = await intelligenceScope(request, body);
  if (scope instanceof NextResponse) return scope;
  const { homeId, actorUserId, actorRole } = scope;
  const { summary, actionTaken, staffResponse, linkedRecordType, linkedRecordId } = body;
  const childId = await requireChild(body.childId);
  const category = requireText(body.category, "The category");
  const childWords = requireText(body.childWords, "What the child said");
  const entryDate = readPastDate(body.entryDate);

  if (!isSupabaseEnabled()) {
    const now = new Date().toISOString();
    const row = {
      id: nextFallbackId("v"),
      home_id: homeId ?? tenantHomeId(),
      child_id: childId,
      entry_date: entryDate,
      category,
      child_words: childWords,
      summary: (summary as string) ?? "",
      action_taken: (actionTaken as string) ?? "",
      staff_response: (staffResponse as string) ?? "",
      created_by: (actorUserId as string) ?? "",
      linked_record_id: (linkedRecordId as string) ?? null,
      linked_record_type: (linkedRecordType as string) ?? null,
      created_at: now,
    };
    voiceEntries.unshift(row);
    return NextResponse.json({ ok: true, entry: row, persisted: true });
  }

  const supabase = createServerClient() as unknown as LooseSupabase;
  const { data, error } = await supabase.from("child_voice_entries").insert({
    child_id: childId,
    home_id: homeId,
    entry_date: entryDate,
    category,
    child_words: childWords,
    summary: textOf(summary) || null,
    action_taken: textOf(actionTaken) || null,
    staff_response: textOf(staffResponse) || null,
    linked_record_type: linkedRecordType ?? null,
    linked_record_id: linkedRecordId ?? null,
    created_by: actorUserId ?? null,
  }).select().single();

  if (error) throw error;

  await writeIntelligenceAudit({
    homeId: homeId ?? undefined,
    entityType: "child_voice_entry",
    entityId: data?.id,
    action: "voice_entry_created",
    actorUserId: actorUserId ?? undefined,
    actorRole: actorRole ?? undefined,
    detail: { childId, category },
  });

  return NextResponse.json({ ok: true, entry: data, persisted: true });
});
