"use client";

import React, { useState, useMemo } from "react";
import { useRouter } from "next/navigation";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/hooks/use-api";
import { PageShell } from "@/components/layout/page-shell";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Avatar } from "@/components/ui/avatar";
import {
  Clock, Download, CheckCircle2, AlertTriangle,
  Timer, ArrowUpRight, Coins,
  Play, Square, Edit3, FileText, Loader2,
  Search, ArrowUpDown,
} from "lucide-react";
import { getStaffName } from "@/lib/seed-data";
import { timesheetCsv, sageCsv } from "@/lib/timesheets/csv-export";

// ── useStaff (inlined from use-staff) ───────────────────────────────────────

interface StaffEnriched extends StaffMember {
  is_on_shift_today: boolean;
  today_shift_type: string | null;
  today_shift_status: string | null;
  supervision_overdue: boolean;
  supervision_days_until_due: number | null;
  training_total_count: number;
  training_expired_count: number;
  training_expiring_count: number;
  active_tasks: number;
  overdue_tasks: number;
  is_on_leave_today: boolean;
  notifications_unread: number;
}

function useStaff(params?: { role?: string; status?: string; employment_type?: string }) {
  const query = new URLSearchParams();
  if (params?.role) query.set("role", params.role);
  if (params?.status) query.set("status", params.status);
  if (params?.employment_type) query.set("employment_type", params.employment_type);

  return useQuery({
    queryKey: ["staff", params],
    queryFn: () =>
      api.get<{ data: StaffEnriched[]; meta: Record<string, number> }>(`/staff?${query}`),
  });
}
import { addDays, cn, daysFromNow, formatDate, londonTimeStr, londonWeekStart, todayStr } from "@/lib/utils";
import { isAbsent, shiftMinutes } from "@/lib/rota/shift-patterns";
import { usePermissions } from "@/hooks/use-permissions";
import { PERMISSIONS } from "@/lib/permissions";
import { toast } from "sonner";
import type { Shift, LeaveRequest, StaffMember } from "@/types";
// ── Create-leave mutation (inlined from use-leave) ───────────────────────────

function useCreateLeave() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: Partial<LeaveRequest>) => api.post<{ data: LeaveRequest }>("/leave", data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["leave"] });
    },
  });
}

// Types from use-rota
export interface RotaMeta {
  week_start: string;
  week_end: string;
  on_shift_today: number;
  sleep_ins_tonight: number;
  open_shifts: number;
  on_leave_today: number;
  late_arrivals: number;
  open_shift_dates: { date: string; start: string; end: string; type: string }[];
}

export interface RotaResponse {
  shifts: Shift[];
  leave: LeaveRequest[];
  meta: RotaMeta;
}
import { SmartUploadButton } from "@/components/documents/smart-upload-button";
import { PrintButton } from "@/components/common/print-button";
import { CareEventsPanel } from "@/components/care-events/care-events-panel";
import { CaraPanel } from "@/components/cara/cara-panel";
import { CaraStudioQuickActionButton } from "@/components/cara/studio-quick-action-button";

type Tab = "timesheets" | "clock" | "overtime" | "payroll";

/** What the figures and the export cover. Never past today: a shift nobody has
 *  worked yet isn't hours worked. */
const PERIODS = {
  two_weeks: { label: "Last 2 weeks", dates: () => ({ from: daysFromNow(-14), to: todayStr() }) },
  this_week: { label: "This week",    dates: () => ({ from: londonWeekStart(), to: todayStr() }) },
  last_week: { label: "Last week",    dates: () => ({ from: londonWeekStart(-1), to: addDays(londonWeekStart(), -1) }) },
};
type Period = keyof typeof PERIODS;

const EMPTY_CLOCK_FORM = { staffId: "", shiftId: "", clockIn: "", clockOut: "", breakMins: "", reason: "" };
const clockTime = (stamp: string | null) => (stamp ? londonTimeStr(new Date(stamp)) : "");

function hoursLabel(mins: number) {
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m > 0 ? `${h}h ${m}m` : `${h}h`;
}

