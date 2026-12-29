"use client";

// ══════════════════════════════════════════════════════════════════════════════
// CARA — HOME QUALITY ASSURANCE INTELLIGENCE CARD
// Home-level: audit coverage, ratings, action plan completion, and
// improvement culture.
// CHR 2015 Reg 35. SCCIF: "Well-led and managed."
// ══════════════════════════════════════════════════════════════════════════════

import { useQuery } from "@tanstack/react-query";
import { formatRate } from "@/lib/metrics/rate";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { IntelligenceCardEmpty } from "@/components/dashboard/intelligence-card-empty";
import {
  Loader2, AlertCircle, AlertTriangle,
  Sparkles, Brain, ClipboardList,
  BarChart3, CheckCircle2, Star, Layers,
} from "lucide-react";
import { cn } from "@/lib/utils";
import type { HomeQAResult, QARating } from "@/lib/engines/home-quality-assurance-intelligence-engine";

interface HomeQualityAssuranceIntelligenceResponse {
  data: HomeQAResult;
}

function useHomeQualityAssuranceIntelligence() {
  return useQuery<HomeQualityAssuranceIntelligenceResponse>({
    queryKey: ["home-quality-assurance-intelligence"],
    queryFn: async () => {
      const res = await fetch("/api/v1/home-quality-assurance-intelligence");
      if (!res.ok) throw new Error("Failed to fetch home quality assurance intelligence");
      return res.json() as Promise<{ data: HomeQAResult }>;
    },
    refetchInterval: 60_000,
  });
}

// ── Style Maps ──────────────────────────────────────────────────────────────

