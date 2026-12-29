"use client";

import Link from "next/link";
import React, { useState, useMemo } from "react";
import { PageShell } from "@/components/layout/page-shell";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from "@/components/ui/dialog";
import {
  AlertCircle, CheckCircle2, Clock, FileText, Loader2, Plus,
  RefreshCw, Search, Shield, Zap, ChevronRight, BookOpen,
  AlertTriangle, Lock, RotateCcw, ArrowUpRight,
} from "lucide-react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/hooks/use-api";
import { toast } from "sonner";
import { careToast } from "@/lib/toast";
import { cn, formatDate, todayStr } from "@/lib/utils";
import {
  CARE_EVENT_STATUS_LABEL, CARE_EVENT_CATEGORY_LABEL,
} from "@/types/care-events";
import type {
  CareEvent, CareEventCategory, CareEventStatus,
  VerifyCareEventPayload, ReturnCareEventPayload,
} from "@/types/care-events";
import { EmptyState } from "@/components/ui/empty-state";
import { CareEventDialog } from "@/components/care-events/care-event-dialog";
import { CareEventsPanel } from "@/components/care-events/care-events-panel";
import { CaraPanel } from "@/components/cara/cara-panel";
import { CaraStudioQuickActionButton } from "@/components/cara/studio-quick-action-button";

// ── Inlined from former hook wrapper: use-care-events (8 of 12 exports) ────
// Creating and submitting live in CareEventDialog, shared with the detail page.

interface CareEventsParams {
  child_id?: string;
  status?: CareEventStatus;
  category?: CareEventCategory;
  date?: string;
  days?: number;
  page?: number;
  limit?: number;
}

interface CareEventsResponse {
  data: CareEvent[];
  meta: {
    total: number;
    page: number;
    limit: number;
    pages: number;
    status_counts: Record<string, number>;
  };
}

interface CareEventApiRoutingResult {
  success: boolean;
  routes_completed: number;
  routes_failed: number;
  routes_skipped: number;
  routing_summary: {
    records_updated: number;
    tasks_created: number;
    reg45_count: number;
    annex_a_count: number;
    areas_updated: string[];
  };
  routing_summary_text: string;
  errors: Array<{ route: string; error: string }>;
}

function useCareEvents(params?: CareEventsParams) {
  const query = new URLSearchParams();
  if (params?.child_id) query.set("child_id", params.child_id);
  if (params?.status) query.set("status", params.status);
  if (params?.category) query.set("category", params.category);
  if (params?.date) query.set("date", params.date);
  if (params?.days !== undefined) query.set("days", String(params.days));
  if (params?.page !== undefined) query.set("page", String(params.page));
  if (params?.limit !== undefined) query.set("limit", String(params.limit));

  return useQuery({
    queryKey: ["care-events", params],
    queryFn: () => api.get<CareEventsResponse>(`/care-events?${query}`),
    // Poll faster if any events are in transient routing states
    refetchInterval: (query) => {
      const data = query.state.data?.data ?? [];
      const hasRouting = data.some((e) => e.status === "routing" || e.status === "submitted");
      return hasRouting ? 5_000 : 30_000;
    },
  });
}

function useVerifyCareEvent() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...payload }: { id: string } & VerifyCareEventPayload) =>
      api.patch<{ data: CareEvent }>(`/care-events/${id}`, { action: "verify", ...payload }),
    onSuccess: () => {
      toast.success("Record verified and evidence approved.");
      qc.invalidateQueries({ queryKey: ["care-events"] });
      qc.invalidateQueries({ queryKey: ["dashboard"] });
      qc.invalidateQueries({ queryKey: ["reg45-evidence"] });
      qc.invalidateQueries({ queryKey: ["annex-a-evidence"] });
    },
    onError: (err) => careToast.actionFailed("Verify care event", err),
  });
}

function useReturnCareEvent() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...payload }: { id: string } & ReturnCareEventPayload) =>
      api.patch<{ data: CareEvent }>(`/care-events/${id}`, { action: "return", ...payload }),
    onSuccess: () => {
      toast.info("Record returned to staff for correction.");
      qc.invalidateQueries({ queryKey: ["care-events"] });
      qc.invalidateQueries({ queryKey: ["dashboard"] });
    },
    onError: (err) => careToast.actionFailed("Return care event", err),
  });
}

