"use client";

// ══════════════════════════════════════════════════════════════════════════════
// CARA — HOME SUPERVISION INTELLIGENCE CARD
// Home-level: supervision frequency, practice observation quality,
// appraisal compliance, action follow-through, and staff wellbeing.
// CHR 2015 Reg 33. SCCIF: "Well-led and managed."
// ══════════════════════════════════════════════════════════════════════════════

import { formatRate } from "@/lib/metrics/rate";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { IntelligenceCardEmpty } from "@/components/dashboard/intelligence-card-empty";
import {
  Loader2, AlertCircle, AlertTriangle,
  Sparkles, Brain, ClipboardCheck,
  Users, CheckCheck, Eye, Activity,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useQuery } from "@tanstack/react-query";
import type { SupervisionRating, HomeSupervisionResult } from "@/lib/engines/home-supervision-intelligence-engine";

interface HomeSupervisionResponse { data: HomeSupervisionResult; }

// ── Style Maps ──────────────────────────────────────────────────────────────

const RATING_STYLES: Record<SupervisionRating, { bg: string; text: string; border: string; label: string }> = {
  outstanding:       { bg: "bg-green-100",  text: "text-green-800",  border: "border-green-300",  label: "OUTSTANDING" },
  good:              { bg: "bg-blue-100",   text: "text-blue-800",   border: "border-blue-300",   label: "GOOD" },
  adequate:          { bg: "bg-amber-100",  text: "text-amber-800",  border: "border-amber-300",  label: "ADEQUATE" },
  inadequate:        { bg: "bg-red-100",    text: "text-red-800",    border: "border-red-300",    label: "INADEQUATE" },
  insufficient_data: { bg: "bg-slate-100",  text: "text-slate-800",  border: "border-slate-300",  label: "NO DATA" },
};

const INSIGHT_STYLES: Record<string, string> = {
  critical: "border-[--cs-risk-soft] bg-[--cs-risk-bg] text-[--cs-risk]",
  warning: "border-[--cs-warning-soft] bg-[--cs-warning-bg] text-[--cs-warning]",
  positive: "border-[--cs-success-soft] bg-[--cs-success-bg] text-[--cs-success]",
};

const REC_STYLES: Record<string, string> = {
  immediate: "border-[--cs-risk-soft] bg-[--cs-risk-bg] text-[--cs-risk]",
  soon: "border-[--cs-warning-soft] bg-[--cs-warning-bg] text-[--cs-warning]",
  planned: "border-[--cs-info-soft] bg-[--cs-info-bg] text-[--cs-info]",
};

// ── Component ───────────────────────────────────────────────────────────────

