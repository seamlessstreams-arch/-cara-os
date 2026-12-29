"use client";

import { formatRate } from "@/lib/metrics/rate";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { IntelligenceCardEmpty } from "@/components/dashboard/intelligence-card-empty";
import { Loader2, AlertCircle, AlertTriangle, Sparkles, Brain, HeartPulse } from "lucide-react";
import { cn } from "@/lib/utils";
import { useQuery } from "@tanstack/react-query";
import type { CamhsSpecialistRating, CamhsSpecialistResult } from "@/lib/engines/home-camhs-specialist-referral-intelligence-engine";

interface CamhsSpecialistResponse { data: CamhsSpecialistResult; }

function useHomeCamhsSpecialistReferralIntelligence() {
  return useQuery<CamhsSpecialistResponse>({
    queryKey: ["home-camhs-specialist-referral-intelligence"],
    queryFn: async () => {
      const res = await fetch("/api/v1/home-camhs-specialist-referral-intelligence");
      if (!res.ok) throw new Error("Failed to fetch CAMHS & specialist referral intelligence");
      return res.json() as Promise<{ data: CamhsSpecialistResult }>;
    },
    refetchInterval: 60_000,
  });
}

const RATING_STYLES: Record<CamhsSpecialistRating, { bg: string; text: string; border: string; label: string }> = {
  outstanding: { bg: "bg-green-100", text: "text-green-800", border: "border-green-300", label: "OUTSTANDING" },
  good: { bg: "bg-blue-100", text: "text-blue-800", border: "border-blue-300", label: "GOOD" },
  adequate: { bg: "bg-amber-100", text: "text-amber-800", border: "border-amber-300", label: "ADEQUATE" },
  inadequate: { bg: "bg-red-100", text: "text-red-800", border: "border-red-300", label: "INADEQUATE" },
  insufficient_data: { bg: "bg-slate-100", text: "text-slate-800", border: "border-slate-300", label: "NO DATA" },
};
const REC_STYLES: Record<string, string> = { immediate: "border-[--cs-risk-soft] bg-[--cs-risk-bg] text-[--cs-risk]", soon: "border-[--cs-warning-soft] bg-[--cs-warning-bg] text-[--cs-warning]", planned: "border-[--cs-info-soft] bg-[--cs-info-bg] text-[--cs-info]" };
const INSIGHT_STYLES: Record<string, string> = { critical: "border-[--cs-risk-soft] bg-[--cs-risk-bg] text-[--cs-risk]", warning: "border-[--cs-warning-soft] bg-[--cs-warning-bg] text-[--cs-warning]", positive: "border-[--cs-success-soft] bg-[--cs-success-bg] text-[--cs-success]" };

