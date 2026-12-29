"use client";

// ThresholdConsultationPanel — manager safeguarding-threshold consultation tool.
// Cara structures the thinking and drafts the formulation; the MANAGER records the
// statutory decision and rationale. Cara never decides.

import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { ShieldAlert, Loader2, AlertTriangle } from "lucide-react";
import { currentUserId } from "@/lib/auth/current-user";
import { ChildSelect } from "@/components/young-people/child-select";

const PRACTICE_ROOT = "/api/cara/practice-intelligence";

function practiceUserHeader(): Record<string, string> {
  if (typeof window === "undefined") return {};
  return { "x-user-id": currentUserId() };
}

async function practiceFetch<T>(path: string, options?: RequestInit): Promise<T> {
  const res = await fetch(`${PRACTICE_ROOT}${path}`, {
    ...options,
    headers: { "Content-Type": "application/json", ...practiceUserHeader(), ...(options?.headers ?? {}) },
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: "Request failed" }));
    throw new Error(err.error || `Cara error ${res.status}`);
  }
  return res.json();
}

function useCaraThreshold() {
  return useMutation({
    mutationFn: (input: { childId?: string; concern: string; homeId?: string }) =>
      practiceFetch<{ data: Record<string, unknown> }>("/threshold", { method: "POST", body: JSON.stringify(input) }),
  });
}

interface ReviewInput {
  entity: "flag" | "assessment" | "threshold";
  id: string;
  rationale?: string;
  decision?: string;
}
function useCaraReview() {
  return useMutation({
    mutationFn: (input: ReviewInput) =>
      practiceFetch<{ data: Record<string, unknown> }>("/review", { method: "PATCH", body: JSON.stringify(input) }),
  });
}

interface ThresholdResult {
  consultationId?: string | null;
  summary?: string;
  note?: string;
  requiresManagerReview?: boolean;
  threshold?: {
    immediateSafetyQuestion?: string;
    strategyDiscussionRecommended?: boolean;
    ladoConsultationRecommended?: boolean;
    emergencyActionRecommended?: boolean;
    managerSummary?: string;
  } | null;
  recommendations?: { title: string; detail: string; urgency: string }[];
}

export function ThresholdConsultationPanel({ homeId }: { homeId?: string }) {
  const [childId, setChildId] = useState("");
  const [concern, setConcern] = useState("");
  const [decision, setDecision] = useState("");
  const [rationale, setRationale] = useState("");
  const consult = useCaraThreshold();
  const review = useCaraReview();
  const r = (consult.data?.data ?? null) as ThresholdResult | null;
  const t = r?.threshold ?? null;

  return (
    <Card className="overflow-hidden border-slate-200">
      <CardHeader className="pb-3 bg-red-50/50">
        <CardTitle className="text-sm flex items-center gap-2">
          <ShieldAlert className="h-4 w-4 text-red-600" /> Safeguarding threshold consultation
        </CardTitle>
        <p className="text-xs text-muted-foreground mt-1">Cara structures the consultation and drafts the formulation. <strong>You make the statutory decision.</strong></p>
      </CardHeader>
      <CardContent className="space-y-3">
        <div>
          <label htmlFor="threshold-child" className="text-xs font-medium text-slate-600">Which young person is this about? *</label>
          <ChildSelect id="threshold-child" value={childId} onChange={setChildId} disabled={!!r} />
        </div>
        <textarea
          className="w-full min-h-[80px] rounded-md border border-slate-200 p-2 text-sm"
          placeholder="Describe the concern (what the child disclosed, the harm, the evidence)…"
          value={concern}
          onChange={(e) => setConcern(e.target.value)}
        />
        <Button size="sm" onClick={() => consult.mutate({ childId, concern, homeId })} disabled={consult.isPending || !childId || concern.trim().length === 0}>
          {consult.isPending ? <Loader2 className="h-4 w-4 animate-spin mr-1" /> : <ShieldAlert className="h-4 w-4 mr-1" />}
          Consult Cara
        </Button>
        {consult.isError && <p className="text-sm text-red-600">{(consult.error as Error)?.message}</p>}

        {r && (
          <div className="space-y-3">
            <div className="flex flex-wrap gap-1">
              {t?.emergencyActionRecommended && <Badge className="bg-red-100 text-red-800 border-red-300"><AlertTriangle className="h-3 w-3 mr-1" />Emergency action — act first</Badge>}
              {t?.strategyDiscussionRecommended && <Badge variant="outline">Consider strategy discussion</Badge>}
              {t?.ladoConsultationRecommended && <Badge variant="outline">LADO relevance</Badge>}
              {r.requiresManagerReview && <Badge variant="outline" className="border-orange-300 text-orange-800">Manager review</Badge>}
            </div>
            {t?.immediateSafetyQuestion && <p className="text-sm font-medium text-red-700">{t.immediateSafetyQuestion}</p>}
            {t?.managerSummary && (
              <div>
                <h4 className="text-xs font-semibold text-slate-500 uppercase mb-1">Draft formulation (edit before use)</h4>
                <textarea className="w-full min-h-[180px] rounded-md border border-slate-200 p-2 text-sm font-mono" defaultValue={t.managerSummary} />
              </div>
            )}
            <div className="rounded-md border border-slate-300 bg-slate-50 p-3 space-y-2">
              <h4 className="text-xs font-semibold text-slate-600 uppercase">Manager decision (Cara does not decide this)</h4>
              <input className="w-full rounded-md border border-slate-200 p-2 text-sm" placeholder="Decision (e.g. threshold met / not met; strategy discussion requested)" value={decision} onChange={(e) => setDecision(e.target.value)} />
              <textarea className="w-full min-h-[60px] rounded-md border border-slate-200 p-2 text-sm" placeholder="Rationale for the decision…" value={rationale} onChange={(e) => setRationale(e.target.value)} />
              <div className="flex items-center gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!r.consultationId || review.isPending || !decision.trim() || !rationale.trim()}
                  onClick={() => r.consultationId && review.mutate({ entity: "threshold", id: r.consultationId, decision, rationale })}
                >
                  {review.isPending ? <Loader2 className="h-4 w-4 animate-spin mr-1" /> : null}
                  Save decision
                </Button>
                {review.isSuccess && <span className="text-[11px] text-emerald-700">Decision saved to record.</span>}
                {review.isError && <span className="text-[11px] text-red-600">{(review.error as Error)?.message}</span>}
              </div>
              <p className="text-[11px] text-muted-foreground">{r.note}</p>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
