// ══════════════════════════════════════════════════════════════════════════════
// CARA — EARLY ACCESS / CONTACT FORM API
// POST /api/v1/early-access
//
// Captures early-access / "book a conversation" enquiries from the public site.
// ══════════════════════════════════════════════════════════════════════════════

export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { dal } from "@/lib/db";
import { generateId } from "@/lib/utils";
import { logRecordingFailure } from "@/lib/supabase/recording";
import { readJsonBody } from "@/lib/http/read-json";

interface EarlyAccessInput {
  name?: string;
  organisation?: string;
  role?: string;
  email?: string;
  number_of_homes?: string;
  looking_for?: string;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function POST(req: Request) {
  const __parsed = await readJsonBody(req);
  if (!__parsed.ok) return __parsed.response;
  const body = __parsed.data as EarlyAccessInput;
  const name = (body.name ?? "").trim();
  const email = (body.email ?? "").trim();

  if (!name || !email || !EMAIL_RE.test(email)) {
    return NextResponse.json({ ok: false, error: "Please provide your name and a valid email." }, { status: 400 });
  }

  const record = {
    id: generateId("ea"),
    name,
    organisation: (body.organisation ?? "").trim(),
    role: (body.role ?? "").trim(),
    email,
    number_of_homes: (body.number_of_homes ?? "").trim(),
    looking_for: (body.looking_for ?? "").trim(),
    source: "website",
    created_at: new Date().toISOString(),
  };

  try {
    await dal.earlyAccessRequests.create(record);
  } catch (err) {
    logRecordingFailure("early access enquiry", err);
    return NextResponse.json({ ok: false, error: "Sorry, we couldn't send that. Please try again in a few minutes." }, { status: 503 });
  }
  // TODO(notify): when an email provider is configured (e.g. Resend), send an
  // internal notification to the team on each submission. Left unwired — no
  // outbound email is sent from the demo.

  return NextResponse.json({ ok: true });
}
