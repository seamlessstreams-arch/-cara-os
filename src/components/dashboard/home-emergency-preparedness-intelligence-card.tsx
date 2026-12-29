"use client";

// ══════════════════════════════════════════════════════════════════════════════
// CARA — HOME EMERGENCY PREPAREDNESS INTELLIGENCE CARD
// Home-level: policy compliance, drill readiness, emergency plan coverage,
// and staff acknowledgement rates.
// CHR 2015 Reg 25, 22. SCCIF: "Safe", "Well-led and managed."
// ══════════════════════════════════════════════════════════════════════════════

import { formatRate } from "@/lib/metrics/rate";
import { useQuery } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { IntelligenceCardEmpty } from "@/components/dashboard/intelligence-card-empty";
import {
  Loader2, AlertCircle, AlertTriangle,
  Sparkles, Brain, Siren,
  FileCheck, ShieldAlert, Timer, BookOpen,
} from "lucide-react";
import { cn } from "@/lib/utils";
import type { EmergencyRating, HomeEmergencyResult } from "@/lib/engines/home-emergency-preparedness-intelligence-engine";

// ── Style Maps ──────────────────────────────────────────────────────────────

const RATING_STYLES: Record<EmergencyRating, { bg: string; text: string; border: string; label: string }> = {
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

export function HomeEmergencyPreparednessIntelligenceCard() {
  const { data, isLoading } = useQuery<{ data: HomeEmergencyResult }>({
    queryKey: ["home-emergency-preparedness-intelligence"],
    queryFn: async () => {
      const res = await fetch("/api/v1/home-emergency-preparedness-intelligence");
      if (!res.ok) throw new Error("Failed to fetch home emergency preparedness intelligence");
      return res.json() as Promise<{ data: HomeEmergencyResult }>;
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
  const __emptyState = d.emergency_rating === "inadequate" && (d.emergency_score ?? 0) <= 15;
  if (__emptyState) {
    d = {
      ...d,
      emergency_rating: "insufficient_data",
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

  const ratingStyle = RATING_STYLES[d.emergency_rating] ?? RATING_STYLES.insufficient_data;
  const hasOverduePolicies = d.policy_compliance.overdue_count > 0;
  const hasOverdueDrills = d.drill_readiness.drills_overdue > 0;
  const isAlert = hasOverduePolicies || hasOverdueDrills || d.emergency_rating === "inadequate";

  return (
    <Card className={cn("overflow-hidden", isAlert ? "border-red-400 border-2" : "border-slate-200")}>
      <CardHeader className={cn("pb-3", isAlert ? "bg-red-50" : "bg-slate-50/50")}>
        <div className="flex items-center justify-between">
          <CardTitle className="text-sm flex items-center gap-2">
            <Siren className={cn("h-4 w-4", isAlert ? "text-[--cs-risk]" : "text-rose-500")} />
            <span className="text-slate-900">Emergency Preparedness</span>
            <span className={cn("text-[10px] font-bold px-2 py-0.5 rounded-full border", ratingStyle.bg, ratingStyle.text, ratingStyle.border)}>
              {ratingStyle.label}
            </span>
            {d.emergency_rating !== "insufficient_data" && (
              <span className="text-xs font-bold tabular-nums text-slate-600">{formatRate(d.emergency_score)}</span>
            )}
          </CardTitle>
        </div>
        <p className="text-xs text-muted-foreground mt-1">{d.headline}</p>
      </CardHeader>
      <CardContent className="space-y-4">
        {d.emergency_rating === "insufficient_data" && <IntelligenceCardEmpty />}

        {/* KPI Row */}
        {d.emergency_rating !== "insufficient_data" && (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {/* Policies */}
            <div className="text-center rounded-lg bg-slate-50 p-2">
              <div className="flex items-center justify-center gap-1">
                <BookOpen className="h-3.5 w-3.5 text-slate-400" />
                <p className={cn("text-lg font-bold tabular-nums",
                  d.policy_compliance.overdue_count === 0 ? "text-[--cs-success]" : "text-[--cs-risk]"
                )}>
                  {d.policy_compliance.current_count}/{d.policy_compliance.total_policies}
                </p>
              </div>
              <p className="text-[10px] text-muted-foreground">Policies</p>
            </div>

            {/* Drills */}
            <div className="text-center rounded-lg bg-slate-50 p-2">
              <div className="flex items-center justify-center gap-1">
                <ShieldAlert className="h-3.5 w-3.5 text-slate-400" />
                <p className={cn("text-lg font-bold tabular-nums",
                  d.drill_readiness.total_drills_12m >= 6 ? "text-[--cs-success]" :
                  d.drill_readiness.total_drills_12m >= 4 ? "text-[--cs-warning]" : "text-[--cs-risk]"
                )}>
                  {d.drill_readiness.total_drills_12m}
                </p>
              </div>
              <p className="text-[10px] text-muted-foreground">Drills (12m)</p>
            </div>

            {/* Drill Success */}
            <div className="text-center rounded-lg bg-slate-50 p-2">
              <div className="flex items-center justify-center gap-1">
                <FileCheck className="h-3.5 w-3.5 text-slate-400" />
                <p className={cn("text-lg font-bold tabular-nums",
                  (d.drill_readiness.satisfactory_rate ?? 0) >= 80 ? "text-[--cs-success]" :
                  (d.drill_readiness.satisfactory_rate ?? 0) >= 60 ? "text-[--cs-warning]" : "text-[--cs-risk]"
                )}>
                  {formatRate(d.drill_readiness.satisfactory_rate)}
                </p>
              </div>
              <p className="text-[10px] text-muted-foreground">Drill Pass</p>
            </div>

            {/* Staff Ack */}
            <div className="text-center rounded-lg bg-slate-50 p-2">
              <div className="flex items-center justify-center gap-1">
                <Timer className="h-3.5 w-3.5 text-slate-400" />
                <p className={cn("text-lg font-bold tabular-nums",
                  (d.policy_compliance.avg_acknowledgement_rate ?? 0) >= 90 ? "text-[--cs-success]" :
                  (d.policy_compliance.avg_acknowledgement_rate ?? 0) >= 70 ? "text-[--cs-warning]" : "text-[--cs-risk]"
                )}>
                  {formatRate(d.policy_compliance.avg_acknowledgement_rate)}
                </p>
              </div>
              <p className="text-[10px] text-muted-foreground">Staff Ack</p>
            </div>
          </div>
        )}

        {/* Detail Panel */}
        {d.emergency_rating !== "insufficient_data" && (
          <div className="grid grid-cols-2 gap-1.5">
            <div className="rounded border p-2 text-xs">
              <p className="font-medium text-slate-700 mb-1">Policies</p>
              <div className="space-y-0.5 text-[10px] text-muted-foreground">
                <p>Total: <span className="font-medium text-slate-600">{d.policy_compliance.total_policies}</span></p>
                {d.policy_compliance.overdue_count > 0 && (
                  <p>Overdue: <span className="font-medium text-red-600">{d.policy_compliance.overdue_count}</span></p>
                )}
                {d.policy_compliance.review_due_count > 0 && (
                  <p>Review due: <span className="font-medium text-amber-600">{d.policy_compliance.review_due_count}</span></p>
                )}
                <p>Full ack: <span className="font-medium text-slate-600">{d.policy_compliance.full_acknowledgement_count}</span></p>
              </div>
            </div>
            <div className="rounded border p-2 text-xs">
              <p className="font-medium text-slate-700 mb-1">Drills & Plans</p>
              <div className="space-y-0.5 text-[10px] text-muted-foreground">
                {d.drill_readiness.drills_overdue > 0 && (
                  <p>Drills overdue: <span className="font-medium text-red-600">{d.drill_readiness.drills_overdue}</span></p>
                )}
                <p>Scenarios: <span className="font-medium text-slate-600">{d.drill_readiness.unique_scenario_types}</span></p>
                <p>Plans: <span className="font-medium text-slate-600">{d.plan_coverage.total_plans}</span></p>
                {d.plan_coverage.review_due_count > 0 && (
                  <p>Plans due: <span className="font-medium text-amber-600">{d.plan_coverage.review_due_count}</span></p>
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

        {/* Cara Emergency Intelligence */}
        {d.insights.length > 0 && (
          <div className="space-y-1.5">
            <p className="text-xs font-semibold flex items-center gap-1 text-purple-700">
              <Brain className="h-3 w-3" />
              Cara Emergency Intelligence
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
