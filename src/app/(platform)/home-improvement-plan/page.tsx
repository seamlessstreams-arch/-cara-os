"use client";

// ══════════════════════════════════════════════════════════════════════════════
// CARA — HOME IMPROVEMENT PLAN
// Post-inspection actions, quality improvement objectives, Reg 45
// recommendations, and self-identified development goals.
// ══════════════════════════════════════════════════════════════════════════════

import { useState, useMemo } from "react";
import { currentUserId } from "@/lib/auth/current-user";
import {
  Target,
  Plus,
  Search,
  ArrowUpDown,
  Filter,
  CheckCircle2,
  AlertTriangle,
  Clock,
  TrendingUp,
  ChevronDown,
  ChevronUp,
  FileText,
  Loader2,
} from "lucide-react";
import { PageShell } from "@/components/layout/page-shell";
import { ExportButton, type ExportColumn } from "@/components/ui/export-button";
import { PrintButton } from "@/components/ui/print-button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { FlatList, FlatListRow, FlatListRowDetail, type RowSeverity } from "@/components/ui/list-row";
import { cn } from "@/lib/utils";
import { getStaffName, STAFF } from "@/lib/seed-data";
import { toast } from "sonner";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import type { ImprovementObjective, ObjectiveSource, ObjectivePriority, ObjectiveStatus } from "@/types/extended";
import { OBJECTIVE_SOURCE_LABEL, OBJECTIVE_STATUS_LABEL } from "@/types/extended";
import { CareEventsPanel } from "@/components/care-events/care-events-panel";
import { CaraStudioQuickActionButton } from "@/components/cara/studio-quick-action-button";

import { api } from "@/hooks/use-api";
const SOURCE_COLOUR: Record<ObjectiveSource, string> = {
  reg44: "bg-[var(--cs-cara-gold-bg)] text-[var(--cs-cara-gold)] border-[var(--cs-cara-gold-soft)]",
  ofsted: "bg-blue-50 text-blue-700 border-blue-200",
  reg45: "bg-indigo-50 text-indigo-700 border-indigo-200",
  self: "bg-teal-50 text-teal-700 border-teal-200",
  maintenance: "bg-orange-50 text-orange-700 border-orange-200",
  regulatory: "bg-rose-50 text-rose-700 border-rose-200",
  org_risk: "bg-violet-50 text-violet-700 border-violet-200",
};

const STATUS_LABELS = OBJECTIVE_STATUS_LABEL;

const STATUS_ROW: Record<ObjectiveStatus, RowSeverity> = {
  planned: "info", in_progress: "warning", completed: "success", overdue: "risk",
};
const STATUS_TEXT: Record<ObjectiveStatus, string> = {
  planned: "text-[--cs-info]", in_progress: "text-[--cs-warning]", completed: "text-[--cs-success]", overdue: "text-[--cs-risk]",
};
const PRIORITY_TEXT: Record<ObjectivePriority, string> = {
  high: "text-[--cs-risk]", medium: "text-[--cs-warning]", low: "text-[var(--cs-text-secondary)]",
};

const PRIORITY_ORDER: Record<ObjectivePriority, number> = { high: 0, medium: 1, low: 2 };
const STATUS_ORDER: Record<ObjectiveStatus, number> = { overdue: 0, in_progress: 1, planned: 2, completed: 3 };

const SOURCE_LABELS = OBJECTIVE_SOURCE_LABEL;

/* ── component ───────────────────────────────────────────────────────── */
/** A plan Cara drafted has no owner until somebody takes it on. */
const ownerName = (o: ImprovementObjective) => (o.owner ? getStaffName(o.owner) : "Not recorded");

