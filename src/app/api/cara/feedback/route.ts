// ══════════════════════════════════════════════════════════════════════════════
// POST /api/cara/feedback
//
// Records user feedback on an Cara output (thumbs up/down, optional tags and
// free-text note). Stored as a general record, for improving what Cara writes.
//
// Body: { outputId, commandId, rating, note?, tags? }
// ══════════════════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from "next/server";
import { getRequestIdentity } from "@/lib/auth-guard";
import { readJsonBody } from "@/lib/http/read-json";
import { saving } from "@/lib/http/storage-error";
import { saveGenericRecord } from "@/lib/supabase/recording";
import { isSupabaseEnabled } from "@/lib/supabase/server";

// ── Pure helpers (exported for testing) ────────────────────────────────────

export function validateRating(rating: unknown): rating is "positive" | "negative" {
  return rating === "positive" || rating === "negative";
}

export function validateTags(tags: unknown): tags is string[] {
  return Array.isArray(tags) && tags.every((t) => typeof t === "string" && t.length < 100);
}

export function sanitiseNote(note: unknown): string | null {
  if (typeof note !== "string") return null;
  const trimmed = note.trim().slice(0, 500);
  return trimmed || null;
}

// ── Route handler ──────────────────────────────────────────────────────────

export const POST = saving("Your feedback", async (request: NextRequest) => {
  const identity = await getRequestIdentity(request);
  if (identity instanceof NextResponse) return identity;
  const parsed = await readJsonBody(request);
  if (!parsed.ok) return parsed.response;
  const { outputId, commandId, rating, note, tags } = parsed.data;

  if (!outputId || typeof outputId !== "string") {
    return NextResponse.json({ ok: false, error: "outputId is required" }, { status: 400 });
  }
  if (!commandId || typeof commandId !== "string") {
    return NextResponse.json({ ok: false, error: "commandId is required" }, { status: 400 });
  }
  if (!validateRating(rating)) {
    return NextResponse.json({ ok: false, error: "rating must be 'positive' or 'negative'" }, { status: 400 });
  }

  const feedback = {
    outputId, commandId, rating,
    note: sanitiseNote(note),
    tags: validateTags(tags) ? tags : [],
    recordedAt: new Date().toISOString(),
  };
  if (isSupabaseEnabled()) {
    await saveGenericRecord({ recordType: "caraFeedback", data: feedback, createdBy: identity.userId });
  }
  return NextResponse.json({ ok: true, data: feedback });
});
