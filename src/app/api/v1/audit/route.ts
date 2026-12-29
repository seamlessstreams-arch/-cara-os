// ══════════════════════════════════════════════════════════════════════════════
// GET /api/v1/audit — what has been recorded across the home, newest first
//
// Every new record, from two logs: Care Events keep their own, everything else
// goes in the general one. What was changed afterwards is /api/v1/audit-trail.
// ══════════════════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from "next/server";
import { readAuditTrail, type AuditTrailEntry } from "@/lib/audit/audit-recorder";
import { requirePermissionAsync } from "@/lib/auth-guard";
import { careEventsDb, dal } from "@/lib/db";
import { storageFailure } from "@/lib/http/storage-error";
import { PERMISSIONS } from "@/lib/permissions";
import { CARE_EVENT_CATEGORY_LABEL, type CareEventAuditLog, type CareEventCategory } from "@/types/care-events";

export const dynamic = "force-dynamic";

export interface RecordedEntry {
  id: string;
  /** "Incident INC-0012", "Safeguarding entry". */
  what: string;
  severity: string | null;
  recorded_by: string;
  at: string;
  href: string | null;
}

const KINDS: { [entityType: string]: { label: string; href: (id: string) => string | null } | undefined } = {
  incident: { label: "Incident", href: (id) => `/incidents/${id}` },
  daily_log: { label: "Daily log entry", href: () => "/daily-log" },
  missing_episode: { label: "Missing from care record", href: () => "/missing-from-care" },
  task: { label: "Task", href: (id) => `/tasks/${id}` },
  chronology_entry: { label: "Chronology entry", href: () => null },
  medication_administration: { label: "Medicine record", href: () => "/medication" },
  maintenance_item: { label: "Maintenance item", href: () => "/maintenance" },
  home_note: { label: "Home note", href: () => "/record-home" },
  staff_note: { label: "Staff note", href: () => null },
};

export async function GET(req: NextRequest) {
  const auth = await requirePermissionAsync(req, PERMISSIONS.VIEW_CARA_AUDIT_TRAIL);
  if (auth instanceof NextResponse) return auth;

  const asked = parseInt(new URL(req.url).searchParams.get("limit") ?? "", 10);
  const limit = Math.min(Math.max(asked || 100, 1), 500);

  try {
    const [records, careEvents, staff] = await Promise.all([
      readAuditTrail({ action: "create", limit }, auth.userId),
      careEventsDb.careEventAuditLog.findCreated(limit),
      dal.staff.findAll(),
    ]);
    const names = new Map(staff.map((s) => [s.id, `${s.first_name} ${s.last_name}`.trim()]));
    const nameOf = (id: string) => names.get(id) || "Unknown staff member";

    const data = [...records.map((r) => fromRecord(r, nameOf)), ...careEvents.map((e) => fromCareEvent(e, nameOf))]
      .sort((a, b) => b.at.localeCompare(a.at))
      .slice(0, limit);
    return NextResponse.json({ data });
  } catch (err) {
    return storageFailure("The list of what has been recorded", err as Error);
  }
}

function fromRecord(entry: AuditTrailEntry, nameOf: (id: string) => string): RecordedEntry {
  const kind = KINDS[entry.entityType] ?? { label: entry.entityType.replace(/_/g, " "), href: () => null };
  const reference = entry.metadata?.reference;
  const severity = entry.metadata?.severity;
  return {
    id: entry.id,
    what: typeof reference === "string" ? `${kind.label} ${reference}` : kind.label,
    severity: typeof severity === "string" ? severity : null,
    recorded_by: nameOf(entry.performedBy),
    at: entry.at,
    href: kind.href(entry.entityId),
  };
}

function fromCareEvent(entry: CareEventAuditLog, nameOf: (id: string) => string): RecordedEntry {
  const category = CARE_EVENT_CATEGORY_LABEL[entry.detail?.category as CareEventCategory] as string | undefined;
  return {
    id: entry.id,
    what: category ? `Care Event: ${category}` : "Care Event",
    severity: null,
    recorded_by: nameOf(entry.actor_staff_id ?? ""),
    at: entry.created_at,
    href: `/care-events/${entry.care_event_id}`,
  };
}