export default function HomeImprovementPlanPage() {
  // Inlined useImprovementObjectives
  const objectivesQuery = useQuery<{ data: ImprovementObjective[] }>({
    queryKey: ["improvement-objectives"],
    queryFn: () => api.get<{ data: ImprovementObjective[] }>("/api/v1/improvement-objectives"),
  });
  const { data: raw, isLoading } = objectivesQuery;
  const entries = useMemo(() => raw?.data ?? [], [raw]);
  const [search, setSearch] = useState("");
  const [filterStatus, setFilterStatus] = useState("all");
  const [filterPriority, setFilterPriority] = useState("all");
  const [filterSource, setFilterSource] = useState("all");
  const [sortBy, setSortBy] = useState<"priority" | "status" | "target">("priority");
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [showNew, setShowNew] = useState(false);

  // Inlined useCreateImprovementObjective
  const qc = useQueryClient();
  const createObjective = useMutation({
    mutationFn: (data: Partial<ImprovementObjective>) =>
      api.post("/api/v1/improvement-objectives", data),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["improvement-objectives"] }),
  });
  const [objForm, setObjForm] = useState({ title: "", source: "self" as ObjectiveSource, priority: "medium" as ObjectivePriority, owner: "", target_date: "", notes: "" });
  const setObj = (k: string, v: unknown) => setObjForm((p) => ({ ...p, [k]: v }));

  const handleSaveObjective = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!objForm.title.trim()) { toast.error("Title is required."); return; }
    await createObjective.mutateAsync({ title: objForm.title.trim(), source: objForm.source, priority: objForm.priority, status: "planned" as ObjectiveStatus, owner: objForm.owner || currentUserId(), target_date: objForm.target_date, completed_date: null, progress: 0, budget: null, notes: objForm.notes.trim(), updates: [] });
    toast.success("Objective added.");
    setObjForm({ title: "", source: "self", priority: "medium", owner: "", target_date: "", notes: "" });
    setShowNew(false);
  };

  /* ── filtering & sorting ────────────────────────────────────────── */
  const filtered = useMemo(() => {
    let list = [...entries];
    if (search) {
      const q = search.toLowerCase();
      list = list.filter(
        (e) =>
          e.title.toLowerCase().includes(q) ||
          e.notes.toLowerCase().includes(q) ||
          ownerName(e).toLowerCase().includes(q)
      );
    }
    if (filterStatus !== "all") list = list.filter((e) => e.status === filterStatus);
    if (filterPriority !== "all") list = list.filter((e) => e.priority === filterPriority);
    if (filterSource !== "all") list = list.filter((e) => e.source === filterSource);

    list.sort((a, b) => {
      switch (sortBy) {
        case "priority":
          return PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority] || STATUS_ORDER[a.status] - STATUS_ORDER[b.status];
        case "status":
          return STATUS_ORDER[a.status] - STATUS_ORDER[b.status] || PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority];
        case "target":
          return a.target_date.localeCompare(b.target_date);
        default:
          return 0;
      }
    });
    return list;
  }, [entries, search, filterStatus, filterPriority, filterSource, sortBy]);

  /* ── stats ──────────────────────────────────────────────────────── */
  const total = entries.length;
  const completedCount = entries.filter((e) => e.status === "completed").length;
  const inProgressCount = entries.filter((e) => e.status === "in_progress").length;
  const overdueCount = entries.filter((e) => e.status === "overdue").length;

  /* ── export columns ─────────────────────────────────────────────── */
  const exportCols: ExportColumn<ImprovementObjective>[] = [
    { header: "ID", accessor: (r: ImprovementObjective) => r.id },
    { header: "Title", accessor: (r: ImprovementObjective) => r.title },
    { header: "Source", accessor: (r: ImprovementObjective) => SOURCE_LABELS[r.source] },
    { header: "Priority", accessor: (r: ImprovementObjective) => r.priority },
    { header: "Status", accessor: (r: ImprovementObjective) => STATUS_LABELS[r.status] },
    { header: "Owner", accessor: (r: ImprovementObjective) => ownerName(r) },
    { header: "Target Date", accessor: (r: ImprovementObjective) => r.target_date },
    { header: "Completed Date", accessor: (r: ImprovementObjective) => r.completed_date ?? "" },
    { header: "Progress (%)", accessor: (r: ImprovementObjective) => r.progress },
    { header: "Budget", accessor: (r: ImprovementObjective) => r.budget ? `£${r.budget.toLocaleString()}` : "" },
    { header: "Notes", accessor: (r: ImprovementObjective) => r.notes },
    { header: "Updates", accessor: (r: ImprovementObjective) => r.updates.map((u) => `${u.date}: ${u.note}`).join("; ") },
  ];

  if (isLoading) {
    return (
      <PageShell title="Home Improvement Plan" subtitle="Loading…">
        <div className="flex items-center justify-center py-12"><Loader2 className="h-8 w-8 animate-spin text-muted-foreground" /></div>
      </PageShell>
    );
  }

  return (
    <PageShell
      title="Home Improvement Plan"
      subtitle="Post-inspection actions, quality objectives, Reg 45 recommendations, and development goals"
      caraContext={{ pageTitle: "Home Improvement Plan", sourceType: "home_check" }}
      actions={
        <div className="flex items-center gap-2">
          <PrintButton title="Home Improvement Plan" />
          <ExportButton data={filtered} columns={exportCols} filename="home-improvement-plan" />
          <Button onClick={() => setShowNew(true)}>
            <Plus className="h-4 w-4 mr-2" /> Add Objective
          </Button>
          <CaraStudioQuickActionButton context={{ record_type: "ofsted_evidence" }} />
        </div>
      }
    >
      <div id="print-area" className="space-y-6">
        {/* ── overdue alert ─────────────────────────────────────────── */}
        {overdueCount > 0 && (
          <div className="rounded-xl border border-[--cs-risk-soft] bg-[--cs-risk-bg] px-4 py-3 flex items-center gap-3">
            <div className="rounded-full bg-[--cs-risk-bg] p-1.5">
              <AlertTriangle className="h-4 w-4 text-[--cs-risk]" />
            </div>
            <div className="flex-1">
              <p className="text-sm font-semibold text-[--cs-risk]">
                {overdueCount} objective{overdueCount !== 1 ? "s" : ""} overdue
              </p>
              <p className="text-xs text-[--cs-risk] mt-0.5">
                Overdue objectives require immediate attention. Review and update target dates or escalate as needed.
              </p>
            </div>
            <Button
              size="sm"
              variant="outline"
              className="border-red-300 text-red-700 hover:bg-red-100"
              onClick={() => setFilterStatus("overdue")}
            >
              View overdue
            </Button>
          </div>
        )}

        {/* ── stat strip ─────────────────────────────────────────── */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          {[
            { label: "Total Objectives", value: total, icon: Target, colour: "text-indigo-600" },
            { label: "Completed", value: completedCount, icon: CheckCircle2, colour: "text-[--cs-success]" },
            { label: "In Progress", value: inProgressCount, icon: TrendingUp, colour: "text-[--cs-warning]" },
            { label: "Overdue", value: overdueCount, icon: AlertTriangle, colour: overdueCount > 0 ? "text-[--cs-risk]" : "text-[--cs-success]" },
          ].map((s) => (
            <div key={s.label} className="rounded-xl border bg-white p-4 flex items-center gap-3">
              <s.icon className={cn("h-5 w-5", s.colour)} />
              <div>
                <p className="text-xs text-muted-foreground">{s.label}</p>
                <p className="text-lg font-bold">{s.value}</p>
              </div>
            </div>
          ))}
        </div>

        {/* ── filters & sort ─────────────────────────────────────── */}
        <div className="flex flex-wrap gap-3 items-end">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
            <input
              placeholder="Search objectives, notes, owners..."
              className="w-full rounded-lg border border-[var(--cs-border)] bg-white pl-9 pr-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-slate-900"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <div className="flex items-center gap-1">
            <Filter className="h-4 w-4 text-muted-foreground" />
            <select
              value={filterStatus}
              onChange={(e) => setFilterStatus(e.target.value)}
              className="rounded-lg border border-[var(--cs-border)] bg-white px-2 py-2 text-sm text-[var(--cs-text-secondary)] focus:outline-none focus:ring-2 focus:ring-slate-900"
            >
              <option value="all">All Statuses</option>
              <option value="planned">Planned</option>
              <option value="in_progress">In Progress</option>
              <option value="completed">Completed</option>
              <option value="overdue">Overdue</option>
            </select>
          </div>
          <select
            value={filterPriority}
            onChange={(e) => setFilterPriority(e.target.value)}
            className="rounded-lg border border-[var(--cs-border)] bg-white px-2 py-2 text-sm text-[var(--cs-text-secondary)] focus:outline-none focus:ring-2 focus:ring-slate-900"
          >
            <option value="all">All Priorities</option>
            <option value="high">High</option>
            <option value="medium">Medium</option>
            <option value="low">Low</option>
          </select>
          <select
            value={filterSource}
            onChange={(e) => setFilterSource(e.target.value)}
            className="rounded-lg border border-[var(--cs-border)] bg-white px-2 py-2 text-sm text-[var(--cs-text-secondary)] focus:outline-none focus:ring-2 focus:ring-slate-900"
          >
            <option value="all">All Sources</option>
            <option value="reg44">Reg 44</option>
            <option value="ofsted">Ofsted</option>
            <option value="reg45">Reg 45</option>
            <option value="self">Self-identified</option>
            <option value="maintenance">Maintenance</option>
            <option value="regulatory">Regulatory</option>
          </select>
          <div className="flex items-center gap-1">
            <ArrowUpDown className="h-4 w-4 text-muted-foreground" />
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as "priority" | "status" | "target")}
              className="rounded-lg border border-[var(--cs-border)] bg-white px-2 py-2 text-sm text-[var(--cs-text-secondary)] focus:outline-none focus:ring-2 focus:ring-slate-900"
            >
              <option value="priority">Priority</option>
              <option value="status">Status</option>
              <option value="target">Target Date</option>
            </select>
          </div>
        </div>

        {/* ── objective cards ─────────────────────────────────────── */}
        {filtered.length === 0 && (
          <div className="text-center py-12 text-muted-foreground">
            <Target className="h-10 w-10 mx-auto mb-3 text-[var(--cs-text-gentle)]" />
            No objectives match your filters.
          </div>
        )}
        <FlatList className={cn(filtered.length === 0 && "hidden")}>
          {filtered.map((obj) => {
            const isExpanded = expandedId === obj.id;
            return (
              <div key={obj.id}>
                {/* collapsed header */}
                <FlatListRow
                  severity={STATUS_ROW[obj.status]}
                  className="items-center justify-between"
                  onClick={() => setExpandedId(isExpanded ? null : obj.id)}
                  aria-expanded={isExpanded}
                >
                  <div className="flex items-center gap-3 flex-1 min-w-0">
                    <Target className="h-5 w-5 shrink-0 text-muted-foreground" />
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <p className="font-medium">{obj.title}</p>
                        <span className={cn("text-[11px] font-semibold uppercase tracking-wide", STATUS_TEXT[obj.status])}>
                          {STATUS_LABELS[obj.status]}
                        </span>
                        <span className={cn("text-[11px] font-semibold uppercase tracking-wide", PRIORITY_TEXT[obj.priority])}>
                          {obj.priority.charAt(0).toUpperCase() + obj.priority.slice(1)}
                        </span>
                        <Badge variant="outline" className={cn("text-[10px] px-1.5 py-0 border", SOURCE_COLOUR[obj.source])}>
                          {SOURCE_LABELS[obj.source]}
                        </Badge>
                      </div>
                      <p className="text-xs text-muted-foreground mt-0.5">
                        Owner: {ownerName(obj)} · Target: {obj.target_date}
                        {obj.completed_date ? ` · Completed: ${obj.completed_date}` : ""}
                        {obj.budget ? ` · Budget: £${obj.budget.toLocaleString()}` : ""}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    {/* progress indicator */}
                    {obj.status !== "planned" && obj.status !== "completed" && (
                      <div className="flex items-center gap-2">
                        <div className="w-20 h-1.5 rounded-full bg-slate-200 overflow-hidden">
                          <div
                            className={cn(
                              "h-full rounded-full",
                              obj.status === "overdue" ? "bg-red-400" : "bg-amber-400"
                            )}
                            style={{ width: `${obj.progress}%` }}
                          />
                        </div>
                        <span className="text-xs text-[var(--cs-text-muted)] tabular-nums">{obj.progress}%</span>
                      </div>
                    )}
                    {obj.status === "completed" && (
                      <CheckCircle2 className="h-4 w-4 text-[--cs-success]" />
                    )}
                    {isExpanded ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                  </div>
                </FlatListRow>

                {/* expanded detail */}
                {isExpanded && (
                  <FlatListRowDetail className="space-y-4">
                    {/* notes */}
                    <Card>
                      <CardHeader className="pb-2">
                        <CardTitle className="text-sm flex items-center gap-2">
                          <FileText className="h-4 w-4 text-[var(--cs-text-muted)]" />
                          Notes
                        </CardTitle>
                      </CardHeader>
                      <CardContent>
                        <p className="text-sm text-[var(--cs-text-secondary)]">{obj.notes}</p>
                      </CardContent>
                    </Card>

                    {/* progress bar (full width in detail) */}
                    <Card>
                      <CardHeader className="pb-2">
                        <CardTitle className="text-sm flex items-center gap-2">
                          <TrendingUp className="h-4 w-4 text-indigo-500" />
                          Progress
                        </CardTitle>
                      </CardHeader>
                      <CardContent>
                        <div className="flex items-center gap-3">
                          <div className="flex-1 h-2.5 rounded-full bg-slate-200 overflow-hidden">
                            <div
                              className={cn(
                                "h-full rounded-full transition-all",
                                obj.progress === 100 ? "bg-emerald-500"
                                  : obj.status === "overdue" ? "bg-[--cs-risk-bg]0"
                                  : obj.progress >= 50 ? "bg-amber-500"
                                  : "bg-blue-500"
                              )}
                              style={{ width: `${obj.progress}%` }}
                            />
                          </div>
                          <span className="text-sm font-semibold text-[var(--cs-text-secondary)] tabular-nums w-12 text-right">{obj.progress}%</span>
                        </div>
                      </CardContent>
                    </Card>

                    {/* updates timeline */}
                    {obj.updates.length > 0 && (
                      <Card>
                        <CardHeader className="pb-2">
                          <CardTitle className="text-sm flex items-center gap-2">
                            <Clock className="h-4 w-4 text-teal-500" />
                            Update History
                          </CardTitle>
                        </CardHeader>
                        <CardContent>
                          <div className="space-y-3">
                            {obj.updates.map((update, i) => (
                              <div key={i} className="flex gap-3">
                                <div className="flex flex-col items-center">
                                  <div className={cn(
                                    "h-2.5 w-2.5 rounded-full shrink-0 mt-1.5",
                                    i === obj.updates.length - 1 ? "bg-indigo-500" : "bg-slate-300"
                                  )} />
                                  {i < obj.updates.length - 1 && (
                                    <div className="w-px flex-1 bg-slate-200 mt-1" />
                                  )}
                                </div>
                                <div className="pb-3">
                                  <div className="flex items-center gap-2 flex-wrap">
                                    <span className="text-xs font-medium text-[var(--cs-text-muted)]">{update.date}</span>
                                    <span className="text-xs text-[var(--cs-text-muted)]">by {getStaffName(update.updated_by)}</span>
                                  </div>
                                  <p className="text-sm text-[var(--cs-text-secondary)] mt-0.5">{update.note}</p>
                                </div>
                              </div>
                            ))}
                          </div>
                        </CardContent>
                      </Card>
                    )}

                    {/* metadata grid */}
                    <div className="grid grid-cols-2 md:grid-cols-4 gap-4 text-sm">
                      <div>
                        <span className="text-muted-foreground">Owner:</span>{" "}
                        <span className="font-medium">{ownerName(obj)}</span>
                      </div>
                      <div>
                        <span className="text-muted-foreground">Source:</span>{" "}
                        <span className="font-medium">{SOURCE_LABELS[obj.source]}</span>
                      </div>
                      <div>
                        <span className="text-muted-foreground">Target Date:</span>{" "}
                        <span className="font-medium">{obj.target_date}</span>
                      </div>
                      <div>
                        <span className="text-muted-foreground">Completed:</span>{" "}
                        <span className={cn("font-medium", obj.completed_date ? "text-[--cs-success]" : "text-[var(--cs-text-muted)]")}>
                          {obj.completed_date ?? "Pending"}
                        </span>
                      </div>
                      {obj.budget && (
                        <div>
                          <span className="text-muted-foreground">Budget:</span>{" "}
                          <span className="font-medium">{`£${obj.budget.toLocaleString()}`}</span>
                        </div>
                      )}
                    </div>
                  </FlatListRowDetail>
                )}
              </div>
            );
          })}
        </FlatList>

        {/* ── regulatory note ──────────────────────────────────────── */}
        <div className="rounded-lg bg-blue-50 border border-blue-200 p-4 text-sm text-blue-900">
          <strong>Regulatory Basis:</strong> The Children&apos;s Homes (England) Regulations 2015 require
          the registered person to maintain a culture of continuous improvement. Regulation 45 quality of
          care reviews must evaluate the home&apos;s development plan and track progress against identified
          objectives. Regulation 44 independent visitor recommendations, Ofsted inspection actions, and
          self-identified development goals should all be recorded, monitored, and evidenced as part of
          the home&apos;s ongoing improvement journey. The registered manager must be able to demonstrate
          that identified areas for improvement are acted upon within reasonable timescales.
        </div>
      </div>
      <CareEventsPanel
        title="Care Events — General"
        category="general"
        days={28}
        defaultCollapsed
      />
      <Dialog open={showNew} onOpenChange={setShowNew}>
        <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
          <DialogHeader><DialogTitle>Add Improvement Objective</DialogTitle></DialogHeader>
          <form onSubmit={handleSaveObjective} className="space-y-3 py-2">
            <div><Label htmlFor="7e57-title">Title *</Label><Input id="7e57-title" className="mt-1" placeholder="e.g. Install keypad on medication room" value={objForm.title} onChange={(e) => setObj("title", e.target.value)} /></div>
            <div className="grid grid-cols-2 gap-3">
              <div><Label htmlFor="7e57-source">Source</Label><Select value={objForm.source} onValueChange={(v) => setObj("source", v)}><SelectTrigger id="7e57-source" className="mt-1"><SelectValue /></SelectTrigger><SelectContent>{(Object.keys(OBJECTIVE_SOURCE_LABEL) as ObjectiveSource[]).map((k) => (<SelectItem key={k} value={k}>{OBJECTIVE_SOURCE_LABEL[k]}</SelectItem>))}</SelectContent></Select></div>
              <div><Label htmlFor="7e57-priority">Priority</Label><Select value={objForm.priority} onValueChange={(v) => setObj("priority", v)}><SelectTrigger id="7e57-priority" className="mt-1"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="high">High</SelectItem><SelectItem value="medium">Medium</SelectItem><SelectItem value="low">Low</SelectItem></SelectContent></Select></div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div><Label htmlFor="7e57-owner">Owner</Label><Select value={objForm.owner} onValueChange={(v) => setObj("owner", v)}><SelectTrigger id="7e57-owner" className="mt-1"><SelectValue placeholder="Select staff…" /></SelectTrigger><SelectContent><SelectItem value="">Unassigned</SelectItem>{STAFF.filter((s) => s.employment_status === "active").map((s) => (<SelectItem key={s.id} value={s.id}>{s.full_name}</SelectItem>))}</SelectContent></Select></div>
              <div><Label htmlFor="7e57-target-date">Target Date</Label><Input id="7e57-target-date" type="date" className="mt-1" value={objForm.target_date} onChange={(e) => setObj("target_date", e.target.value)} /></div>
            </div>
            <div><Label htmlFor="7e57-notes">Notes</Label><Textarea id="7e57-notes" className="mt-1" rows={2} value={objForm.notes} onChange={(e) => setObj("notes", e.target.value)} /></div>
            <DialogFooter><Button type="button" variant="outline" onClick={() => setShowNew(false)}>Cancel</Button><Button type="submit" disabled={createObjective.isPending}>{createObjective.isPending ? "Saving…" : "Add Objective"}</Button></DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </PageShell>
  );
}
