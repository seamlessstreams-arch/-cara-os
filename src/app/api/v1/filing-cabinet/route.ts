import { NextRequest, NextResponse } from "next/server";
import { auditFromRequest } from "@/lib/audit/audit-recorder";
import { requirePermissionAsync } from "@/lib/auth-guard";
import { careEventsDb } from "@/lib/db";
import { dal } from "@/lib/db/dal";
import { readJsonBody } from "@/lib/http/read-json";
import { loading, saving } from "@/lib/http/storage-error";
import { PERMISSIONS } from "@/lib/permissions";
import { textOf } from "@/lib/recording/read-input";

export const dynamic = "force-dynamic";

// GET /api/v1/filing-cabinet?category=&child_id=&verified=&search= → newest filed first.
export const GET = loading("The filing cabinet", async (req: NextRequest) => {
  const auth = await requirePermissionAsync(req, PERMISSIONS.VIEW_DAILY_LOG);
  if (auth instanceof NextResponse) return auth;
  const params = req.nextUrl.searchParams;
  const category = params.get("category");
  const childId = params.get("child_id");
  const verified = params.get("verified");
  const search = params.get("search")?.trim().toLowerCase();

  const [filed, events, children] = await Promise.all([
    dal.filingCabinet.findAll(), careEventsDb.careEvents.findAll(), dal.youngPeople.findAll(),
  ]);
  const eventById = new Map(events.map((event) => [event.id, event]));
  const childById = new Map(children.map((child) => [child.id, child]));
  const items = filed
    .filter((item) => (!category || item.category === category)
      && (!childId || item.child_id === childId)
      && (verified === null || item.is_verified === (verified === "true"))
      && (!search || [item.title, item.description ?? "", ...item.tags].some((text) => text.toLowerCase().includes(search))))
    .sort((a, b) => b.filed_at.localeCompare(a.filed_at))
    .map((item) => {
      const event = eventById.get(item.care_event_id);
      const child = item.child_id ? childById.get(item.child_id) : undefined;
      return {
        ...item,
        care_event: event ? {
          id: event.id, title: event.title, category: event.category, status: event.status,
          event_date: event.event_date, staff_id: event.staff_id,
        } : null,
        child_name: child ? `${child.first_name} ${child.last_name}` : null,
      };
    });

  const category_counts: Record<string, number> = {};
  for (const item of items) category_counts[item.category] = (category_counts[item.category] ?? 0) + 1;
  const checked = items.filter((item) => item.is_verified).length;
  return NextResponse.json({
    items, meta: { total: items.length, verified: checked, unverified: items.length - checked, category_counts },
  });
});

// PATCH /api/v1/filing-cabinet { id, action: "verify" } → a manager has checked this item.
export const PATCH = saving("This check", async (req: NextRequest) => {
  const auth = await requirePermissionAsync(req, PERMISSIONS.APPROVE_FORMS);
  if (auth instanceof NextResponse) return auth;
  const parsed = await readJsonBody(req);
  if (!parsed.ok) return parsed.response;

  const id = textOf(parsed.data.id);
  const item = parsed.data.action === "verify" ? (await dal.filingCabinet.findAll()).find((filed) => filed.id === id) : undefined;
  if (!item) return NextResponse.json({ error: "Item not found" }, { status: 404 });
  await dal.filingCabinet.verify([item], auth.userId);
  auditFromRequest(req, { entityType: "filing_cabinet_item", entityId: id, action: "sign_off", performedBy: auth.userId });
  return NextResponse.json({ item: { ...item, is_verified: true } });
});
