"use client";

import { useState, useMemo } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  ChevronDown,
  ChevronUp,
  Stethoscope,
  Plus,
  ArrowUpDown,
  Search,
  CheckCircle2,
  Clock,
  AlertTriangle,
  Heart,
} from "lucide-react";
import { PageShell } from "@/components/layout/page-shell";
import { CaraStudioQuickActionButton } from "@/components/cara/studio-quick-action-button";
import { ExportButton, type ExportColumn } from "@/components/ui/export-button";
import { PrintButton }  from "@/components/ui/print-button";
import { cn, todayStr }           from "@/lib/utils";
import { getYPName } from "@/lib/seed-data";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from "@/components/ui/dialog";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { toast } from "sonner";
import type { HealthAssessment, HealthAssessmentType, HealthAssessmentStatus, SdqBand, HealthFollowUp, HealthNeed } from "@/types/extended";
import { HEALTH_ASSESSMENT_TYPE_LABEL, HEALTH_ASSESSMENT_STATUS_LABEL, SDQ_BAND_LABEL, HEALTH_FOLLOW_UP_STATUS_LABEL } from "@/types/extended";
import { SmartLinkPanel } from "@/components/intelligence/smart-link-panel";
import { CareEventsPanel } from "@/components/care-events/care-events-panel";
import { FlatList, FlatListRow, FlatListRowDetail, type RowSeverity } from "@/components/ui/list-row";

import { api } from "@/hooks/use-api";
import { ChildSelect } from "@/components/young-people/child-select";
import type { NewRecord } from "@/types/new-record";
/* ── inline hooks ───────────────────────────────────────────────────── */
const HEALTH_ASSESSMENTS_KEY = "health-assessments";
const HEALTH_ASSESSMENTS_API = "/api/v1/health-assessments";

function useHealthAssessments(childId?: string) {
  return useQuery<{ data: HealthAssessment[] }>({
    queryKey: childId ? [HEALTH_ASSESSMENTS_KEY, childId] : [HEALTH_ASSESSMENTS_KEY],
    queryFn: () => api.get<{ data: HealthAssessment[] }>(childId ? `${HEALTH_ASSESSMENTS_API}?child_id=${childId}` : HEALTH_ASSESSMENTS_API),
  });
}

function useCreateHealthAssessment() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: NewRecord<HealthAssessment>) =>
      api.post(HEALTH_ASSESSMENTS_API, data),
    onSuccess: () => qc.invalidateQueries({ queryKey: [HEALTH_ASSESSMENTS_KEY] }),
  });
}

/* ── form ───────────────────────────────────────────────────────────── */

/** The two lists stay as typed until saving, so that Enter starts a new line. */
const BLANK_FORM = {
  child_id: "",
  type: "" as HealthAssessmentType | "",
  status: "" as HealthAssessmentStatus | "",
  date: "",
  next_due: "",
  conducted_by: "",
  location: "",
  key_findings: "",
  recommendations: "",
  child_view: "",
};
const lines = (text: string) => text.split("\n").map((line) => line.trim()).filter(Boolean);

/* ── constants ─────────────────────────────────────────────────────────── */

const STATUS_META: Record<HealthAssessmentStatus, { label: string; colour: string }> = {
  completed: { label: "Completed",  colour: "bg-[--cs-success-bg] text-[--cs-success]" },
  scheduled: { label: "Scheduled",  colour: "bg-[--cs-info-bg] text-[--cs-info]" },
  overdue:   { label: "Overdue",    colour: "bg-[--cs-risk-bg] text-[--cs-risk]" },
  referred:  { label: "Referred",   colour: "bg-[--cs-warning-bg] text-[--cs-warning]" },
};

const SDQ_BAND_COLOUR: Record<SdqBand, string> = {
  normal: "bg-[--cs-success-bg] text-[--cs-success]", borderline: "bg-[--cs-warning-bg] text-[--cs-warning]", abnormal: "bg-[--cs-risk-bg] text-[--cs-risk]",
};

