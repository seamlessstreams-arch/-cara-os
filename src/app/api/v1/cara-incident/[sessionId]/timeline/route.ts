// ══════════════════════════════════════════════════════════════════════════════
// CARA — Cara INCIDENT MODE · TIMELINE API
// POST /api/v1/cara-incident/[sessionId]/timeline  { entry_type, raw_text }
// ══════════════════════════════════════════════════════════════════════════════

export const dynamic = "force-dynamic";

import { NextRequest, NextResponse } from "next/server";
import { getRequestIdentity } from "@/lib/auth-guard";
import { ENTRY_TYPES } from "@/lib/cara-incident/cara-incident-engine";
import { buildSessionBundle, changeSession } from "@/lib/cara-incident/incident-service";
import { readJsonBody } from "@/lib/http/read-json";
import { saving } from "@/lib/http/storage-error";

export const POST = saving("This note", async (req: NextRequest, ctx: { params: Promise<{ sessionId: string }> }) => {
  const { sessionId } = await ctx.params;
  const auth = await getRequestIdentity(req);
  if (auth instanceof NextResponse) return auth;
  const __parsed = await readJsonBody(req);
  if (!__parsed.ok) return __parsed.response;
  const body = __parsed.data;
  const raw_text = String(body.raw_text ?? "").trim();
  const entry_type = String(body.entry_type ?? "observation");

  if (!raw_text) return NextResponse.json({ ok: false, error: "Write a brief note first." }, { status: 400 });
  if (!ENTRY_TYPES.some((t) => t.key === entry_type)) {
    return NextResponse.json({ ok: false, error: "Unknown entry type." }, { status: 400 });
  }

  const record = await changeSession(sessionId, auth.userId, (_session, note) => note(entry_type, raw_text));
  if (!record) return NextResponse.json({ ok: false, error: "Session not found." }, { status: 404 });
  return NextResponse.json({ ok: true, data: await buildSessionBundle(record) }, { status: 201 });
});
