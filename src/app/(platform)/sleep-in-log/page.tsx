"use client";

import { useState, useMemo } from "react";
import { currentUserId } from "@/lib/auth/current-user";
import { PageShell } from "@/components/layout/page-shell";
import { ExportButton, type ExportColumn } from "@/components/ui/export-button";
import { PrintButton } from "@/components/ui/print-button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { FlatList, FlatListRow, FlatListRowDetail, type RowSeverity } from "@/components/ui/list-row";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import {
  Plus, Search, Filter, ArrowUpDown, ChevronDown, ChevronUp,
  AlertTriangle, CheckCircle2, Clock, Moon, XCircle, Loader2,
} from "lucide-react";
import { cn, todayStr } from "@/lib/utils";
import { getStaffName, getYPName, STAFF } from "@/lib/seed-data";
import { toast } from "sonner";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import type { SleepInRecord, SleepInStatus, SleepInRoomCondition } from "@/types/extended";
import { SLEEP_IN_STATUS_LABEL, SLEEP_IN_ROOM_CONDITION_LABEL } from "@/types/extended";
import { CareEventsPanel } from "@/components/care-events/care-events-panel";
import { CaraPanel } from "@/components/cara/cara-panel";
import { CaraStudioQuickActionButton } from "@/components/cara/studio-quick-action-button";
import { api } from "@/hooks/use-api";
import type { NewRecord } from "@/types/new-record";
import { Tick, YesNoSelect } from "@/components/forms/questions";

function useSleepInRecords() {
  return useQuery<SleepInRecord[]>({
    queryKey: ["sleep-in-records"],
    queryFn: async () => {
      const res = await fetch("/api/v1/sleep-in-records");
      if (!res.ok) throw new Error("Failed to fetch sleep-in records");
      const json = await res.json(); return Array.isArray(json) ? json : (json?.data ?? []);
    },
  });
}

function useCreateSleepInRecord() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: NewRecord<SleepInRecord>) => api.post("/sleep-in-records", data),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["sleep-in-records"] }),
  });
}

/* ── local config ─────────────────────────────────────────────────────── */

const STATUS_ROW: Record<SleepInStatus, RowSeverity> = { completed: "success", disturbed: "warning", abandoned: "risk", in_progress: "info" };
const STATUS_TEXT: Record<SleepInStatus, string> = { completed: "text-[--cs-success]", disturbed: "text-[--cs-warning]", abandoned: "text-[--cs-risk]", in_progress: "text-[--cs-info]" };
const ROOM_CLR: Record<SleepInRoomCondition, string> = { clean: "bg-[--cs-success-bg] text-[--cs-success]", acceptable: "bg-yellow-100 text-yellow-800", needs_attention: "bg-[--cs-risk-bg] text-[--cs-risk]" };

const blankSleepIn = () => ({
  date: todayStr(),
  staff_member: currentUserId(),
  start_time: "22:00",
  end_time: "07:00",
  room_used: "",
  room_condition: "" as SleepInRoomCondition | "",
  woken: null as boolean | null,
  minutes_awake: "",
  rest_achieved: null as boolean | null,
  safety_check_completed: false,
  alarms_working: false,
  handover_notes: "",
  handover_to: "",
});

/* ── component ─────────────────────────────────────────────────────────── */

