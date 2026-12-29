"use client";

import React, { useState, useMemo } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { PageShell } from "@/components/layout/page-shell";
import { isLiveTenant } from "@/lib/db/live-mode";
import { PageGuidance } from "@/components/ui/page-guidance";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Avatar } from "@/components/ui/avatar";
import {
  ChevronLeft,
  ChevronRight,
  Plus,
  Clock,
  Sun,
  UserX,
  CheckCircle2,
  Loader2,
  X,
  Search,
  BarChart3,
  Timer,
  ArrowLeftRight,
  ShieldAlert,
  Ban,
} from "lucide-react";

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
import { cn, todayStr, formatDate, londonWeekStart } from "@/lib/utils";
import { SHIFT_TYPES, SHIFT_TYPE_LABELS } from "@/lib/constants";
import { CaraRotaIntelligence } from "@/components/cara";
import { SmartUploadButton } from "@/components/documents/smart-upload-button";
import { PrintButton } from "@/components/common/print-button";
import { ExportButton } from "@/components/common/export-button";
import type { ExportColumn } from "@/components/common/export-button";
import type { Shift, LeaveRequest, StaffMember } from "@/types";
import type { ShiftSwapRequest } from "@/types/extended";
import { getStaffName as seedGetStaffName } from "@/lib/seed-data";
import { toast } from "sonner";
import { api } from "@/hooks/use-api";
import { usePermissions } from "@/hooks/use-permissions";
import { useAuthContext } from "@/contexts/auth-context";
import { PERMISSIONS } from "@/lib/permissions";
import { isAbsent } from "@/lib/rota/shift-patterns";
import { careToast } from "@/lib/toast";
import { errorMessage } from "@/lib/http/error-message";

// Types from use-rota
export interface OpenShift { id: string; date: string; start: string; end: string; type: string }

export interface RotaMeta {
  week_start: string;
  week_end: string;
  on_shift_today: number;
  sleep_ins_tonight: number;
  open_shifts: number;
  on_leave_today: number;
  late_arrivals: number;
  open_shift_dates: OpenShift[];
}

export interface RotaResponse {
  shifts: Shift[];
  leave: LeaveRequest[];
  meta: RotaMeta;
}

export interface CreateShiftInput {
  staff_id: string;
  date: string;
  shift_type: string;
  start_time: string;
  end_time: string;
  notes?: string;
  home_id?: string;
}

type AbsenceReason = "sick" | "emergency" | "no-show" | "other";

/** Put somebody on an open shift, or mark whoever is on it absent. */
export type ChangeShiftInput = { id: string } & ({ staff_id: string } | { absence: AbsenceReason; notes: string });
import { CareEventsPanel } from "@/components/care-events/care-events-panel";
import { CaraPanel } from "@/components/cara/cara-panel";
// Inlined from use-shift-swaps (single call site)
function useShiftSwaps() {
  return useQuery({
    queryKey: ["shift-swaps"],
    queryFn: () => api.get<{ data: ShiftSwapRequest[] }>("/rota/swaps"),
  });
}

interface CreateSwapInput {
  target_staff_id: string;
  requester_shift_id: string;
  target_shift_id?: string | null;
  reason: string;
}

function useCreateSwapRequest() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: CreateSwapInput) =>
      api.post<{ data: ShiftSwapRequest }>("/rota/swaps", data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["shift-swaps"] });
    },
  });
}

function useDecideSwap() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (decision: { id: string; status: "approved" | "declined" }) =>
      api.patch<{ data: ShiftSwapRequest; not_updated: string[] }>("/rota/swaps", decision),
    onSuccess: ({ data, not_updated }) => {
      if (not_updated.length > 0) careToast.followUpIncomplete("The decision", not_updated);
      else toast.success(data.status === "approved" ? "Swap approved. The rota has been changed and both people have been told in Cara." : "Swap declined. They have been told in Cara.");
    },
    onError: (err) => careToast.actionFailed("Deciding this swap", err),
    onSettled: () => {
      qc.invalidateQueries({ queryKey: ["shift-swaps"] });
      qc.invalidateQueries({ queryKey: ["rota"] });
    },
  });
}

const ABSENT_COLOR = "bg-slate-50 text-[var(--cs-text-muted)] border-dashed border-[var(--cs-border)]";
const absentLabel = (s: Shift) => (s.status === "no_show" ? "Absent" : "Not working");

const SHIFT_COLORS: Record<string, string> = {
  day: "bg-emerald-100 text-emerald-800 border-emerald-200",
  sleep_in: "bg-indigo-100 text-indigo-800 border-indigo-200",
  waking_night: "bg-[var(--cs-cara-gold-bg)] text-[var(--cs-navy)] border-[var(--cs-cara-gold-soft)]",
  short: "bg-sky-100 text-sky-800 border-sky-200",
  handover: "bg-amber-100 text-amber-800 border-amber-200",
  on_call: "bg-slate-100 text-[var(--cs-text-secondary)] border-[var(--cs-border)]",
  training_day: "bg-blue-100 text-blue-800 border-blue-200",
};

const SHIFT_EXPORT_COLS: ExportColumn<Shift>[] = [
  { header: "Staff", accessor: (r) => r.is_open_shift ? "OPEN SHIFT" : seedGetStaffName(r.staff_id) },
  { header: "Date", accessor: (r) => r.date },
  { header: "Shift Type", accessor: (r) => SHIFT_TYPE_LABELS[r.shift_type as keyof typeof SHIFT_TYPE_LABELS] || r.shift_type },
  { header: "Start Time", accessor: (r) => r.start_time },
  { header: "End Time", accessor: (r) => r.end_time },
  { header: "Break (mins)", accessor: (r) => r.break_minutes },
  { header: "Status", accessor: (r) => r.status.replace(/_/g, " ") },
  { header: "Actual Start", accessor: (r) => r.actual_start ?? "" },
  { header: "Actual End", accessor: (r) => r.actual_end ?? "" },
  { header: "Overtime (mins)", accessor: (r) => r.overtime_minutes },
  { header: "Open Shift", accessor: (r) => r.is_open_shift ? "Yes" : "No" },
  { header: "Notes", accessor: (r) => r.notes ?? "" },
];

function getMondayOfWeek(offset: number): string {
  return londonWeekStart(offset);
}