function useLockCareEvent() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      api.patch<{ data: CareEvent }>(`/care-events/${id}`, { action: "lock" }),
    onSuccess: () => {
      toast.success("Record locked.");
      qc.invalidateQueries({ queryKey: ["care-events"] });
    },
    onError: (err) => careToast.actionFailed("Lock care event", err),
  });
}

function useRetryCareEventRouting() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      api.patch<{ data: CareEvent; result: CareEventApiRoutingResult }>(`/care-events/${id}`, {
        action: "retry",
      }),
    onSuccess: (response) => {
      const { result } = response;
      if (result.routes_failed === 0) toast.success(result.routing_summary_text);
      else toast.warning(result.routing_summary_text);
      qc.invalidateQueries({ queryKey: ["care-events"] });
      qc.invalidateQueries({ queryKey: ["dashboard"] });
    },
    onError: (err) => careToast.actionFailed("Retry routing", err),
  });
}

// ── Status colours ─────────────────────────────────────────────────────────

const STATUS_STYLE: Record<string, { bg: string; text: string; dot: string }> = {
  draft:                    { bg: "bg-slate-100", text: "text-slate-700", dot: "bg-slate-400" },
  submitted:                { bg: "bg-blue-100", text: "text-blue-700", dot: "bg-blue-500" },
  routing:                  { bg: "bg-blue-100", text: "text-blue-700", dot: "bg-blue-400" },
  routed:                   { bg: "bg-indigo-100", text: "text-indigo-700", dot: "bg-indigo-500" },
  manager_review_required:  { bg: "bg-amber-100", text: "text-amber-700", dot: "bg-amber-500" },
  returned:                 { bg: "bg-orange-100", text: "text-orange-700", dot: "bg-orange-500" },
  verified:                 { bg: "bg-emerald-100", text: "text-emerald-700", dot: "bg-emerald-500" },
  locked:                   { bg: "bg-purple-100", text: "text-purple-700", dot: "bg-purple-500" },
  routing_failed:           { bg: "bg-red-100", text: "text-red-700", dot: "bg-red-500" },
};

// ── StatusBadge ───────────────────────────────────────────────────────────

function StatusBadge({ status }: { status: string }) {
  const style = STATUS_STYLE[status] ?? STATUS_STYLE.draft;
  return (
    <span className={cn("inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-xs font-medium", style.bg, style.text)}>
      <span className={cn("w-1.5 h-1.5 rounded-full", style.dot)} />
      {CARE_EVENT_STATUS_LABEL[status as keyof typeof CARE_EVENT_STATUS_LABEL] ?? status}
    </span>
  );
}

// ── RoutingBadge ──────────────────────────────────────────────────────────

function RoutingFlags({ event }: { event: CareEvent }) {
  return (
    <div className="flex flex-wrap gap-1 mt-1">
      {event.requires_manager_review && (
        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 bg-amber-50 text-amber-700 rounded text-xs">
          <AlertTriangle className="w-3 h-3" /> Manager review
        </span>
      )}
      {event.requires_reg40_triage && (
        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 bg-red-50 text-red-700 rounded text-xs">
          <Shield className="w-3 h-3" /> {event.reg40_decision ? "Reg 40 decided" : "Reg 40 triage"}
        </span>
      )}
      {event.contributes_to_reg45 && (
        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 bg-indigo-50 text-indigo-700 rounded text-xs">
          <BookOpen className="w-3 h-3" /> Reg 45
        </span>
      )}
      {event.contributes_to_annex_a && (
        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 bg-purple-50 text-purple-700 rounded text-xs">
          <FileText className="w-3 h-3" /> Annex A
        </span>
      )}
      {event.is_safeguarding && (
        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 bg-red-50 text-red-800 rounded text-xs font-semibold">
          <Shield className="w-3 h-3" /> Safeguarding
        </span>
      )}
    </div>
  );
}

// ── CareEventCard ─────────────────────────────────────────────────────────

