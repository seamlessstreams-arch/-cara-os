"use client";

import { useState, useMemo } from "react";
import { currentUserId } from "@/lib/auth/current-user";
import { formatRate } from "@/lib/metrics/rate";
import {
  ChevronDown,
  ChevronUp,
  UserCheck,
  Plus,
  ArrowUpDown,
  Search,
  CheckCircle2,
  Clock,
  AlertTriangle,
  Circle,
  Loader2,
} from "lucide-react";
import { PageShell }    from "@/components/layout/page-shell";
import { ExportButton, type ExportColumn } from "@/components/ui/export-button";
import { PrintButton }  from "@/components/ui/print-button";
import { cn, todayStr }           from "@/lib/utils";
import { getStaffName, STAFF, staffNameOrText } from "@/lib/seed-data";
import { toast } from "sonner";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from "@/components/ui/dialog";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import type { StaffInductionRecord, StaffInductionPhase, StaffInductionTaskStatus } from "@/types/extended";
import {
  STAFF_INDUCTION_PHASE_LABEL,
  STAFF_INDUCTION_TASK_STATUS_LABEL,
} from "@/types/extended";
import { CareEventsPanel } from "@/components/care-events/care-events-panel";
import { CaraPanel } from "@/components/cara/cara-panel";
import { CaraStudioQuickActionButton } from "@/components/cara/studio-quick-action-button";

/* ── data hooks (inlined from use-staff-induction-records) ───────────── */

function useStaffInductionRecords() {
  return useQuery<StaffInductionRecord[]>({
    queryKey: ["staff-induction-records"],
    queryFn: async () => {
      const res = await fetch("/api/v1/staff-induction-records");
      if (!res.ok) throw new Error("Failed to fetch staff induction records");
      const json = await res.json(); return Array.isArray(json) ? json : (json?.data ?? []);
    },
  });
}

function useCreateStaffInductionRecord() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (data: Omit<StaffInductionRecord, "id">) => {
      const res = await fetch("/api/v1/staff-induction-records", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
      });
      if (!res.ok) throw new Error("Failed to create staff induction record");
      return res.json();
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["staff-induction-records"] }),
  });
}

/* ── local config (icons not serializable) ────────────────────────────── */

const d = (n: number) => { const dt = new Date(); dt.setDate(dt.getDate() + n); return dt.toISOString().slice(0, 10); };

const STATUS_META: Record<StaffInductionTaskStatus, { colour: string; icon: typeof CheckCircle2 }> = {
  not_started: { colour: "bg-gray-100 text-gray-700", icon: Circle },
  in_progress: { colour: "bg-blue-100 text-blue-700", icon: Clock },
  completed:   { colour: "bg-green-100 text-green-700", icon: CheckCircle2 },
  overdue:     { colour: "bg-red-100 text-red-700", icon: AlertTriangle },
};

/* ── component ─────────────────────────────────────────────────────────── */