const STATUS_ROW: Record<HealthAssessmentStatus, RowSeverity> = {
  completed: "success", scheduled: "info", overdue: "risk", referred: "warning",
};
const STATUS_TEXT: Record<HealthAssessmentStatus, string> = {
  completed: "text-[--cs-success]", scheduled: "text-[--cs-info]", overdue: "text-[--cs-risk]", referred: "text-[--cs-warning]",
};

/* ── component ─────────────────────────────────────────────────────────── */

export default function HealthAssessmentsPage() {
  const { data: res, isLoading } = useHealthAssessments();
  const data = useMemo(() => res?.data ?? [], [res]);
  const createMutation = useCreateHealthAssessment();

  const [expanded, setExpanded] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [filterType, setFilterType] = useState("all");
  const [filterYP, setFilterYP] = useState("all");
  const [sortBy, setSortBy] = useState("date");
  const [showDialog, setShowDialog] = useState(false);

  const [draft, setDraft] = useState(BLANK_FORM);

  const today = todayStr();

  const stats = useMemo(() => ({
    total: data.length,
    completed: data.filter((a) => a.status === "completed").length,
    overdue: data.filter((a) => a.status === "overdue").length,
    pendingActions: data.flatMap((a) => a.follow_ups).filter((f) => f.status === "pending" || f.status === "overdue").length,
    avgSDQ: (() => {
      const scores = data.filter((a) => a.sdq_scores).map((a) => a.sdq_scores!.total);
      return scores.length ? Math.round(scores.reduce((s, v) => s + v, 0) / scores.length) : null;
    })(),
  }), [data]);

  const filtered = useMemo(() => {
    let list = [...data];
    if (filterType !== "all") list = list.filter((a) => a.type === filterType);
    if (filterYP !== "all") list = list.filter((a) => a.child_id === filterYP);
    if (search) {
      const q = search.toLowerCase();
      list = list.filter((a) => a.conducted_by.toLowerCase().includes(q) || (a.key_findings ?? []).join(" ").toLowerCase().includes(q));
    }
    list.sort((a, b) => {
      switch (sortBy) {
        case "type": return HEALTH_ASSESSMENT_TYPE_LABEL[a.type].localeCompare(HEALTH_ASSESSMENT_TYPE_LABEL[b.type]);
        case "yp":   return a.child_id.localeCompare(b.child_id);
        case "next": return (a.next_due || "9999").localeCompare(b.next_due || "9999");
        default:     return b.date.localeCompare(a.date);
      }
    });
    return list;
  }, [data, filterType, filterYP, search, sortBy]);

  const exportData = useMemo(() => data.map((a) => ({
    youngPerson: getYPName(a.child_id),
    type: HEALTH_ASSESSMENT_TYPE_LABEL[a.type],
    status: STATUS_META[a.status].label,
    date: a.date,
    nextDue: a.next_due,
    conductedBy: a.conducted_by,
    location: a.location,
    keyFindings: (a.key_findings ?? []).join("; "),
    recommendations: (a.recommendations ?? []).join("; "),
    sdqTotal: a.sdq_scores ? String(a.sdq_scores.total) : "N/A",
    sdqBand: a.sdq_scores ? SDQ_BAND_LABEL[a.sdq_scores.band] : "N/A",
    healthNeeds: a.health_needs.map((h) => `${h.need}: ${h.how_met}`).join("; "),
    childView: a.child_view,
    notes: a.notes,
  })), [data]);

  const exportCols: ExportColumn<typeof exportData[number]>[] = [
    { header: "Young Person",   accessor: (r: typeof exportData[number]) => r.youngPerson },
    { header: "Type",           accessor: (r: typeof exportData[number]) => r.type },
    { header: "Status",         accessor: (r: typeof exportData[number]) => r.status },
    { header: "Date",           accessor: (r: typeof exportData[number]) => r.date },
    { header: "Next Due",       accessor: (r: typeof exportData[number]) => r.nextDue },
    { header: "Conducted By",   accessor: (r: typeof exportData[number]) => r.conductedBy },
    { header: "Location",       accessor: (r: typeof exportData[number]) => r.location },
    { header: "Key Findings",   accessor: (r: typeof exportData[number]) => r.keyFindings },
    { header: "Recommendations",accessor: (r: typeof exportData[number]) => r.recommendations },
    { header: "SDQ Total",      accessor: (r: typeof exportData[number]) => r.sdqTotal },
    { header: "SDQ Band",       accessor: (r: typeof exportData[number]) => r.sdqBand },
    { header: "Health Needs",   accessor: (r: typeof exportData[number]) => r.healthNeeds },
    { header: "Child View",     accessor: (r: typeof exportData[number]) => r.childView },
    { header: "Notes",          accessor: (r: typeof exportData[number]) => r.notes },
  ];

  const ypIds = [...new Set(data.map((a) => a.child_id))];

  const handleCreate = () => {
    const { child_id, type, status, date } = draft;
    if (!child_id || !type || !status || !date) {
      toast.error("Please fill in the young person, assessment type, status and date.");
      return;
    }
    createMutation.mutate({
      ...draft,
      type,
      status,
      key_findings: lines(draft.key_findings),
      recommendations: lines(draft.recommendations),
      // This form doesn't ask for these.
      follow_ups: [],
      sdq_scores: null,
      health_needs: [],
      consent: "",
      notes: "",
    }, {
      onSuccess: () => {
        setShowDialog(false);
        setDraft(BLANK_FORM);
        toast.success("Health assessment logged");
      },
    });
  };

  if (isLoading) return <PageShell title="Health Assessments" subtitle="LAC health assessments — IHA, RHA, dental, optician and SDQ tracking"><div className="p-8 text-center text-muted-foreground">Loading health assessments…</div></PageShell>;

  return (
    <PageShell
      title="Health Assessments"
      subtitle="LAC health assessments — IHA, RHA, dental, optician and SDQ tracking"
      caraContext={{ pageTitle: "Health Assessments", sourceType: "child_record" }}
      actions={
        <div className="flex items-center gap-2">
          <ExportButton data={exportData} columns={exportCols} filename="health-assessments" />
          <PrintButton title="Health Assessments" />
          <button onClick={() => setShowDialog(true)} className="inline-flex items-center gap-1 rounded-md bg-brand px-3 py-1.5 text-sm font-medium text-white hover:bg-brand/90">
            <Plus className="h-4 w-4" /> Log Assessment
          </button>
          <CaraStudioQuickActionButton context={{ record_type: "health" }} />
        </div>
      }
    >
      <div id="print-area" className="space-y-6">
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
          {[
            { l: "Total",           v: stats.total, icon: Stethoscope, c: "text-blue-600" },
            { l: "Completed",       v: stats.completed, icon: CheckCircle2, c: "text-green-600" },
            { l: "Overdue",         v: stats.overdue, icon: AlertTriangle, c: stats.overdue > 0 ? "text-[--cs-risk]" : "text-gray-400" },
            { l: "Pending Actions", v: stats.pendingActions, icon: Clock, c: stats.pendingActions > 0 ? "text-amber-600" : "text-gray-400" },
            { l: "Avg SDQ",         v: stats.avgSDQ ?? "—", icon: Heart, c: (stats.avgSDQ ?? 0) > 17 ? "text-[--cs-risk]" : "text-[--cs-success]" },
          ].map((s) => (
            <div key={s.l} className="rounded-lg border bg-white p-3 text-center">
              <s.icon className={cn("mx-auto h-5 w-5 mb-1", s.c)} />
              <p className="text-2xl font-bold">{s.v}</p>
              <p className="text-xs text-muted-foreground">{s.l}</p>
            </div>
          ))}
        </div>

        {stats.overdue > 0 && (
          <div className="rounded-lg border-l-4 border-[--cs-risk] bg-[--cs-risk-bg] p-3 flex items-center gap-2">
            <AlertTriangle className="h-5 w-5 text-[--cs-risk] flex-shrink-0" />
            <p className="text-sm text-[--cs-risk]"><strong>{stats.overdue} assessment{stats.overdue > 1 ? "s" : ""}</strong> overdue — book immediately.</p>
          </div>
        )}

        <div className="flex flex-wrap gap-3 items-center">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="absolute left-2 top-2.5 h-4 w-4 text-muted-foreground" />
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search assessments…" className="w-full rounded-md border pl-8 pr-3 py-2 text-sm" />
          </div>
          <Select value={filterType} onValueChange={setFilterType}>
            <SelectTrigger className="w-[190px]"><SelectValue placeholder="Type" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Types</SelectItem>
              {Object.entries(HEALTH_ASSESSMENT_TYPE_LABEL).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}
            </SelectContent>
          </Select>
          <Select value={filterYP} onValueChange={setFilterYP}>
            <SelectTrigger className="w-[170px]"><SelectValue placeholder="Young Person" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Children</SelectItem>
              {ypIds.map((id) => <SelectItem key={id} value={id}>{getYPName(id)}</SelectItem>)}
            </SelectContent>
          </Select>
          <div className="flex items-center gap-1 text-sm">
            <ArrowUpDown className="h-4 w-4" />
            <select value={sortBy} onChange={(e) => setSortBy(e.target.value)} className="rounded border px-2 py-1.5 text-sm">
              <option value="date">Date</option>
              <option value="type">Type</option>
              <option value="yp">Young Person</option>
              <option value="next">Next Due</option>
            </select>
          </div>
        </div>

        <FlatList>
        {filtered.map((assessment) => (
          <div key={assessment.id}>
            <FlatListRow severity={STATUS_ROW[assessment.status]} onClick={() => setExpanded(expanded === assessment.id ? null : assessment.id)} aria-expanded={expanded === assessment.id}>
              <div className="flex items-center justify-between flex-1 min-w-0">
                <div className="flex items-center gap-3 min-w-0">
                  <Stethoscope className="h-5 w-5 text-muted-foreground shrink-0" />
                  <div className="text-left min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className="font-semibold">{getYPName(assessment.child_id)}</h3>
                      <span className="text-sm text-muted-foreground">— {HEALTH_ASSESSMENT_TYPE_LABEL[assessment.type]}</span>
                      <span className={cn("text-[11px] font-semibold uppercase tracking-wide", STATUS_TEXT[assessment.status])}>{STATUS_META[assessment.status].label}</span>
                      {assessment.sdq_scores && <span className={cn("rounded-full px-2 py-0.5 text-xs font-medium", SDQ_BAND_COLOUR[assessment.sdq_scores.band])}>SDQ: {assessment.sdq_scores.total} ({SDQ_BAND_LABEL[assessment.sdq_scores.band]})</span>}
                    </div>
                    <p className="text-xs text-muted-foreground">{assessment.date} · {assessment.conducted_by || "Not recorded who by"} · Next due: {assessment.next_due || "not set"}</p>
                  </div>
                </div>
                {expanded === assessment.id ? <ChevronUp className="h-5 w-5 text-muted-foreground shrink-0" /> : <ChevronDown className="h-5 w-5 text-muted-foreground shrink-0" />}
              </div>
            </FlatListRow>

            {expanded === assessment.id && (
              <FlatListRowDetail>
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-sm">
                  <div><span className="text-muted-foreground">Location:</span> {assessment.location || "Not recorded"}</div>
                  <div><span className="text-muted-foreground">Conducted By:</span> {assessment.conducted_by || "Not recorded"}</div>
                  <div><span className="text-muted-foreground">Next Due:</span> <span className={assessment.next_due && assessment.next_due < today ? "text-[--cs-risk] font-medium" : ""}>{assessment.next_due || "Not set"}</span></div>
                  <div><span className="text-muted-foreground">Consent:</span> {assessment.consent ? `${assessment.consent.slice(0, 40)}…` : "Not recorded"}</div>
                </div>

                {assessment.sdq_scores && (
                  <div className="rounded-lg bg-gray-50 p-3">
                    <h4 className="text-sm font-semibold mb-2">SDQ Scores</h4>
                    <div className="grid grid-cols-3 md:grid-cols-6 gap-2">
                      {[
                        { l: "Emotional", v: assessment.sdq_scores.emotional },
                        { l: "Conduct", v: assessment.sdq_scores.conduct },
                        { l: "Hyperactivity", v: assessment.sdq_scores.hyperactivity },
                        { l: "Peer", v: assessment.sdq_scores.peer },
                        { l: "Prosocial", v: assessment.sdq_scores.prosocial },
                        { l: "Total", v: assessment.sdq_scores.total },
                      ].map((s) => (
                        <div key={s.l} className="text-center">
                          <p className="text-lg font-bold">{s.v}</p>
                          <p className="text-xs text-muted-foreground">{s.l}</p>
                        </div>
                      ))}
                    </div>
                    <p className="text-xs mt-2">Band: <span className={cn("rounded-full px-2 py-0.5 font-medium", SDQ_BAND_COLOUR[assessment.sdq_scores.band])}>{SDQ_BAND_LABEL[assessment.sdq_scores.band]}</span></p>
                  </div>
                )}

                {assessment.key_findings.length > 0 && (
                  <div className="rounded-lg bg-blue-50 p-3">
                    <h4 className="text-sm font-semibold text-blue-800 mb-1">Key Findings</h4>
                    <ul className="list-disc list-inside space-y-1 text-sm text-blue-900">{assessment.key_findings.map((f, i) => <li key={i}>{f}</li>)}</ul>
                  </div>
                )}

                {assessment.recommendations.length > 0 && (
                  <div className="rounded-lg bg-green-50 p-3">
                    <h4 className="text-sm font-semibold text-green-800 mb-1">Recommendations</h4>
                    <ul className="list-disc list-inside space-y-1 text-sm text-green-900">{assessment.recommendations.map((r, i) => <li key={i}>{r}</li>)}</ul>
                  </div>
                )}

                {assessment.health_needs.length > 0 && (
                  <div>
                    <h4 className="text-sm font-semibold mb-2">Health Needs</h4>
                    <div className="space-y-2">
                      {assessment.health_needs.map((h: HealthNeed, i: number) => (
                        <div key={i} className="rounded border p-2">
                          <p className="text-sm font-medium">{h.need}</p>
                          <p className="text-xs text-muted-foreground">{h.how_met}</p>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {assessment.follow_ups.length > 0 && (
                  <div>
                    <h4 className="text-sm font-semibold mb-2">Follow-Up Actions</h4>
                    <div className="space-y-1">
                      {assessment.follow_ups.map((f: HealthFollowUp, i: number) => (
                        <div key={i} className="flex items-center justify-between rounded border p-2">
                          <div>
                            <p className="text-sm">{f.action}</p>
                            <p className="text-xs text-muted-foreground">{f.owner} · Due {f.due_date}</p>
                          </div>
                          <span className={cn("rounded-full px-2 py-0.5 text-xs font-medium",
                            f.status === "completed" ? "bg-[--cs-success-bg] text-[--cs-success]" :
                            f.status === "overdue" ? "bg-[--cs-risk-bg] text-[--cs-risk]" :
                            "bg-amber-100 text-amber-700"
                          )}>{HEALTH_FOLLOW_UP_STATUS_LABEL[f.status]}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <div className="rounded-lg bg-pink-50 border border-pink-200 p-3">
                  <h4 className="text-sm font-semibold text-pink-800 mb-1">Child&apos;s View</h4>
                  <p className="text-sm text-pink-900">{assessment.child_view || "Not recorded yet."}</p>
                </div>

                {assessment.notes && (
                  <div className="rounded-lg bg-gray-50 border p-3">
                    <h4 className="text-sm font-semibold mb-1">Notes</h4>
                    <p className="text-sm text-muted-foreground">{assessment.notes}</p>
                  </div>
                )}

                <SmartLinkPanel sourceType="health-assessments" sourceId={assessment.id} childId={assessment.child_id} compact />
              </FlatListRowDetail>
            )}
          </div>
        ))}
        </FlatList>

        <div className="rounded-lg border-l-4 border-blue-400 bg-blue-50 p-4 text-sm text-blue-900">
          <strong>Promoting the Health of Looked After Children (2015) / Reg 10</strong> — Every looked-after child must receive an Initial Health Assessment within 20 working days of becoming looked after, and Review Health Assessments annually (6-monthly for under-5s). The SDQ must be completed alongside health assessments to monitor emotional wellbeing.
        </div>
      </div>

      <Dialog open={showDialog} onOpenChange={setShowDialog}>
        <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
          <DialogHeader><DialogTitle>Log Health Assessment</DialogTitle></DialogHeader>
          <div className="grid gap-3 py-2">
            <ChildSelect value={draft.child_id} onChange={(child_id) => setDraft({ ...draft, child_id })} placeholder="Young Person…" />
            <select aria-label="Assessment type" className="rounded border px-3 py-2 text-sm" value={draft.type} onChange={(e) => setDraft({ ...draft, type: e.target.value as HealthAssessmentType })}><option value="">Assessment type…</option>{Object.entries(HEALTH_ASSESSMENT_TYPE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
            <select aria-label="Status" className="rounded border px-3 py-2 text-sm" value={draft.status} onChange={(e) => setDraft({ ...draft, status: e.target.value as HealthAssessmentStatus })}><option value="">Status…</option>{Object.entries(HEALTH_ASSESSMENT_STATUS_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
            <div className="grid grid-cols-2 gap-3">
              <label className="grid gap-1 text-xs text-muted-foreground">Date<input type="date" className="rounded border px-3 py-2 text-sm" value={draft.date} onChange={(e) => setDraft({ ...draft, date: e.target.value })} /></label>
              <label className="grid gap-1 text-xs text-muted-foreground">Next due (if known)<input type="date" className="rounded border px-3 py-2 text-sm" value={draft.next_due} onChange={(e) => setDraft({ ...draft, next_due: e.target.value })} /></label>
            </div>
            <input placeholder="Conducted by" className="rounded border px-3 py-2 text-sm" value={draft.conducted_by} onChange={(e) => setDraft({ ...draft, conducted_by: e.target.value })} />
            <input placeholder="Location" className="rounded border px-3 py-2 text-sm" value={draft.location} onChange={(e) => setDraft({ ...draft, location: e.target.value })} />
            <textarea placeholder="Key findings (one per line)" rows={3} className="rounded border px-3 py-2 text-sm" value={draft.key_findings} onChange={(e) => setDraft({ ...draft, key_findings: e.target.value })} />
            <textarea placeholder="Recommendations (one per line)" rows={2} className="rounded border px-3 py-2 text-sm" value={draft.recommendations} onChange={(e) => setDraft({ ...draft, recommendations: e.target.value })} />
            <textarea placeholder="The child's view, in their own words" rows={2} className="rounded border px-3 py-2 text-sm" value={draft.child_view} onChange={(e) => setDraft({ ...draft, child_view: e.target.value })} />
          </div>
          <DialogFooter>
            <button onClick={() => setShowDialog(false)} className="rounded-md border px-4 py-2 text-sm">Cancel</button>
            <button onClick={handleCreate} disabled={createMutation.isPending} className="rounded-md bg-brand px-4 py-2 text-sm text-white hover:bg-brand/90 disabled:opacity-60">{createMutation.isPending ? "Saving…" : "Log Assessment"}</button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <CareEventsPanel
        title="Care Events — Health"
        category="health"
        days={28}
        defaultCollapsed
      />
    </PageShell>
  );
}
