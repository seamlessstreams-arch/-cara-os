"use client";

// What the screens for Cara's child reports share: the lists they read, what to
// call a child, and the form that asks for a new report.

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ChildSelect, useChildName } from "@/components/young-people/child-select";
import { api } from "@/hooks/use-api";
import { isLiveTenant } from "@/lib/db/live-mode";
import { errorMessage } from "@/lib/http/error-message";
import { todayStr } from "@/lib/utils";
import {
  REPORT_AUDIENCES, REPORT_AUDIENCE_LABELS, REPORT_TYPES, REPORT_TYPE_LABELS,
  type ChildReport, type ReportAudience, type ReportGenerationResult, type ReportType,
} from "@/types/cara-reports";

/** The demo's sample reports are about children who aren't on its own list. */
const SAMPLE_CHILDREN: Record<string, string> = {
  "demo-child-1": "Jayden Mitchell", "demo-child-2": "Amara Osei", "demo-child-3": "Reuben Walsh", "demo-child": "Jayden Mitchell",
};

export function useReportChildName() {
  const nameOf = useChildName();
  return (childId: string) => (isLiveTenant() ? undefined : SAMPLE_CHILDREN[childId]) ?? nameOf(childId);
}

export function useReports(filter: { childId?: string; limit?: number } = {}) {
  const query = new URLSearchParams();
  if (filter.childId) query.set("childId", filter.childId);
  if (filter.limit) query.set("limit", String(filter.limit));
  return useQuery({
    queryKey: ["cara-reports", filter],
    queryFn: async () => (await api.get<{ data: ChildReport[] }>(`/api/cara/reports/list?${query}`)).data,
  });
}

export function reportStatusVariant(status: string) {
  switch (status) {
    case "draft": return "warning" as const;
    case "pending_review": return "info" as const;
    case "approved": return "success" as const;
    case "rejected": return "destructive" as const;
    case "locked": return "purple" as const;
    case "archived": return "secondary" as const;
    default: return "outline" as const;
  }
}

/** Asks for a new report and opens it once it is stored. */
export function ReportRequestForm({ childId: fixedChild }: { childId?: string }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const childName = useReportChildName();
  const [childId, setChildId] = useState(fixedChild ?? "");
  const [reportType, setReportType] = useState<ReportType | "">("");
  const [audience, setAudience] = useState<ReportAudience | "">("");
  const [dateRangeStart, setStart] = useState("");
  const [dateRangeEnd, setEnd] = useState("");

  const generate = useMutation({
    mutationFn: () => api.post<{ data: ReportGenerationResult }>("/api/cara/reports/generate", {
      childId, reportType, audience, dateRangeStart, dateRangeEnd,
    }),
    onSuccess: ({ data }) => {
      queryClient.invalidateQueries({ queryKey: ["cara-reports"] });
      router.push(`/cara/reports/${data.report.id}`);
    },
    // Shown beside the button instead of as a passing message.
    onError: () => {},
  });

  const missing = [
    !childId && "the child", !reportType && "the type of report", !audience && "who it is for",
    !dateRangeStart && "the first date", !dateRangeEnd && "the last date",
  ].filter(Boolean).join(", ");
  const wrongWayRound = !!dateRangeStart && !!dateRangeEnd && dateRangeEnd < dateRangeStart;
  const problem = missing ? `Still needed: ${missing}.` : wrongWayRound ? "The last date is before the first date." : null;
  const working = generate.isPending || generate.isSuccess;

  return (
    <form className="space-y-5" onSubmit={(e) => { e.preventDefault(); if (!problem && !working) generate.mutate(); }}>
      <div className="space-y-1.5">
        <Label htmlFor="report-child">Child *</Label>
        {fixedChild ? <Input id="report-child" value={childName(fixedChild)} disabled />
          : isLiveTenant() ? <ChildSelect id="report-child" value={childId} onChange={setChildId} includeFormer />
          : (
            <Select value={childId} onValueChange={setChildId}>
              <SelectTrigger id="report-child"><SelectValue placeholder="Select a child..." /></SelectTrigger>
              <SelectContent>
                {["demo-child-1", "demo-child-2", "demo-child-3"].map((id) => (
                  <SelectItem key={id} value={id}>{SAMPLE_CHILDREN[id]}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="report-type">Report Type *</Label>
        <Select value={reportType} onValueChange={(v) => setReportType(v as ReportType)}>
          <SelectTrigger id="report-type"><SelectValue placeholder="Select report type..." /></SelectTrigger>
          <SelectContent>
            {REPORT_TYPES.map((t) => <SelectItem key={t} value={t}>{REPORT_TYPE_LABELS[t]}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="report-audience">Audience *</Label>
        <Select value={audience} onValueChange={(v) => setAudience(v as ReportAudience)}>
          <SelectTrigger id="report-audience"><SelectValue placeholder="Select audience..." /></SelectTrigger>
          <SelectContent>
            {REPORT_AUDIENCES.map((a) => <SelectItem key={a} value={a}>{REPORT_AUDIENCE_LABELS[a]}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>

      <div className="grid grid-cols-2 gap-4">
        <div className="space-y-1.5">
          <Label htmlFor="report-start">Date From *</Label>
          <Input id="report-start" type="date" max={todayStr()} value={dateRangeStart} onChange={(e) => setStart(e.target.value)} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="report-end">Date To *</Label>
          <Input id="report-end" type="date" value={dateRangeEnd} onChange={(e) => setEnd(e.target.value)} />
        </div>
      </div>

      {generate.error && (
        <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{errorMessage(generate.error)}</p>
      )}
      {problem && <p className="text-xs text-[var(--cs-text-muted)]">{problem}</p>}

      <Button type="submit" variant="cara" disabled={!!problem || working} className="w-full gap-2">
        {working ? <><Loader2 className="h-4 w-4 animate-spin" /> Cara is writing the report. This can take a minute…</>
          : <><Sparkles className="h-4 w-4" /> Generate Report</>}
      </Button>
    </form>
  );
}