function CareEventCard({ event, onAction }: {
  event: CareEvent;
  onAction: (action: string, event: CareEvent) => void;
}) {
  const categoryLabel = CARE_EVENT_CATEGORY_LABEL[event.category] ?? event.category;

  return (
    <Card className="hover:bg-[var(--cs-surface)] transition-shadow">
      <CardContent className="p-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 flex-wrap mb-1">
              <StatusBadge status={event.status} />
              <span className="text-xs text-slate-500 bg-slate-100 px-2 py-0.5 rounded-full">{categoryLabel}</span>
              {event.is_significant && (
                <span className="text-xs font-semibold text-amber-700 bg-amber-50 px-2 py-0.5 rounded-full">Significant</span>
              )}
            </div>
            <h3 className="font-medium text-slate-900 text-sm truncate">
              <a
                href={`/care-events/${event.id}`}
                className="hover:text-indigo-700 hover:underline"
              >
                {event.title}
              </a>
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              {formatDate(event.event_date)}{event.event_time ? ` at ${event.event_time}` : ""} · {(event as never as { staff_name?: string }).staff_name ?? event.staff_id}{event.child_id && <> · {(event as never as { child_name?: string }).child_name ?? event.child_id}</>}
            </p>
            <RoutingFlags event={event} />
          </div>

          <div className="flex flex-col gap-1.5 items-end shrink-0">
            {event.status === "draft" && (
              <Button size="sm" variant="outline" className="text-xs h-7" onClick={() => onAction("continue", event)}>
                Continue <ChevronRight className="w-3 h-3 ml-1" />
              </Button>
            )}
            {event.status === "returned" && (
              <Button size="sm" variant="outline" className="text-xs h-7 text-orange-600 border-orange-200" asChild>
                <Link href={`/care-events/${event.id}`}>Correct <ChevronRight className="w-3 h-3 ml-1" /></Link>
              </Button>
            )}
            {event.status === "routing_failed" && (
              <Button size="sm" variant="outline" className="text-xs h-7 text-red-600 border-red-200" onClick={() => onAction("retry", event)}>
                <RefreshCw className="w-3 h-3 mr-1" /> Retry
              </Button>
            )}
            {event.status === "routed" && (
              <Button size="sm" variant="outline" className="text-xs h-7 text-emerald-700 border-emerald-200" onClick={() => onAction("verify", event)}>
                <CheckCircle2 className="w-3 h-3 mr-1" /> Verify
              </Button>
            )}
            {event.status === "manager_review_required" && (
              <div className="flex gap-1">
                <Button size="sm" variant="outline" className="text-xs h-7 text-emerald-700 border-emerald-200" onClick={() => onAction("verify", event)}>
                  <CheckCircle2 className="w-3 h-3 mr-1" /> Verify
                </Button>
                <Button size="sm" variant="outline" className="text-xs h-7 text-orange-600 border-orange-200" onClick={() => onAction("return", event)}>
                  <RotateCcw className="w-3 h-3 mr-1" /> Return
                </Button>
              </div>
            )}
            {event.status === "verified" && (
              <Button size="sm" variant="outline" className="text-xs h-7 text-purple-700 border-purple-200" onClick={() => onAction("lock", event)}>
                <Lock className="w-3 h-3 mr-1" /> Lock
              </Button>
            )}
          </div>
        </div>

        {event.return_reason && (
          <div className="mt-3 text-xs text-orange-700 bg-orange-50 rounded p-2 border border-orange-100">
            <strong>Returned:</strong> {event.return_reason}
          </div>
        )}

        {event.routing_summary && (
          <div className="mt-2 text-xs text-indigo-600 bg-indigo-50 rounded p-1.5 flex items-center gap-1.5">
            <Zap className="w-3 h-3" />
            {event.routing_summary.areas_updated?.length > 0
              ? `Auto-updated: ${event.routing_summary.areas_updated.slice(0, 3).join(", ")}${event.routing_summary.areas_updated.length > 3 ? ` +${event.routing_summary.areas_updated.length - 3} more` : ""}`
              : "Routing complete"}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

// ── Simple action dialogs ─────────────────────────────────────────────────

function ActionDialog({
  open, action, event, onClose,
}: { open: boolean; action: string; event: CareEvent | null; onClose: () => void }) {
  const verifyMutation = useVerifyCareEvent();
  const returnMutation = useReturnCareEvent();
  const lockMutation = useLockCareEvent();
  const retryMutation = useRetryCareEventRouting();

  const [notes, setNotes] = useState("");
  const [returnReason, setReturnReason] = useState("");

  const isLoading =
    verifyMutation.isPending || returnMutation.isPending ||
    lockMutation.isPending || retryMutation.isPending;

  if (!event) return null;

  async function handleConfirm() {
    if (!event) return;
    try {
      await runAction(event);
    } catch {
      return; // the message on screen says why; keep what was typed
    }
    setNotes("");
    setReturnReason("");
    onClose();
  }

  async function runAction(event: CareEvent) {
    switch (action) {
      case "verify":
        await verifyMutation.mutateAsync({ id: event.id, manager_signature: true, manager_notes: notes || undefined });
        break;
      case "return":
        await returnMutation.mutateAsync({ id: event.id, return_reason: returnReason, manager_notes: notes || undefined });
        break;
      case "lock":
        await lockMutation.mutateAsync(event.id);
        break;
      case "retry":
        await retryMutation.mutateAsync(event.id);
        break;
    }
  }

  const titles: Record<string, string> = {
    verify: "Verify record",
    return: "Return for correction",
    lock: "Lock record",
    retry: "Retry failed routing",
  };

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{titles[action] ?? action}</DialogTitle>
        </DialogHeader>
        <div className="py-2 space-y-3">
          <p className="text-sm text-slate-600">{event.title}</p>

          {action === "return" && (
            <div className="space-y-1">
              <label htmlFor="95a0-reason-for-return" className="text-xs font-medium text-slate-600">Reason for return *</label>
              <Textarea id="95a0-reason-for-return" rows={3} value={returnReason} onChange={(e) => setReturnReason(e.target.value)} placeholder="What needs to be corrected?" />
            </div>
          )}

          {(action === "verify") && (
            <div className="space-y-1">
              <label htmlFor="95a0-manager-notes-optional" className="text-xs font-medium text-slate-600">Manager notes (optional)</label>
              <Textarea id="95a0-manager-notes-optional" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Any notes for the record" />
            </div>
          )}

          {action === "lock" && (
            <p className="text-sm text-slate-500">Once locked, this record cannot be directly edited. Only formal amendments will be permitted.</p>
          )}

          {action === "retry" && (
            <p className="text-sm text-slate-500">This will attempt to re-run any routes that failed during initial routing.</p>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button
            onClick={handleConfirm}
            disabled={isLoading || (action === "return" && !returnReason.trim())}
            variant={action === "lock" ? "default" : "default"}
          >
            {isLoading ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : null}
            Confirm
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ── Page ──────────────────────────────────────────────────────────────────

type FilterStatus = "all" | "draft" | "manager_review_required" | "routing_failed" | "verified" | "locked";

export default function CareEventsPage() {
  const [activeFilter, setActiveFilter] = useState<FilterStatus>("all");
  const [search, setSearch] = useState("");
  /** Open on a new entry (null) or on a draft to finish. */
  const [entryDialog, setEntryDialog] = useState<{ draft: CareEvent | null } | null>(null);
  const [actionDialog, setActionDialog] = useState<{ action: string; event: CareEvent } | null>(null);

  const { data, isLoading, isError, refetch } = useCareEvents({ days: 30 });

  const events = useMemo(() => data?.data ?? [], [data]);
  const meta = data?.meta;

  const filtered = useMemo(() => {
    let list = events;
    if (activeFilter !== "all") list = list.filter((e) => e.status === activeFilter);
    if (search.trim()) {
      const q = search.toLowerCase();
      list = list.filter((e) =>
        e.title.toLowerCase().includes(q) ||
        e.content.toLowerCase().includes(q) ||
        e.category.includes(q)
      );
    }
    return list;
  }, [events, activeFilter, search]);

  const counts = meta?.status_counts ?? {};

  const FILTERS: { id: FilterStatus; label: string }[] = [
    { id: "all", label: "All" },
    { id: "draft", label: "Drafts" },
    { id: "manager_review_required", label: "Needs review" },
    { id: "routing_failed", label: "Failed routing" },
    { id: "verified", label: "Verified" },
    { id: "locked", label: "Locked" },
  ];

  return (
    <PageShell
      title="Care Events"
      subtitle="Record, route and track care events across the home"
      caraContext={{ pageTitle: "Care Events", sourceType: "incident" }}
      actions={
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={() => refetch()}>
            <RefreshCw className="w-4 h-4 mr-2" /> Refresh
          </Button>
          <Button size="sm" onClick={() => setEntryDialog({ draft: null })}>
            <Plus className="w-4 h-4 mr-2" /> New event
          </Button>
          <CaraStudioQuickActionButton context={{ record_type: "daily_log" }} />
        </div>
      }
    >
      <CaraPanel mode="assist" pageContext="Care Events — record, classify and route care events; Regulation 40 triage, management oversight, evidence generation" recordType="care_event" userRole="registered_manager" className="mb-2" />
      {/* Stats bar */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-6">
        {[
          { label: "Today's events", value: filtered.filter((e) => e.event_date === todayStr()).length, icon: Clock, color: "text-slate-700" },
          { label: "Needs manager review", value: counts.manager_review_required ?? 0, icon: AlertCircle, color: "text-amber-600" },
          { label: "Reg 40 triage", value: filtered.filter((e) => e.requires_reg40_triage && !e.reg40_decision).length, icon: AlertTriangle, color: "text-red-600" },
          { label: "Verified (30 days)", value: counts.verified ?? 0, icon: CheckCircle2, color: "text-emerald-600" },
        ].map(({ label, value, icon: Icon, color }) => (
          <Card key={label}>
            <CardContent className="p-4 flex items-center gap-3">
              <Icon className={cn("w-5 h-5", color)} />
              <div>
                <p className="text-xl font-bold text-slate-900">{value}</p>
                <p className="text-xs text-slate-500">{label}</p>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      {/* Filters + search */}
      <div className="flex flex-wrap items-center gap-2 mb-4">
        <div className="relative flex-1 min-w-48">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search events…"
            className="pl-9"
          />
        </div>
        <div className="flex flex-wrap gap-1">
          {FILTERS.map((f) => (
            <Button
              key={f.id}
              size="sm"
              variant={activeFilter === f.id ? "default" : "outline"}
              className="h-8 text-xs"
              onClick={() => setActiveFilter(f.id)}
            >
              {f.label}
              {f.id !== "all" && counts[f.id] ? (
                <span className="ml-1.5 bg-white/20 px-1 rounded text-xs">{counts[f.id]}</span>
              ) : null}
            </Button>
          ))}
        </div>
      </div>

      {/* Event list */}
      {isLoading ? (
        <div className="flex items-center justify-center py-20">
          <Loader2 className="w-6 h-6 text-slate-400 animate-spin" />
        </div>
      ) : isError ? (
        <EmptyState error noun="care events" title="" onRetry={() => { void refetch(); }} />
      ) : filtered.length === 0 ? (
        <div className="text-center py-16 text-slate-500">
          <FileText className="w-10 h-10 mx-auto mb-3 text-slate-300" />
          <p className="font-medium">No care events found</p>
          <p className="text-sm mt-1">
            {activeFilter !== "all" ? "Try changing the filter" : "Create the first event using the button above"}
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {filtered.map((event) => (
            <CareEventCard
              key={event.id}
              event={event}
              onAction={(action, ev) => (action === "continue" ? setEntryDialog({ draft: ev }) : setActionDialog({ action, event: ev }))}
            />
          ))}
        </div>
      )}

      {/* Reg 45 evidence queue summary */}
      {events.some((e) => e.contributes_to_reg45 && e.status === "verified") && (
        <Card className="mt-6 border-indigo-100">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm flex items-center gap-2">
              <BookOpen className="w-4 h-4 text-indigo-600" />
              Regulation 45 evidence bank
            </CardTitle>
          </CardHeader>
          <CardContent className="pt-0">
            <p className="text-xs text-slate-500">
              {events.filter((e) => e.contributes_to_reg45 && e.status === "verified").length} verified record(s) have been suggested as Regulation 45 evidence.
            </p>
            <Link href="/quality/reg-45">
              <Button size="sm" variant="link" className="px-0 text-indigo-600 text-xs mt-1">
                Review Regulation 45 evidence <ArrowUpRight className="w-3 h-3 ml-1" />
              </Button>
            </Link>
          </CardContent>
        </Card>
      )}

      {/* Dialogs */}
      {entryDialog && <CareEventDialog draft={entryDialog.draft} onClose={() => setEntryDialog(null)} />}
      <ActionDialog
        open={!!actionDialog}
        action={actionDialog?.action ?? ""}
        event={actionDialog?.event ?? null}
        onClose={() => setActionDialog(null)}
      />
      <CareEventsPanel
        title="Recent Care Events"
        category="general"
        days={14}
        defaultCollapsed
      />
    </PageShell>
  );
}