export default function RotaPage() {
  const [weekOffset, setWeekOffset] = useState(0);
  const today = todayStr();

  // Add shift modal state
  const [addShift, setAddShift] = useState<{ staffId: string; staffName: string; date: string } | null>(null);
  const [publishing, setPublishing] = useState(false);
  const [offeringShift, setOfferingShift] = useState<string | null>(null);
  const [shiftType, setShiftType] = useState<string>("day");
  const [startTime, setStartTime] = useState("09:00");
  const [endTime, setEndTime] = useState("17:00");
  const [shiftNotes, setShiftNotes] = useState("");
  const [saveError, setSaveError] = useState<string | null>(null);

  // Fill shift modal state
  const [fillShift, setFillShift] = useState<OpenShift | null>(null);
  const [fillStaffId, setFillStaffId] = useState("");
  const [fillError, setFillError] = useState<string | null>(null);

  const weekStart = useMemo(() => getMondayOfWeek(weekOffset), [weekOffset]);

  const weekDates = useMemo(() => {
    return Array.from({ length: 7 }, (_, i) => {
      const d = new Date(weekStart + "T00:00:00");
      d.setDate(d.getDate() + i);
      return d.toISOString().slice(0, 10);
    });
  }, [weekStart]);

  const weekLabel = useMemo(() => {
    const s = new Date(weekDates[0] + "T00:00:00");
    const e = new Date(weekDates[6] + "T00:00:00");
    return `${s.toLocaleDateString("en-GB", { day: "numeric", month: "short" })} – ${e.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}`;
  }, [weekDates]);

  // Swap request modal state
  const [swapModal, setSwapModal] = useState<{ shiftId: string; staffId: string; staffName: string; date: string } | null>(null);
  const [swapTargetStaffId, setSwapTargetStaffId] = useState("");
  const [swapTargetShiftId, setSwapTargetShiftId] = useState("");
  const [swapReason, setSwapReason] = useState("");
  const [swapError, setSwapError] = useState<string | null>(null);

  // Absence recording modal state
  const [absenceModal, setAbsenceModal] = useState<{ shiftId: string; staffName: string } | null>(null);
  const [absenceReason, setAbsenceReason] = useState<AbsenceReason>("sick");
  const [absenceNotes, setAbsenceNotes] = useState("");
  const [absenceError, setAbsenceError] = useState<string | null>(null);

  const canManageRota = usePermissions().can(PERMISSIONS.MANAGE_ROTA);
  const myId = useAuthContext().currentUser?.id;

  const qc = useQueryClient();

  // Inlined: useRota
  const rotaQuery = useQuery({
    queryKey: ["rota", weekStart],
    queryFn: () => api.get<RotaResponse>(`/rota?week_start=${weekStart}`),
    enabled: !!weekStart,
  });

  const staffQuery = useStaff();

  // Inlined: useCreateShift
  const createShift = useMutation({
    mutationFn: (data: CreateShiftInput) =>
      api.post<{ data: Shift }>("/rota", data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["rota", weekStart] });
    },
  });

  const changeShift = useMutation({
    mutationFn: (data: ChangeShiftInput) =>
      api.patch<{ data: Shift }>("/rota", data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["rota", weekStart] });
    },
  });

  const swapsQuery = useShiftSwaps();
  const createSwap = useCreateSwapRequest();
  const decideSwap = useDecideSwap();

  const [staffSearch, setStaffSearch] = useState("");

  const shifts = useMemo(() => rotaQuery.data?.shifts ?? [], [rotaQuery.data]);
  const leave = rotaQuery.data?.leave ?? [];
  const meta = rotaQuery.data?.meta;
  const activeStaff = (staffQuery.data?.data ?? []).filter((s) => s.role !== "responsible_individual");

  const todayShifts = shifts.filter((s) => s.date === today && !s.is_open_shift);
  const isLoading = rotaQuery.isPending || staffQuery.isPending;
  const pendingSwaps = (swapsQuery.data?.data ?? []).filter((s) => s.status === "pending");

  // Filter staff by search
  const filteredStaff = useMemo(() => {
    if (!staffSearch.trim()) return activeStaff;
    const q = staffSearch.toLowerCase().trim();
    return activeStaff.filter((s) =>
      s.full_name.toLowerCase().includes(q) || s.job_title.toLowerCase().includes(q),
    );
  }, [activeStaff, staffSearch]);

  // Shift type distribution for the week
  const shiftTypeBreakdown = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const s of shifts) {
      if (!s.is_open_shift && !isAbsent(s)) {
        counts[s.shift_type] = (counts[s.shift_type] || 0) + 1;
      }
    }
    return Object.entries(counts)
      .sort(([, a], [, b]) => b - a)
      .map(([type, count]) => ({ type, count, label: SHIFT_TYPE_LABELS[type as keyof typeof SHIFT_TYPE_LABELS] || type }));
  }, [shifts]);

  // Weekly hours per staff
  const staffWeeklyHours = useMemo(() => {
    const map: Record<string, number> = {};
    for (const s of shifts) {
      if (s.is_open_shift || isAbsent(s)) continue;
      const [sh, sm] = s.start_time.split(":").map(Number);
      const [eh, em] = s.end_time.split(":").map(Number);
      let mins = (eh * 60 + em) - (sh * 60 + sm);
      if (mins < 0) mins += 24 * 60; // overnight
      mins -= s.break_minutes;
      map[s.staff_id] = (map[s.staff_id] || 0) + mins;
    }
    return map;
  }, [shifts]);

  const totalWeeklyHours = useMemo(() => {
    return Math.round(Object.values(staffWeeklyHours).reduce((sum, m) => sum + m, 0) / 60);
  }, [staffWeeklyHours]);

  // Staff exceeding contracted hours
  const overtimeStaff = useMemo(() => {
    return activeStaff
      .filter((s) => {
        const mins = staffWeeklyHours[s.id] || 0;
        const hrs = Math.round(mins / 60 * 10) / 10;
        return s.contracted_hours > 0 && hrs > s.contracted_hours;
      })
      .map((s) => {
        const mins = staffWeeklyHours[s.id] || 0;
        const hrs = Math.round(mins / 60 * 10) / 10;
        return { ...s, weekHrs: hrs, excess: Math.round((hrs - s.contracted_hours) * 10) / 10 };
      });
  }, [activeStaff, staffWeeklyHours]);

  function openAddShift(staffId: string, staffName: string, date: string) {
    setAddShift({ staffId, staffName, date });
    setShiftType("day");
    setStartTime("09:00");
    setEndTime("17:00");
    setShiftNotes("");
    setSaveError(null);
  }

  function openFillShift(s: OpenShift) {
    setFillShift(s);
    setFillStaffId("");
    setFillError(null);
  }

  // Offer an open shift to the bank team — one notification per bank worker, so
  // the offer is a real record rather than a toast. Persists via
  // POST /api/v1/notifications → dal.notifications.create.
  async function handleOfferToBank(s: OpenShift) {
    const bankStaff = activeStaff.filter((m) => m.employment_type === "bank" && m.is_active);
    if (bankStaff.length === 0) {
      toast.error("No bank staff on the team to offer this shift to.");
      return;
    }
    setOfferingShift(s.id);
    try {
      await Promise.all(
        bankStaff.map((m) =>
          api.post<{ data: unknown }>("/notifications", {
            recipient_id: m.id,
            title: "Open shift available",
            body: `${formatDate(s.date)} · ${s.start}–${s.end} (${SHIFT_TYPE_LABELS[s.type as keyof typeof SHIFT_TYPE_LABELS] || s.type}). Let the manager know if you can cover it.`,
            type: "shift_offer",
            priority: "normal",
            entity_type: "shift",
            entity_id: s.id,
            read: false,
          }),
        ),
      );
      toast.success(`Offered to ${bankStaff.length} bank team member${bankStaff.length === 1 ? "" : "s"}.`);
    } catch (err) {
      careToast.actionFailed("Sending this offer to everybody", err);
    } finally {
      setOfferingShift(null);
    }
  }

  // Open shifts still to cover this week — gates rota publication.
  const openShiftCount = meta?.open_shifts ?? 0;

  // Publish = confirm every scheduled shift in the week, so the team sees a
  // settled rota. Shifts already worked, or marked absent, stay as they are.
  async function handlePublishRota() {
    if (openShiftCount > 0 || publishing) return;
    setPublishing(true);
    try {
      const { data: { published } } = await api.patch<{ data: { published: number } }>("/rota", { publish_week: weekStart });
      toast.success(published === 0
        ? "There was nothing left to publish for this week."
        : `Rota published — ${published} shift${published === 1 ? "" : "s"} confirmed.`);
      await rotaQuery.refetch();
    } catch (err) {
      careToast.actionFailed("Publishing the rota", err);
    } finally {
      setPublishing(false);
    }
  }

  async function handleFillShift() {
    if (!fillShift || !fillStaffId) { setFillError("Please select a staff member."); return; }
    setFillError(null);
    try {
      await changeShift.mutateAsync({ id: fillShift.id, staff_id: fillStaffId });
      setFillShift(null);
    } catch (err) {
      setFillError(errorMessage(err));
    }
  }

  function openSwapModal(shiftId: string, staffId: string, staffName: string, date: string) {
    setSwapModal({ shiftId, staffId, staffName, date });
    setSwapTargetStaffId("");
    setSwapTargetShiftId("");
    setSwapReason("");
    setSwapError(null);
  }

  async function handleSubmitSwap() {
    if (!swapModal || !swapTargetStaffId || !swapReason.trim()) {
      setSwapError("Please select a staff member and provide a reason.");
      return;
    }
    setSwapError(null);
    try {
      await createSwap.mutateAsync({
        target_staff_id: swapTargetStaffId,
        requester_shift_id: swapModal.shiftId,
        target_shift_id: swapTargetShiftId || null,
        reason: swapReason,
      });
      toast.success("Swap request submitted successfully.");
      setSwapModal(null);
    } catch (err) {
      setSwapError(errorMessage(err));
    }
  }

  function openAbsenceModal(shiftId: string, staffName: string) {
    setAbsenceModal({ shiftId, staffName });
    setAbsenceReason("sick");
    setAbsenceNotes("");
    setAbsenceError(null);
  }

  async function handleRecordAbsence() {
    if (!absenceModal) return;
    setAbsenceError(null);
    try {
      await changeShift.mutateAsync({ id: absenceModal.shiftId, absence: absenceReason, notes: absenceNotes });
      toast.success(`${absenceModal.staffName} marked as absent (${absenceReason}).`, {
        description: "They no longer count towards cover for this shift.",
      });
      setAbsenceModal(null);
    } catch (err) {
      setAbsenceError(errorMessage(err));
    }
  }

  async function handleSaveShift() {
    if (!addShift) return;
    if (!addShift.staffId) { setSaveError("Please choose a staff member."); return; }
    setSaveError(null);
    try {
      await createShift.mutateAsync({
        staff_id: addShift.staffId,
        date: addShift.date,
        shift_type: shiftType,
        start_time: startTime,
        end_time: endTime,
        notes: shiftNotes || undefined,
      });
      setAddShift(null);
    } catch (err) {
      setSaveError(errorMessage(err));
    }
  }

  return (
    <>
    <PageShell
      title="Rota"
      subtitle={weekLabel}
      caraContext={{ pageTitle: "Rota", sourceType: "staff" }}
      quickCreateContext={{ module: "rota", defaultTaskCategory: "staffing" }}
      actions={
        <div className="flex items-center gap-2">
          <ExportButton data={shifts} columns={SHIFT_EXPORT_COLS} filename={`rota-${weekStart}`} />
          <PrintButton title="Rota" subtitle="Staff Rota & Scheduling" targetId="rota-content" />
          <SmartUploadButton variant="inline" label="Upload" uploadContext="Rota — rota or schedule upload" />
          {canManageRota && (
            <>
              <Button variant="outline" size="sm" onClick={() => openAddShift("", "", today)}>
                <Plus className="h-3.5 w-3.5" /> Add Shift
              </Button>
              <Button
                size="sm"
                onClick={handlePublishRota}
                disabled={!meta || openShiftCount > 0 || publishing}
                title={openShiftCount > 0
                  ? `${openShiftCount} open shift${openShiftCount === 1 ? "" : "s"} still to fill before this rota can be published.`
                  : "Publish this week's rota — confirms every scheduled shift."}
              >
                {publishing ? "Publishing…" : "Publish Rota"}
              </Button>
            </>
          )}
        </div>
      }
    >
      <div id="rota-content" className="space-y-6 animate-fade-in">
        <PageGuidance
          title="Staff rota & scheduling"
          description="Weekly shift planner with gap detection. Open shifts are highlighted in amber and must be filled to maintain safe staffing ratios at all times."
          evidenceTip="Reg 40 requires adequate staffing. Document your rationale when running below planned levels — inspectors need to see risk was managed."
          caraTip="Cara can analyse shift patterns to identify fatigue risks and suggest optimal rota configurations based on children's needs."
          regulationRef="Children's Homes Regulations 2015, Reg 40(2)(c) — Staffing of children's homes"
        />

        {/* Today's Summary */}
        <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
          {[
            { label: "On Shift Today",    value: meta?.on_shift_today    ?? "—", color: "text-emerald-600" },
            { label: "Sleep-ins Tonight", value: meta?.sleep_ins_tonight ?? "—", color: "text-indigo-600" },
            { label: "Open Shifts",       value: meta?.open_shifts       ?? "—", color: meta?.open_shifts ? "text-amber-600" : "text-[var(--cs-navy)]", ring: (meta?.open_shifts ?? 0) > 0 },
            { label: "On Leave",          value: meta?.on_leave_today    ?? "—", color: "text-blue-600" },
            { label: "Late Arrivals",     value: meta?.late_arrivals     ?? "—", color: meta?.late_arrivals ? "text-red-600" : "text-emerald-600" },
          ].map(({ label, value, color, ring }) => (
            <div key={label} className={cn("rounded-2xl border bg-white p-4 text-center", ring && "ring-1 ring-[var(--cs-warning-soft)]")}>
              <div className={cn("text-2xl font-bold tabular-nums", color)}>{value}</div>
              <div className="text-xs text-[var(--cs-text-muted)]">{label}</div>
            </div>
          ))}
        </div>

        {/* Open Shift Alerts */}
        {(meta?.open_shift_dates?.length ?? 0) > 0 && (
          <div className="rounded-2xl bg-amber-50 border border-amber-200 p-4">
            <div className="flex items-center gap-2 mb-2">
              <UserX className="h-4 w-4 text-amber-600" />
              <span className="text-sm font-semibold text-amber-800">Open Shifts Need Covering</span>
            </div>
            <div className="space-y-1.5">
              {meta!.open_shift_dates.map((s) => (
                <div key={s.id} className="flex items-center justify-between rounded-xl bg-white px-3 py-2 border border-amber-100">
                  <div className="text-xs">
                    <span className="font-medium text-[var(--cs-navy)]">{formatDate(s.date)}</span>
                    <span className="text-[var(--cs-text-muted)] ml-2">{s.start} – {s.end}</span>
                    <span className="text-[var(--cs-text-muted)] ml-2">({SHIFT_TYPE_LABELS[s.type as keyof typeof SHIFT_TYPE_LABELS] || s.type})</span>
                  </div>
                  {canManageRota && <div className="flex gap-1.5">
                    <Button
                    size="sm"
                    variant="outline"
                    className="text-xs h-7"
                    disabled={offeringShift === s.id}
                    onClick={() => handleOfferToBank(s)}
                  >
                    {offeringShift === s.id ? "Offering…" : "Offer to Bank"}
                  </Button>
                    <Button size="sm" className="text-xs h-7 bg-amber-600 hover:bg-amber-700" onClick={() => openFillShift(s)}>Fill Shift</Button>
                  </div>}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Pending Swap Requests */}
        {pendingSwaps.length > 0 && (
          <div className="rounded-2xl bg-indigo-50 border border-indigo-200 p-4">
            <div className="flex items-center gap-2 mb-2">
              <ArrowLeftRight className="h-4 w-4 text-indigo-600" />
              <span className="text-sm font-semibold text-indigo-800">Pending Swap Requests</span>
              <Badge className="rounded-full text-[10px] bg-indigo-100 text-indigo-700 border-indigo-200">{pendingSwaps.length}</Badge>
            </div>
            <div className="space-y-1.5">
              {pendingSwaps.map((swap) => (
                <div key={swap.id} className="flex items-center justify-between rounded-xl bg-white px-3 py-2 border border-indigo-100">
                  <div className="text-xs flex-1">
                    <span className="font-medium text-[var(--cs-navy)]">{seedGetStaffName(swap.requester_id)}</span>
                    <span className="text-[var(--cs-text-muted)] mx-1.5">&rarr;</span>
                    <span className="font-medium text-[var(--cs-navy)]">{seedGetStaffName(swap.target_staff_id)}</span>
                    <span className="text-[var(--cs-text-muted)] ml-2 truncate max-w-[300px] inline-block align-bottom">{swap.reason}</span>
                  </div>
                  {canManageRota && <div className="flex gap-1.5 shrink-0 ml-2">
                    <Button
                      size="sm"
                      variant="outline"
                      className="text-xs h-7 text-red-600 border-red-200 hover:bg-red-50"
                      disabled={decideSwap.isPending}
                      onClick={() => decideSwap.mutate({ id: swap.id, status: "declined" })}
                    >
                      Decline
                    </Button>
                    <Button
                      size="sm"
                      className="text-xs h-7 bg-[var(--cs-navy)] hover:bg-[var(--cs-navy)]/90"
                      disabled={decideSwap.isPending}
                      onClick={() => decideSwap.mutate({ id: swap.id, status: "approved" })}
                    >
                      Approve
                    </Button>
                  </div>}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Shift type breakdown + total hours */}
        {shiftTypeBreakdown.length > 0 && (
          <div className="rounded-2xl border border-[var(--cs-border)] bg-white p-4">
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2">
                <BarChart3 className="h-4 w-4 text-indigo-500" />
                <span className="text-xs font-semibold text-[var(--cs-text-secondary)]">Week Shift Distribution</span>
              </div>
              <div className="flex items-center gap-1.5 text-xs text-[var(--cs-text-muted)]">
                <Timer className="h-3.5 w-3.5" />
                <span className="font-medium tabular-nums">{totalWeeklyHours}h</span> total
              </div>
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              {shiftTypeBreakdown.map(({ type, count, label }) => (
                <div key={type} className={cn("rounded-lg border px-2.5 py-1.5 text-[11px] font-medium", SHIFT_COLORS[type] || "bg-slate-100 text-[var(--cs-text-secondary)]")}>
                  {label} <span className="opacity-75 tabular-nums">×{count}</span>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Overtime Alerts */}
        {overtimeStaff.length > 0 && (
          <div className="rounded-2xl bg-red-50 border border-red-200 p-4">
            <div className="flex items-center gap-2 mb-2">
              <ShieldAlert className="h-4 w-4 text-red-600" />
              <span className="text-sm font-semibold text-red-800">Overtime Alerts</span>
              <Badge className="rounded-full text-[10px] bg-red-100 text-red-700 border-red-200">{overtimeStaff.length}</Badge>
            </div>
            <p className="text-xs text-red-600 mb-2">The following staff have exceeded their contracted weekly hours this week.</p>
            <div className="space-y-1.5">
              {overtimeStaff.map((s) => (
                <div key={s.id} className="flex items-center justify-between rounded-xl bg-white px-3 py-2 border border-red-100">
                  <div className="flex items-center gap-2">
                    <Avatar name={s.full_name} size="sm" />
                    <div>
                      <div className="text-xs font-medium text-[var(--cs-navy)]">{s.full_name}</div>
                      <div className="text-[10px] text-[var(--cs-text-muted)]">{s.job_title}</div>
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="text-xs font-semibold text-red-600 tabular-nums">{s.weekHrs}h / {s.contracted_hours}h</div>
                    <div className="text-[10px] text-red-500">+{s.excess}h over</div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* A sample with its own week and staff: nothing works it out from a real rota yet. */}
        {!isLiveTenant() && <CaraRotaIntelligence />}

        {/* Week Navigation + Search */}
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <Button variant="outline" size="sm" onClick={() => setWeekOffset(weekOffset - 1)}>
            <ChevronLeft className="h-4 w-4" /> Previous
          </Button>
          <div className="flex items-center gap-3 flex-1 justify-center">
            <span className="text-sm font-semibold text-[var(--cs-navy)]">{weekLabel}</span>
            {weekOffset !== 0 && (
              <Button variant="ghost" size="sm" onClick={() => setWeekOffset(0)}>Today</Button>
            )}
          </div>
          <div className="relative w-48">
            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[var(--cs-text-muted)]" />
            <input
              type="text"
              placeholder="Filter staff..."
              value={staffSearch}
              onChange={(e) => setStaffSearch(e.target.value)}
              className="w-full rounded-lg border border-[var(--cs-border)] bg-white py-1.5 pl-8 pr-3 text-xs text-[var(--cs-text-secondary)] placeholder:text-[var(--cs-text-muted)] focus:border-[var(--cs-cara-gold)] focus:ring-1 focus:ring-[var(--cs-cara-gold)]/30 outline-none transition-all"
            />
          </div>
          <Button variant="outline" size="sm" onClick={() => setWeekOffset(weekOffset + 1)}>
            Next <ChevronRight className="h-4 w-4" />
          </Button>
        </div>

        {/* Rota Grid */}
        {isLoading ? (
          <div className="flex items-center justify-center py-20">
            <Loader2 className="h-6 w-6 animate-spin text-[var(--cs-text-muted)]" />
          </div>
        ) : rotaQuery.isError ? (
          <div className="rounded-2xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
            {errorMessage(rotaQuery.error)}
          </div>
        ) : (
          <Card className="overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[900px]">
                <thead>
                  <tr className="border-b bg-slate-50">
                    <th className="py-3 px-4 text-left text-xs font-semibold text-[var(--cs-text-secondary)] w-[180px] sticky left-0 bg-slate-50 z-10">Staff</th>
                    {weekDates.map((date) => {
                      const d = new Date(date + "T00:00:00");
                      const isToday = date === today;
                      return (
                        <th key={date} className={cn("py-3 px-2 text-center text-xs font-medium min-w-[120px]", isToday ? "bg-blue-50 text-blue-700" : "text-[var(--cs-text-secondary)]")}>
                          <div>{d.toLocaleDateString("en-GB", { weekday: "short" })}</div>
                          <div className={cn("text-lg font-bold mt-0.5", isToday && "text-blue-700")}>{d.getDate()}</div>
                        </th>
                      );
                    })}
                  </tr>
                </thead>
                <tbody>
                  {filteredStaff.map((staff) => {
                    const staffLeave = leave.filter((l) => l.staff_id === staff.id);
                    const weekMins = staffWeeklyHours[staff.id] || 0;
                    const weekHrs = Math.round(weekMins / 60 * 10) / 10;
                    const overContracted = staff.contracted_hours > 0 && weekHrs > staff.contracted_hours;
                    return (
                      <tr key={staff.id} className="border-b hover:bg-[var(--cs-surface)]/50">
                        <td className="py-2 px-4 sticky left-0 bg-white z-10">
                          <div className="flex items-center gap-2">
                            <Avatar name={staff.full_name} size="sm" />
                            <div>
                              <div className="text-xs font-medium text-[var(--cs-navy)]">{staff.full_name}</div>
                              <div className={cn("text-[10px]", overContracted ? "text-red-500 font-medium" : "text-[var(--cs-text-muted)]")}>
                                {weekHrs > 0 ? `${weekHrs}h` : "—"} / {staff.contracted_hours}h
                              </div>
                            </div>
                          </div>
                        </td>
                        {weekDates.map((date) => {
                          const theirShifts = shifts.filter((s) => s.staff_id === staff.id && s.date === date);
                          const isOnLeave = staffLeave.some((l) => l.start_date <= date && l.end_date >= date);
                          const isToday = date === today;

                          return (
                            <td key={date} className={cn("py-2 px-2 text-center", isToday && "bg-blue-50/50")}>
                              {theirShifts.length > 0 ? (
                                <div className="space-y-1">
                                  {theirShifts.map((shift) => (
                                    <div key={shift.id} className="group relative">
                                      <div
                                        className={cn("rounded-lg border px-2 py-1.5 text-[10px] font-medium", isAbsent(shift) ? ABSENT_COLOR : SHIFT_COLORS[shift.shift_type] || "bg-slate-100 text-[var(--cs-text-secondary)]")}
                                        title={shift.notes ?? undefined}
                                      >
                                        <div>{isAbsent(shift) ? absentLabel(shift) : SHIFT_TYPE_LABELS[shift.shift_type] || shift.shift_type}</div>
                                        <div className={cn("text-[9px] opacity-75", isAbsent(shift) && "line-through")}>{shift.start_time}–{shift.end_time}</div>
                                        {shift.status === "in_progress" && (
                                          <div className="h-1 w-1 rounded-full bg-current mx-auto mt-0.5 animate-pulse-dot" />
                                        )}
                                      </div>
                                      {(canManageRota || staff.id === myId) && !isAbsent(shift) && !shift.clock_in_at && (
                                        <button
                                          className="absolute -top-1.5 -right-1.5 hidden group-hover:flex group-focus-within:flex h-5 w-5 items-center justify-center rounded-full bg-[var(--cs-navy)] text-white shadow-sm hover:bg-[var(--cs-navy)]/90 transition-colors"
                                          title="Request swap"
                                          onClick={() => openSwapModal(shift.id, staff.id, staff.full_name, date)}
                                        >
                                          <ArrowLeftRight className="h-2.5 w-2.5" />
                                        </button>
                                      )}
                                    </div>
                                  ))}
                                </div>
                              ) : isOnLeave ? (
                                <div className="rounded-lg bg-amber-50 border border-amber-200 px-2 py-1.5 text-[10px] font-medium text-amber-700">
                                  Leave
                                </div>
                              ) : canManageRota && (
                                <div
                                  className="rounded-lg border border-dashed border-[var(--cs-border)] px-2 py-1.5 text-[10px] text-[var(--cs-text-gentle)] cursor-pointer hover:bg-[var(--cs-cara-gold-bg)] hover:border-[var(--cs-cara-gold-soft)] hover:text-[var(--cs-cara-gold)] transition-colors"
                                  onClick={() => openAddShift(staff.id, staff.full_name, date)}
                                  title={`Add shift for ${staff.full_name}`}
                                >
                                  +
                                </div>
                              )}
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Card>
        )}

        {/* Today's Coverage Detail */}
        {todayShifts.length > 0 && (
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Sun className="h-5 w-5 text-amber-500" />Today&apos;s Coverage Detail
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {todayShifts.map((shift) => {
                  const staff = activeStaff.find((s) => s.id === shift.staff_id);
                  if (!staff) return null;
                  return (
                    <div key={shift.id} className={cn("rounded-xl border p-3", shift.status === "in_progress" ? "border-emerald-200 bg-emerald-50/50" : "")}>
                      <div className="flex items-center gap-3">
                        <div className="relative">
                          <Avatar name={staff.full_name} size="md" />
                          {shift.status === "in_progress" && (
                            <div className="absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full bg-emerald-500 border-2 border-white" />
                          )}
                        </div>
                        <div className="flex-1">
                          <div className="text-sm font-semibold text-[var(--cs-navy)]">{staff.full_name}</div>
                          <div className="text-xs text-[var(--cs-text-muted)]">{staff.job_title}</div>
                        </div>
                        <Badge className={cn("rounded-full text-[10px] border shrink-0", isAbsent(shift) ? ABSENT_COLOR : SHIFT_COLORS[shift.shift_type])}>
                          {isAbsent(shift) ? absentLabel(shift) : SHIFT_TYPE_LABELS[shift.shift_type] || shift.shift_type}
                        </Badge>
                      </div>
                      <div className="mt-2 grid grid-cols-2 gap-2 text-[10px]">
                        <div className="text-[var(--cs-text-muted)]"><Clock className="h-3 w-3 inline mr-0.5" />{shift.start_time} – {shift.end_time}</div>
                        {shift.clock_in_at && (
                          <div className="text-emerald-600"><CheckCircle2 className="h-3 w-3 inline mr-0.5" />Clocked in</div>
                        )}
                        {shift.notes && <div className="col-span-2 text-amber-600 font-medium">{shift.notes}</div>}
                      </div>
                      {canManageRota && !isAbsent(shift) && !shift.clock_in_at && <div className="mt-2 pt-2 border-t border-[var(--cs-border-subtle)]">
                        <Button
                          size="sm"
                          variant="outline"
                          className="w-full text-[10px] h-6 text-red-600 border-red-200 hover:bg-red-50"
                          onClick={() => openAbsenceModal(shift.id, staff.full_name)}
                        >
                          <Ban className="h-3 w-3 mr-1" />Mark Absent
                        </Button>
                      </div>}
                    </div>
                  );
                })}
              </div>
            </CardContent>
          </Card>
        )}
        {/* Empty state for filtered search */}
        {!isLoading && filteredStaff.length === 0 && staffSearch && (
          <div className="text-center py-8 text-[var(--cs-text-muted)]">
            <Search className="h-6 w-6 mx-auto mb-2 text-[var(--cs-text-gentle)]" />
            <p className="text-sm">No staff matching &ldquo;{staffSearch}&rdquo;</p>
            <button onClick={() => setStaffSearch("")} className="text-xs text-indigo-600 hover:underline mt-1">Clear search</button>
          </div>
        )}

        {/* Regulatory note */}
        <div className="rounded-xl border border-[var(--cs-border-subtle)] bg-slate-50 px-4 py-3 text-xs text-[var(--cs-text-muted)]">
          <span className="font-semibold text-[var(--cs-text-secondary)]">Regulation 22 (Staffing) — </span>
          The registered person must ensure there are sufficient numbers of suitably qualified, competent, skilled and
          experienced staff deployed at all times to meet the care needs of each child. Rotas must demonstrate adequate
          waking and sleeping cover, with contingency for absences. Open shifts should be filled promptly to maintain
          safe staffing ratios.
        </div>
      </div>
      <CareEventsPanel
        title="Care Events — General"
        category="general"
        days={14}
        defaultCollapsed
      />
      <CaraPanel
        mode="assist"
        pageContext="Staff Rota & Scheduling — shift patterns, staffing levels, agency usage, Reg 40 staffing evidence, ratio compliance, cover arrangements, handover scheduling, Ofsted staffing evidence"
        recordType="rota"
        className="mt-6"
      />
    </PageShell>

    {/* Add Shift Modal */}
    {addShift && (
      <div
        className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm"
        onClick={() => setAddShift(null)}
      >
        <div
          className="w-full max-w-md bg-white shadow-[var(--cs-shadow-elevated)] rounded-2xl overflow-y-auto overflow-x-hidden max-h-[calc(100dvh-2rem)]"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="flex items-center justify-between px-6 py-4 border-b">
            <div>
              <div className="text-sm font-bold text-[var(--cs-navy)]">Add Shift</div>
              <div className="text-xs text-[var(--cs-text-muted)] mt-0.5">
                {addShift.staffName || "Choose a staff member"} · {new Date(addShift.date + "T00:00:00").toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" })}
              </div>
            </div>
            <button onClick={() => setAddShift(null)} className="text-[var(--cs-text-muted)] hover:text-[var(--cs-text-secondary)]">
              <X className="h-5 w-5" />
            </button>
          </div>

          <div className="p-6 space-y-4">
            {/* Opened from the toolbar there is no staff member yet — pick one
                here. Opened from a rota cell, staffId is already set. */}
            {!addShift.staffId && (
              <div>
                <label htmlFor="50fe-staff-member" className="block text-xs font-semibold text-[var(--cs-text-secondary)] mb-1.5">Staff Member</label>
                <select id="50fe-staff-member"
                  value={addShift.staffId}
                  onChange={(e) => {
                    const picked = activeStaff.find((s) => s.id === e.target.value);
                    setAddShift((prev) => prev ? { ...prev, staffId: e.target.value, staffName: picked?.full_name ?? "" } : prev);
                  }}
                  className="w-full rounded-lg border border-[var(--cs-border)] px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[var(--cs-cara-gold)]"
                >
                  <option value="">Select a staff member…</option>
                  {activeStaff.map((s) => (
                    <option key={s.id} value={s.id}>{s.full_name}</option>
                  ))}
                </select>
              </div>
            )}
            <div>
              <label htmlFor="50fe-date" className="block text-xs font-semibold text-[var(--cs-text-secondary)] mb-1.5">Date</label>
              <input id="50fe-date"
                type="date"
                value={addShift.date}
                onChange={(e) => setAddShift((prev) => prev ? { ...prev, date: e.target.value } : prev)}
                className="w-full rounded-lg border border-[var(--cs-border)] px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[var(--cs-cara-gold)]"
              />
            </div>
            <div>
              <label htmlFor="50fe-shift-type" className="block text-xs font-semibold text-[var(--cs-text-secondary)] mb-1.5">Shift Type</label>
              <select id="50fe-shift-type"
                value={shiftType}
                onChange={(e) => setShiftType(e.target.value)}
                className="w-full rounded-lg border border-[var(--cs-border)] px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[var(--cs-cara-gold)]"
              >
                {SHIFT_TYPES.map((type) => (
                  <option key={type} value={type}>{SHIFT_TYPE_LABELS[type]}</option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="50fe-start-time" className="block text-xs font-semibold text-[var(--cs-text-secondary)] mb-1.5">Start Time</label>
                <input id="50fe-start-time"
                  type="time"
                  value={startTime}
                  onChange={(e) => setStartTime(e.target.value)}
                  className="w-full rounded-lg border border-[var(--cs-border)] px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[var(--cs-cara-gold)]"
                />
              </div>
              <div>
                <label htmlFor="50fe-end-time" className="block text-xs font-semibold text-[var(--cs-text-secondary)] mb-1.5">End Time</label>
                <input id="50fe-end-time"
                  type="time"
                  value={endTime}
                  onChange={(e) => setEndTime(e.target.value)}
                  className="w-full rounded-lg border border-[var(--cs-border)] px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[var(--cs-cara-gold)]"
                />
              </div>
            </div>

            <div>
              <label htmlFor="50fe-notes-optional" className="block text-xs font-semibold text-[var(--cs-text-secondary)] mb-1.5">Notes (optional)</label>
              <input id="50fe-notes-optional"
                type="text"
                value={shiftNotes}
                onChange={(e) => setShiftNotes(e.target.value)}
                placeholder="e.g. Cover for Anna"
                className="w-full rounded-lg border border-[var(--cs-border)] px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[var(--cs-cara-gold)]"
              />
            </div>

            {saveError && (
              <div className="rounded-lg bg-red-50 border border-red-200 px-3 py-2 text-xs text-red-700">
                {saveError}
              </div>
            )}
          </div>

          <div className="px-6 pb-6 flex gap-3">
            <Button variant="outline" className="flex-1" onClick={() => setAddShift(null)}>
              Cancel
            </Button>
            <Button
              className="flex-1 bg-[var(--cs-navy)] hover:bg-[var(--cs-navy)]/90"
              onClick={handleSaveShift}
              disabled={createShift.isPending || !addShift.staffId}
            >
              {createShift.isPending ? (
                <><Loader2 className="h-4 w-4 animate-spin" />Saving…</>
              ) : (
                <>Save Shift</>
              )}
            </Button>
          </div>
        </div>
      </div>
    )}

    {/* Fill Shift Modal */}
    {fillShift && (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm">
        <div className="bg-white rounded-2xl shadow-xl w-full max-w-sm mx-4 p-6 space-y-5 overflow-y-auto overflow-x-hidden max-h-[calc(100dvh-2rem)]">
          <div className="flex items-center justify-between">
            <div>
              <div className="text-base font-semibold text-[var(--cs-navy)]">Fill Open Shift</div>
              <div className="text-xs text-[var(--cs-text-muted)] mt-0.5">
                {formatDate(fillShift.date)} · {fillShift.start}–{fillShift.end} · {SHIFT_TYPE_LABELS[fillShift.type as keyof typeof SHIFT_TYPE_LABELS] || fillShift.type}
              </div>
            </div>
            <button onClick={() => setFillShift(null)} className="text-[var(--cs-text-muted)] hover:text-[var(--cs-text-secondary)]">
              <X className="h-5 w-5" />
            </button>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="50fe-assign-to-staff-member" className="text-xs font-medium text-[var(--cs-text-secondary)]">Assign to staff member</label>
            <select id="50fe-assign-to-staff-member"
              className="w-full rounded-xl border border-[var(--cs-border)] bg-white px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-amber-500"
              value={fillStaffId}
              onChange={(e) => setFillStaffId(e.target.value)}
            >
              <option value="">Select staff member…</option>
              {activeStaff.map((s) => (
                <option key={s.id} value={s.id}>{s.full_name} — {s.job_title}</option>
              ))}
            </select>
          </div>

          {fillError && <p className="text-xs text-red-600">{fillError}</p>}

          <div className="flex gap-3 pt-1">
            <Button variant="outline" className="flex-1" onClick={() => setFillShift(null)}>Cancel</Button>
            <Button
              className="flex-1 bg-amber-600 hover:bg-amber-700"
              onClick={handleFillShift}
              disabled={changeShift.isPending}
            >
              {changeShift.isPending ? (
                <><Loader2 className="h-4 w-4 animate-spin" />Saving…</>
              ) : (
                <>Assign Shift</>
              )}
            </Button>
          </div>
        </div>
      </div>
    )}

    {/* Swap Request Modal */}
    {swapModal && (
      <div
        className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm"
        onClick={() => setSwapModal(null)}
      >
        <div
          className="w-full max-w-md bg-white shadow-[var(--cs-shadow-elevated)] rounded-2xl overflow-y-auto overflow-x-hidden max-h-[calc(100dvh-2rem)]"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="flex items-center justify-between px-6 py-4 border-b">
            <div>
              <div className="text-sm font-bold text-[var(--cs-navy)]">Request Shift Swap</div>
              <div className="text-xs text-[var(--cs-text-muted)] mt-0.5">
                {swapModal.staffName} &middot; {new Date(swapModal.date + "T00:00:00").toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" })}
              </div>
            </div>
            <button onClick={() => setSwapModal(null)} className="text-[var(--cs-text-muted)] hover:text-[var(--cs-text-secondary)]">
              <X className="h-5 w-5" />
            </button>
          </div>

          <div className="p-6 space-y-4">
            <div>
              <label htmlFor="50fe-swap-with" className="block text-xs font-semibold text-[var(--cs-text-secondary)] mb-1.5">Swap With</label>
              <select id="50fe-swap-with"
                value={swapTargetStaffId}
                onChange={(e) => setSwapTargetStaffId(e.target.value)}
                className="w-full rounded-lg border border-[var(--cs-border)] px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[var(--cs-cara-gold)]/40"
              >
                <option value="">Select staff member...</option>
                {activeStaff.filter((s) => s.id !== swapModal.staffId).map((s) => (
                  <option key={s.id} value={s.id}>{s.full_name} — {s.job_title}</option>
                ))}
              </select>
            </div>

            {swapTargetStaffId && (
              <div>
                <label htmlFor="50fe-target-shift-optional" className="block text-xs font-semibold text-[var(--cs-text-secondary)] mb-1.5">Target Shift (optional)</label>
                <select id="50fe-target-shift-optional"
                  value={swapTargetShiftId}
                  onChange={(e) => setSwapTargetShiftId(e.target.value)}
                  className="w-full rounded-lg border border-[var(--cs-border)] px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[var(--cs-cara-gold)]/40"
                >
                  <option value="">Any available shift</option>
                  {shifts.filter((s) => s.staff_id === swapTargetStaffId && !isAbsent(s) && !s.clock_in_at).map((s) => (
                    <option key={s.id} value={s.id}>
                      {formatDate(s.date)} {s.start_time}–{s.end_time} ({SHIFT_TYPE_LABELS[s.shift_type as keyof typeof SHIFT_TYPE_LABELS] || s.shift_type})
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div>
              <label htmlFor="50fe-reason" className="block text-xs font-semibold text-[var(--cs-text-secondary)] mb-1.5">Reason</label>
              <input id="50fe-reason"
                type="text"
                value={swapReason}
                onChange={(e) => setSwapReason(e.target.value)}
                placeholder="e.g. Medical appointment, family commitment"
                className="w-full rounded-lg border border-[var(--cs-border)] px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[var(--cs-cara-gold)]/40"
              />
            </div>

            {swapError && (
              <div className="rounded-lg bg-red-50 border border-red-200 px-3 py-2 text-xs text-red-700">
                {swapError}
              </div>
            )}
          </div>

          <div className="px-6 pb-6 flex gap-3">
            <Button variant="outline" className="flex-1" onClick={() => setSwapModal(null)}>
              Cancel
            </Button>
            <Button
              className="flex-1 bg-[var(--cs-navy)] hover:bg-[var(--cs-navy)]/90"
              onClick={handleSubmitSwap}
              disabled={createSwap.isPending}
            >
              {createSwap.isPending ? (
                <><Loader2 className="h-4 w-4 animate-spin" />Submitting...</>
              ) : (
                <>Submit Request</>
              )}
            </Button>
          </div>
        </div>
      </div>
    )}

    {/* Absence Recording Modal */}
    {absenceModal && (
      <div
        className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm"
        onClick={() => setAbsenceModal(null)}
      >
        <div
          className="w-full max-w-sm bg-white shadow-[var(--cs-shadow-elevated)] rounded-2xl overflow-y-auto overflow-x-hidden max-h-[calc(100dvh-2rem)]"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="flex items-center justify-between px-6 py-4 border-b">
            <div>
              <div className="text-sm font-bold text-[var(--cs-navy)]">Mark Absent</div>
              <div className="text-xs text-[var(--cs-text-muted)] mt-0.5">{absenceModal.staffName}</div>
            </div>
            <button onClick={() => setAbsenceModal(null)} className="text-[var(--cs-text-muted)] hover:text-[var(--cs-text-secondary)]">
              <X className="h-5 w-5" />
            </button>
          </div>

          <div className="p-6 space-y-4">
            <div>
              <label htmlFor="50fe-reason-2" className="block text-xs font-semibold text-[var(--cs-text-secondary)] mb-1.5">Reason</label>
              <select id="50fe-reason-2"
                value={absenceReason}
                onChange={(e) => setAbsenceReason(e.target.value as AbsenceReason)}
                className="w-full rounded-lg border border-[var(--cs-border)] px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[var(--cs-risk)]"
              >
                <option value="sick">Sick</option>
                <option value="emergency">Emergency</option>
                <option value="no-show">No-show</option>
                <option value="other">Other</option>
              </select>
            </div>

            <div>
              <label htmlFor="50fe-notes-optional-2" className="block text-xs font-semibold text-[var(--cs-text-secondary)] mb-1.5">Notes (optional)</label>
              <input id="50fe-notes-optional-2"
                type="text"
                value={absenceNotes}
                onChange={(e) => setAbsenceNotes(e.target.value)}
                placeholder="e.g. Called in at 7am, feeling unwell"
                className="w-full rounded-lg border border-[var(--cs-border)] px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[var(--cs-risk)]"
              />
            </div>

            {absenceError && (
              <div className="rounded-lg bg-red-50 border border-red-200 px-3 py-2 text-xs text-red-700">
                {absenceError}
              </div>
            )}
          </div>

          <div className="px-6 pb-6 flex gap-3">
            <Button variant="outline" className="flex-1" onClick={() => setAbsenceModal(null)}>
              Cancel
            </Button>
            <Button
              className="flex-1 bg-red-600 hover:bg-red-700"
              onClick={handleRecordAbsence}
              disabled={changeShift.isPending}
            >
              {changeShift.isPending ? "Saving…" : "Record Absence"}
            </Button>
          </div>
        </div>
      </div>
    )}
    </>
  );
}