export default function StaffInductionPage() {
  const { data: records = [], isLoading } = useStaffInductionRecords();
  const createInduction = useCreateStaffInductionRecord();
  const [expanded, setExpanded] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [filterStatus, setFilterStatus] = useState("all");
  const [sortBy, setSortBy] = useState("date");
  const [showDialog, setShowDialog] = useState(false);

  const [indForm, setIndForm] = useState({
    staff_name: "",
    role: "",
    start_date: todayStr(),
    induction_lead: currentUserId(),
  });
  const setIND = (k: keyof typeof indForm, v: string) => setIndForm((p) => ({ ...p, [k]: v }));

  const handleCreateInduction = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!indForm.staff_name.trim() || !indForm.role.trim()) {
      toast.error("Staff name and role are required.");
      return;
    }
    const staffEntry = STAFF.find((s) => s.id === indForm.induction_lead);
    // The induction is keyed by staff_id — `findByStaff` and the development
    // engine's `inductionByStaff` both look it up that way. A fresh UUID
    // matches nobody, so an induction recorded for someone already on the
    // roster could never be found against them. Use their real id when the
    // name matches; a genuinely new starter, not yet on the roster, still
    // gets a generated one.
    const typedName = indForm.staff_name.trim().toLowerCase();
    const existing = STAFF.find(
      (s) => (s.full_name ?? "").trim().toLowerCase() === typedName,
    );
    await createInduction.mutateAsync({
      staff_id: existing?.id ?? crypto.randomUUID(),
      staff_name: indForm.staff_name.trim(),
      role: indForm.role.trim(),
      start_date: indForm.start_date,
      induction_lead: staffEntry?.full_name ?? indForm.induction_lead,
      overall_status: "in_progress" as const,
      tasks: [],
    });
    toast.success("Induction record created.");
    setIndForm({ staff_name: "", role: "", start_date: todayStr(), induction_lead: currentUserId() });
    setShowDialog(false);
  };

  const stats = useMemo(() => {
    const allTasks = records.flatMap((r) => r.tasks);
    return {
      totalInductions: records.length,
      active: records.filter((r) => r.overall_status === "in_progress").length,
      completed: records.filter((r) => r.overall_status === "completed").length,
      totalTasks: allTasks.length,
      completedTasks: allTasks.filter((t) => t.status === "completed").length,
      overdueTasks: allTasks.filter((t) => t.status === "overdue" || (t.status !== "completed" && t.due_date < d(0))).length,
    };
  }, [records]);

  const filtered = useMemo(() => {
    let list = [...records];
    if (filterStatus !== "all") list = list.filter((r) => r.overall_status === filterStatus);
    if (search) {
      const q = search.toLowerCase();
      list = list.filter((r) => r.staff_name.toLowerCase().includes(q) || r.role.toLowerCase().includes(q));
    }
    list.sort((a, b) => {
      switch (sortBy) {
        case "name":   return a.staff_name.localeCompare(b.staff_name);
        case "status": return a.overall_status.localeCompare(b.overall_status);
        default:       return b.start_date.localeCompare(a.start_date);
      }
    });
    return list;
  }, [records, filterStatus, search, sortBy]);

  const exportData = useMemo(() => records.flatMap((r) => r.tasks.map((t) => ({
    staffName: r.staff_name,
    role: r.role,
    startDate: r.start_date,
    inductionLead: r.induction_lead ? staffNameOrText(r.induction_lead) : "Not recorded",
    task: t.task,
    phase: STAFF_INDUCTION_PHASE_LABEL[t.phase],
    status: STAFF_INDUCTION_TASK_STATUS_LABEL[t.status],
    dueDate: t.due_date,
    completedDate: t.completed_date || "",
    completedBy: t.completed_by ? getStaffName(t.completed_by) : "",
    evidence: t.evidence,
    notes: t.notes,
  }))), [records]);

  const exportCols: ExportColumn<typeof exportData[number]>[] = [
    { header: "Staff Name",     accessor: (r: typeof exportData[number]) => r.staffName },
    { header: "Role",           accessor: (r: typeof exportData[number]) => r.role },
    { header: "Start Date",     accessor: (r: typeof exportData[number]) => r.startDate },
    { header: "Induction Lead", accessor: (r: typeof exportData[number]) => r.inductionLead },
    { header: "Task",           accessor: (r: typeof exportData[number]) => r.task },
    { header: "Phase",          accessor: (r: typeof exportData[number]) => r.phase },
    { header: "Status",         accessor: (r: typeof exportData[number]) => r.status },
    { header: "Due Date",       accessor: (r: typeof exportData[number]) => r.dueDate },
    { header: "Completed",      accessor: (r: typeof exportData[number]) => r.completedDate },
    { header: "Completed By",   accessor: (r: typeof exportData[number]) => r.completedBy },
    { header: "Evidence",       accessor: (r: typeof exportData[number]) => r.evidence },
    { header: "Notes",          accessor: (r: typeof exportData[number]) => r.notes },
  ];

  if (isLoading) {
    return (
      <PageShell title="Staff Induction Tracker" subtitle="Reg 33 — structured induction programme tracking and compliance">
        <div className="flex items-center justify-center py-12">
          <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
        </div>
      </PageShell>
    );
  }

  return (
    <PageShell
      title="Staff Induction Tracker"
      subtitle="Reg 33 — structured induction programme tracking and compliance"
      caraContext={{ pageTitle: "Staff Induction Tracker", sourceType: "staff" }}
      actions={
        <div className="flex items-center gap-2">
          <ExportButton data={exportData} columns={exportCols} filename="staff-induction" />
          <PrintButton title="Staff Induction Tracker" />
          <button onClick={() => setShowDialog(true)} className="inline-flex items-center gap-1 rounded-md bg-brand px-3 py-1.5 text-sm font-medium text-white hover:bg-brand/90">
            <Plus className="h-4 w-4" /> New Induction
          </button>
          <CaraStudioQuickActionButton context={{ record_type: "staff_training" }} />
        </div>
      }
    >
      <div id="print-area" className="space-y-6">
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-6 gap-3">
          {[
            { l: "Inductions",     v: stats.totalInductions, icon: UserCheck, c: "text-blue-600" },
            { l: "Active",         v: stats.active, icon: Clock, c: "text-amber-600" },
            { l: "Completed",      v: stats.completed, icon: CheckCircle2, c: "text-green-600" },
            { l: "Total Tasks",    v: stats.totalTasks, icon: Circle, c: "text-gray-600" },
            { l: "Tasks Done",     v: stats.completedTasks, icon: CheckCircle2, c: "text-green-600" },
            { l: "Overdue",        v: stats.overdueTasks, icon: AlertTriangle, c: stats.overdueTasks > 0 ? "text-red-600" : "text-gray-400" },
          ].map((s) => (
            <div key={s.l} className="rounded-lg border bg-white p-3 text-center">
              <s.icon className={cn("mx-auto h-5 w-5 mb-1", s.c)} />
              <p className="text-2xl font-bold">{s.v}</p>
              <p className="text-xs text-muted-foreground">{s.l}</p>
            </div>
          ))}
        </div>

        <div className="flex flex-wrap gap-3 items-center">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="absolute left-2 top-2.5 h-4 w-4 text-muted-foreground" />
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search staff…" className="w-full rounded-md border pl-8 pr-3 py-2 text-sm" />
          </div>
          <Select value={filterStatus} onValueChange={setFilterStatus}>
            <SelectTrigger className="w-[160px]"><SelectValue placeholder="Status" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All</SelectItem>
              <SelectItem value="in_progress">In Progress</SelectItem>
              <SelectItem value="completed">Completed</SelectItem>
              <SelectItem value="overdue">Overdue</SelectItem>
            </SelectContent>
          </Select>
          <div className="flex items-center gap-1 text-sm">
            <ArrowUpDown className="h-4 w-4" />
            <select value={sortBy} onChange={(e) => setSortBy(e.target.value)} className="rounded border px-2 py-1.5 text-sm">
              <option value="date">Start Date</option>
              <option value="name">Name</option>
              <option value="status">Status</option>
            </select>
          </div>
        </div>

        {filtered.map((rec) => {
          const total = rec.tasks.length;
          const done = rec.tasks.filter((t) => t.status === "completed").length;
          const pct = total > 0 ? Math.round((done / total) * 100) : null;
          return (
            <div key={rec.id} className="rounded-lg border bg-white overflow-hidden">
              <button onClick={() => setExpanded(expanded === rec.id ? null : rec.id)} className="w-full flex items-center justify-between p-4 hover:bg-gray-50">
                <div className="flex items-center gap-3">
                  <UserCheck className="h-5 w-5 text-brand" />
                  <div className="text-left">
                    <div className="flex items-center gap-2">
                      <h3 className="font-semibold">{rec.staff_name}</h3>
                      <span className="text-xs text-muted-foreground">{rec.role}</span>
                      <span className={cn("rounded-full px-2 py-0.5 text-xs font-medium",
                        rec.overall_status === "completed" ? "bg-green-100 text-green-700" :
                        rec.overall_status === "overdue" ? "bg-red-100 text-red-700" :
                        "bg-blue-100 text-blue-700"
                      )}>{rec.overall_status === "in_progress" ? "In Progress" : rec.overall_status.charAt(0).toUpperCase() + rec.overall_status.slice(1)}</span>
                    </div>
                    <p className="text-xs text-muted-foreground">Started {rec.start_date} · {done}/{total} tasks ({formatRate(pct)}) · Lead: {rec.induction_lead ? staffNameOrText(rec.induction_lead) : "Not recorded"}</p>
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  <div className="w-24 h-2 rounded-full bg-gray-100 overflow-hidden hidden sm:block">
                    <div className="h-full bg-green-400 rounded-full" style={{ width: `${pct ?? 0}%` }} />
                  </div>
                  {expanded === rec.id ? <ChevronUp className="h-5 w-5" /> : <ChevronDown className="h-5 w-5" />}
                </div>
              </button>

              {expanded === rec.id && (
                <div className="border-t p-4 space-y-4">
                  {(["pre_start", "week_1", "month_1", "month_3", "month_6", "ongoing"] as StaffInductionPhase[]).map((phase) => {
                    const phaseTasks = rec.tasks.filter((t) => t.phase === phase);
                    if (!phaseTasks.length) return null;
                    return (
                      <div key={phase}>
                        <h4 className="text-sm font-semibold mb-2">{STAFF_INDUCTION_PHASE_LABEL[phase]}</h4>
                        <div className="space-y-2">
                          {phaseTasks.map((t) => {
                            const meta = STATUS_META[t.status];
                            const Icon = meta.icon;
                            const isOverdue = t.status !== "completed" && t.due_date < d(0);
                            return (
                              <div key={t.id} className={cn("rounded border p-3", isOverdue ? "border-red-200 bg-red-50" : "")}>
                                <div className="flex items-start justify-between gap-2">
                                  <div className="flex items-start gap-2">
                                    <Icon className={cn("h-4 w-4 mt-0.5 flex-shrink-0", isOverdue ? "text-red-600" : t.status === "completed" ? "text-green-600" : "text-gray-400")} />
                                    <div>
                                      <p className="text-sm font-medium">{t.task}</p>
                                      {t.evidence && <p className="text-xs text-muted-foreground mt-0.5">{t.evidence}</p>}
                                      {t.notes && <p className="text-xs text-muted-foreground mt-0.5 italic">{t.notes}</p>}
                                    </div>
                                  </div>
                                  <div className="text-right flex-shrink-0">
                                    <span className={cn("rounded-full px-2 py-0.5 text-xs font-medium", isOverdue ? STATUS_META.overdue.colour : meta.colour)}>{isOverdue ? "Overdue" : STAFF_INDUCTION_TASK_STATUS_LABEL[t.status]}</span>
                                    <p className="text-xs text-muted-foreground mt-0.5">Due: {t.due_date}</p>
                                    {t.completed_date && <p className="text-xs text-green-600">Done: {t.completed_date}</p>}
                                  </div>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}

        <div className="rounded-lg border-l-4 border-blue-400 bg-blue-50 p-4 text-sm text-blue-900">
          <strong>Reg 33 — Employment of Staff</strong> — The registered person must ensure staff receive induction training, including an understanding of the home&apos;s statement of purpose, the children in the home, safeguarding procedures, and behaviour management. The induction must be completed within a reasonable timeframe and evidenced.
        </div>
      </div>

      <Dialog open={showDialog} onOpenChange={setShowDialog}>
        <DialogContent className="max-w-lg">
          <DialogHeader><DialogTitle>New Staff Induction</DialogTitle></DialogHeader>
          <form onSubmit={handleCreateInduction} className="grid gap-3 py-2">
            <input required placeholder="Staff member name *" className="rounded border px-3 py-2 text-sm" value={indForm.staff_name} onChange={(e) => setIND("staff_name", e.target.value)} />
            <input required placeholder="Role *" className="rounded border px-3 py-2 text-sm" value={indForm.role} onChange={(e) => setIND("role", e.target.value)} />
            <input type="date" className="rounded border px-3 py-2 text-sm" value={indForm.start_date} onChange={(e) => setIND("start_date", e.target.value)} />
            <select className="rounded border px-3 py-2 text-sm" value={indForm.induction_lead} onChange={(e) => setIND("induction_lead", e.target.value)}>
              <option value="">Induction lead…</option>
              {STAFF.filter((s) => s.employment_status === "active").map((s) => <option key={s.id} value={s.id}>{s.full_name}</option>)}
            </select>
            <DialogFooter>
              <button type="button" onClick={() => setShowDialog(false)} className="rounded-md border px-4 py-2 text-sm">Cancel</button>
              <button type="submit" disabled={createInduction.isPending} className="rounded-md bg-brand px-4 py-2 text-sm text-white hover:bg-brand/90 disabled:opacity-50">{createInduction.isPending ? "Creating…" : "Create Induction"}</button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      <CareEventsPanel
        title="Care Events — General"
        category="general"
        days={28}
        defaultCollapsed
      />
      <CaraPanel
        mode="assist"
        pageContext="Staff Induction Tracker — new staff induction records, induction completion status, mandatory training, role-specific induction, Reg 40 workforce evidence, Ofsted staff compliance"
        recordType="staff_training"
        className="mt-6"
      />
    </PageShell>
  );
}
