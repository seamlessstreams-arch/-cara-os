"use client";

// ══════════════════════════════════════════════════════════════════════════════
// Cara — REPORT REVIEW PAGE
//
// The core report review interface. Two-column layout with the full report
// on the left (sections, evidence status, confidence bar, rewrite controls)
// and a sidebar on the right with status actions, challenge mode results,
// suggested actions, and the evidence panel.
//
// What the screen shows after an action is what the server stored, read again.
// ══════════════════════════════════════════════════════════════════════════════

import React, { useState, use } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { FeedError } from "@/components/audit/feed-error";
import { reportStatusVariant, useReportChildName } from "@/components/cara/report-parts";
import { PageShell } from "@/components/layout/page-shell";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useStaffName } from "@/components/staff/staff-select";
import { api } from "@/hooks/use-api";
import { usePermissions } from "@/hooks/use-permissions";
import { appRoleToCaraRole, caraCan } from "@/lib/cara/cara-permissions";
import { errorMessage } from "@/lib/http/error-message";
import { cn } from "@/lib/utils";
import type {
  ChildReport,
  ChildReportSection,
  ChildReportEvidence,
  ChildReportAction,
  ChallengeItem,
  ReportAudience,
} from "@/types/cara-reports";
import {
  REPORT_TYPE_LABELS,
  REPORT_STATUS_LABELS,
  REPORT_AUDIENCE_LABELS,
  REPORT_AUDIENCES,
  EVIDENCE_STATUS_LABELS,
} from "@/types/cara-reports";
import {
  Sparkles,
  ArrowLeft,
  Loader2,
  CheckCircle2,
  XCircle,
  Lock,
  Send,
  Scale,
  FileText,
  Eye,
  EyeOff,
  Pencil,
  RotateCw,
  AlertTriangle,
  AlertCircle,
  ChevronDown,
  ChevronUp,
  Calendar,
  Shield,
  Zap,
  ClipboardCheck,
} from "lucide-react";

interface FullReport { report: ChildReport; sections: ChildReportSection[]; evidence: ChildReportEvidence[] }

// ── Badge helpers ───────────────────────────────────────────────────────────

function evidenceStatusColour(status: string) {
  switch (status) {
    case "evidence_supported":
      return "bg-emerald-100 text-emerald-800";
    case "partial_evidence":
      return "bg-blue-100 text-blue-800";
    case "manager_input_required":
      return "bg-amber-100 text-amber-800";
    case "not_enough_evidence":
      return "bg-red-100 text-red-800";
    default:
      return "bg-slate-100 text-[var(--cs-text-secondary)]";
  }
}

function confidenceBarColour(score: number) {
  if (score >= 75) return "bg-emerald-500";
  if (score >= 50) return "bg-amber-500";
  return "bg-red-500";
}

function priorityBadgeVariant(priority: string) {
  switch (priority) {
    case "urgent":
      return "destructive" as const;
    case "high":
      return "warning" as const;
    case "medium":
      return "info" as const;
    case "low":
      return "secondary" as const;
    default:
      return "outline" as const;
  }
}

// ── Component ───────────────────────────────────────────────────────────────