const RATING_STYLES: Record<QARating, { bg: string; text: string; border: string; label: string }> = {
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

export function HomeQualityAssuranceIntelligenceCard() {
  const { data, isLoading } = useHomeQualityAssuranceIntelligence();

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
  const __emptyState = d.qa_rating === "inadequate" && (d.qa_score ?? 0) <= 15;
  if (__emptyState) {
    d = {
      ...d,
      qa_rating: "insufficient_data",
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

  const ratingStyle = RATING_STYLES[d.qa_rating] ?? RATING_STYLES.insufficient_data;
  const hasOverdue = d.action_plan.overdue_count > 2;
  const hasInadequate = d.audit_coverage.inadequate_count > 0;
  const isAlert = hasOverdue || hasInadequate || d.qa_rating === "inadequate";

  return (
    <Card className={cn("overflow-hidden", isAlert ? "border-red-400 border-2" : "border-slate-200")}>
      <CardHeader className={cn("pb-3", isAlert ? "bg-red-50" : "bg-slate-50/50")}>
        <div className="flex items-center justify-between">
          <CardTitle className="text-sm flex items-center gap-2">
            <ClipboardList className={cn("h-4 w-4", isAlert ? "text-[--cs-risk]" : "text-emerald-500")} />
            <span className="text-slate-900">Quality Assurance</span>
            <span className={cn("text-[10px] font-bold px-2 py-0.5 rounded-full border", ratingStyle.bg, ratingStyle.text, ratingStyle.border)}>
              {ratingStyle.label}
            </span>
            {d.qa_rating !== "insufficient_data" && (
              <span className="text-xs font-bold tabular-nums text-slate-600">{formatRate(d.qa_score)}</span>
            )}
          </CardTitle>
        </div>
        <p className="text-xs text-muted-foreground mt-1">{d.headline}</p>
      </CardHeader>
      <CardContent className="space-y-4">
        {d.qa_rating === "insufficient_data" && <IntelligenceCardEmpty />}

        {/* KPI Row */}
        {d.qa_rating !== "insufficient_data" && (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {/* Audits */}
            <div className="text-center rounded-lg bg-slate-50 p-2">
              <div className="flex items-center justify-center gap-1">
                <Layers className="h-3.5 w-3.5 text-slate-400" />
                <p className={cn("text-lg font-bold tabular-nums",
                  d.audit_coverage.total_audits_12m >= 6 ? "text-[--cs-success]" :
                  d.audit_coverage.total_audits_12m >= 4 ? "text-[--cs-warning]" : "text-[--cs-risk]"
                )}>
                  {d.audit_coverage.total_audits_12m}
                </p>
              </div>
              <p className="text-[10px] text-muted-foreground">Audits (12m)</p>
            </div>

            {/* Avg Score */}
            <div className="text-center rounded-lg bg-slate-50 p-2">
              <div className="flex items-center justify-center gap-1">
                <Star className="h-3.5 w-3.5 text-slate-400" />
                <p className={cn("text-lg font-bold tabular-nums",
                  (d.audit_coverage.avg_score ?? 0) >= 3.5 ? "text-[--cs-success]" :
                  (d.audit_coverage.avg_score ?? 0) >= 2.5 ? "text-[--cs-warning]" : "text-[--cs-risk]"
                )}>
                  {d.audit_coverage.avg_score}
                </p>
              </div>
              <p className="text-[10px] text-muted-foreground">Avg Score</p>
            </div>

            {/* Action Completion */}
            <div className="text-center rounded-lg bg-slate-50 p-2">
              <div className="flex items-center justify-center gap-1">
                <CheckCircle2 className="h-3.5 w-3.5 text-slate-400" />
                <p className={cn("text-lg font-bold tabular-nums",
                  (d.action_plan.completion_rate ?? 0) >= 80 ? "text-[--cs-success]" :
                  (d.action_plan.completion_rate ?? 0) >= 60 ? "text-[--cs-warning]" : "text-[--cs-risk]"
                )}>
                  {formatRate(d.action_plan.completion_rate)}
                </p>
              </div>
              <p className="text-[10px] text-muted-foreground">Actions</p>
            </div>

            {/* Scopes */}
            <div className="text-center rounded-lg bg-slate-50 p-2">
              <div className="flex items-center justify-center gap-1">
                <BarChart3 className="h-3.5 w-3.5 text-slate-400" />
                <p className={cn("text-lg font-bold tabular-nums",
                  d.audit_coverage.unique_scopes >= 5 ? "text-[--cs-success]" :
                  d.audit_coverage.unique_scopes >= 3 ? "text-[--cs-warning]" : "text-[--cs-risk]"
                )}>
                  {d.audit_coverage.unique_scopes}
                </p>
              </div>
              <p className="text-[10px] text-muted-foreground">Scopes</p>
            </div>
          </div>
        )}

        {/* Detail Panel */}
        {d.qa_rating !== "insufficient_data" && (
          <div className="grid grid-cols-2 gap-1.5">
            <div className="rounded border p-2 text-xs">
              <p className="font-medium text-slate-700 mb-1">Ratings</p>
              <div className="space-y-0.5 text-[10px] text-muted-foreground">
                {d.audit_coverage.excellent_count > 0 && (
                  <p>Excellent: <span className="font-medium text-green-600">{d.audit_coverage.excellent_count}</span></p>
                )}
                {d.audit_coverage.good_count > 0 && (
                  <p>Good: <span className="font-medium text-blue-600">{d.audit_coverage.good_count}</span></p>
                )}
                {d.audit_coverage.ri_count > 0 && (
                  <p>Requires imp.: <span className="font-medium text-amber-600">{d.audit_coverage.ri_count}</span></p>
                )}
                {d.audit_coverage.inadequate_count > 0 && (
                  <p>Inadequate: <span className="font-medium text-red-600">{d.audit_coverage.inadequate_count}</span></p>
                )}
              </div>
            </div>
            <div className="rounded border p-2 text-xs">
              <p className="font-medium text-slate-700 mb-1">Actions</p>
              <div className="space-y-0.5 text-[10px] text-muted-foreground">
                <p>Total: <span className="font-medium text-slate-600">{d.action_plan.total_actions}</span></p>
                <p>Completed: <span className="font-medium text-green-600">{d.action_plan.completed_count}</span></p>
                {d.action_plan.overdue_count > 0 && (
                  <p>Overdue: <span className="font-medium text-red-600">{d.action_plan.overdue_count}</span></p>
                )}
                {d.action_plan.in_progress_count > 0 && (
                  <p>In progress: <span className="font-medium text-amber-600">{d.action_plan.in_progress_count}</span></p>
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

        {/* Cara QA Intelligence */}
        {d.insights.length > 0 && (
          <div className="space-y-1.5">
            <p className="text-xs font-semibold flex items-center gap-1 text-purple-700">
              <Brain className="h-3 w-3" />
              Cara QA Intelligence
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
