// CARA STUDIO — GET /api/cara/review  (manager review centre)
import { NextResponse } from "next/server";
import { db } from "@/lib/db/store";
import { dal } from "@/lib/db/dal";
import { loading } from "@/lib/http/storage-error";
import { isSupabaseEnabled } from "@/lib/supabase/server";
import { getRecentCaraGuardrailEvents, getRecentCaraAiRuns } from "@/lib/supabase/cara-persist";

export const dynamic = "force-dynamic";

export const GET = loading("Cara's review centre", async () => {
  const live = isSupabaseEnabled();

  const allOutputs = await dal.caraStudioOutputs.findAll();
  const queue = allOutputs
    .filter((o) => o.manager_review_status === "review_required")
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
  const recent = allOutputs
    .filter((o) => o.manager_review_status !== "review_required")
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
    .slice(0, 20);

  const guardrail_events = live
    ? await getRecentCaraGuardrailEvents(30)
    : db.caraGuardrailEvents.findRecent(30);
  const ai_runs = live
    ? await getRecentCaraAiRuns(30)
    : db.caraAiRuns.findAll().slice(-30).reverse();

  return NextResponse.json({ data: { queue, recent, guardrail_events, ai_runs } });
});
