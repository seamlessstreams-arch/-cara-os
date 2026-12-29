import { NextRequest, NextResponse } from "next/server";
import { responsibleIndividualId } from "@/lib/db/home-roles";
import { InputError } from "@/lib/http/input-error";
import { readJsonBody } from "@/lib/http/read-json";
import { loading, saving } from "@/lib/http/storage-error";
import { writeIntelligenceAudit } from "@/lib/intelligence/audit";
import { attentionItems, nextFallbackId, type IntelligenceAttentionItemRow } from "@/lib/intelligence/fallback-store";
import { intelligenceActor, intelligenceScope } from "@/lib/intelligence/request-scope";
import { PERMISSIONS } from "@/lib/permissions";
import { readChild, readChoice, readDueDate, readStaff, requireText, textOf } from "@/lib/recording/read-input";
import { writeAlert } from "@/lib/recording/write";
import type { SB as LooseSupabase } from "@/lib/supabase/loose-client";
import { idOrNull, logRecordingFailure } from "@/lib/supabase/recording";
import { createServerClient, isSupabaseEnabled } from "@/lib/supabase/server";

const TABLE = "manager_attention_items";
const STATUSES = ["open", "in_progress", "reviewed", "escalated", "closed"] as const;
const URGENCIES = ["critical", "high", "medium", "low"] as const;

const database = () => createServerClient() as unknown as LooseSupabase;

export const GET = loading("Manager attention items", async (request: NextRequest) => {
  const { searchParams } = new URL(request.url);
  const status = searchParams.get("status");
  const urgency = searchParams.get("urgency");
  const category = searchParams.get("category");

  // Live: the session's home, never ?homeId= (see request-scope.ts).
  const scope = await intelligenceScope(request, { homeId: searchParams.get("homeId") });
  if (scope instanceof NextResponse) return scope;
  const { homeId } = scope;

  if (!isSupabaseEnabled()) {
    let rows = [...attentionItems];
    if (homeId) rows = rows.filter((r) => r.home_id === homeId);
    if (status) rows = rows.filter((r) => r.status === status);
    if (urgency) rows = rows.filter((r) => r.urgency === urgency);
    if (category) rows = rows.filter((r) => r.category === category);
    rows.sort((a, b) => b.created_at.localeCompare(a.created_at));
    return NextResponse.json({ ok: true, items: rows, persisted: true });
  }

  let query = database().from(TABLE).select("*").order("created_at", { ascending: false });
  if (homeId) query = query.eq("home_id", homeId);
  if (status) query = query.eq("status", status);
  if (urgency) query = query.eq("urgency", urgency);
  if (category) query = query.eq("category", category);

  const { data, error } = await query.limit(500);
  if (error) throw error;
  return NextResponse.json({ ok: true, items: data ?? [], persisted: true });
});

type NewItem = Pick<
  IntelligenceAttentionItemRow,
  "home_id" | "title" | "category" | "urgency" | "child_id" | "staff_id" | "source_record_type" | "source_record_id"
  | "reason" | "suggested_action" | "due_date" | "created_by"
> & { source_key: string | null };

/** Stores an item. One of Cara's alerts carries a key, and is only ever stored once. */
async function keepItem(item: NewItem): Promise<IntelligenceAttentionItemRow> {
  if (!isSupabaseEnabled()) {
    const kept = item.source_key && attentionItems.find((row) => row.source_key === item.source_key);
    if (kept) return kept;
    const now = new Date().toISOString();
    const row: IntelligenceAttentionItemRow = {
      ...item, id: nextFallbackId("att"), status: "open", reviewed_by: null, reviewed_at: null,
      escalated_to: null, escalated_at: null, created_at: now, updated_at: now,
    };
    attentionItems.unshift(row);
    return row;
  }
  if (!item.source_key) {
    const { data, error } = await database().from(TABLE).insert(item).select().single();
    if (error) throw error;
    return data;
  }
  const { error } = await database().from(TABLE)
    .upsert(item, { onConflict: "home_id,source_key", ignoreDuplicates: true });
  if (error) throw error;
  const { data, error: unread } = await database().from(TABLE).select("*")
    .eq("home_id", item.home_id).eq("source_key", item.source_key).single();
  if (unread) throw unread;
  return data;
}

async function changeItem(id: string, homeId: string, changes: Record<string, unknown>): Promise<IntelligenceAttentionItemRow | null> {
  if (!isSupabaseEnabled()) {
    const row = attentionItems.find((item) => item.id === id);
    return row ? Object.assign(row, changes) : null;
  }
  if (!idOrNull(id)) return null;
  const { data, error } = await database().from(TABLE).update(changes).eq("id", id).eq("home_id", homeId).select().maybeSingle();
  if (error) throw error;
  return data;
}