export default function CaraReportDetailPage({
  params,
}: {
  params: Promise<{ reportId: string }>;
}) {
  const { reportId } = use(params);
  const router = useRouter();
  const queryClient = useQueryClient();
  const childNameOf = useReportChildName();
  const nameOf = useStaffName();
  const role = appRoleToCaraRole(usePermissions().role);

  const at = `/api/cara/reports/${reportId}`;
  const key = ["cara-report", reportId];
  const { data, isLoading: loading, error } = useQuery({
    queryKey: key, queryFn: async () => (await api.get<{ data: FullReport }>(at)).data,
  });
  const challengeRead = useQuery({
    queryKey: [...key, "challenge"], enabled: !!data, staleTime: Infinity,
    queryFn: async () => (await api.get<{ data: ChallengeItem[] }>(`${at}/challenge`)).data,
  });
  const actionsRead = useQuery({
    queryKey: [...key, "actions"], enabled: !!data,
    queryFn: async () => (await api.get<{ data: ChildReportAction[] }>(`${at}/actions`)).data,
  });
  const challenges = challengeRead.data ?? [];
  const actions = actionsRead.data ?? [];

  // Section-level UI state
  const [expandedEvidence, setExpandedEvidence] = useState<Set<string>>(
    new Set(),
  );
  const [editing, setEditing] = useState<{ sectionId: string; content: string } | null>(null);

  // Sidebar collapsible state
  const [challengeExpanded, setChallengeExpanded] = useState(true);
  const [actionsExpanded, setActionsExpanded] = useState(true);
  const [evidencePanelExpanded, setEvidencePanelExpanded] = useState(false);

  // Why a report is being sent back, once somebody has started to say.
  const [sendBackReason, setSendBackReason] = useState<string | null>(null);

  // ── Changing the report ───────────────────────────────────────────────
  // Each of these is stored before the screen shows it. A refusal is shown by the
  // app's own message, with the server's reason.

  const refresh = () => Promise.all([
    queryClient.invalidateQueries({ queryKey: key, exact: true }),
    queryClient.invalidateQueries({ queryKey: ["cara-reports"] }),
  ]);
  const move = useMutation({
    mutationFn: ({ step, body = {} }: { step: "approve" | "lock" | "file"; body?: Record<string, unknown> }) =>
      api.post(`${at}/${step}`, body),
    onSuccess: () => { setSendBackReason(null); return refresh(); },
  });
  const addToReg45 = useMutation({
    mutationFn: () => api.post(`${at}/reg45`, {}),
    onSuccess: () => router.push("/cara/reg45"),
  });
  const saveSection = useMutation({
    mutationFn: (change: { sectionId: string; content: string }) => api.put(at, { action: "update_section", ...change }),
    onSuccess: () => { setEditing(null); return refresh(); },
  });
  const rewrite = useMutation({
    mutationFn: (change: { sectionId: string; audience: ReportAudience }) => api.post(`${at}/rewrite`, change),
    onSuccess: refresh,
  });
  const decideAction = useMutation({
    mutationFn: (change: { actionId: string; decision: "accept" | "reject" }) => api.post(`${at}/actions`, change),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [...key, "actions"] }),
  });
  const statusLoading = move.isPending || addToReg45.isPending;

  // ── Evidence toggle ───────────────────────────────────────────────────

  function toggleEvidence(sectionId: string) {
    setExpandedEvidence((prev) => {
      const next = new Set(prev);
      if (next.has(sectionId)) {
        next.delete(sectionId);
      } else {
        next.add(sectionId);
      }
      return next;
    });
  }

  // ── Loading / error states ────────────────────────────────────────────

  if (loading) {
    return (
      <PageShell title="Loading Report..." subtitle="">
        <div className="flex items-center justify-center py-24">
          <Loader2 className="h-8 w-8 text-[var(--cs-cara-gold)] animate-spin" />
        </div>
      </PageShell>
    );
  }

  if (!data) {
    return (
      <PageShell title="Report Not Opened" subtitle="">
        <Link
          href="/cara/reports"
          className="inline-flex items-center gap-1.5 text-xs text-[var(--cs-text-muted)] hover:text-blue-600 mb-6 transition-colors"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to Reports
        </Link>
        <Card>
          <CardContent className="py-12 text-center">
            <AlertCircle className="h-8 w-8 text-red-400 mx-auto mb-3" />
            <p className="text-sm text-[var(--cs-text-muted)] font-medium">
              {errorMessage(error, "This report could not be found.")}
            </p>
          </CardContent>
        </Card>
      </PageShell>
    );
  }

  const { report, sections, evidence } = data;
  const overallConfidence = report.overall_confidence_score;
  const childName = childNameOf(report.child_id);
  const open = report.status === "draft" || report.status === "pending_review" || report.status === "rejected";
  const canWrite = caraCan(role, "cara.generate_drafts");
  const canDecide = caraCan(role, "cara.approve_outputs");

  return (
    <PageShell
      title={report.title}
      subtitle="Report review and approval"
    >
      {/* Back link */}
      <Link
        href="/cara/reports"
        className="inline-flex items-center gap-1.5 text-xs text-[var(--cs-text-muted)] hover:text-blue-600 mb-6 transition-colors"
      >
        <ArrowLeft className="h-3.5 w-3.5" />
        Back to Reports
      </Link>

      <div className="grid lg:grid-cols-3 gap-6">
        {/* ═══ LEFT COLUMN (2/3) ════════════════════════════════════════════ */}
        <div className="lg:col-span-2 space-y-6">
          {/* ── Report header card ───────────────────────────────────────── */}
          <Card>
            <CardContent className="pt-6">
              <div className="flex items-start justify-between gap-4 mb-4">
                <div className="flex items-center gap-2 flex-wrap">
                  <Badge variant="cara" className="text-xs">
                    {REPORT_TYPE_LABELS[report.report_type]}
                  </Badge>
                  <Badge
                    variant={reportStatusVariant(report.status)}
                    className="text-xs"
                  >
                    {REPORT_STATUS_LABELS[report.status]}
                  </Badge>
                  <Badge variant="outline" className="text-xs">
                    {REPORT_AUDIENCE_LABELS[report.audience]}
                  </Badge>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4 text-sm mb-4">
                <div>
                  <span className="text-[var(--cs-text-muted)]">Child:</span>{" "}
                  <span className="font-medium">{childName}</span>
                </div>
                <div>
                  <span className="text-[var(--cs-text-muted)]">Date range:</span>{" "}
                  <span className="font-medium flex items-center gap-1 inline-flex">
                    <Calendar className="h-3 w-3" />
                    {report.date_range_start} — {report.date_range_end}
                  </span>
                </div>
              </div>

              {/* Confidence indicator */}
              <div className="mb-3">
                <div className="flex items-center justify-between text-xs mb-1">
                  <span className="text-[var(--cs-text-muted)] font-medium">
                    Overall Confidence
                  </span>
                  <span
                    className={cn(
                      "font-bold tabular-nums",
                      overallConfidence === null
                        ? "text-[var(--cs-text-muted)]"
                        : overallConfidence >= 75
                        ? "text-emerald-700"
                        : overallConfidence >= 50
                          ? "text-amber-700"
                          : "text-red-700",
                    )}
                  >
                    {overallConfidence === null ? "Not scored" : `${overallConfidence}%`}
                  </span>
                </div>
                <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
                  <div
                    className={cn(
                      "h-full rounded-full transition-all",
                      confidenceBarColour(overallConfidence ?? 0),
                    )}
                    style={{ width: `${overallConfidence ?? 0}%` }}
                  />
                </div>
              </div>

              {report.overall_summary && (
                <div className="p-3 bg-slate-50 rounded-lg text-sm">
                  <p className="font-medium text-[var(--cs-text-secondary)] mb-1">
                    Summary
                  </p>
                  <p className="text-[var(--cs-text-secondary)]">
                    {report.overall_summary}
                  </p>
                </div>
              )}
            </CardContent>
          </Card>

          {/* ── Report sections ──────────────────────────────────────────── */}
          {sections.map((section) => {
            const sectionEvidence = evidence.filter(
              (e) => e.section_id === section.id,
            );
            const isEvidenceExpanded = expandedEvidence.has(section.id);
            const needsManagerReview =
              section.evidence_status === "manager_input_required" && !section.manager_edited;

            return (
              <Card key={section.id}>
                <CardHeader className="pb-3">
                  <div className="flex items-start justify-between gap-3">
                    <CardTitle className="text-sm">{section.title}</CardTitle>
                    <Badge
                      className={cn(
                        "text-[10px] shrink-0",
                        evidenceStatusColour(section.evidence_status),
                      )}
                    >
                      {EVIDENCE_STATUS_LABELS[section.evidence_status]}
                    </Badge>
                  </div>
                </CardHeader>
                <CardContent className="space-y-3">
                  {/* Section content */}
                  {editing?.sectionId === section.id ? (
                    <div className="space-y-2">
                      <Textarea
                        aria-label={section.title}
                        rows={8}
                        value={editing.content}
                        onChange={(e) => setEditing({ ...editing, content: e.target.value })}
                      />
                      <div className="flex gap-2">
                        <Button
                          size="sm"
                          disabled={!editing.content.trim() || saveSection.isPending}
                          onClick={() => saveSection.mutate(editing)}
                        >
                          {saveSection.isPending ? "Saving…" : "Save section"}
                        </Button>
                        <Button size="sm" variant="ghost" disabled={saveSection.isPending} onClick={() => setEditing(null)}>
                          Cancel
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <div className="prose prose-sm max-w-none text-[var(--cs-text-secondary)] whitespace-pre-wrap">
                      {section.content}
                    </div>
                  )}

                  {/* Manager review notice */}
                  {needsManagerReview && (
                    <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 flex items-start gap-2">
                      <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
                      <div>
                        <p className="text-xs font-medium text-amber-800">
                          Manager Review Required
                        </p>
                        <p className="text-[10px] text-amber-700 mt-0.5">
                          This section requires manager input before the report
                          can be approved.
                        </p>
                      </div>
                    </div>
                  )}

                  {/* Manager note */}
                  {section.manager_note && (
                    <div className="rounded-lg border border-blue-200 bg-blue-50 p-3">
                      <p className="text-xs font-medium text-blue-800 mb-0.5">
                        Manager Note
                      </p>
                      <p className="text-xs text-blue-700">
                        {section.manager_note}
                      </p>
                    </div>
                  )}

                  {/* Section confidence */}
                  {section.confidence_score !== null && (
                    <div className="flex items-center gap-2">
                      <div className="w-20 h-1.5 bg-slate-100 rounded-full overflow-hidden">
                        <div
                          className={cn(
                            "h-full rounded-full",
                            confidenceBarColour(section.confidence_score),
                          )}
                          style={{
                            width: `${section.confidence_score}%`,
                          }}
                        />
                      </div>
                      <span className="text-[10px] text-[var(--cs-text-muted)] tabular-nums">
                        {section.confidence_score}% confidence
                      </span>
                    </div>
                  )}

                  {/* Action buttons */}
                  <div className="flex items-center gap-2 pt-1">
                    {open && canWrite && editing?.sectionId !== section.id && (
                      <>
                        <Button
                          variant="ghost"
                          size="sm"
                          className="text-xs gap-1.5"
                          onClick={() => setEditing({ sectionId: section.id, content: section.content ?? "" })}
                        >
                          <Pencil className="h-3.5 w-3.5" />
                          Edit
                        </Button>
                        <RewriteDropdown
                          isRewriting={rewrite.isPending && rewrite.variables.sectionId === section.id}
                          onRewrite={(audience) => rewrite.mutate({ sectionId: section.id, audience })}
                        />
                      </>
                    )}
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => toggleEvidence(section.id)}
                      className="text-xs gap-1.5"
                    >
                      {isEvidenceExpanded ? (
                        <EyeOff className="h-3.5 w-3.5" />
                      ) : (
                        <Eye className="h-3.5 w-3.5" />
                      )}
                      {isEvidenceExpanded ? "Hide Evidence" : "Show Evidence"}
                      {sectionEvidence.length > 0 && (
                        <span className="text-[10px] text-[var(--cs-text-muted)]">
                          ({sectionEvidence.length})
                        </span>
                      )}
                    </Button>
                  </div>

                  {/* Evidence panel */}
                  {isEvidenceExpanded && (
                    <div className="rounded-lg border border-[var(--cs-border)] bg-slate-50 p-3 space-y-2">
                      {sectionEvidence.length === 0 ? (
                        <p className="text-xs text-[var(--cs-text-muted)]">
                          No evidence items linked to this section.
                        </p>
                      ) : (
                        sectionEvidence.map((ev) => (
                          <div
                            key={ev.id}
                            className="rounded-lg border border-[var(--cs-border)] bg-white p-3"
                          >
                            <div className="flex items-center gap-2 mb-1">
                              <SourceIcon sourceTable={ev.source_table} />
                              <span className="text-xs font-medium text-[var(--cs-navy)]">
                                {formatSourceTable(ev.source_table)}
                              </span>
                              <span className="text-[10px] text-[var(--cs-text-muted)]">
                                {ev.source_date}
                              </span>
                              {ev.is_child_voice && (
                                <Badge variant="cara" className="text-[10px]">
                                  Child voice
                                </Badge>
                              )}
                            </div>
                            {ev.excerpt && (
                              <p className="text-xs text-[var(--cs-text-secondary)] mt-1">
                                {ev.excerpt}
                              </p>
                            )}
                          </div>
                        ))
                      )}
                    </div>
                  )}
                </CardContent>
              </Card>
            );
          })}
        </div>

        {/* ═══ RIGHT COLUMN (1/3) ═══════════════════════════════════════════ */}
        <div className="space-y-6">
          {/* ── Status & Actions panel ────────────────────────────────────── */}
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2 text-sm">
                <Shield className="h-4 w-4 text-[var(--cs-text-muted)]" />
                Status & Actions
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="flex items-center gap-2 mb-3">
                <span className="text-xs text-[var(--cs-text-muted)]">
                  Current status:
                </span>
                <Badge
                  variant={reportStatusVariant(report.status)}
                  className="text-xs"
                >
                  {REPORT_STATUS_LABELS[report.status]}
                </Badge>
              </div>

              {report.status === "rejected" && (
                <p className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-800">
                  Sent back by {nameOf(report.reviewed_by)}: {report.rejection_reason}
                </p>
              )}
              {report.approved_by && (
                <p className="text-xs text-[var(--cs-text-muted)]">Approved by {nameOf(report.approved_by)}</p>
              )}

              {(report.status === "draft" || report.status === "rejected") && canWrite && (
                <Button
                  size="sm"
                  onClick={() => move.mutate({ step: "approve", body: { decision: "submit" } })}
                  disabled={statusLoading}
                  className="w-full gap-1.5"
                >
                  {statusLoading ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Send className="h-3.5 w-3.5" />
                  )}
                  Submit for Review
                </Button>
              )}

              {!canDecide && report.status !== "draft" && report.status !== "rejected" && (
                <p className="text-xs text-[var(--cs-text-muted)]">The next step is a manager&apos;s.</p>
              )}

              {report.status === "pending_review" && canDecide && sendBackReason === null && (
                <div className="space-y-2">
                  <Button
                    size="sm"
                    onClick={() => move.mutate({ step: "approve", body: { decision: "approve" } })}
                    disabled={statusLoading}
                    className="w-full gap-1.5 bg-emerald-600 hover:bg-emerald-700"
                  >
                    {statusLoading ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <CheckCircle2 className="h-3.5 w-3.5" />
                    )}
                    Approve
                  </Button>
                  <Button
                    size="sm"
                    variant="destructive"
                    onClick={() => setSendBackReason("")}
                    disabled={statusLoading}
                    className="w-full gap-1.5"
                  >
                    <XCircle className="h-3.5 w-3.5" />
                    Reject
                  </Button>
                </div>
              )}

              {report.status === "pending_review" && canDecide && sendBackReason !== null && (
                <div className="space-y-2">
                  <Label htmlFor="send-back-reason" className="text-xs">What needs changing? *</Label>
                  <Textarea
                    id="send-back-reason"
                    rows={3}
                    value={sendBackReason}
                    onChange={(e) => setSendBackReason(e.target.value)}
                  />
                  <div className="flex gap-2">
                    <Button
                      size="sm"
                      variant="destructive"
                      disabled={statusLoading || !sendBackReason.trim()}
                      onClick={() => move.mutate({ step: "approve", body: { decision: "reject", reason: sendBackReason } })}
                    >
                      {statusLoading ? "Saving…" : "Send back"}
                    </Button>
                    <Button size="sm" variant="ghost" disabled={statusLoading} onClick={() => setSendBackReason(null)}>
                      Cancel
                    </Button>
                  </div>
                </div>
              )}

              {report.status === "approved" && canDecide && (
                <Button
                  size="sm"
                  onClick={() => move.mutate({ step: "lock" })}
                  disabled={statusLoading}
                  className="w-full gap-1.5 bg-violet-600 hover:bg-violet-700"
                >
                  {statusLoading ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Lock className="h-3.5 w-3.5" />
                  )}
                  Lock Report
                </Button>
              )}

              {report.status === "locked" && canDecide && (
                <div className="space-y-2">
                  <Button
                    size="sm"
                    onClick={() => addToReg45.mutate()}
                    disabled={statusLoading}
                    className="w-full gap-1.5"
                  >
                    {addToReg45.isPending ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Scale className="h-3.5 w-3.5" />
                    )}
                    Add to Reg 45
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={statusLoading || !!report.filed_document_id}
                    onClick={() => move.mutate({ step: "file" })}
                    className="w-full gap-1.5"
                  >
                    <FileText className="h-3.5 w-3.5" />
                    {report.filed_document_id ? "Filed" : "File Report"}
                  </Button>
                  {report.filed_document_id && (
                    <p className="text-[11px] text-emerald-700">In the filing cabinet as &ldquo;{report.title}&rdquo;.</p>
                  )}
                </div>
              )}
            </CardContent>
          </Card>

          {/* ── Challenge Mode panel ─────────────────────────────────────── */}
          <Card>
            <CardHeader className="pb-3">
              <button
                onClick={() => setChallengeExpanded(!challengeExpanded)}
                className="flex items-center justify-between w-full"
              >
                <CardTitle className="flex items-center gap-2 text-sm">
                  <Zap className="h-4 w-4 text-amber-500" />
                  Challenge Mode
                  {challenges.length > 0 && (
                    <span className="text-[10px] font-normal text-[var(--cs-text-muted)]">
                      ({challenges.length})
                    </span>
                  )}
                </CardTitle>
                {challengeExpanded ? (
                  <ChevronUp className="h-4 w-4 text-[var(--cs-text-muted)]" />
                ) : (
                  <ChevronDown className="h-4 w-4 text-[var(--cs-text-muted)]" />
                )}
              </button>
            </CardHeader>
            {challengeExpanded && (
              <CardContent className="space-y-2">
                {challengeRead.error ? (
                  <FeedError error={challengeRead.error} />
                ) : challengeRead.isLoading ? (
                  <p className="text-xs text-[var(--cs-text-muted)]">Checking the report…</p>
                ) : challenges.length === 0 ? (
                  <p className="text-xs text-[var(--cs-text-muted)]">
                    No challenges raised for this report.
                  </p>
                ) : (
                  challenges.map((ch, idx) => (
                    <div
                      key={idx}
                      className="rounded-lg border border-[var(--cs-border)] p-3"
                    >
                      <div className="flex items-start gap-2">
                        <span className="shrink-0 mt-0.5">
                          {ch.severity === "critical" && (
                            <span title="Critical">&#128308;</span>
                          )}
                          {ch.severity === "warning" && (
                            <span title="Warning">&#128993;</span>
                          )}
                          {ch.severity === "info" && (
                            <span title="Info">&#8505;&#65039;</span>
                          )}
                        </span>
                        <div className="min-w-0">
                          <p className="text-xs font-medium text-[var(--cs-navy)]">
                            {ch.message}
                          </p>
                          {ch.suggestion && (
                            <p className="text-[10px] text-[var(--cs-text-muted)] mt-1">
                              {ch.suggestion}
                            </p>
                          )}
                        </div>
                      </div>
                    </div>
                  ))
                )}
              </CardContent>
            )}
          </Card>

          {/* ── Suggested Actions panel ──────────────────────────────────── */}
          <Card>
            <CardHeader className="pb-3">
              <button
                onClick={() => setActionsExpanded(!actionsExpanded)}
                className="flex items-center justify-between w-full"
              >
                <CardTitle className="flex items-center gap-2 text-sm">
                  <ClipboardCheck className="h-4 w-4 text-[var(--cs-text-muted)]" />
                  Suggested Actions
                  {actions.length > 0 && (
                    <span className="text-[10px] font-normal text-[var(--cs-text-muted)]">
                      ({actions.length})
                    </span>
                  )}
                </CardTitle>
                {actionsExpanded ? (
                  <ChevronUp className="h-4 w-4 text-[var(--cs-text-muted)]" />
                ) : (
                  <ChevronDown className="h-4 w-4 text-[var(--cs-text-muted)]" />
                )}
              </button>
            </CardHeader>
            {actionsExpanded && (
              <CardContent className="space-y-2">
                {actionsRead.error ? (
                  <FeedError error={actionsRead.error} />
                ) : actionsRead.isLoading ? (
                  <p className="text-xs text-[var(--cs-text-muted)]">Looking for follow-up actions…</p>
                ) : actions.length === 0 ? (
                  <p className="text-xs text-[var(--cs-text-muted)]">
                    No suggested actions for this report.
                  </p>
                ) : (
                  actions.map((action) => (
                    <div
                      key={action.id}
                      className="rounded-lg border border-[var(--cs-border)] p-3"
                    >
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <p className="text-xs font-medium text-[var(--cs-navy)]">
                          {action.action_title}
                        </p>
                        <Badge
                          variant={priorityBadgeVariant(action.priority)}
                          className="text-[10px] shrink-0"
                        >
                          {action.priority}
                        </Badge>
                      </div>
                      {action.action_description && (
                        <p className="text-[10px] text-[var(--cs-text-muted)] mb-2">
                          {action.action_description}
                        </p>
                      )}
                      {action.status === "suggested" && canDecide && (
                        <div className="flex items-center gap-2">
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={decideAction.isPending}
                            onClick={() => decideAction.mutate({ actionId: action.id, decision: "accept" })}
                            className="text-[10px] h-6 px-2 gap-1"
                          >
                            <CheckCircle2 className="h-3 w-3 text-emerald-600" />
                            Accept
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={decideAction.isPending}
                            onClick={() => decideAction.mutate({ actionId: action.id, decision: "reject" })}
                            className="text-[10px] h-6 px-2 gap-1"
                          >
                            <XCircle className="h-3 w-3 text-red-500" />
                            Dismiss
                          </Button>
                        </div>
                      )}
                      {action.status === "accepted" && (
                        <span className="flex items-center gap-2 text-[10px]">
                          <Badge variant="success" className="text-[10px]">Accepted</Badge>
                          {action.linked_task_id && (
                            <Link href={`/tasks/${action.linked_task_id}`} className="text-blue-700 hover:underline">Open the task</Link>
                          )}
                        </span>
                      )}
                      {action.status === "dismissed" && (
                        <Badge variant="secondary" className="text-[10px]">
                          Dismissed
                        </Badge>
                      )}
                    </div>
                  ))
                )}
              </CardContent>
            )}
          </Card>

          {/* ── Evidence Panel (collapsible) ─────────────────────────────── */}
          <Card>
            <CardHeader className="pb-3">
              <button
                onClick={() =>
                  setEvidencePanelExpanded(!evidencePanelExpanded)
                }
                className="flex items-center justify-between w-full"
              >
                <CardTitle className="flex items-center gap-2 text-sm">
                  <FileText className="h-4 w-4 text-[var(--cs-text-muted)]" />
                  All Evidence
                  <span className="text-[10px] font-normal text-[var(--cs-text-muted)]">
                    ({evidence.length})
                  </span>
                </CardTitle>
                {evidencePanelExpanded ? (
                  <ChevronUp className="h-4 w-4 text-[var(--cs-text-muted)]" />
                ) : (
                  <ChevronDown className="h-4 w-4 text-[var(--cs-text-muted)]" />
                )}
              </button>
            </CardHeader>
            {evidencePanelExpanded && (
              <CardContent className="space-y-2">
                {evidence.length === 0 ? (
                  <p className="text-xs text-[var(--cs-text-muted)]">
                    No evidence items linked to this report.
                  </p>
                ) : (
                  evidence.map((ev) => (
                    <div
                      key={ev.id}
                      className="rounded-lg border border-[var(--cs-border)] bg-slate-50 p-3"
                    >
                      <div className="flex items-center gap-2 mb-1">
                        <SourceIcon sourceTable={ev.source_table} />
                        <span className="text-xs font-medium text-[var(--cs-navy)]">
                          {formatSourceTable(ev.source_table)}
                        </span>
                        <span className="text-[10px] text-[var(--cs-text-muted)]">
                          {ev.source_date}
                        </span>
                        {ev.is_child_voice && (
                          <Badge variant="cara" className="text-[10px]">
                            Child voice
                          </Badge>
                        )}
                      </div>
                      {ev.excerpt && (
                        <p className="text-xs text-[var(--cs-text-secondary)] mt-1">
                          {ev.excerpt}
                        </p>
                      )}
                    </div>
                  ))
                )}
              </CardContent>
            )}
          </Card>
        </div>
      </div>
    </PageShell>
  );
}