export default function SleepInLogPage() {
  const { data: records = [], isLoading } = useSleepInRecords();
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [sortBy, setSortBy] = useState("newest");
  const [expanded, setExpanded] = useState<string | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);

  const createSleepIn = useCreateSleepInRecord();
  const [siForm, setSiForm] = useState(blankSleepIn);
  const setSI = (part: Partial<ReturnType<typeof blankSleepIn>>) => setSiForm((p) => ({ ...p, ...part }));

  const handleCreateSleepIn = (e: React.FormEvent) => {
    e.preventDefault();
    if (siForm.woken === null) { toast.error("Please say whether you were woken."); return; }
    if (!siForm.handover_notes.trim()) { toast.error("Handover notes are required."); return; }
    createSleepIn.mutate({
      date: siForm.date,
      staff_member: siForm.staff_member,
      start_time: siForm.start_time,
      end_time: siForm.end_time,
      room_used: siForm.room_used.trim(),
      room_condition: siForm.room_condition,
      total_disturbance_minutes: !siForm.woken ? 0 : siForm.minutes_awake ? Number(siForm.minutes_awake) : null,
      rest_achieved: siForm.rest_achieved,
      safety_check_completed: siForm.safety_check_completed,
      alarms_working: siForm.alarms_working,
      handover_notes: siForm.handover_notes.trim(),
      handover_to: siForm.handover_to,
      status: siForm.woken ? "disturbed" : "completed",
      // This form doesn't ask about these.
      disturbances: [],
      issues_reported: [],
      compensatory_rest: false,
      compensatory_rest_date: null,
      notes: "",
    }, {
      onSuccess: () => {
        toast.success("Sleep-in logged.");
        setSiForm(blankSleepIn());
        setDialogOpen(false);
      },
    });
  };

  const toggle = (id: string) => setExpanded(expanded === id ? null : id);

  const filtered = useMemo(() => {
    let out = [...records];
    if (search) { const s = search.toLowerCase(); out = out.filter(r => getStaffName(r.staff_member).toLowerCase().includes(s) || r.handover_notes.toLowerCase().includes(s)); }
    if (statusFilter !== "all") out = out.filter(r => r.status === statusFilter);
    out.sort((a, b) => {
      switch (sortBy) {
        case "oldest": return a.date.localeCompare(b.date);
        case "disturbed": return (b.total_disturbance_minutes ?? 0) - (a.total_disturbance_minutes ?? 0);
        default: return b.date.localeCompare(a.date);
      }
    });
    return out;
  }, [records, search, statusFilter, sortBy]);

  const thisMonth = records.length;
  // Null on empty — "0% disturbed" on no records reads as "we had sleep-in shifts and none were disturbed".
  const disturbedPct = records.length > 0 ? Math.round(records.filter(r => r.status !== "completed").length / records.length * 100) : null;
  const compRestOwed = records.filter(r => r.compensatory_rest && !r.compensatory_rest_date).length;
  const minutesAwake = records.flatMap((r) => r.total_disturbance_minutes ?? []);
  const avgDistMins = minutesAwake.length > 0 ? Math.round(minutesAwake.reduce((sum, m) => sum + m, 0) / minutesAwake.length) : null;

  /* staff summary */
  const staffIds = useMemo(() => [...new Set(records.map(r => r.staff_member))], [records]);
  const staffSummary = useMemo(() => staffIds.map(sid => {
    const recs = records.filter(r => r.staff_member === sid);
    const disturbed = recs.filter(r => r.status !== "completed").length;
    const compOwed = recs.filter(r => r.compensatory_rest && !r.compensatory_rest_date).length;
    return { id: sid, total: recs.length, disturbedPct: recs.length > 0 ? Math.round(disturbed / recs.length * 100) : null, compOwed, last: recs.sort((a, b) => b.date.localeCompare(a.date))[0]?.date };
  }), [records, staffIds]);

  const exportCols: ExportColumn<SleepInRecord>[] = [
    { header: "Date", accessor: (r) => r.date },
    { header: "Staff", accessor: (r) => getStaffName(r.staff_member) },
    { header: "Start", accessor: (r) => r.start_time },
    { header: "End", accessor: (r) => r.end_time },
    { header: "Status", accessor: (r) => SLEEP_IN_STATUS_LABEL[r.status] },
    { header: "Disturbances", accessor: (r) => String(r.disturbances.length) },
    { header: "Total Mins Disturbed", accessor: (r) => String(r.total_disturbance_minutes) },
    { header: "Rest Achieved", accessor: (r) => r.rest_achieved ? "Yes" : "No" },
    { header: "Comp Rest Required", accessor: (r) => r.compensatory_rest ? "Yes" : "No" },
    { header: "Comp Rest Taken", accessor: (r) => r.compensatory_rest_date ?? "N/A" },
    { header: "Handover To", accessor: (r) => getStaffName(r.handover_to) },
    { header: "Notes", accessor: (r) => r.handover_notes },
  ];

  if (isLoading) {
    return (
      <PageShell title="Staff Sleep-In Log" subtitle="Sleep-in shift records, disturbances, and compensatory rest tracking">
        <div className="flex items-center justify-center py-24">
          <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
        </div>
      </PageShell>
    );
  }

  return (
    <PageShell
      title="Staff Sleep-In Log"
      subtitle="Sleep-in shift records, disturbances, and compensatory rest tracking"
      caraContext={{ pageTitle: "Sleep-In Log", sourceType: "staff" }}
      actions={
        <div className="flex items-center gap-2">
          <PrintButton title="Staff Sleep-In Log" />
          <ExportButton data={filtered} columns={exportCols} filename="sleep-in-log" />
          <Button size="sm" onClick={() => setDialogOpen(true)}><Plus className="h-4 w-4 mr-1" />Log Sleep-In</Button>
          <CaraStudioQuickActionButton context={{ record_type: "rota" }} />
        </div>
      }
    >
      <div id="print-area" className="space-y-6">

        {/* summary */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          {[
            { label: "Sleep-Ins This Month", value: thisMonth, icon: Moon, colour: "text-indigo-600" },
            { label: "Disturbed Nights", value: typeof disturbedPct === "number" ? `${disturbedPct}%` : "—", icon: AlertTriangle, colour: "text-amber-600" },
            { label: "Comp Rest Owed", value: compRestOwed, icon: Clock, colour: "text-red-600" },
            { label: "Avg Disturbance Mins", value: avgDistMins, icon: Clock, colour: "text-gray-600" },
          ].map(s => (
            <Card key={s.label}><CardContent className="pt-4 flex items-center gap-3"><s.icon className={cn("h-8 w-8", s.colour)} /><div><p className="text-2xl font-bold">{s.value}</p><p className="text-xs text-muted-foreground">{s.label}</p></div></CardContent></Card>
          ))}
        </div>

        {/* staff summary */}
        <div className="grid md:grid-cols-4 gap-4">
          {staffSummary.map(ss => (
            <Card key={ss.id}>
              <CardHeader className="pb-2"><CardTitle className="text-sm">{getStaffName(ss.id)}</CardTitle></CardHeader>
              <CardContent className="space-y-1 text-xs">
                <div className="flex justify-between"><span className="text-muted-foreground">Total Sleep-Ins</span><span className="font-medium">{ss.total}</span></div>
                <div className="flex justify-between"><span className="text-muted-foreground">Disturbed</span><span className={cn("font-medium", typeof ss.disturbedPct === "number" && ss.disturbedPct > 50 ? "text-[--cs-risk]" : "")}>{typeof ss.disturbedPct === "number" ? `${ss.disturbedPct}%` : "—"}</span></div>
                <div className="flex justify-between"><span className="text-muted-foreground">Comp Rest Owed</span><Badge className={cn("text-xs", ss.compOwed > 0 ? "bg-[--cs-risk-bg] text-[--cs-risk]" : "bg-[--cs-success-bg] text-[--cs-success]")}>{ss.compOwed}</Badge></div>
                <div className="flex justify-between"><span className="text-muted-foreground">Last Sleep-In</span><span>{ss.last}</span></div>
              </CardContent>
            </Card>
          ))}
        </div>

        {/* alerts */}
        {compRestOwed > 0 && (
          <div className="rounded-lg border border-[--cs-risk-soft] bg-[--cs-risk-bg] p-4 flex items-start gap-3">
            <AlertTriangle className="h-5 w-5 text-[--cs-risk] mt-0.5" />
            <div><p className="font-semibold text-[--cs-risk]">Compensatory rest owed to {compRestOwed} staff member{compRestOwed > 1 ? "s" : ""}</p><p className="text-sm text-[--cs-risk]">Working Time Regulations require compensatory rest within a reasonable period.</p></div>
          </div>
        )}

        {/* filter */}
        <Card><CardContent className="pt-4">
          <div className="flex flex-wrap gap-3 items-end">
            <div className="flex-1 min-w-[180px]"><Label htmlFor="d4d5-search" className="text-xs">Search</Label><div className="relative"><Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" /><Input id="d4d5-search" className="pl-8" placeholder="Staff name, notes…" value={search} onChange={e => setSearch(e.target.value)} /></div></div>
            <div className="w-40"><Label className="text-xs flex items-center gap-1"><Filter className="h-3 w-3" />Status</Label><Select value={statusFilter} onValueChange={setStatusFilter}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="all">All</SelectItem>{(Object.keys(SLEEP_IN_STATUS_LABEL) as SleepInStatus[]).map(k => <SelectItem key={k} value={k}>{SLEEP_IN_STATUS_LABEL[k]}</SelectItem>)}</SelectContent></Select></div>
            <div className="w-40"><Label className="text-xs flex items-center gap-1"><ArrowUpDown className="h-3 w-3" />Sort</Label><Select value={sortBy} onValueChange={setSortBy}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="newest">Newest</SelectItem><SelectItem value="oldest">Oldest</SelectItem><SelectItem value="disturbed">Most Disturbed</SelectItem></SelectContent></Select></div>
          </div>
        </CardContent></Card>

        {/* sleep-in cards */}
        <FlatList>
          {filtered.map(r => {
            const open = expanded === r.id;
            return (
              <div key={r.id}>
                <FlatListRow severity={r.rest_achieved === false ? "risk" : STATUS_ROW[r.status]} onClick={() => toggle(r.id)} aria-expanded={open}>
                    <div className="flex items-center justify-between flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap min-w-0">
                        <Moon className="h-4 w-4 text-muted-foreground shrink-0" />
                        <span className="text-base font-semibold text-[var(--cs-navy)]">{r.date}</span>
                        <span className="text-sm text-muted-foreground">{getStaffName(r.staff_member)}</span>
                        <span className={cn("text-[11px] font-semibold uppercase tracking-wide", STATUS_TEXT[r.status])}>{SLEEP_IN_STATUS_LABEL[r.status]}</span>
                        {r.disturbances.length > 0 && <span className="text-xs text-muted-foreground">{r.disturbances.length} disturbance{r.disturbances.length > 1 ? "s" : ""}</span>}
                        {r.rest_achieved === false && <span className="text-[11px] font-semibold uppercase tracking-wide text-[--cs-risk]">Rest NOT achieved</span>}
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="text-xs text-muted-foreground">{r.start_time}–{r.end_time}</span>
                        {open ? <ChevronUp className="h-4 w-4 text-muted-foreground" /> : <ChevronDown className="h-4 w-4 text-muted-foreground" />}
                      </div>
                    </div>
                </FlatListRow>
                {open && (
                  <FlatListRowDetail>
                    <div className="flex flex-wrap gap-4 text-sm">
                      <span><strong>Room:</strong> {r.room_used || "Not recorded"}</span>
                      <span><strong>Room Condition:</strong> {r.room_condition ? <Badge className={cn("text-xs", ROOM_CLR[r.room_condition])}>{SLEEP_IN_ROOM_CONDITION_LABEL[r.room_condition]}</Badge> : "Not recorded"}</span>
                      <span><strong>Rest Achieved:</strong> {r.rest_achieved === null ? "Not recorded" : r.rest_achieved ? <CheckCircle2 className="inline h-4 w-4 text-[--cs-success]" /> : <XCircle className="inline h-4 w-4 text-[--cs-risk]" />}</span>
                    </div>

                    {/* disturbance timeline */}
                    {r.disturbances.length > 0 ? (
                      <div>
                        <p className="text-xs font-semibold mb-2">Disturbances{r.total_disturbance_minutes !== null && ` (${r.total_disturbance_minutes} mins total)`}</p>
                        <div className="w-full bg-gray-200 rounded-full h-2 mb-3">
                          <div className={cn("h-2 rounded-full", (r.total_disturbance_minutes ?? 0) >= 60 ? "bg-red-500" : (r.total_disturbance_minutes ?? 0) >= 30 ? "bg-amber-500" : "bg-green-500")} style={{ width: `${Math.min((r.total_disturbance_minutes ?? 0) / 120 * 100, 100)}%` }} />
                        </div>
                        <div className="space-y-3 border-l-2 border-indigo-200 pl-4">
                          {r.disturbances.map((dist, i) => (
                            <div key={i} className="relative">
                              <div className="absolute -left-[21px] top-1 h-2.5 w-2.5 rounded-full bg-indigo-400" />
                              <div className="text-sm">
                                <div className="flex items-center gap-2">
                                  <span className="font-mono font-medium">{dist.time}</span>
                                  <Badge variant="outline" className="text-xs">{dist.duration} mins</Badge>
                                  {dist.child_id && <span className="text-xs">{getYPName(dist.child_id)}</span>}
                                  <span className="text-xs text-muted-foreground">Response: {dist.response_time} min</span>
                                </div>
                                <p className="text-xs text-muted-foreground font-medium mt-0.5">{dist.reason}</p>
                                <p className="text-xs text-muted-foreground">{dist.action_taken}</p>
                                <p className="text-xs">Back to bed: {dist.back_to_bed}</p>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    ) : r.status === "disturbed" ? (
                      <div className="rounded-lg bg-[--cs-warning-bg] border border-[--cs-warning-soft] p-3 text-sm text-[--cs-warning]">
                        <AlertTriangle className="inline h-4 w-4 mr-1" />Woken in the night{r.total_disturbance_minutes !== null && ` — awake for ${r.total_disturbance_minutes} minutes`}
                      </div>
                    ) : (
                      <div className="rounded-lg bg-[--cs-success-bg] border border-[--cs-success-soft] p-3 text-sm text-[--cs-success]">
                        <CheckCircle2 className="inline h-4 w-4 mr-1" />No disturbances — peaceful night
                      </div>
                    )}

                    {/* safety checks */}
                    <div className="flex gap-4 text-xs">
                      <span className="flex items-center gap-1">{r.safety_check_completed ? <CheckCircle2 className="h-3 w-3 text-[--cs-success]" /> : <XCircle className="h-3 w-3 text-[--cs-risk]" />}Safety check</span>
                      <span className="flex items-center gap-1">{r.alarms_working ? <CheckCircle2 className="h-3 w-3 text-[--cs-success]" /> : <XCircle className="h-3 w-3 text-[--cs-risk]" />}Alarms working</span>
                    </div>

                    {r.issues_reported.length > 0 && (
                      <div><p className="text-xs font-semibold mb-1">Issues Reported</p><div className="flex gap-1 flex-wrap">{r.issues_reported.map(iss => <Badge key={iss} className="text-xs bg-[--cs-warning-bg] text-[--cs-warning]">{iss}</Badge>)}</div></div>
                    )}

                    {r.compensatory_rest && (
                      <div className="rounded-lg bg-[--cs-risk-bg] border border-[--cs-risk-soft] p-3 text-sm">
                        <p className="font-semibold text-[--cs-risk]">Compensatory Rest Required</p>
                        {r.compensatory_rest_date ? <p className="text-[--cs-risk]">Taken: {r.compensatory_rest_date}</p> : <p className="text-[--cs-risk] font-medium">Not yet taken — action required</p>}
                      </div>
                    )}

                    {/* handover */}
                    <div className="rounded-lg bg-[--cs-info-bg] border border-[--cs-info-soft] p-3">
                      <p className="text-xs font-semibold text-[--cs-info] mb-1">Handover Notes{r.handover_to && ` → ${getStaffName(r.handover_to)}`}</p>
                      <p className="text-sm text-[--cs-info]">{r.handover_notes}</p>
                    </div>

                    {r.notes && <p className="text-xs text-muted-foreground italic">{r.notes}</p>}
                  </FlatListRowDetail>
                )}
              </div>
            );
          })}
        </FlatList>

        {/* regulatory note */}
        <div className="rounded-lg bg-muted/40 border p-4 text-xs text-muted-foreground space-y-1">
          <p className="font-semibold">Working Time Regulations</p>
          <p>Working Time Regulations 1998 — workers are entitled to a minimum daily rest period of 11 consecutive hours. Where a sleep-in is significantly disturbed (rest not achieved), compensatory rest must be provided within a reasonable period. All disturbances must be documented for audit purposes.</p>
        </div>
      </div>

      {/* dialog */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-w-lg max-h-[85vh] overflow-y-auto">
          <DialogHeader><DialogTitle>Log Sleep-In</DialogTitle></DialogHeader>
          <form onSubmit={handleCreateSleepIn} className="space-y-3">
            <div><Label htmlFor="d4d5-date">Date</Label><Input id="d4d5-date" type="date" max={todayStr()} value={siForm.date} onChange={(e) => setSI({ date: e.target.value })} /></div>
            <div><Label htmlFor="d4d5-staff-member">Staff Member</Label><Select value={siForm.staff_member} onValueChange={(v) => setSI({ staff_member: v })}><SelectTrigger id="d4d5-staff-member"><SelectValue placeholder="Select staff" /></SelectTrigger><SelectContent>{STAFF.filter((s) => s.employment_status === "active").map((s) => <SelectItem key={s.id} value={s.id}>{s.full_name}</SelectItem>)}</SelectContent></Select></div>
            <div className="grid grid-cols-2 gap-3"><div><Label htmlFor="d4d5-start-time">Start Time</Label><Input id="d4d5-start-time" type="time" value={siForm.start_time} onChange={(e) => setSI({ start_time: e.target.value })} /></div><div><Label htmlFor="d4d5-end-time">End Time</Label><Input id="d4d5-end-time" type="time" value={siForm.end_time} onChange={(e) => setSI({ end_time: e.target.value })} /></div></div>
            <div className="grid grid-cols-2 gap-3">
              <div><Label htmlFor="d4d5-room-used">Room Used</Label><Input id="d4d5-room-used" value={siForm.room_used} onChange={(e) => setSI({ room_used: e.target.value })} /></div>
              <div><Label htmlFor="d4d5-room-condition">Room Condition</Label><Select value={siForm.room_condition} onValueChange={(v) => setSI({ room_condition: v as SleepInRoomCondition })}><SelectTrigger id="d4d5-room-condition"><SelectValue placeholder="Not recorded" /></SelectTrigger><SelectContent>{(Object.keys(SLEEP_IN_ROOM_CONDITION_LABEL) as SleepInRoomCondition[]).map((c) => <SelectItem key={c} value={c}>{SLEEP_IN_ROOM_CONDITION_LABEL[c]}</SelectItem>)}</SelectContent></Select></div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div><Label htmlFor="d4d5-woken">Were you woken? *</Label><YesNoSelect id="d4d5-woken" value={siForm.woken} onChange={(woken) => setSI({ woken })} /></div>
              {siForm.woken && <div><Label htmlFor="d4d5-minutes">Minutes awake</Label><Input id="d4d5-minutes" type="number" min={0} value={siForm.minutes_awake} onChange={(e) => setSI({ minutes_awake: e.target.value })} /></div>}
              <div><Label htmlFor="d4d5-rest">Did you get enough rest?</Label><YesNoSelect id="d4d5-rest" value={siForm.rest_achieved} onChange={(rest_achieved) => setSI({ rest_achieved })} /></div>
            </div>
            <Tick checked={siForm.safety_check_completed} onChange={(safety_check_completed) => setSI({ safety_check_completed })}>I did the safety check</Tick>
            <Tick checked={siForm.alarms_working} onChange={(alarms_working) => setSI({ alarms_working })}>The alarms were working</Tick>
            <div><Label htmlFor="d4d5-handover-notes">Handover Notes *</Label><Textarea id="d4d5-handover-notes" rows={3} placeholder="Summary of the night…" value={siForm.handover_notes} onChange={(e) => setSI({ handover_notes: e.target.value })} /></div>
            <div><Label htmlFor="d4d5-handover-to">Handover To</Label><Select value={siForm.handover_to} onValueChange={(v) => setSI({ handover_to: v })}><SelectTrigger id="d4d5-handover-to"><SelectValue placeholder="Select staff" /></SelectTrigger><SelectContent>{STAFF.filter((s) => s.employment_status === "active").map((s) => <SelectItem key={s.id} value={s.id}>{s.full_name}</SelectItem>)}</SelectContent></Select></div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setDialogOpen(false)}>Cancel</Button>
              <Button type="submit" disabled={createSleepIn.isPending}>{createSleepIn.isPending ? "Saving…" : "Save Entry"}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      <CareEventsPanel
        title="Care Events — Sleep"
        category="sleep"
        days={28}
        defaultCollapsed
      />
      <CaraPanel
        mode="assist"
        pageContext="Sleep-In Log — staff sleep-in duty records, waking night cover, sleep-in entitlements, staffing compliance, Reg 40 staffing evidence, overnight incident evidence, Ofsted evidence"
        recordType="rota"
        className="mt-6"
      />
    </PageShell>
  );
}