export const POST = saving("This item", async (request: NextRequest) => {
  const parsed = await readJsonBody(request);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;
  const actor = await intelligenceActor(request, body, PERMISSIONS.ADD_OVERSIGHT);
  if (actor instanceof NextResponse) return actor;

  const item = await keepItem({
    home_id: actor.homeId,
    title: requireText(body.title, "A title"),
    category: requireText(body.category, "A category"),
    urgency: readChoice(body.urgency, URGENCIES, "urgency", "medium"),
    child_id: await readChild(body.childId),
    staff_id: await readStaff(body.staffId),
    source_record_type: requireText(body.sourceRecordType, "The kind of record this came from"),
    source_record_id: textOf(body.sourceRecordId) || null,
    source_key: null,
    reason: textOf(body.reason),
    suggested_action: textOf(body.suggestedAction),
    due_date: readDueDate(body.dueDate),
    created_by: actor.userId,
  });
  await writeIntelligenceAudit({
    homeId: item.home_id, entityType: "manager_attention_item", entityId: item.id, action: "record_created",
    actorUserId: actor.userId, actorRole: actor.role,
  });
  return NextResponse.json({ ok: true, item, persisted: true });
});

/** One of Cara's alerts is worked out afresh each time the page opens, so it is
 *  only stored once a manager does something about it. `key` says which alert it is. */
async function keepAlert(alert: Record<string, unknown>, homeId: string, actorId: string) {
  return keepItem({
    home_id: homeId,
    title: requireText(alert.title, "The alert's title"),
    category: "cara_pattern",
    urgency: readChoice(alert.urgency, URGENCIES, "urgency"),
    child_id: await readChild(alert.childId),
    staff_id: null,
    source_record_type: "cara_alert",
    source_record_id: null,
    source_key: requireText(alert.key, "Which alert this is"),
    reason: textOf(alert.reason),
    suggested_action: textOf(alert.suggestedAction),
    due_date: null,
    created_by: actorId,
  });
}

/** Tells the Responsible Individual. Answers with what the manager must do if Cara can't. */
async function tellResponsibleIndividual(item: IntelligenceAttentionItemRow): Promise<string[]> {
  try {
    const recipientId = await responsibleIndividualId();
    if (!recipientId) return ["Cara has no active Responsible Individual on its staff list, so please tell them directly."];
    await writeAlert({
      recipientId, title: "An item has been escalated to you", body: item.title, type: "system", priority: "high",
      actionUrl: "/dashboard/manager-control-centre", entityType: "manager_attention_item", entityId: item.id,
    });
    return [];
  } catch (err) {
    logRecordingFailure("attention item: telling the Responsible Individual", err);
    return ["The Responsible Individual could not be told in Cara, so please tell them directly."];
  }
}

/** What a manager did about an item. Reviewing it says it was looked at; the note
 *  is the thinking, which is the part an inspector asks for. */
export const PATCH = saving("What you did about this item", async (request: NextRequest) => {
  const parsed = await readJsonBody(request);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;
  const actor = await intelligenceActor(request, body, PERMISSIONS.ADD_OVERSIGHT);
  if (actor instanceof NextResponse) return actor;

  const status = readChoice(body.status, STATUSES, "status");
  const note = textOf(body.oversightNote);
  if (body.oversightNote !== undefined && !note) throw new InputError("Please write what you found and what you did.");
  const { homeId } = actor;
  const id = body.alert && typeof body.alert === "object"
    ? (await keepAlert(body.alert as Record<string, unknown>, homeId, actor.userId)).id
    : requireText(body.id, "The item");

  const now = new Date().toISOString();
  const item = await changeItem(id, homeId, {
    status,
    updated_at: now,
    ...(status === "reviewed" ? { reviewed_by: actor.userId, reviewed_at: now } : {}),
    ...(status === "escalated" ? { escalated_to: "ri", escalated_at: now } : {}),
    ...(note ? { oversight_note: note, oversight_at: now, oversight_by: actor.userId } : {}),
  });
  if (!item) return NextResponse.json({ error: "Not found." }, { status: 404 });

  const not_updated = status === "escalated" ? await tellResponsibleIndividual(item) : [];
  await writeIntelligenceAudit({
    homeId, entityType: "manager_attention_item", entityId: id,
    action: status === "escalated" ? "attention_item_escalated" : "attention_item_reviewed",
    actorUserId: actor.userId, actorRole: actor.role, detail: { newStatus: status, note: Boolean(note) },
  });
  return NextResponse.json({ ok: true, item, persisted: true, not_updated });
});
