// ══════════════════════════════════════════════════════════════════════════════
// CARA — EXTERNAL-AI DECLARATION API (§20)
// POST   → create a declaration (anyone can declare); returns the safer CARA route
// GET    → list declarations (management only) — the review queue
// PATCH  → record a manager review (management only)
// ══════════════════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from "next/server";
import { dal } from "@/lib/db";
import { generateId } from "@/lib/utils";
import { readJsonBody } from "@/lib/http/read-json";
import { getRequestIdentity } from "@/lib/auth-guard";
import { saving } from "@/lib/http/storage-error";
import { buildDeclaration, reviewDeclaration, declarationAcknowledgement, type DeclarationInput, type ReviewOutcome } from "@/lib/ask-cara/external-ai-declaration";

export const dynamic = "force-dynamic";

// Live roles (session-derived) + legacy demo header roles, so neither mode loses access.
const MANAGEMENT = new Set(["registered_manager", "deputy_manager", "responsible_individual", "organisation_director", "super_admin", "admin", "org_director", "area_manager", "platform_admin"]);
const isManagement = (role: string | null) => MANAGEMENT.has((role || "").toLowerCase());

export const POST = saving("This declaration", async (req: NextRequest) => {
  const identity = await getRequestIdentity(req);
  if (identity instanceof NextResponse) return identity;
  const jb = await readJsonBody(req);
  if (!jb.ok) return jb.response;
  const b = jb.data as Partial<DeclarationInput>;
  if (!b.declarationType || !["no", "yes", "not_sure", "spelling_grammar_only"].includes(b.declarationType)) {
    return NextResponse.json({ error: "declarationType is required (no | yes | not_sure | spelling_grammar_only)" }, { status: 400 });
  }
  const decl = buildDeclaration(
    { ...(b as DeclarationInput), userId: identity.userId, role: identity.role },
    { id: generateId("ext_ai"), createdAt: new Date().toISOString() },
  );
  await dal.externalAiDeclarations.create(decl);
  return NextResponse.json({ data: { declaration: decl, acknowledgement: declarationAcknowledgement(decl) } });
});

export async function GET(req: NextRequest) {
  const identity = await getRequestIdentity(req);
  if (identity instanceof NextResponse) return identity;
  if (!isManagement(identity.role)) return NextResponse.json({ error: "Management access required" }, { status: 403 });
  const [declarations, staff] = await Promise.all([dal.externalAiDeclarations.findAll(), dal.staff.findAll()]);
  const names = new Map(staff.map((s) => [s.id, `${s.first_name} ${s.last_name}`]));
  const items = declarations
    .map((d) => ({ ...d, declaredByName: names.get(d.userId ?? "") ?? d.userId }))
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  return NextResponse.json({
    data: {
      declarations: items,
      summary: {
        total: items.length,
        pendingReview: items.filter((d) => d.managerReviewStatus === "pending").length,
        confidentialDataEntered: items.filter((d) => d.confidentialDataEntered).length,
      },
    },
  });
}

export const PATCH = saving("This review", async (req: NextRequest) => {
  const identity = await getRequestIdentity(req);
  if (identity instanceof NextResponse) return identity;
  if (!isManagement(identity.role)) return NextResponse.json({ error: "Management access required" }, { status: 403 });
  const jb = await readJsonBody(req);
  if (!jb.ok) return jb.response;
  const b = jb.data as { id?: string; outcome?: ReviewOutcome; notes?: string };
  if (!b.id || !b.outcome) return NextResponse.json({ error: "id and outcome are required" }, { status: 400 });
  const list = await dal.externalAiDeclarations.findAll();
  const idx = list.findIndex((d) => d.id === b.id);
  if (idx === -1) return NextResponse.json({ error: "Declaration not found" }, { status: 404 });
  const reviewed = reviewDeclaration(list[idx], {
    reviewedBy: identity.userId,
    outcome: b.outcome,
    notes: b.notes,
    reviewedAt: new Date().toISOString(),
  });
  await dal.externalAiDeclarations.update(String(b.id), reviewed);
  return NextResponse.json({ data: { declaration: reviewed } });
});