// ══════════════════════════════════════════════════════════════════════════════
// SUB-COMPONENTS
// ══════════════════════════════════════════════════════════════════════════════

// ── Rewrite dropdown ────────────────────────────────────────────────────────

function RewriteDropdown({
  isRewriting,
  onRewrite,
}: {
  isRewriting: boolean;
  onRewrite: (audience: ReportAudience) => void;
}) {
  const [open, setOpen] = useState(false);

  return (
    <div className="relative">
      <Button
        variant="ghost"
        size="sm"
        onClick={() => setOpen(!open)}
        disabled={isRewriting}
        className="text-xs gap-1.5"
      >
        {isRewriting ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
        ) : (
          <RotateCw className="h-3.5 w-3.5" />
        )}
        {isRewriting ? "Rewriting..." : "Rewrite"}
        <ChevronDown className="h-3 w-3" />
      </Button>
      {open && (
        <div className="absolute top-full left-0 mt-1 z-10 w-56 rounded-lg border border-[var(--cs-border)] bg-white shadow-lg py-1">
          {REPORT_AUDIENCES.map((a) => (
            <button
              key={a}
              onClick={() => {
                setOpen(false);
                onRewrite(a);
              }}
              className="w-full text-left px-3 py-2 text-xs text-[var(--cs-text-secondary)] hover:bg-slate-50 transition-colors"
            >
              Rewrite for {REPORT_AUDIENCE_LABELS[a]}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// ── Source table helpers ─────────────────────────────────────────────────────

function formatSourceTable(table: string): string {
  return table
    .replace(/_/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function SourceIcon({ sourceTable }: { sourceTable: string }) {
  if (sourceTable.includes("incident"))
    return <AlertTriangle className="h-3 w-3 text-amber-500 shrink-0" />;
  if (sourceTable.includes("keywork"))
    return <Sparkles className="h-3 w-3 text-violet-500 shrink-0" />;
  if (sourceTable.includes("daily_log"))
    return <FileText className="h-3 w-3 text-blue-500 shrink-0" />;
  return <FileText className="h-3 w-3 text-[var(--cs-text-muted)] shrink-0" />;
}