function buildTimesheetData(staff: StaffEnriched, shifts: Shift[], { from, to }: { from: string; to: string }) {
  const staffShifts = shifts.filter((s) => s.staff_id === staff.id && s.date >= from && s.date <= to && !isAbsent(s));
  const totalScheduled = staffShifts.reduce((acc, s) => acc + shiftMinutes(s), 0);
  const overtimeMinutes = staffShifts.reduce((acc, s) => acc + (s.overtime_minutes || 0), 0);
  const clockedIn = staffShifts.filter((s) => s.clock_in_at).length;
  const totalShifts = staffShifts.length;
  const weeklyContracted = staff.contracted_hours;
  const hourlyRate = staff.hourly_rate || (staff.annual_salary ? staff.annual_salary / 52 / weeklyContracted : 12.21);
  const overtimePay = (overtimeMinutes / 60) * (hourlyRate * 1.5);

  return {
    staff,
    totalScheduledMins: totalScheduled,
    overtimeMinutes,
    clockedIn,
    totalShifts,
    hourlyRate,
    overtimePay,
    status: (totalShifts > 0 && clockedIn === totalShifts ? "complete" : clockedIn > 0 ? "partial" : "not_submitted") as "complete" | "partial" | "not_submitted",
  };
}

type TimesheetEntry = ReturnType<typeof buildTimesheetData>;

function TimesheetRow({
  data,
  approved,
  onApprove,
  onView,
}: {
  data: TimesheetEntry;
  approved: boolean;
  onApprove: () => void;
  onView: () => void;
}) {
  const statusConfig = {
    complete:      { label: "Submitted",     color: "bg-emerald-100 text-emerald-700" },
    partial:       { label: "Partial",       color: "bg-amber-100 text-amber-700" },
    not_submitted: { label: "Not submitted", color: "bg-slate-100 text-[var(--cs-text-muted)]" },
  }[data.status] ?? { label: "Unknown", color: "bg-slate-100 text-[var(--cs-text-muted)]" };

  return (
    <div className="flex items-center gap-4 rounded-xl px-3 py-3 hover:bg-[var(--cs-surface)] transition-colors group">
      <Avatar name={data.staff.full_name} size="sm" />
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2">
          <span className="text-sm font-medium text-[var(--cs-navy)]">{data.staff.full_name}</span>
          {approved && <Badge className="text-[9px] rounded-full bg-emerald-100 text-emerald-700">Approved</Badge>}
        </div>
        <div className="text-xs text-[var(--cs-text-muted)]">{data.staff.job_title} · {data.staff.contracted_hours}h/wk contracted</div>
      </div>
      <div className="text-center w-20">
        <div className="text-sm font-semibold text-[var(--cs-navy)]">{hoursLabel(data.totalScheduledMins)}</div>
        <div className="text-[10px] text-[var(--cs-text-muted)]">Worked</div>
      </div>
      <div className="text-center w-20">
        <div className={cn("text-sm font-semibold", data.overtimeMinutes > 0 ? "text-orange-600" : "text-[var(--cs-text-muted)]")}>
          {data.overtimeMinutes > 0 ? hoursLabel(data.overtimeMinutes) : "—"}
        </div>
        <div className="text-[10px] text-[var(--cs-text-muted)]">Overtime</div>
      </div>
      <div className="text-center w-24">
        <div className="text-sm font-semibold text-[var(--cs-navy)]">£{data.overtimePay.toFixed(2)}</div>
        <div className="text-[10px] text-[var(--cs-text-muted)]">OT pay</div>
      </div>
      <Badge className={cn("text-[10px] rounded-full shrink-0", statusConfig.color)}>{statusConfig.label}</Badge>
      <div className="flex gap-2 opacity-0 group-hover:opacity-100 transition-opacity">
        <Button size="sm" variant="outline" className="h-7 text-xs" onClick={onView}>
          View
        </Button>
        {!approved && (
          <Button size="sm" className="h-7 text-xs" onClick={onApprove}>
            Approve
          </Button>
        )}
      </div>
    </div>
  );
}

type StatusFilterKey = "all" | "complete" | "partial" | "not_submitted";

