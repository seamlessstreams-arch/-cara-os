// CARA — GET /api/v1/audit-trail
// What was changed on a record: each field before and after, by whom and when.
// On a live home this is the permanent log (cs_audit_log); the demo has its own
// copy in memory. Gated to roles permitted to view the audit trail.
import { NextRequest, NextResponse } from "next/server";
import { requirePermissionAsync } from "@/lib/auth-guard";
import { PERMISSIONS } from "@/lib/permissions";
import { readAuditTrail } from "@/lib/audit/audit-recorder";
import { storageFailure } from "@/lib/http/storage-error";
import { isSupabaseEnabled } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await requirePermissionAsync(req, PERMISSIONS.VIEW_CARA_AUDIT_TRAIL);
  if (auth instanceof NextResponse) return auth;

  const url = new URL(req.url);
  const entityType = url.searchParams.get("entityType") ?? undefined;
  const entityId = url.searchParams.get("entityId") ?? undefined;
  const limitRaw = url.searchParams.get("limit");
  const limit = limitRaw ? Math.min(Math.max(parseInt(limitRaw, 10) || 100, 1), 500) : 100;

  try {
    const entries = await readAuditTrail({
      entityType,
      entityId,
      limit,
      // One record's history starts with its creation. Across the whole home,
      // new records have a list of their own (/api/v1/audit).
      notAction: entityId ? undefined : "create",
    }, auth.userId);
    return NextResponse.json({
      data: { entries, count: entries.length, durable_persistence: isSupabaseEnabled() },
    });
  } catch (err) {
    return storageFailure("The change history", err as Error);
  }
}
