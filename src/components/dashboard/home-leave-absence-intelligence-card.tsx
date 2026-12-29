"use client";

// ══════════════════════════════════════════════════════════════════════════════
// CARA — HOME LEAVE & ABSENCE INTELLIGENCE CARD
// Workforce availability: leave patterns, sickness, approval governance.
// CHR 2015 Reg 33. SCCIF: "Staffing arrangements — availability and adequacy."
// ══════════════════════════════════════════════════════════════════════════════

import { formatRate } from "@/lib/metrics/rate";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { IntelligenceCardEmpty } from "@/components/dashboard/intelligence-card-empty";
import {
  Loader2, AlertCircle, AlertTriangle,
  Sparkles, Brain, CalendarOff,
  HeartPulse, Clock, Users,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useQuery } from "@tanstack/react-query";
import type { LeaveAbsenceRating, HomeLeaveAbsenceResult } from "@/lib/engines/home-leave-absence-intelligence-engine";

// ── Style Maps ──────────────────────────────────────────────────────────────

const RATING_STYLES: Record<LeaveAbsenceRating, { bg: string; text: string; border: string; label: string }> = {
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

export function HomeLeaveAbsenceIntelligenceCard() {
  const { data: queryData, isLoading } = useQuery<{ data: HomeLeaveAbsenceResult }>({
    queryKey: ["home-leave-absence-intelligence"],
    queryFn: async () => {
      const res = await fetch("/api/v1/home-leave-absence-intelligence");
      if (!res.ok) throw new Error("Failed to fetch home leave absence intelligence");
      return res.json() as Promise<{ data: HomeLeaveAbsenceResult }>;
    },
    refetchInterval: 60_000,
  });
  const data = queryData;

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
  const __emptyState = d.leave_rating === "inadequate" && (d.leave_score ?? 0) <= 15;
  if (__emptyState) {
    d = {
      ...d,
      leave_rating: "insufficient_data",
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

  const ratingStyle = RATING_STYLES[d.leave_rating] ?? RATING_STYLES.insufficient_data;
  const isAlert = d.leave_rating === "inadequate" || (d.planning.current_absent_rate ?? 0) > 25;

  return (
    <Card className={cn("overflow-hidden", isAlert ? "border-red-400 border-2" : "border-slate-200")}>
      <CardHeader className={cn("pb-3", isAlert ? "bg-red-50" : "bg-slate-50/50")}>
        <div className="flex items-center justify-between">
          <CardTitle className="text-sm flex items-center gap-2">
            <CalendarOff className={cn("h-4 w-4", isAlert ? "text-[--cs-risk]" : "text-orange-500")} />
            <span className="text-slate-900">Leave & Absence</span>
            <span className={cn("text-[10px] font-bold px-2 py-0.5 rounded-full border", ratingStyle.bg, ratingStyle.text, ratingStyle.border)}>
              {ratingStyle.label}
            </span>
            {d.leave_rating !== "insufficient_data" && (
              <span className="text-xs font-bold tabular-nums text-slate-600">{formatRate(d.leave_score)}</span>
            )}
          </CardTitle>
        </div>
        <p className="text-xs text-muted-foreground mt-1">{d.headline}</p>
      </CardHeader>
      <CardContent className="space-y-4">
        {d.leave_rating === "insufficient_data" && <IntelligenceCardEmpty />}

        {/* KPI Row */}
        {d.leave_rating !== "insufficient_data" && (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {/* Currently Absent */}
            <div className="text-center rounded-lg bg-slate-50 p-2">
              <div className="flex items-center justify-center gap-1">
                <Users className="h-3.5 w-3.5 text-slate-400" />
                <p className={cn("text-lg font-bold tabular-nums",
                  d.planning.current_absent_count === 0 ? "text-[--cs-success]" :
                  d.planning.current_absent_count <= 1 ? "text-[--cs-warning]" : "text-[--cs-risk]"
                )}>
                  {d.planning.current_absent_count}
                </p>
              </div>
              <p className="text-[10px] text-muted-foreground">Absent Today</p>
            </div>

            {/* Sick Days */}
            <div className="text-center rounded-lg bg-slate-50 p-2">
              <div className="flex items-center justify-center gap-1">
                <HeartPulse className="h-3.5 w-3.5 text-slate-400" />
                <p className={cn("text-lg font-bold tabular-nums",
                  d.sickness.sick_days === 0 ? "text-[--cs-success]" :
                  d.sickness.sick_days <= 5 ? "text-[--cs-warning]" : "text-[--cs-risk]"
                )}>
                  {d.sickness.sick_days}
                </p>
              </div>
              <p className="text-[10px] text-muted-foreground">Sick Days</p>
            </div>

            {/* Pending */}
            <div className="text-center rounded-lg bg-slate-50 p-2">
              <div className="flex items-center justify-center gap-1">
                <Clock className="h-3.5 w-3.5 text-slate-400" />
                <p className={cn("text-lg font-bold tabular-nums",
                  d.volume.pending_count === 0 ? "text-[--cs-success]" : "text-[--cs-warning]"
                )}>
                  {d.volume.pending_count}
                </p>
              </div>
              <p className="text-[10px] text-muted-foreground">Pending</p>
            </div>

            {/* Future Leave */}
            <div className="text-center rounded-lg bg-slate-50 p-2">
              <div className="flex items-center justify-center gap-1">
                <CalendarOff className="h-3.5 w-3.5 text-slate-400" />
                <p className={cn("text-lg font-bold tabular-nums",
                  d.planning.future_leave_count > 0 ? "text-blue-600" : "text-slate-400"
                )}>
                  {d.planning.future_leave_count}
                </p>
              </div>
              <p className="text-[10px] text-muted-foreground">Future</p>
            </div>
          </div>
        )}

        {/* Detail Panels */}
        {d.leave_rating !== "insufficient_data" && d.volume.total_requests > 0 && (
          <div className="grid grid-cols-2 gap-1.5">
            <div className="rounded border p-2 text-xs">
              <p className="font-medium text-slate-700 mb-1">Sickness</p>
              <div className="space-y-0.5 text-[10px] text-muted-foreground">
                <p>Requests: <span className="font-medium text-slate-600">{d.sickness.sick_requests}</span></p>
                <p>Total days: <span className={cn("font-medium",
                  d.sickness.sick_days === 0 ? "text-[--cs-success]" : "text-[--cs-warning]"
                )}>{d.sickness.sick_days}</span></p>
                <p>Active: <span className={cn("font-medium",
                  d.sickness.active_sick_count === 0 ? "text-[--cs-success]" : "text-[--cs-risk]"
                )}>{d.sickness.active_sick_count}</span></p>
                <p>RTW done: <span className={cn("font-medium",
                  d.sickness.rtw_required === 0 || (d.sickness.rtw_compliance_rate ?? 0) >= 80 ? "text-[--cs-success]" : "text-[--cs-risk]"
                )}>{d.sickness.rtw_completed}/{d.sickness.rtw_required}</span></p>
              </div>
            </div>
            <div className="rounded border p-2 text-xs">
              <p className="font-medium text-slate-700 mb-1">Planning</p>
              <div className="space-y-0.5 text-[10px] text-muted-foreground">
                <p>Total requests: <span className="font-medium text-slate-600">{d.volume.total_requests}</span></p>
                <p>Annual leave: <span className="font-medium text-slate-600">{d.planning.annual_leave_days}d</span></p>
                <p>Future booked: <span className="font-medium text-slate-600">{d.planning.future_leave_days}d</span></p>
                <p>Absence rate: <span className={cn("font-medium",
                  d.planning.current_absent_rate === 0 ? "text-[--cs-success]" :
                  (d.planning.current_absent_rate ?? 0) <= 15 ? "text-[--cs-warning]" : "text-[--cs-risk]"
                )}>{formatRate(d.planning.current_absent_rate)}</span></p>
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

        {/* Cara Leave Intelligence */}
        {d.insights.length > 0 && (
          <div className="space-y-1.5">
            <p className="text-xs font-semibold flex items-center gap-1 text-purple-700">
              <Brain className="h-3 w-3" />
              Cara Leave Intelligence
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