export function HomeSupervisionIntelligenceCard() {
  const { data, isLoading } = useQuery<HomeSupervisionResponse>({
    queryKey: ["home-supervision-intelligence"],
    queryFn: async () => {
      const res = await fetch("/api/v1/home-supervision-intelligence");
      if (!res.ok) throw new Error("Failed to fetch home supervision intelligence");
      return res.json() as Promise<{ data: HomeSupervisionResult }>;
    },
    refetchInterval: 60_000,
  });

  if (isLoading) {
    return (
      <Card className="overflow-hidden border-slate-200">
        <CardContent className="flex items-center justify-center py-12">
          <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
        </CardContent>
      </Card>
    );
  }

  let d = data?.data;
  if (!d) return null;
  // Calm reframe: an empty-with-children engine result (inadequate + score<=15) is
  // 'not yet recorded', not a failing home — render it as honest, neutral insufficient_data.
  const __emptyState = d.supervision_rating === "inadequate" && (d.supervision_score ?? 0) <= 15;
  if (__emptyState) {
    d = {
      ...d,
      supervision_rating: "insufficient_data",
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

  const ratingStyle = RATING_STYLES[d.supervision_rating] ?? RATING_STYLES.insufficient_data;
  const hasGaps = d.supervision_profile.staff_without_supervision.length > 0;
  const hasOverdue = d.appraisal_profile.overdue_count > 0;
  const isAlert = hasGaps || hasOverdue || d.supervision_rating === "inadequate";

  return (
    <Card className={cn("overflow-hidden", isAlert ? "border-red-400 border-2" : "border-slate-200")}>
      <CardHeader className={cn("pb-3", isAlert ? "bg-red-50" : "bg-slate-50/50")}>
        <div className="flex items-center justify-between">
          <CardTitle className="text-sm flex items-center gap-2">
            <ClipboardCheck className={cn("h-4 w-4", isAlert ? "text-[--cs-risk]" : "text-indigo-500")} />
            <span className="text-slate-900">Supervision & Development</span>
            <span className={cn("text-[10px] font-bold px-2 py-0.5 rounded-full border", ratingStyle.bg, ratingStyle.text, ratingStyle.border)}>
              {ratingStyle.label}
            </span>
            {d.supervision_rating !== "insufficient_data" && (
              <span className="text-xs font-bold tabular-nums text-slate-600">{formatRate(d.supervision_score)}</span>
            )}
          </CardTitle>
        </div>
        <p className="text-xs text-muted-foreground mt-1">{d.headline}</p>
      </CardHeader>
      <CardContent className="space-y-4">
        {d.supervision_rating === "insufficient_data" && <IntelligenceCardEmpty />}

        {/* KPI Row */}
        {d.supervision_rating !== "insufficient_data" && (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {/* Supervisions */}
            <div className="text-center rounded-lg bg-slate-50 p-2">
              <div className="flex items-center justify-center gap-1">
                <CheckCheck className="h-3.5 w-3.5 text-slate-400" />
                <p className={cn("text-lg font-bold tabular-nums",
                  d.supervision_profile.completion_rate === 100 ? "text-[--cs-success]" :
                  (d.supervision_profile.completion_rate ?? 0) >= 80 ? "text-[--cs-warning]" : "text-[--cs-risk]"
                )}>
                  {d.supervision_profile.completed_count}
                </p>
              </div>
              <p className="text-[10px] text-muted-foreground">Supervisions (90d)</p>
            </div>

            {/* Staff Coverage */}
            <div className="text-center rounded-lg bg-slate-50 p-2">
              <div className="flex items-center justify-center gap-1">
                <Users className="h-3.5 w-3.5 text-slate-400" />
                <p className={cn("text-lg font-bold tabular-nums",
                  d.supervision_profile.staff_without_supervision.length === 0 ? "text-[--cs-success]" :
                  d.supervision_profile.staff_without_supervision.length <= 1 ? "text-[--cs-warning]" : "text-[--cs-risk]"
                )}>
                  {d.supervision_profile.staff_with_supervision.length}/{d.supervision_profile.staff_with_supervision.length + d.supervision_profile.staff_without_supervision.length}
                </p>
              </div>
              <p className="text-[10px] text-muted-foreground">Staff Supervised</p>
            </div>

            {/* Observations */}
            <div className="text-center rounded-lg bg-slate-50 p-2">
              <div className="flex items-center justify-center gap-1">
                <Eye className="h-3.5 w-3.5 text-slate-400" />
                <p className={cn("text-lg font-bold tabular-nums",
                  (d.observation_profile.positive_outcome_rate ?? 0) >= 80 ? "text-[--cs-success]" :
                  (d.observation_profile.positive_outcome_rate ?? 0) >= 60 ? "text-[--cs-warning]" : "text-[--cs-risk]"
                )}>
                  {d.observation_profile.total_observations_90d}
                </p>
              </div>
              <p className="text-[10px] text-muted-foreground">Observations (90d)</p>
            </div>

            {/* Appraisals */}
            <div className="text-center rounded-lg bg-slate-50 p-2">
              <div className="flex items-center justify-center gap-1">
                <Activity className="h-3.5 w-3.5 text-slate-400" />
                <p className={cn("text-lg font-bold tabular-nums",
                  d.appraisal_profile.overdue_count === 0 ? "text-[--cs-success]" : "text-[--cs-risk]"
                )}>
                  {d.appraisal_profile.completed_count}
                </p>
              </div>
              <p className="text-[10px] text-muted-foreground">Appraisals</p>
            </div>
          </div>
        )}

        {/* Detail Panel */}
        {d.supervision_rating !== "insufficient_data" && (
          <div className="grid grid-cols-2 gap-1.5">
            <div className="rounded border p-2 text-xs">
              <p className="font-medium text-slate-700 mb-1">Quality</p>
              <div className="space-y-0.5 text-[10px] text-muted-foreground">
                <p>Actions completed: <span className={cn("font-medium", (d.supervision_profile.action_completion_rate ?? 0) >= 80 ? "text-[--cs-success]" : "text-[--cs-warning]")}>{formatRate(d.supervision_profile.action_completion_rate)}</span></p>
                <p>Obs positive: <span className={cn("font-medium", (d.observation_profile.positive_outcome_rate ?? 0) >= 80 ? "text-[--cs-success]" : "text-[--cs-warning]")}>{formatRate(d.observation_profile.positive_outcome_rate)}</span></p>
                {(d.appraisal_profile.avg_competency_score ?? 0) > 0 && (
                  <p>Competency: <span className={cn("font-medium", (d.appraisal_profile.avg_competency_score ?? 0) >= 3.5 ? "text-[--cs-success]" : "text-[--cs-warning]")}>{d.appraisal_profile.avg_competency_score}/5</span></p>
                )}
              </div>
            </div>
            <div className="rounded border p-2 text-xs">
              <p className="font-medium text-slate-700 mb-1">Compliance</p>
              <div className="space-y-0.5 text-[10px] text-muted-foreground">
                <p>Signatures: <span className={cn("font-medium", d.supervision_profile.signature_rate === 100 ? "text-[--cs-success]" : "text-[--cs-warning]")}>{formatRate(d.supervision_profile.signature_rate)}</span></p>
                {hasOverdue && <p>Overdue appraisals: <span className="font-medium text-red-600">{d.appraisal_profile.overdue_count}</span></p>}
                {(d.supervision_profile.avg_wellbeing_score ?? 0) > 0 && (
                  <p>Wellbeing avg: <span className={cn("font-medium", (d.supervision_profile.avg_wellbeing_score ?? 0) >= 7 ? "text-[--cs-success]" : (d.supervision_profile.avg_wellbeing_score ?? 0) >= 4 ? "text-[--cs-warning]" : "text-[--cs-risk]")}>{d.supervision_profile.avg_wellbeing_score}/10</span></p>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Strengths */}
        {d.strengths.length > 0 && (
          <div className="space-y-1.5">
            <p className="text-xs font-semibold text-green-700 flex items-center gap-1">
              <Sparkles className="h-3 w-3" />
              Strengths ({d.strengths.length})
            </p>
            {d.strengths.slice(0, 3).map((s, i) => (
              <div key={i} className="rounded border border-[--cs-success-soft] bg-[--cs-success-bg] p-2.5 text-xs text-[--cs-success] leading-relaxed">
                {s}
              </div>
            ))}
          </div>
        )}

        {/* Concerns */}
        {d.concerns.length > 0 && (
          <div className="space-y-1.5">
            <p className="text-xs font-semibold text-red-700 flex items-center gap-1">
              <AlertCircle className="h-3 w-3" />
              Concerns ({d.concerns.length})
            </p>
            {d.concerns.slice(0, 3).map((c, i) => (
              <div key={i} className="rounded border border-[--cs-risk-soft] bg-[--cs-risk-bg] p-2.5 text-xs text-[--cs-risk] leading-relaxed">
                {c}
              </div>
            ))}
          </div>
        )}

        {/* Recommendations */}
        {d.recommendations.length > 0 && (
          <div className="space-y-1.5">
            <p className="text-xs font-semibold text-muted-foreground flex items-center gap-1">
              <AlertTriangle className="h-3 w-3 text-amber-600" />
              Recommendations ({d.recommendations.length})
            </p>
            {d.recommendations.slice(0, 3).map((rec) => (
              <div key={rec.rank} className={cn("rounded border p-2.5 text-xs leading-relaxed", REC_STYLES[rec.urgency] ?? REC_STYLES.planned)}>
                <div className="flex items-start justify-between gap-2">
                  <span>{rec.recommendation}</span>
                  {rec.regulatory_ref && (
                    <span className="text-[10px] font-mono shrink-0 opacity-60">{rec.regulatory_ref}</span>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Cara Supervision Intelligence */}
        {d.insights.length > 0 && (
          <div className="space-y-1.5">
            <p className="text-xs font-semibold flex items-center gap-1 text-purple-700">
              <Brain className="h-3 w-3" />
              Cara Supervision Intelligence
            </p>
            {d.insights.slice(0, 3).map((insight, i) => (
              <div key={i} className={cn("rounded border p-2.5 text-xs leading-relaxed", INSIGHT_STYLES[insight.severity] ?? INSIGHT_STYLES.warning)}>
                {insight.text}
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
