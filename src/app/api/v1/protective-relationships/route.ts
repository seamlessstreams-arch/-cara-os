import { saveFailure } from "@/lib/http/storage-error";
import { readJsonBody } from "@/lib/http/read-json";
import { tenantHomeId } from "@/lib/supabase/tenant";
import { NextRequest, NextResponse } from "next/server";
import { getRequestIdentity, assertChildHomeAccess } from "@/lib/auth-guard";
import { dal } from "@/lib/db";
import type { YoungPerson } from "@/types";
import { generateId } from "@/lib/utils";
import { getYPName } from "@/lib/seed-data";
import {
  analyseChildRelationships,
  buildRelationshipsOverview,
} from "@/lib/protective-relationships/protective-relationships-engine";
import type { ContactFrequency, ConvoyCircle, EmotionalCloseness, RelationshipEntry } from "@/lib/protective-relationships/types";
import { computeSocialConvoy } from "@/lib/protective-relationships/social-convoy-engine";
import { knowPeople } from "@/lib/people/know-people";

export const dynamic = "force-dynamic";

function toChildrenList(youngPeopleList: YoungPerson[]) {
  return (((youngPeopleList ?? [])))
    .filter((yp) => yp.status === "current")
    .map((yp) => ({
      id: yp.id,
      name: yp.preferred_name || yp.first_name || "Child",
    }));
}

const str = (v: unknown): string => (typeof v === "string" ? v : "");

// Convoy union fields: accept only known values; anything else means "not set".
const CIRCLES: ConvoyCircle[] = ["inner", "middle", "outer"];
const CLOSENESS: EmotionalCloseness[] = ["high", "medium", "low"];
const FREQUENCY: ContactFrequency[] = ["daily", "weekly", "monthly", "rare", "none"];
const oneOf = <T extends string>(v: unknown, allowed: T[]): T | null =>
  typeof v === "string" && (allowed as string[]).includes(v) ? (v as T) : null;

/**
 * GET /api/v1/protective-relationships            → whole-home overview + alerts
 * GET /api/v1/protective-relationships?child_id=… → that child's map + analysis
 */
export async function GET(req: NextRequest) {
  try {
    await knowPeople();
    const now = new Date().toISOString();
    const childId = new URL(req.url).searchParams.get("child_id");

    const identity = await getRequestIdentity(req);
    if (identity instanceof NextResponse) return identity;
    const denied = assertChildHomeAccess(identity, childId);
    if (denied) return denied;

    const [youngPeopleList, incidentsList, missingEpisodesList, postIncidentReflectionsList] = await Promise.all([
      dal.youngPeople.findAll(),
      dal.incidents.findAll(),
      dal.missingEpisodes.findAll(),
      dal.postIncidentReflections.findAll(),
    ]);

    if (childId) {
      const entries = await dal.relationshipEntries.findByChild(childId);
      const analysis = analyseChildRelationships(
        entries,
        (incidentsList ?? []).filter((i) => i.child_id === childId),
        (missingEpisodesList ?? []).filter((m) => m.child_id === childId),
        now,
      );
      // Convoy view over the same records: circles + network-shape detections.
      const convoy = computeSocialConvoy(childId, entries, new Date(now));
      return NextResponse.json({ data: { childId, childName: getYPName(childId), entries, analysis, convoy } });
    }

    const overview = buildRelationshipsOverview({
      now,
      entries: await dal.relationshipEntries.findAll(),
      children: toChildrenList(youngPeopleList),
      reflections: postIncidentReflectionsList ?? [],
      incidents: incidentsList ?? [],
      missing: missingEpisodesList ?? [],
    });
    return NextResponse.json({ data: overview });
  } catch (error: unknown) {
    console.error("[api] unhandled route error:", error);
    const message = "Internal server error";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

/** POST — add a relationship to a child's map. */
export async function POST(req: NextRequest) {
  try {
    const __jb0 = await readJsonBody(req); if (!__jb0.ok) return __jb0.response; const body = __jb0.data;
    if (!body?.child_id || !str(body.name).trim()) {
      return NextResponse.json({ error: "child_id and name are required" }, { status: 400 });
    }
    const now = new Date().toISOString();
    const identity = await getRequestIdentity(req);
    if (identity instanceof NextResponse) return identity;
    const actor = identity.userId;

    const e: RelationshipEntry = {
      id: generateId("rel"),
      child_id: String(body.child_id),
      home_id: tenantHomeId(),
      name: str(body.name),
      relationship_to_child: str(body.relationship_to_child),
      category: body.category ?? "other",
      rating: body.rating ?? "neutral",
      child_view: str(body.child_view),
      staff_view: str(body.staff_view),
      manager_view: str(body.manager_view),
      known_concerns: str(body.known_concerns),
      known_strengths: str(body.known_strengths),
      contact_arrangements: str(body.contact_arrangements),
      restrictions: str(body.restrictions),
      linked_record_ids: Array.isArray(body.linked_record_ids) ? body.linked_record_ids.map(String) : [],
      review_date: body.review_date ? String(body.review_date) : null,
      circle: oneOf(body.circle, CIRCLES),
      emotional_closeness: oneOf(body.emotional_closeness, CLOSENESS),
      contact_frequency: oneOf(body.contact_frequency, FREQUENCY),
      last_meaningful_contact: body.last_meaningful_contact ? String(body.last_meaningful_contact) : null,
      desired_future: str(body.desired_future),
      uncertainty: str(body.uncertainty),
      status: "active",
      created_at: now,
      updated_at: now,
      created_by: actor,
      updated_by: actor,
    };
    await dal.relationshipEntries.append(e);
    return NextResponse.json({ data: e }, { status: 201 });
  } catch (err) {
    return saveFailure("This relationship", err);
  }
}

/** PATCH — update a relationship entry. */
export async function PATCH(req: NextRequest) {
  try {
    const __jb1 = await readJsonBody(req); if (!__jb1.ok) return __jb1.response; const body = __jb1.data;
    if (!body?.id) return NextResponse.json({ error: "id is required" }, { status: 400 });
    const identity = await getRequestIdentity(req);
    if (identity instanceof NextResponse) return identity;
    const actor = identity.userId;
    const { id, child_id: _child, home_id: _home, created_at: _at, created_by: _by, ...fields } = body;
    const patch: Partial<RelationshipEntry> = { ...fields, updated_by: actor };
    if ("circle" in body) patch.circle = oneOf(body.circle, CIRCLES);
    if ("emotional_closeness" in body) patch.emotional_closeness = oneOf(body.emotional_closeness, CLOSENESS);
    if ("contact_frequency" in body) patch.contact_frequency = oneOf(body.contact_frequency, FREQUENCY);
    const updated = await dal.relationshipEntries.update(String(id), patch);
    if (!updated) return NextResponse.json({ error: "Relationship not found" }, { status: 404 });
    return NextResponse.json({ data: updated });
  } catch (err) {
    return saveFailure("This relationship", err);
  }
}
