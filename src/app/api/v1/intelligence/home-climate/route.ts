import { readSignedBody } from "@/lib/http/read-signed";
import { saving } from "@/lib/http/storage-error";
import { homeFor } from "@/lib/supabase/tenant";
import { NextRequest, NextResponse } from "next/server";
import { intelligenceDal } from "@/lib/intelligence/saved";
import { CLIMATE_SCORES } from "@/lib/intelligence/cara-scores";
import type { HomeClimateSnapshot } from "@/types/extended";

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const homeId = homeFor(searchParams.get("home_id"));

  const latest = await intelligenceDal.homeClimate.findLatest(homeId);
  const history = await intelligenceDal.homeClimate.findHistory(homeId, 8);

  return NextResponse.json({
    data: {
      latest,
      history,
    },
    meta: {
      weeks_of_history: history.length,
      trend: history.length >= 2
        ? history[0].overall_climate_score === history[1].overall_climate_score ? "stable"
          : history[0].overall_climate_score > history[1].overall_climate_score ? "improving" : "declining"
        : "insufficient_data",
    },
  });
}

export const POST = saving("This record", async (req: NextRequest) => {
  const __parsed = await readSignedBody(req);
  if (!__parsed.ok) return __parsed.response;
  const body = __parsed.data as Partial<HomeClimateSnapshot>;

  const required = ["period_start", "period_end", "overall_climate_score", "narrative"] as const;
  for (const field of required) {
    if (body[field] === undefined || body[field] === null) {
      return NextResponse.json({ error: `Missing required field: ${field}` }, { status: 400 });
    }
  }

  // An indicator may be left out: that means there was nothing recorded to score
  // it on, and it is stored as exactly that. It used to be stored as 70 to 90.
  for (const field of [...CLIMATE_SCORES, "overall_climate_score"] as const) {
    const val = body[field];
    if (val == null) continue;
    if (typeof val !== "number" || !(val >= 0 && val <= 100)) {
      return NextResponse.json({ error: `${field} must be a number between 0 and 100` }, { status: 400 });
    }
  }

  const snapshot = await intelligenceDal.homeClimate.create({
    home_id: homeFor(body.home_id),
    period_start: body.period_start!,
    period_end: body.period_end!,
    staffing_consistency_score: body.staffing_consistency_score ?? null,
    incident_frequency_score: body.incident_frequency_score ?? null,
    missing_episode_score: body.missing_episode_score ?? null,
    complaints_score: body.complaints_score ?? null,
    safeguarding_score: body.safeguarding_score ?? null,
    peer_tension_score: body.peer_tension_score ?? null,
    training_compliance_score: body.training_compliance_score ?? null,
    maintenance_score: body.maintenance_score ?? null,
    overall_climate_score: body.overall_climate_score!,
    climate_delta: body.climate_delta ?? null,
    narrative: body.narrative!,
    hotspot_times: body.hotspot_times ?? [],
    risk_flags: body.risk_flags ?? [],
    computed_by: body.computed_by ?? "cara",
  });

  return NextResponse.json({ data: snapshot }, { status: 201 });
});