export function HomeCamhsSpecialistReferralIntelligenceCard() {
  const { data, isLoading } = useHomeCamhsSpecialistReferralIntelligence();
  if (isLoading) return <Card className="overflow-hidden border-slate-200"><CardContent className="flex items-center justify-center py-12"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></CardContent></Card>;
  let d = data?.data;
  if (!d) return null;
  // Calm reframe: an empty-with-children engine result (inadequate + score<=15) is
  // 'not yet recorded', not a failing home — render it as honest, neutral insufficient_data.
  const __emptyState = d.camhs_rating === "inadequate" && (d.camhs_score ?? 0) <= 15;
  if (__emptyState) {
    d = {
      ...d,
      camhs_rating: "insufficient_data",
      concerns: [],
      recommendations: [],
      insights: [],
      headline:
        String(d.headline || "")
          .split(/ despite | — | -- /)[0]
          .replace(/[\u2014,\-]\s*$/, "")
          .trim() + " — not yet recorded; capturing entries will enable this analysis.",
    };
  }
  const ratingStyle = RATING_STYLES[d.camhs_rating] ?? RATING_STYLES.insufficient_data;
  const isAlert = d.camhs_rating === "inadequate";

  return (
    <Card className={cn("overflow-hidden", isAlert ? "border-red-400 border-2" : "border-teal-200 border-2")}>
      <CardHeader className={cn("pb-3", isAlert ? "bg-red-50" : "bg-teal-50/50")}>
        <div className="flex items-center justify-between">
          <CardTitle className="text-sm flex items-center gap-2">
            <HeartPulse className={cn("h-4 w-4", isAlert ? "text-[--cs-risk]" : "text-teal-600")} />
            <span className="text-slate-900 font-bold">CAMHS & Specialist Referrals</span>
            <span className={cn("text-[10px] font-bold px-2 py-0.5 rounded-full border", ratingStyle.bg, ratingStyle.text, ratingStyle.border)}>{ratingStyle.label}</span>
            {d.camhs_rating !== "insufficient_data" && <span className="text-xs font-bold tabular-nums text-slate-600">{formatRate(d.camhs_score)}</span>}
          </CardTitle>
        </div>
        <p className="text-xs text-muted-foreground mt-1">{d.headline}</p>
      </CardHeader>
      <CardContent className="space-y-4">
        {d.camhs_rating === "insufficient_data" && <IntelligenceCardEmpty />}
        {d.camhs_rating !== "insufficient_data" && (
          <div className="grid grid-cols-3 sm:grid-cols-5 gap-1.5">
            <div className={cn("text-center rounded-lg p-1.5", d.active_referrals > 0 ? "bg-green-50" : "bg-slate-50")}>
              <p className={cn("text-sm font-bold tabular-nums", d.active_referrals > 0 ? "text-[--cs-success]" : "text-slate-600")}>{d.active_referrals}</p>
              <p className="text-[9px] text-muted-foreground">Active</p>
            </div>
            <div className={cn("text-center rounded-lg p-1.5", d.children_waiting === 0 ? "bg-green-50" : d.children_waiting <= 2 ? "bg-amber-50" : "bg-red-50")}>
              <p className={cn("text-sm font-bold tabular-nums", d.children_waiting === 0 ? "text-[--cs-success]" : d.children_waiting <= 2 ? "text-[--cs-warning]" : "text-[--cs-risk]")}>{d.children_waiting}</p>
              <p className="text-[9px] text-muted-foreground">Waiting</p>
            </div>
            <div className={cn("text-center rounded-lg p-1.5", (d.appointment_attendance_rate ?? 0) >= 85 ? "bg-green-50" : (d.appointment_attendance_rate ?? 0) >= 60 ? "bg-amber-50" : "bg-red-50")}>
              <p className={cn("text-sm font-bold tabular-nums", (d.appointment_attendance_rate ?? 0) >= 85 ? "text-[--cs-success]" : (d.appointment_attendance_rate ?? 0) >= 60 ? "text-[--cs-warning]" : "text-[--cs-risk]")}>{formatRate(d.appointment_attendance_rate)}</p>
              <p className="text-[9px] text-muted-foreground">Attendance</p>
            </div>
            <div className={cn("text-center rounded-lg p-1.5", (d.emergency_response_rate ?? 0) >= 100 ? "bg-green-50" : (d.emergency_response_rate ?? 0) >= 80 ? "bg-amber-50" : "bg-red-50")}>
              <p className={cn("text-sm font-bold tabular-nums", (d.emergency_response_rate ?? 0) >= 100 ? "text-[--cs-success]" : (d.emergency_response_rate ?? 0) >= 80 ? "text-[--cs-warning]" : "text-[--cs-risk]")}>{formatRate(d.emergency_response_rate)}</p>
              <p className="text-[9px] text-muted-foreground">Crisis Resp</p>
            </div>
            <div className={cn("text-center rounded-lg p-1.5", (d.specialist_coverage_rate ?? 0) >= 80 ? "bg-green-50" : (d.specialist_coverage_rate ?? 0) >= 50 ? "bg-amber-50" : "bg-red-50")}>
              <p className={cn("text-sm font-bold tabular-nums", (d.specialist_coverage_rate ?? 0) >= 80 ? "text-[--cs-success]" : (d.specialist_coverage_rate ?? 0) >= 50 ? "text-[--cs-warning]" : "text-[--cs-risk]")}>{formatRate(d.specialist_coverage_rate)}</p>
              <p className="text-[9px] text-muted-foreground">Specialist</p>
            </div>
          </div>
        )}
        {d.strengths.length > 0 && (<div className="space-y-1.5"><p className="text-xs font-semibold text-green-700 flex items-center gap-1"><Sparkles className="h-3 w-3" /> Strengths ({d.strengths.length})</p>{d.strengths.slice(0, 3).map((s, i) => (<div key={i} className="rounded border border-[--cs-success-soft] bg-[--cs-success-bg] p-2.5 text-xs text-[--cs-success] leading-relaxed">{s}</div>))}</div>)}
        {d.concerns.length > 0 && (<div className="space-y-1.5"><p className="text-xs font-semibold text-red-700 flex items-center gap-1"><AlertCircle className="h-3 w-3" /> Concerns ({d.concerns.length})</p>{d.concerns.slice(0, 3).map((c, i) => (<div key={i} className="rounded border border-[--cs-risk-soft] bg-[--cs-risk-bg] p-2.5 text-xs text-[--cs-risk] leading-relaxed">{c}</div>))}</div>)}
        {d.recommendations.length > 0 && (<div className="space-y-1.5"><p className="text-xs font-semibold text-muted-foreground flex items-center gap-1"><AlertTriangle className="h-3 w-3 text-amber-600" /> Recommendations ({d.recommendations.length})</p>{d.recommendations.slice(0, 3).map((rec) => (<div key={rec.rank} className={cn("rounded border p-2.5 text-xs leading-relaxed", REC_STYLES[rec.urgency] ?? REC_STYLES.planned)}><div className="flex items-start justify-between gap-2"><span>{rec.recommendation}</span>{rec.regulatory_ref && <span className="text-[10px] font-mono shrink-0 opacity-60">{rec.regulatory_ref}</span>}</div></div>))}</div>)}
        {d.insights.length > 0 && (<div className="space-y-1.5"><p className="text-xs font-semibold flex items-center gap-1 text-purple-700"><Brain className="h-3 w-3" /> Cara CAMHS Intelligence</p>{d.insights.slice(0, 3).map((insight, i) => (<div key={i} className={cn("rounded border p-2.5 text-xs leading-relaxed", INSIGHT_STYLES[insight.severity] ?? INSIGHT_STYLES.warning)}>{insight.text}</div>))}</div>)}
      </CardContent>
    </Card>
  );
}