export default function TimesheetsPage() {
  const router = useRouter();
  const [tab, setTab] = useState<Tab>("timesheets");
  const [period, setPeriod] = useState<Period>("two_weeks");
  const { can } = usePermissions();
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilterKey>("all");
  const [sortBy, setSortBy] = useState<"name" | "hours" | "overtime" | "status">("name");
  const [clockForm, setClockForm] = useState(EMPTY_CLOCK_FORM);

  const staffQuery = useStaff();
  const activeStaff = useMemo(
    () => (staffQuery.data?.data ?? []).filter((s) => s.is_active && s.role !== "responsible_individual"),
    [staffQuery.data]
  );

  // Fetch shifts for the past 3 weeks so we cover the full 14-day window
  // Inlined: useRota (3x)
  const rotaThisWeek = useQuery({
    queryKey: ["rota", daysFromNow(0)],
    queryFn: () => api.get<RotaResponse>(`/rota?week_start=${daysFromNow(0)}`),
    enabled: !!daysFromNow(0),
  });
  const rotaLastWeek = useQuery({
    queryKey: ["rota", daysFromNow(-7)],
    queryFn: () => api.get<RotaResponse>(`/rota?week_start=${daysFromNow(-7)}`),
    enabled: !!daysFromNow(-7),
  });
  const rotaPrevWeek = useQuery({
    queryKey: ["rota", daysFromNow(-14)],
    queryFn: () => api.get<RotaResponse>(`/rota?week_start=${daysFromNow(-14)}`),
    enabled: !!daysFromNow(-14),
  });
  const allShifts: Shift[] = [
    ...(rotaThisWeek.data?.shifts ?? []),
    ...(rotaLastWeek.data?.shifts ?? []),
    ...(rotaPrevWeek.data?.shifts ?? []),
  ];

  // Build timesheet data from live staff + live shifts
  const timesheetData = useMemo(
    () => activeStaff.map((s) => buildTimesheetData(s, allShifts, PERIODS[period].dates())),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [activeStaff, period, rotaThisWeek.data, rotaLastWeek.data, rotaPrevWeek.data]
  );

  // Who has clocked in today, and who is still here from a night shift
  const today = todayStr(), yesterday = daysFromNow(-1);
  const clockedInNow = allShifts.filter((s) => s.date >= yesterday && s.date <= today && s.clock_in_at && !s.clock_out_at && !isAbsent(s));
  const todaysShifts = allShifts
    .filter((s) => s.staff_id && !isAbsent(s) && (s.date === today || clockedInNow.includes(s)))
    .sort((a, b) => `${a.date}${a.start_time}`.localeCompare(`${b.date}${b.start_time}`));

  // Ticked for the files exported from this page. Nothing keeps it once the page
  // is closed, and the page says so.
  const [approvedIds, setApprovedIds] = useState<Set<string>>(() => new Set());

  const createLeave = useCreateLeave();
  const [toilConverted, setToilConverted] = useState<Set<string>>(new Set());

  const qc = useQueryClient();
  const saveClock = useMutation({
    mutationFn: () => api.patch("/timesheets/clock", {
      shift_id: clockForm.shiftId, clock_in: clockForm.clockIn, clock_out: clockForm.clockOut,
      break_minutes: clockForm.breakMins, reason: clockForm.reason,
    }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["rota"] });
      toast.success("Clock times saved.");
      setClockForm(EMPTY_CLOCK_FORM);
    },
  });
  const theirShifts = allShifts
    .filter((s) => s.staff_id === clockForm.staffId && s.date <= today)
    .sort((a, b) => b.date.localeCompare(a.date));

  const periodSlug = () => PERIODS[period].label.toLowerCase().replace(/ /g, "-");

  function downloadCsv(csv: string, filename: string) {
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  }

  function exportCSV() {
    const csv = timesheetCsv(timesheetData, approvedIds);
    downloadCsv(csv, `timesheets-${periodSlug()}-${todayStr()}.csv`);
  }

  function exportSageCSV() {
    const csv = sageCsv(timesheetData, approvedIds, PERIODS[period].dates().to);
    downloadCsv(csv, `sage-payroll-${periodSlug()}-${today}.csv`);
  }

  function handleApprove(staffId: string) {
    setApprovedIds((prev) => new Set([...prev, staffId]));
  }
  function handleApproveAll() {
    setApprovedIds(new Set(timesheetData.map((d) => d.staff.id)));
  }
  function handleSaveManualEntry() {
    if (!clockForm.staffId) { toast.error("Please choose the member of staff."); return; }
    if (!clockForm.shiftId) { toast.error("Please choose which shift this is for."); return; }
    if (!clockForm.clockIn) { toast.error("Please give the time they clocked in."); return; }
    if (!clockForm.reason.trim()) { toast.error("Please say why this is being entered by hand."); return; }
    saveClock.mutate();
  }

  function handleConvertToToil(d: TimesheetEntry) {
    const days = Math.floor(d.overtimeMinutes / 480);
    if (days < 1) { toast.error("They need at least 8 hours of overtime for a day of TOIL."); return; }
    createLeave.mutate({
      staff_id: d.staff.id,
      leave_type: "toil",
      start_date: todayStr(),
      end_date: daysFromNow(days - 1),
      reason: `Converted from ${d.overtimeMinutes} overtime minutes`,
      status: "approved",
    }, { onSuccess: () => setToilConverted((prev) => new Set([...prev, d.staff.id])) });
  }

  const totals = useMemo(() => {
    const totalHours = timesheetData.reduce((a, d) => a + d.totalScheduledMins, 0);
    const totalOT = timesheetData.reduce((a, d) => a + d.overtimeMinutes, 0);
    const totalOTPay = timesheetData.reduce((a, d) => a + d.overtimePay, 0);
    const pendingApproval = timesheetData.filter((d) => !approvedIds.has(d.staff.id)).length;
    return { totalHours, totalOT, totalOTPay, pendingApproval };
  }, [timesheetData, approvedIds]);

  // Filtered timesheet data
  const filteredTimesheetData = useMemo(() => {
    const q = search.toLowerCase().trim();
    let list = [...timesheetData];

    if (statusFilter !== "all") {
      list = list.filter((d) => d.status === statusFilter);
    }

    if (q) {
      list = list.filter((d) =>
        d.staff.full_name.toLowerCase().includes(q) ||
        d.staff.job_title.toLowerCase().includes(q) ||
        (d.staff.payroll_id ?? "").toLowerCase().includes(q)
      );
    }

    // Sort
    list.sort((a, b) => {
      switch (sortBy) {
        case "hours":
          return b.totalScheduledMins - a.totalScheduledMins;
        case "overtime":
          return b.overtimeMinutes - a.overtimeMinutes;
        case "status": {
          const so: Record<string, number> = { not_submitted: 0, partial: 1, complete: 2 };
          return (so[a.status] ?? 9) - (so[b.status] ?? 9);
        }
        case "name":
        default:
          return a.staff.full_name.localeCompare(b.staff.full_name);
      }
    });

    return list;
  }, [timesheetData, search, statusFilter, sortBy]);

  const isTimesheetFiltered = search.trim() !== "" || statusFilter !== "all";
  const isLoading = staffQuery.isPending;

  const tabs = [
    { id: "timesheets" as Tab, label: "Timesheets", icon: FileText },
    { id: "clock" as Tab, label: "Clock In/Out", icon: Clock },
    { id: "overtime" as Tab, label: "Overtime", icon: Timer },
    { id: "payroll" as Tab, label: "Payroll Export", icon: Coins },
  ];

  return (
    <PageShell
      title="Timesheets"
      subtitle="Clock in/out, hours tracking, overtime, and payroll export"
      caraContext={{ pageTitle: "Timesheets", sourceType: "staff" }}
      actions={
        <div className="flex items-center gap-2">
          <PrintButton title="Timesheets" subtitle="Staff Timesheets" targetId="timesheets-content" />
          <SmartUploadButton variant="inline" label="Upload Timesheet" uploadContext="Timesheets — timesheet or payroll upload" />
          <Button variant="outline" size="sm" onClick={exportCSV} disabled={isLoading}>
            <Download className="h-3.5 w-3.5 mr-1" />Export CSV
          </Button>
          <Button
            size="sm"
            className="bg-emerald-600 hover:bg-emerald-700"
            onClick={handleApproveAll}
            disabled={totals.pendingApproval === 0 || isLoading}
          >
            <CheckCircle2 className="h-3.5 w-3.5 mr-1" />
            {totals.pendingApproval === 0 ? "All Approved" : "Approve All"}
          </Button>
          <CaraStudioQuickActionButton context={{ record_type: "rota" }} />
        </div>
      }
    >
      {isLoading ? (
        <div className="flex items-center justify-center py-20">
          <Loader2 className="h-6 w-6 animate-spin text-[var(--cs-text-muted)]" />
        </div>
      ) : (
        <div id="timesheets-content" className="space-y-6">
          {/* Stats */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            {[
              { label: "Total Hours Worked", value: hoursLabel(totals.totalHours), icon: Clock, color: "text-blue-600", bg: "bg-blue-50", sub: PERIODS[period].label },
              { label: "Overtime Hours", value: hoursLabel(totals.totalOT), icon: Timer, color: "text-orange-600", bg: "bg-orange-50", sub: `£${totals.totalOTPay.toFixed(0)} payable` },
              { label: "Pending Approval", value: totals.pendingApproval, icon: AlertTriangle, color: "text-amber-600", bg: "bg-amber-50", sub: "Timesheets" },
              { label: "Clocked In Now", value: clockedInNow.length, icon: Play, color: "text-emerald-600", bg: "bg-emerald-50", sub: "Live" },
            ].map(({ label, value, icon: Icon, color, bg, sub }) => (
              <div key={label} className="rounded-2xl border border-[var(--cs-border)] bg-white p-5">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="text-[11px] font-semibold text-[var(--cs-text-muted)] uppercase tracking-wider">{label}</div>
                    <div className={cn("mt-1 text-2xl font-bold tabular-nums", color)}>{value}</div>
                    <div className="text-xs text-[var(--cs-text-muted)] mt-0.5">{sub}</div>
                  </div>
                  <div className={cn("rounded-2xl p-3", bg)}>
                    <Icon className={cn("h-5 w-5", color)} />
                  </div>
                </div>
              </div>
            ))}
          </div>

          {/* Tabs */}
          <div className="flex gap-1 bg-slate-100 rounded-xl p-1 w-fit">
            {tabs.map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                onClick={() => setTab(id)}
                className={cn(
                  "flex items-center gap-1.5 px-4 py-2 rounded-lg text-sm font-medium transition-all",
                  tab === id ? "bg-white text-[var(--cs-navy)] shadow-sm" : "text-[var(--cs-text-muted)] hover:text-[var(--cs-text-secondary)]"
                )}
              >
                <Icon className="h-3.5 w-3.5" />{label}
              </button>
            ))}
          </div>

          {/* Timesheets tab */}
          {tab === "timesheets" && (
            <div className="space-y-4">
              {/* Search & filters */}
              <div className="flex flex-col sm:flex-row items-start sm:items-center gap-3">
                <div className="relative flex-1 w-full sm:max-w-sm">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[var(--cs-text-muted)]" />
                  <Input
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search by staff name, job title, payroll ID…"
                    className="pl-9 h-9 text-sm rounded-xl"
                  />
                </div>
                <div className="flex items-center gap-1.5 text-xs text-[var(--cs-text-muted)] shrink-0">
                  <ArrowUpDown className="h-3.5 w-3.5" />
                  <select value={sortBy} onChange={(e) => setSortBy(e.target.value as typeof sortBy)} className="bg-white border rounded-md px-2 py-1.5 text-xs">
                    <option value="name">Name A–Z</option>
                    <option value="hours">Hours (most)</option>
                    <option value="overtime">Overtime (most)</option>
                    <option value="status">Status</option>
                  </select>
                </div>
                <div className="flex gap-1.5 flex-wrap">
                  {([
                    ["all", "All"],
                    ["complete", "Complete"],
                    ["partial", "Partial"],
                    ["not_submitted", "Not Submitted"],
                  ] as [StatusFilterKey, string][]).map(([key, label]) => (
                    <button
                      key={key}
                      onClick={() => setStatusFilter(key)}
                      className={cn(
                        "px-3 py-1.5 text-[11px] font-medium rounded-full border transition-colors",
                        statusFilter === key
                          ? "bg-slate-900 text-white border-slate-900"
                          : "bg-white text-[var(--cs-text-secondary)] border-[var(--cs-border)] hover:bg-[var(--cs-surface)]"
                      )}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Results count */}
              {isTimesheetFiltered && (
                <div className="text-xs text-[var(--cs-text-muted)]">
                  Showing {filteredTimesheetData.length} of {timesheetData.length} staff
                </div>
              )}

              <Card>
                <CardHeader className="pb-3">
                  <div className="flex items-center justify-between flex-wrap gap-3">
                    <CardTitle className="text-base flex items-center gap-2">
                      <FileText className="h-4 w-4 text-blue-500" />Staff Timesheets
                    </CardTitle>
                    <div className="flex gap-1">
                      {(Object.keys(PERIODS) as Period[]).map((p) => (
                        <button
                          key={p}
                          onClick={() => { setPeriod(p); setApprovedIds(new Set()); }}
                          className={cn("px-3 py-1.5 rounded-lg text-xs font-medium transition-all",
                            period === p ? "bg-slate-900 text-white" : "bg-slate-100 text-[var(--cs-text-secondary)] hover:bg-slate-200")}
                        >
                          {PERIODS[p].label}
                        </button>
                      ))}
                    </div>
                  </div>
                </CardHeader>
                <CardContent>
                  <p className="mb-3 text-xs text-[var(--cs-text-muted)]">
                    Approving marks the files you export from this page now. Cara doesn&apos;t keep a record of it, so export before you leave.
                  </p>
                  {filteredTimesheetData.length === 0 && isTimesheetFiltered ? (
                    <div className="py-8 text-center text-[var(--cs-text-muted)]">
                      <Search className="h-8 w-8 mx-auto mb-2 text-slate-200" />
                      <div className="text-sm font-medium">No timesheets match your filters</div>
                      <div className="text-xs mt-1">Try adjusting your search or status filter</div>
                    </div>
                  ) : (
                    <div className="divide-y divide-slate-100">
                      {filteredTimesheetData.map((d) => (
                        <TimesheetRow
                          key={d.staff.id}
                          data={d}
                          approved={approvedIds.has(d.staff.id)}
                          onApprove={() => handleApprove(d.staff.id)}
                          onView={() => router.push(`/timesheets/${d.staff.id}`)}
                        />
                      ))}
                    </div>
                  )}
                </CardContent>
              </Card>
            </div>
          )}

          {/* Clock In/Out tab */}
          {tab === "clock" && (
            <div className="grid gap-5 lg:grid-cols-2">
              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-base flex items-center gap-2">
                    <Clock className="h-4 w-4 text-emerald-500" />Today&apos;s Clock Activity
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="space-y-3">
                    {todaysShifts.length === 0 && (
                      <p className="py-4 text-center text-sm text-[var(--cs-text-muted)]">
                        {rotaThisWeek.isError ? "Today's shifts couldn't be loaded." : "Nobody is on the rota today."}
                      </p>
                    )}
                    {todaysShifts.map((s) => {
                      const state = s.clock_out_at ? "completed" : s.clock_in_at ? "clocked_in" : "scheduled";
                      return (
                        <div key={s.id} className={cn(
                          "flex items-center gap-3 rounded-xl px-3 py-3 border",
                          state === "clocked_in" ? "bg-emerald-50 border-emerald-200"
                            : state === "completed" ? "bg-slate-50 border-[var(--cs-border)]"
                            : "bg-white border-[var(--cs-border)]"
                        )}>
                          <Avatar name={getStaffName(s.staff_id)} size="sm" />
                          <div className="flex-1 min-w-0">
                            <div className="text-sm font-medium text-[var(--cs-navy)]">{getStaffName(s.staff_id)}</div>
                            <div className="text-xs text-[var(--cs-text-muted)]">Shift {s.start_time} – {s.end_time}{s.date !== today && ` (${formatDate(s.date)})`}</div>
                          </div>
                          <div className="text-right">
                            {s.clock_in_at && (
                              <div className="flex items-center gap-1 text-xs text-emerald-700 font-medium">
                                <Play className="h-3 w-3" />{clockTime(s.clock_in_at)}
                              </div>
                            )}
                            {s.clock_out_at && (
                              <div className="flex items-center gap-1 text-xs text-[var(--cs-text-muted)]">
                                <Square className="h-3 w-3" />{clockTime(s.clock_out_at)}
                              </div>
                            )}
                          </div>
                          <Badge className={cn("text-[9px] rounded-full shrink-0",
                            state === "clocked_in" ? "bg-emerald-100 text-emerald-700"
                              : state === "completed" ? "bg-slate-100 text-[var(--cs-text-secondary)]"
                              : "bg-blue-100 text-blue-700"
                          )}>
                            {state === "clocked_in" ? "On shift" : state === "completed" ? "Completed" : "Not clocked in"}
                          </Badge>
                        </div>
                      );
                    })}
                  </div>
                </CardContent>
              </Card>

              {can(PERMISSIONS.APPROVE_TIMESHEETS) && <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-base">Manual Clock Entry</CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="space-y-4">
                    <div>
                      <label htmlFor="8f5c-staff-member" className="text-xs font-semibold text-[var(--cs-text-secondary)] block mb-1">Staff member</label>
                      <select id="8f5c-staff-member"
                        value={clockForm.staffId}
                        onChange={(e) => setClockForm({ ...EMPTY_CLOCK_FORM, staffId: e.target.value })}
                        className="w-full rounded-xl border border-[var(--cs-border)] p-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                      >
                        <option value="">Select staff...</option>
                        {activeStaff.map((s) => (
                          <option key={s.id} value={s.id}>{s.full_name}</option>
                        ))}
                      </select>
                    </div>
                    {clockForm.staffId && (
                      <div>
                        <label htmlFor="8f5c-shift" className="text-xs font-semibold text-[var(--cs-text-secondary)] block mb-1">Which shift?</label>
                        <select id="8f5c-shift"
                          value={clockForm.shiftId}
                          onChange={(e) => {
                            const s = theirShifts.find((x) => x.id === e.target.value);
                            setClockForm((f) => ({
                              ...f, shiftId: e.target.value,
                              clockIn: clockTime(s?.clock_in_at ?? null), clockOut: clockTime(s?.clock_out_at ?? null), breakMins: s ? String(s.break_minutes) : "",
                            }));
                          }}
                          className="w-full rounded-xl border border-[var(--cs-border)] p-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                        >
                          <option value="">{theirShifts.length > 0 ? "Choose the shift..." : "No recent shifts on the rota"}</option>
                          {theirShifts.map((s) => (
                            <option key={s.id} value={s.id}>
                              {formatDate(s.date)}, {s.start_time} to {s.end_time}{s.clock_in_at ? "" : " (not clocked in)"}{s.clock_in_at && !s.clock_out_at ? " (not clocked out)" : ""}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label htmlFor="8f5c-clock-in-time" className="text-xs font-semibold text-[var(--cs-text-secondary)] block mb-1">Clock in time</label>
                        <input id="8f5c-clock-in-time"
                          type="time"
                          value={clockForm.clockIn}
                          onChange={(e) => setClockForm((f) => ({ ...f, clockIn: e.target.value }))}
                          className="w-full rounded-xl border border-[var(--cs-border)] p-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                        />
                      </div>
                      <div>
                        <label htmlFor="8f5c-clock-out-time" className="text-xs font-semibold text-[var(--cs-text-secondary)] block mb-1">Clock out time</label>
                        <input id="8f5c-clock-out-time"
                          type="time"
                          value={clockForm.clockOut}
                          onChange={(e) => setClockForm((f) => ({ ...f, clockOut: e.target.value }))}
                          className="w-full rounded-xl border border-[var(--cs-border)] p-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                        />
                      </div>
                    </div>
                    <div>
                      <label htmlFor="8f5c-break-duration-minutes" className="text-xs font-semibold text-[var(--cs-text-secondary)] block mb-1">Break duration (minutes)</label>
                      <input id="8f5c-break-duration-minutes"
                        type="number"
                        value={clockForm.breakMins}
                        onChange={(e) => setClockForm((f) => ({ ...f, breakMins: e.target.value }))}
                        className="w-full rounded-xl border border-[var(--cs-border)] p-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                      />
                    </div>
                    <div>
                      <label htmlFor="8f5c-reason-for-manual-entry" className="text-xs font-semibold text-[var(--cs-text-secondary)] block mb-1">Reason for manual entry</label>
                      <textarea id="8f5c-reason-for-manual-entry"
                        value={clockForm.reason}
                        onChange={(e) => setClockForm((f) => ({ ...f, reason: e.target.value }))}
                        className="w-full rounded-xl border border-[var(--cs-border)] p-2.5 text-sm resize-none h-20 focus:outline-none focus:ring-2 focus:ring-blue-500"
                        placeholder="e.g. System was unavailable during shift"
                      />
                    </div>
                    <Button className="w-full" onClick={handleSaveManualEntry} disabled={saveClock.isPending}>
                      <Edit3 className="h-4 w-4 mr-2" />{saveClock.isPending ? "Saving…" : "Save Manual Entry"}
                    </Button>
                  </div>
                </CardContent>
              </Card>}
            </div>
          )}

          {/* Overtime tab */}
          {tab === "overtime" && (
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-base flex items-center gap-2">
                  <Timer className="h-4 w-4 text-orange-500" />Overtime Summary
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="space-y-3">
                  {timesheetData.filter((d) => d.overtimeMinutes > 0).map((d) => (
                    <div key={d.staff.id} className="flex items-center gap-4 rounded-xl bg-orange-50 border border-orange-200 px-4 py-3">
                      <Avatar name={d.staff.full_name} size="sm" />
                      <div className="flex-1">
                        <div className="text-sm font-medium text-[var(--cs-navy)]">{d.staff.full_name}</div>
                        <div className="text-xs text-[var(--cs-text-muted)]">{d.staff.job_title}</div>
                      </div>
                      <div className="text-center">
                        <div className="text-base font-bold text-orange-700">{hoursLabel(d.overtimeMinutes)}</div>
                        <div className="text-[10px] text-orange-500">Overtime</div>
                      </div>
                      <div className="text-center">
                        <div className="text-base font-bold text-[var(--cs-navy)]">£{(d.hourlyRate * 1.5).toFixed(2)}/h</div>
                        <div className="text-[10px] text-[var(--cs-text-muted)]">OT rate (1.5x)</div>
                      </div>
                      <div className="text-center">
                        <div className="text-base font-bold text-emerald-700">£{d.overtimePay.toFixed(2)}</div>
                        <div className="text-[10px] text-[var(--cs-text-muted)]">Payable</div>
                      </div>
                      {can(PERMISSIONS.APPROVE_LEAVE) && <Button
                        size="sm"
                        variant="outline"
                        className={cn("h-7 text-xs", toilConverted.has(d.staff.id) && "border-emerald-300 text-emerald-700 bg-emerald-50")}
                        disabled={toilConverted.has(d.staff.id) || createLeave.isPending}
                        onClick={() => handleConvertToToil(d)}
                      >
                        {toilConverted.has(d.staff.id)
                          ? "TOIL Added"
                          : createLeave.isPending
                            ? (<><Loader2 className="h-4 w-4 animate-spin" />Converting…</>)
                            : "Convert to TOIL"}
                      </Button>}
                    </div>
                  ))}
                  {timesheetData.filter((d) => d.overtimeMinutes === 0).length > 0 && (
                    <div className="text-center py-4 text-sm text-[var(--cs-text-muted)]">
                      {timesheetData.filter((d) => d.overtimeMinutes === 0).length} staff with no overtime this period
                    </div>
                  )}
                </div>
              </CardContent>
            </Card>
          )}

          {/* Payroll Export tab */}
          {tab === "payroll" && (
            <div className="space-y-5">
              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-base flex items-center gap-2">
                    <Coins className="h-4 w-4 text-emerald-500" />Payroll Export
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="space-y-4">
                    <div className="rounded-2xl bg-slate-50 border border-[var(--cs-border)] p-4">
                      <div className="grid grid-cols-3 gap-4 text-center">
                        <div>
                          <div className="text-2xl font-bold text-[var(--cs-navy)]">{activeStaff.length}</div>
                          <div className="text-xs text-[var(--cs-text-muted)]">Staff in export</div>
                        </div>
                        <div>
                          <div className="text-2xl font-bold text-[var(--cs-navy)]">£{timesheetData.reduce((a, d) => a + d.overtimePay, 0).toFixed(2)}</div>
                          <div className="text-xs text-[var(--cs-text-muted)]">Overtime total</div>
                        </div>
                        <div>
                          <div className="text-2xl font-bold text-emerald-700">Ready</div>
                          <div className="text-xs text-[var(--cs-text-muted)]">Export status</div>
                        </div>
                      </div>
                    </div>

                    <div className="space-y-2">
                      {timesheetData.map((d) => (
                        <div key={d.staff.id} className="flex items-center gap-4 rounded-xl border border-[var(--cs-border)] px-4 py-3">
                          <div className="flex-1">
                            <div className="text-sm font-medium text-[var(--cs-navy)]">{d.staff.full_name}</div>
                            <div className="text-xs text-[var(--cs-text-muted)]">
                              Payroll ID: {d.staff.payroll_id || "—"} · {d.staff.contracted_hours}h contracted
                            </div>
                          </div>
                          <div className="text-sm text-[var(--cs-text-secondary)]">{hoursLabel(d.totalScheduledMins)} worked</div>
                          <div className="text-sm font-semibold text-orange-600">+{hoursLabel(d.overtimeMinutes)} OT</div>
                          <div className="text-sm font-bold text-[var(--cs-navy)]">£{d.overtimePay.toFixed(2)} extra</div>
                          <Badge className={cn("text-[9px] rounded-full", approvedIds.has(d.staff.id) ? "bg-emerald-100 text-emerald-700" : "bg-amber-100 text-amber-700")}>
                            {approvedIds.has(d.staff.id) ? "Approved" : "Pending"}
                          </Badge>
                        </div>
                      ))}
                    </div>

                    <div className="flex gap-3 pt-2">
                      <Button variant="outline" className="flex-1" onClick={exportCSV}>
                        <Download className="h-4 w-4 mr-2" />Export to CSV
                      </Button>
                      <Button variant="outline" className="flex-1" onClick={exportSageCSV} title="Downloads a Sage-shaped CSV (Employee Reference / Payment Type / Units / Rate / Total). Double-check the Rate column against your Sage employee records before import — it's inferred from overtime pay only, and is blank when no OT is on the sheet.">
                        <FileText className="h-4 w-4 mr-2" />Sage Payroll Export
                      </Button>
                      <Button className="flex-1 bg-emerald-600 hover:bg-emerald-700" disabled title="Payroll submission requires integration with your payroll provider.">
                        <ArrowUpRight className="h-4 w-4 mr-2" />Submit to Payroll
                      </Button>
                    </div>
                  </div>
                </CardContent>
              </Card>
            </div>
          )}
        </div>
      )}
      <CareEventsPanel
        title="Care Events — General"
        category="general"
        days={28}
        defaultCollapsed
      />
      <CaraPanel
        mode="assist"
        pageContext="Timesheets — staff clock-in/out, hours tracking, overtime, payroll export, shift hours, absence deductions, Reg 40 staffing evidence, management oversight"
        recordType="rota"
        className="mt-6"
      />
    </PageShell>
  );
}
