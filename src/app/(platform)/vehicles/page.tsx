"use client";

import React, { useState, useMemo } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { PageShell } from "@/components/layout/page-shell";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Car,
  AlertTriangle,
  CheckCircle2,
  XCircle,
  Plus,
  Search,
  Shield,
  Wrench,
  Calendar,
  FileText,
  AlertCircle,
  Users,
  Gauge,
} from "lucide-react";
import { cn, formatDate, todayStr, londonDayDiff } from "@/lib/utils";
import { SmartUploadButton } from "@/components/documents/smart-upload-button";
import { PrintButton } from "@/components/common/print-button";
import { ExportButton, type ExportColumn } from "@/components/common/export-button";
import { CareEventsPanel } from "@/components/care-events/care-events-panel";
import { CaraPanel } from "@/components/cara/cara-panel";
import { CaraStudioQuickActionButton } from "@/components/cara/studio-quick-action-button";

import { api } from "@/hooks/use-api";
import { seedDay } from "@/lib/seed-date";
import { EmptyState } from "@/components/ui/empty-state";
import { careToast, toastSuccess } from "@/lib/toast";
import { isLiveTenant } from "@/lib/db/live-mode";
import { usePermissions } from "@/hooks/use-permissions";
import { PERMISSIONS } from "@/lib/permissions";
import { staffNameOrText } from "@/lib/seed-data";
// ── Types ─────────────────────────────────────────────────────────────────────

interface Vehicle {
  id: string;
  registration: string;
  make: string;
  model: string;
  colour: string;
  year: number;
  seats: number;
  mot_expiry: string | null;
  insurance_expiry: string | null;
  tax_expiry: string | null;
  last_service: string | null;
  next_service_due: string | null;
  mileage: number;
  status: "available" | "restricted" | "in_use" | "off_road";
  breakdown_cover: boolean;
  notes: string | null;
}

const VEHICLE_EXPORT_COLS: ExportColumn<Vehicle>[] = [
  { header: "Registration", accessor: (v) => v.registration },
  { header: "Make", accessor: (v) => v.make },
  { header: "Model", accessor: (v) => v.model },
  { header: "Year", accessor: (v) => String(v.year) },
  { header: "Colour", accessor: (v) => v.colour },
  { header: "Seats", accessor: (v) => String(v.seats) },
  { header: "Status", accessor: (v) => v.status },
  { header: "MOT Expiry", accessor: (v) => v.mot_expiry ?? "Not recorded" },
  { header: "Insurance Expiry", accessor: (v) => v.insurance_expiry ?? "Not recorded" },
  { header: "Tax Expiry", accessor: (v) => v.tax_expiry ?? "Not recorded" },
  { header: "Last Service", accessor: (v) => v.last_service ?? "Not recorded" },
  { header: "Next Service Due", accessor: (v) => v.next_service_due ?? "Not recorded" },
  { header: "Mileage", accessor: (v) => String(v.mileage) },
];

interface VehicleCheck {
  id: string;
  vehicle_id: string;
  check_type: string;
  check_date: string;
  driver: string;
  tyres: "pass" | "fail" | "advisory";
  lights: "pass" | "fail" | "advisory";
  brakes: "pass" | "fail" | "advisory";
  mirrors: "pass" | "fail" | "advisory";
  fluids: "pass" | "fail" | "advisory";
  wipers: "pass" | "fail" | "advisory";
  cleanliness: "pass" | "fail" | "advisory";
  mileage_start: number | null;
  mileage_end: number | null;
  fuel_level: string | null;
  overall_result: "pass" | "fail" | "advisory";
  defects: string | null;
  notes: string | null;
}

interface VehicleWithCheck extends Vehicle {
  latest_check: VehicleCheck | null;
}

interface VehiclesData {
  vehicles: VehicleWithCheck[];
  checks: VehicleCheck[];
  defects: VehicleCheck[];
  alerts: string[];
}

interface VehiclesMeta {
  total: number;
  available: number;
  restricted: number;
  defects: number;
  compliance_alerts: number;
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function daysUntil(date: string): number {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const d = new Date(date);
  return londonDayDiff(d, today);
}

function expiryStatus(date: string | null): "ok" | "warning" | "expired" | "unknown" {
  if (!date) return "unknown";
  const days = daysUntil(date);
  if (days < 0) return "expired";
  if (days < 60) return "warning";
  return "ok";
}

const EXP_CFG = {
  ok: { color: "text-[--cs-success]", bg: "bg-[--cs-success-bg]", dot: "bg-[--cs-success]", label: "Valid" },
  warning: { color: "text-[--cs-warning]", bg: "bg-[--cs-warning-bg]", dot: "bg-[--cs-warning]", label: "Expiring Soon" },
  expired: { color: "text-[--cs-risk]", bg: "bg-[--cs-risk-bg]", dot: "bg-[--cs-risk]", label: "Expired" },
  unknown: { color: "text-[var(--cs-text-muted)]", bg: "bg-slate-100", dot: "bg-slate-300", label: "Not recorded" },
};

const STATUS_CFG = {
  available: { color: "text-[--cs-success]", bg: "bg-[--cs-success-bg]", label: "Available" },
  restricted: { color: "text-[--cs-risk]", bg: "bg-[--cs-risk-bg]", label: "Restricted" },
  in_use: { color: "text-[--cs-warning]", bg: "bg-[--cs-warning-bg]", label: "In Use" },
  off_road: { color: "text-[var(--cs-text-secondary)]", bg: "bg-slate-100", label: "Off Road" },
};

const CHECK_ITEM_CFG = {
  pass: { color: "text-[--cs-success]", bg: "bg-[--cs-success-bg]", dot: "bg-[--cs-success]", icon: CheckCircle2 },
  advisory: { color: "text-[--cs-warning]", bg: "bg-[--cs-warning-bg]", dot: "bg-[--cs-warning]", icon: AlertTriangle },
  fail: { color: "text-[--cs-risk]", bg: "bg-[--cs-risk-bg]", dot: "bg-[--cs-risk]", icon: XCircle },
};

const RESULT_CFG = {
  pass: { color: "text-[--cs-success]", bg: "bg-[--cs-success-bg]", label: "Pass" },
  advisory: { color: "text-[--cs-warning]", bg: "bg-[--cs-warning-bg]", label: "Advisory" },
  fail: { color: "text-[--cs-risk]", bg: "bg-[--cs-risk-bg]", label: "Fail" },
};

const FUEL_LEVELS = ["Empty", "1/4", "1/2", "3/4", "Full"];

// ── Check Item Indicator ──────────────────────────────────────────────────────

function CheckDot({ result, label }: { result: "pass" | "fail" | "advisory"; label: string }) {
  const cfg = CHECK_ITEM_CFG[result];
  if (!cfg) return null; // left blank on an older check
  return (
    <div className={cn("flex flex-col items-center gap-1 px-2 py-1.5 rounded-lg text-center", cfg.bg)} title={label}>
      <div className={cn("h-2 w-2 rounded-full", cfg.dot)} />
      <span className={cn("text-[9px] font-medium", cfg.color)}>{label.slice(0, 4)}</span>
    </div>
  );
}

// ── Vehicle Check Form ────────────────────────────────────────────────────────

function VehicleCheckForm({
  vehicles,
  onClose,
  onSubmit,
  isPending,
  preVehicleId,
}: {
  vehicles: VehicleWithCheck[];
  onClose: () => void;
  onSubmit: (data: Record<string, string | number>) => void;
  isPending: boolean;
  preVehicleId?: string;
}) {
  const first = vehicles.find((v) => v.id === preVehicleId) ?? vehicles[0];
  const [form, setForm] = useState<Record<string, string | number>>({
    vehicle_id: first.id,
    driver: "",
    check_date: todayStr(),
    // Nothing is a pass until somebody has looked at it.
    tyres: "",
    lights: "",
    brakes: "",
    mirrors: "",
    fluids: "",
    wipers: "",
    cleanliness: "",
    mileage_start: first.mileage,
    mileage_end: "",
    fuel_level: "",
    defects: "",
    notes: "",
  });

  const set = (k: string, v: string | number) => setForm((f) => ({ ...f, [k]: v }));

  const checkItems = ["tyres", "lights", "brakes", "mirrors", "fluids", "wipers", "cleanliness"] as const;

  const overallResult = (): "pass" | "advisory" | "fail" | null => {
    const values = checkItems.map((k) => form[k] as string);
    if (values.some((v) => !v)) return null;
    if (values.some((v) => v === "fail")) return "fail";
    if (values.some((v) => v === "advisory")) return "advisory";
    return "pass";
  };

  const result = overallResult();
  const isNonPass = result === "advisory" || result === "fail";

  const handleVehicleChange = (id: string) => {
    const v = vehicles.find((x) => x.id === id);
    set("vehicle_id", id);
    if (v) set("mileage_start", v.mileage);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm" onClick={onClose}>
      <div className="w-full max-w-xl bg-white rounded-2xl shadow-[var(--cs-shadow-elevated)] overflow-y-auto overflow-x-hidden max-h-[calc(100dvh-2rem)]" onClick={(e) => e.stopPropagation()}>
        <div className="px-6 py-4 border-b bg-slate-50 flex items-center justify-between">
          <div className="font-bold text-[var(--cs-navy)]">Log Vehicle Check</div>
          <button onClick={onClose} className="text-[var(--cs-text-muted)] hover:text-[var(--cs-text-secondary)] text-lg leading-none">&times;</button>
        </div>

        <div className="p-6 space-y-5 max-h-[80vh] overflow-y-auto">
          {/* Vehicle + Driver */}
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label htmlFor="b085-vehicle" className="text-[11px] font-semibold text-[var(--cs-text-muted)] uppercase tracking-wide block mb-1">Vehicle</label>
              <select id="b085-vehicle"
                value={form.vehicle_id as string}
                onChange={(e) => handleVehicleChange(e.target.value)}
                className="w-full rounded-xl border border-[var(--cs-border)] bg-slate-50 px-3 py-2 text-sm"
              >
                {vehicles.map((v) => (
                  <option key={v.id} value={v.id}>{v.registration} — {v.make} {v.model}</option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="b085-driver" className="text-[11px] font-semibold text-[var(--cs-text-muted)] uppercase tracking-wide block mb-1">Driver *</label>
              <input id="b085-driver"
                value={form.driver as string}
                onChange={(e) => set("driver", e.target.value)}
                placeholder="Driver name..."
                className="w-full rounded-xl border border-[var(--cs-border)] bg-slate-50 px-3 py-2 text-sm"
              />
            </div>
          </div>

          <div>
            <label htmlFor="b085-check-date" className="text-[11px] font-semibold text-[var(--cs-text-muted)] uppercase tracking-wide block mb-1">Check Date</label>
            <input id="b085-check-date" type="date" value={form.check_date as string} onChange={(e) => set("check_date", e.target.value)} className="w-full rounded-xl border border-[var(--cs-border)] bg-slate-50 px-3 py-2 text-sm" />
          </div>

          {/* Check items */}
          <div>
            <label className="text-[11px] font-semibold text-[var(--cs-text-muted)] uppercase tracking-wide block mb-3">Vehicle Condition Checks *</label>
            <div className="grid grid-cols-1 gap-2">
              {checkItems.map((key) => (
                <div key={key} className="flex items-center gap-3">
                  <span className="text-sm text-[var(--cs-text-secondary)] capitalize w-24 shrink-0">{key}</span>
                  <div className="flex gap-1">
                    {(["pass", "advisory", "fail"] as const).map((val) => (
                      <button
                        key={val}
                        onClick={() => set(key, val)}
                        className={cn(
                          "px-3 py-1.5 rounded-lg text-xs font-medium capitalize transition-all border",
                          form[key] === val
                            ? val === "pass" ? "bg-[--cs-success-bg] text-[--cs-success] border-[--cs-success-soft]"
                              : val === "advisory" ? "bg-[--cs-warning-bg] text-[--cs-warning] border-[--cs-warning-soft]"
                              : "bg-[--cs-risk-bg] text-[--cs-risk] border-[--cs-risk-soft]"
                            : "bg-slate-50 text-[var(--cs-text-muted)] border-[var(--cs-border)] hover:bg-[var(--cs-surface)]"
                        )}
                      >
                        {val}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Mileage + Fuel */}
          <div className="grid grid-cols-3 gap-4">
            <div>
              <label htmlFor="b085-mileage-start" className="text-[11px] font-semibold text-[var(--cs-text-muted)] uppercase tracking-wide block mb-1">Mileage Start</label>
              <input id="b085-mileage-start" type="number" value={form.mileage_start as number} onChange={(e) => set("mileage_start", e.target.value)} className="w-full rounded-xl border border-[var(--cs-border)] bg-slate-50 px-3 py-2 text-sm" />
            </div>
            <div>
              <label htmlFor="b085-mileage-end" className="text-[11px] font-semibold text-[var(--cs-text-muted)] uppercase tracking-wide block mb-1">Mileage End</label>
              <input id="b085-mileage-end" type="number" value={form.mileage_end as string} onChange={(e) => set("mileage_end", e.target.value)} placeholder="Optional" className="w-full rounded-xl border border-[var(--cs-border)] bg-slate-50 px-3 py-2 text-sm" />
            </div>
            <div>
              <label htmlFor="b085-fuel-level" className="text-[11px] font-semibold text-[var(--cs-text-muted)] uppercase tracking-wide block mb-1">Fuel Level</label>
              <select id="b085-fuel-level" value={form.fuel_level as string} onChange={(e) => set("fuel_level", e.target.value)} className="w-full rounded-xl border border-[var(--cs-border)] bg-slate-50 px-3 py-2 text-sm">
                <option value="">Not recorded</option>
                {FUEL_LEVELS.map((f) => <option key={f} value={f}>{f}</option>)}
              </select>
            </div>
          </div>

          {/* Defects */}
          <div>
            <label htmlFor="b085-defects-issues" className="text-[11px] font-semibold text-[var(--cs-text-muted)] uppercase tracking-wide block mb-1">Defects / Issues</label>
            <textarea id="b085-defects-issues"
              value={form.defects as string}
              onChange={(e) => set("defects", e.target.value)}
              rows={3}
              placeholder="Describe any defects, advisories, or issues observed..."
              className="w-full rounded-xl border border-[var(--cs-border)] bg-slate-50 px-3 py-2 text-sm resize-none"
            />
          </div>

          <div>
            <label htmlFor="b085-additional-notes" className="text-[11px] font-semibold text-[var(--cs-text-muted)] uppercase tracking-wide block mb-1">Additional Notes</label>
            <textarea id="b085-additional-notes"
              value={form.notes as string}
              onChange={(e) => set("notes", e.target.value)}
              rows={2}
              placeholder="Any other observations..."
              className="w-full rounded-xl border border-[var(--cs-border)] bg-slate-50 px-3 py-2 text-sm resize-none"
            />
          </div>

          {/* Overall result preview */}
          {result ? <div className={cn(
            "rounded-xl p-4 border",
            result === "pass" ? "bg-[--cs-success-bg] border-[--cs-success-soft]" :
              result === "advisory" ? "bg-[--cs-warning-bg] border-[--cs-warning-soft]" :
                "bg-[--cs-risk-bg] border-[--cs-risk-soft]"
          )}>
            <div className="flex items-center gap-2">
              {result === "pass" ? <CheckCircle2 className="h-4 w-4 text-[--cs-success]" /> :
                result === "advisory" ? <AlertTriangle className="h-4 w-4 text-[--cs-warning]" /> :
                  <XCircle className="h-4 w-4 text-[--cs-risk]" />}
              <span className={cn("text-sm font-bold capitalize",
                result === "pass" ? "text-[--cs-success]" : result === "advisory" ? "text-[--cs-warning]" : "text-[--cs-risk]"
              )}>
                Overall Result: {result}
              </span>
            </div>
            {isNonPass && (
              <div className={cn("text-xs mt-1.5", result === "fail" ? "text-[--cs-risk]" : "text-[--cs-warning]")}>
                {result === "fail" && "The vehicle will be marked as not to be driven. "}
                A task to put it right will be created and the manager alerted.
              </div>
            )}
          </div> : (
            <p className="text-xs text-[var(--cs-text-muted)]">Mark every check to see the overall result.</p>
          )}
        </div>

        <div className="px-6 py-4 border-t bg-slate-50 flex justify-end gap-2">
          <Button variant="outline" size="sm" onClick={onClose}>Cancel</Button>
          <Button
            size="sm"
            disabled={isPending || !form.driver || !result}
            onClick={() => onSubmit({ ...form, resource: "check" })}
            className={cn(
              result === "pass" ? "bg-emerald-600 hover:bg-emerald-700" :
                result === "advisory" ? "bg-amber-600 hover:bg-amber-700" :
                  result === "fail" && "bg-red-600 hover:bg-red-700"
            )}
          >
            {isPending ? (
              <><div className="h-3.5 w-3.5 border-2 border-white border-t-transparent rounded-full animate-spin mr-1" />Saving...</>
            ) : (
              <><CheckCircle2 className="h-3.5 w-3.5 mr-1" />Submit Check</>
            )}
          </Button>
        </div>
      </div>
    </div>
  );
}

// ── Tab: Fleet Overview ───────────────────────────────────────────────────────

function FleetOverviewTab({
  data,
  meta,
  onRunCheck,
}: {
  data: VehiclesData;
  meta: VehiclesMeta;
  onRunCheck: (vehicleId: string) => void;
}) {
  const { vehicles = [], alerts = [], defects = [] } = data;
  const { can } = usePermissions();
  const queryClient = useQueryClient();
  const backInUse = useMutation({
    mutationFn: (vehicle: Vehicle) => api.patch("/vehicles", { vehicle_id: vehicle.id, status: "available" }),
    onSuccess: (_, vehicle) => {
      toastSuccess(`${vehicle.registration} is back in use`, "This is recorded in your name.");
      queryClient.invalidateQueries({ queryKey: ["vehicles"] });
    },
  });

  return (
    <div className="space-y-6">
      {/* Compliance alerts */}
      {alerts.length > 0 && (
        <div className="space-y-2">
          {alerts.map((alert, i) => {
            const isCritical = alert.includes("EXPIRED");
            return (
              <div key={i} className={cn(
                "rounded-2xl border p-4 flex items-start gap-3",
                isCritical ? "bg-[--cs-risk-bg] border-[--cs-risk-soft]" : "bg-[--cs-warning-bg] border-[--cs-warning-soft]"
              )}>
                <AlertTriangle className={cn("h-5 w-5 shrink-0 mt-0.5", isCritical ? "text-[--cs-risk]" : "text-[--cs-warning]")} />
                <div>
                  <div className={cn("text-sm font-semibold", isCritical ? "text-[--cs-risk]" : "text-[--cs-warning]")}>{alert}</div>
                  {!isCritical && (
                    <div className={cn("text-xs mt-0.5", isCritical ? "text-[--cs-risk]" : "text-[--cs-warning]")}>
                      Book renewal now to maintain compliance — vehicle should not be driven after expiry.
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Fleet stats */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        {[
          { label: "Total Vehicles", value: meta.total, color: "text-[var(--cs-text-secondary)]", bg: "bg-slate-50", icon: Car },
          { label: "Available", value: meta.available, color: "text-[--cs-success]", bg: "bg-[--cs-success-bg]", icon: CheckCircle2 },
          { label: "Restricted", value: meta.restricted, color: "text-[--cs-risk]", bg: "bg-[--cs-risk-bg]", icon: XCircle },
          { label: "Active Defects", value: meta.defects, color: "text-[--cs-warning]", bg: "bg-[--cs-warning-bg]", icon: Wrench },
          { label: "Compliance Alerts", value: meta.compliance_alerts, color: "text-rose-600", bg: "bg-rose-50", icon: AlertTriangle },
        ].map(({ label, value, color, bg, icon: Icon }) => (
          <div key={label} className="rounded-2xl border border-[var(--cs-border)] bg-white p-4">
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="text-[10px] font-semibold text-[var(--cs-text-muted)] uppercase tracking-wider">{label}</div>
                <div className={cn("mt-1 text-2xl font-bold", color)}>{value}</div>
              </div>
              <div className={cn("rounded-xl p-2", bg)}>
                <Icon className={cn("h-4 w-4", color)} />
              </div>
            </div>
          </div>
        ))}
      </div>

      {vehicles.length === 0 && (
        <EmptyState compact title="No vehicles have been added to Cara yet, so vehicle checks can't be recorded." />
      )}

      {/* Vehicle cards */}
      <div className="grid gap-4 md:grid-cols-2">
        {vehicles.map((vehicle) => {
          const statusCfg = STATUS_CFG[vehicle.status];
          const latestCheck = vehicle.latest_check;
          const checkResult = latestCheck?.overall_result;

          const compliance = [
            { label: "MOT", expiry: vehicle.mot_expiry, icon: Shield },
            { label: "Insurance", expiry: vehicle.insurance_expiry, icon: FileText },
            { label: "Road Tax", expiry: vehicle.tax_expiry, icon: Car },
            { label: "Service", expiry: vehicle.next_service_due, icon: Wrench },
          ];

          const hasDefect = vehicle.status === "restricted" || (latestCheck && latestCheck.overall_result !== "pass");

          return (
            <div key={vehicle.id} className={cn(
              "rounded-2xl border bg-white p-5",
              hasDefect ? "border-[--cs-warning-soft]" : "border-[var(--cs-border)]"
            )}>
              {/* Header */}
              <div className="flex items-start justify-between gap-3 mb-4">
                <div className="flex items-start gap-3">
                  <div className="rounded-2xl bg-slate-100 p-3">
                    <Car className="h-6 w-6 text-[var(--cs-text-secondary)]" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-base font-bold text-[var(--cs-navy)] tracking-wide">{vehicle.registration}</span>
                      <Badge className={cn("text-[9px] rounded-full border-0", statusCfg.bg, statusCfg.color)}>
                        {statusCfg.label}
                      </Badge>
                    </div>
                    <div className="text-xs text-[var(--cs-text-secondary)] mt-0.5">{vehicle.year} {vehicle.make} {vehicle.model} · {vehicle.colour}</div>
                    <div className="text-xs text-[var(--cs-text-muted)] mt-0.5 flex items-center gap-1.5">
                      <Users className="h-3 w-3" />{vehicle.seats} seats
                      <Gauge className="h-3 w-3 ml-1" />{vehicle.mileage.toLocaleString()} mi
                    </div>
                  </div>
                </div>
                <div className="flex shrink-0 flex-col gap-1.5">
                  <Button size="sm" className="bg-slate-900 hover:bg-slate-800 h-8 text-xs" onClick={() => onRunCheck(vehicle.id)}>
                    <Plus className="h-3 w-3 mr-0.5" />Run Check
                  </Button>
                  {vehicle.status === "restricted" && can(PERMISSIONS.MANAGE_VEHICLES) && (
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-8 text-xs"
                      disabled={backInUse.isPending}
                      onClick={() => { if (confirm(`Is ${vehicle.registration} safe to drive again?`)) backInUse.mutate(vehicle); }}
                    >
                      Back in use
                    </Button>
                  )}
                </div>
              </div>

              {/* Compliance grid */}
              <div className="grid grid-cols-4 gap-1.5 mb-4">
                {compliance.map(({ label, expiry, icon: Icon }) => {
                  const status = expiryStatus(expiry);
                  const cfg = EXP_CFG[status];
                  const days = expiry ? daysUntil(expiry) : null;
                  return (
                    <div key={label} className={cn("rounded-xl p-2.5 text-center border", cfg.bg,
                      status === "expired" ? "border-[--cs-risk-soft]" : status === "warning" ? "border-[--cs-warning-soft]" : "border-transparent"
                    )}>
                      <Icon className={cn("h-3.5 w-3.5 mx-auto mb-1", cfg.color)} />
                      <div className="text-[9px] font-semibold text-[var(--cs-text-muted)]">{label}</div>
                      <div className={cn("text-[10px] font-bold mt-0.5", cfg.color)}>
                        {days === null ? cfg.label : days < 0 ? "Expired" : days === 0 ? "Today!" : days < 30 ? `${days}d` : formatDate(expiry).split(" ").slice(0, 2).join(" ")}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Latest check */}
              {latestCheck ? (
                <div className={cn(
                  "rounded-xl border px-3 py-2.5 flex items-center gap-3",
                  checkResult === "pass" ? "bg-[--cs-success-bg] border-[--cs-success-soft]" :
                    checkResult === "advisory" ? "bg-[--cs-warning-bg] border-[--cs-warning-soft]" :
                      "bg-[--cs-risk-bg] border-[--cs-risk-soft]"
                )}>
                  {checkResult === "pass" ? <CheckCircle2 className="h-4 w-4 text-[--cs-success] shrink-0" /> :
                    checkResult === "advisory" ? <AlertTriangle className="h-4 w-4 text-[--cs-warning] shrink-0" /> :
                      <XCircle className="h-4 w-4 text-[--cs-risk] shrink-0" />}
                  <div className="flex-1 min-w-0">
                    <div className="text-xs font-medium text-[var(--cs-text-secondary)]">
                      Last check: {formatDate(latestCheck.check_date)} · Driver: {staffNameOrText(latestCheck.driver)}
                    </div>
                    {latestCheck.defects && (
                      <div className="text-[10px] text-[--cs-warning] mt-0.5 truncate">{latestCheck.defects}</div>
                    )}
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    {(["tyres", "lights", "brakes", "fluids"] as const).map((k) => (
                      <CheckDot key={k} result={latestCheck[k]} label={k.charAt(0).toUpperCase() + k.slice(1)} />
                    ))}
                  </div>
                </div>
              ) : (
                <div className="rounded-xl bg-slate-50 border border-[var(--cs-border)] px-3 py-2.5 text-xs text-[var(--cs-text-muted)] italic">
                  No vehicle check recorded yet
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Defects section */}
      {defects.length > 0 && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm flex items-center gap-2">
              <div className="rounded-lg p-1.5 bg-[--cs-warning-bg]">
                <AlertTriangle className="h-3.5 w-3.5 text-[--cs-warning]" />
              </div>
              Active Defects / Advisories
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="space-y-2">
              {defects.map((d) => {
                const vehicle = vehicles.find((v) => v.id === d.vehicle_id);
                return (
                  <div key={d.id} className={cn(
                    "rounded-xl border px-4 py-3 flex items-center gap-4",
                    d.overall_result === "fail" ? "border-[--cs-risk-soft] bg-[--cs-risk-bg]" : "border-[--cs-warning-soft] bg-[--cs-warning-bg]"
                  )}>
                    <div className={cn(
                      "h-2 w-2 rounded-full shrink-0",
                      d.overall_result === "fail" ? "bg-[--cs-risk]" : "bg-[--cs-warning]"
                    )} />
                    <div className="flex-1 min-w-0">
                      <span className="text-xs font-semibold text-[var(--cs-navy)]">{vehicle?.registration} — {vehicle?.make} {vehicle?.model}</span>
                      {d.defects && <div className="text-xs text-[var(--cs-text-secondary)] mt-0.5 truncate">{d.defects}</div>}
                    </div>
                    <div className="text-xs text-[var(--cs-text-muted)]">{formatDate(d.check_date)}</div>
                    <Badge className={cn("text-[9px] rounded-full border-0 capitalize", RESULT_CFG[d.overall_result].bg, RESULT_CFG[d.overall_result].color)}>
                      {RESULT_CFG[d.overall_result].label}
                    </Badge>
                  </div>
                );
              })}
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

// ── Tab: Check History ────────────────────────────────────────────────────────

function CheckHistoryTab({
  data,
  onLogCheck,
}: {
  data: VehiclesData;
  onLogCheck: () => void;
}) {
  const [filterVehicle, setFilterVehicle] = useState("");
  const [filterResult, setFilterResult] = useState("");
  const [search, setSearch] = useState("");

  const { vehicles, checks } = data;

  const filtered = useMemo(() => {
    let list = [...checks];
    if (filterVehicle) list = list.filter((c) => c.vehicle_id === filterVehicle);
    if (filterResult) list = list.filter((c) => c.overall_result === filterResult);
    if (search) {
      const q = search.toLowerCase();
      list = list.filter((c) => {
        const v = vehicles.find((x) => x.id === c.vehicle_id);
        return (
          c.driver?.toLowerCase().includes(q) ||
          v?.registration?.toLowerCase().includes(q) ||
          c.defects?.toLowerCase().includes(q)
        );
      });
    }
    return list;
  }, [checks, filterVehicle, filterResult, search, vehicles]);

  const CHECK_COLS = ["tyres", "lights", "brakes", "mirrors", "fluids", "wipers", "cleanliness"] as const;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[200px] max-w-sm">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--cs-text-muted)]" />
          <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search checks, drivers..." className="pl-9" />
        </div>
        <select value={filterVehicle} onChange={(e) => setFilterVehicle(e.target.value)} className="h-9 rounded-lg border border-[var(--cs-border)] bg-white px-2 text-xs">
          <option value="">All vehicles</option>
          {vehicles.map((v) => <option key={v.id} value={v.id}>{v.registration}</option>)}
        </select>
        <select value={filterResult} onChange={(e) => setFilterResult(e.target.value)} className="h-9 rounded-lg border border-[var(--cs-border)] bg-white px-2 text-xs">
          <option value="">All results</option>
          <option value="pass">Pass</option>
          <option value="advisory">Advisory</option>
          <option value="fail">Fail</option>
        </select>
        <Button size="sm" className="ml-auto" onClick={onLogCheck} disabled={vehicles.length === 0}>
          <Plus className="h-3.5 w-3.5 mr-1" />Log Vehicle Check
        </Button>
      </div>

      <div className="space-y-3">
        {filtered.length === 0 && (
          <EmptyState compact title="No vehicle checks match your filters." />
        )}
        {filtered.map((check) => {
          const vehicle = vehicles.find((v) => v.id === check.vehicle_id);
          const resultCfg = RESULT_CFG[check.overall_result];
          const isNonPass = check.overall_result !== "pass";

          return (
            <div key={check.id} className={cn(
              "rounded-2xl border bg-white p-4 transition-all hover:shadow-sm",
              check.overall_result === "fail" ? "border-l-4 border-l-[--cs-risk] border-[--cs-risk-soft]" :
                check.overall_result === "advisory" ? "border-l-4 border-l-[--cs-warning] border-[--cs-warning-soft]" :
                  "border-[var(--cs-border)]"
            )}>
              <div className="flex items-start gap-4 flex-wrap">
                <div className="flex-1 min-w-[200px]">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-sm font-bold text-[var(--cs-navy)]">
                      {vehicle?.registration || check.vehicle_id}
                    </span>
                    <span className="text-xs text-[var(--cs-text-muted)]">{vehicle?.make} {vehicle?.model}</span>
                    <Badge className={cn("text-[9px] rounded-full border-0", resultCfg.bg, resultCfg.color)}>
                      {resultCfg.label}
                    </Badge>
                  </div>
                  <div className="text-xs text-[var(--cs-text-muted)] mt-0.5 flex items-center gap-3 flex-wrap">
                    <span>{formatDate(check.check_date)}</span>
                    <span>Driver: {staffNameOrText(check.driver)}</span>
                    <span>Fuel: {check.fuel_level || "not recorded"}</span>
                    <span>Mileage: {check.mileage_start?.toLocaleString() ?? "not recorded"}{check.mileage_end ? `–${check.mileage_end.toLocaleString()}` : ""}</span>
                  </div>
                  {check.defects && isNonPass && (
                    <div className="mt-2 rounded-xl bg-[--cs-warning-bg] border border-[--cs-warning-soft] px-3 py-2 text-xs text-[--cs-warning]">
                      <span className="font-semibold">Defect: </span>{check.defects}
                    </div>
                  )}
                  {check.notes && (
                    <p className="text-xs text-[var(--cs-text-muted)] mt-1.5 italic">{check.notes}</p>
                  )}
                </div>

                {/* Check item dots */}
                <div className="flex items-center gap-1 flex-wrap shrink-0">
                  {CHECK_COLS.map((k) => (
                    <CheckDot key={k} result={check[k]} label={k.charAt(0).toUpperCase() + k.slice(1)} />
                  ))}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ── Tab: Transport Compliance ─────────────────────────────────────────────────

function TransportComplianceTab({ data }: { data: VehiclesData }) {
  const { vehicles } = data;

  const sections = [
    {
      title: "Vehicle Documentation",
      icon: FileText,
      color: "text-blue-600",
      bg: "bg-blue-50",
      rows: vehicles.flatMap((v) => [
        { vehicle: v.registration, item: "MOT", expiry: v.mot_expiry, required: "Annual — must be valid at all times" },
        { vehicle: v.registration, item: "Insurance (Business Use)", expiry: v.insurance_expiry, required: "Continuous — must cover transport of young people" },
        { vehicle: v.registration, item: "Road Tax (VED)", expiry: v.tax_expiry, required: "Continuous — DVLA registered" },
        { vehicle: v.registration, item: "Next Service", expiry: v.next_service_due, required: "Per manufacturer schedule" },
      ]),
    },
  ];

  // Sample checks for the demo. Nothing in Cara records these, so a real home isn't shown any.
  const additionalChecks = isLiveTenant() ? [] : [
    { label: "Driver Licence Verification", description: "All drivers' licences checked against DVLA", status: "ok" as const, lastChecked: seedDay(-92), note: "DVLA online check — all staff verified" },
    { label: "Transport Risk Assessments", description: "Route and journey risk assessments in place", status: "ok" as const, lastChecked: seedDay(-109), note: "Individual TRAs filed per young person" },
    { label: "Child Transport Equipment", description: "Seatbelts, booster seats, restraints checked", status: "warning" as const, lastChecked: seedDay(-64), note: "Due for review — check seatbelts in FG23 HIJ" },
    { label: "Business Use Insurance Confirmed", description: "All drivers confirmed for business use journeys", status: "ok" as const, lastChecked: seedDay(-33), note: "Annual confirmation signed by all staff" },
    { label: "Driver Emergency Contacts", description: "Emergency procedures and contacts available in vehicles", status: "ok" as const, lastChecked: seedDay(-123), note: "Emergency packs in both vehicles" },
    { label: "Lone Working Policy (Transport)", description: "Lone transport journey risk protocol in place", status: "ok" as const, lastChecked: seedDay(-78), note: "Check-in procedure active" },
  ];

  const renewals = vehicles.flatMap((v) => [
    { label: `${v.registration} — MOT`, expiry: v.mot_expiry },
    { label: `${v.registration} — Insurance`, expiry: v.insurance_expiry },
    { label: `${v.registration} — Service`, expiry: v.next_service_due },
  ]);
  const undated = renewals.filter((r) => !r.expiry);
  const due = renewals
    .flatMap(({ label, expiry }) => (expiry ? [{ label, expiry, days: daysUntil(expiry) }] : []))
    .filter((r) => r.days <= 90)
    .sort((a, b) => a.days - b.days);

  const statusCfg = {
    ok: { color: "text-[--cs-success]", bg: "bg-[--cs-success-bg]", border: "border-[--cs-success-soft]", dot: "bg-[--cs-success]", label: "Compliant", icon: CheckCircle2 },
    warning: { color: "text-[--cs-warning]", bg: "bg-[--cs-warning-bg]", border: "border-[--cs-warning-soft]", dot: "bg-[--cs-warning]", label: "Attention Needed", icon: AlertTriangle },
    expired: { color: "text-[--cs-risk]", bg: "bg-[--cs-risk-bg]", border: "border-[--cs-risk-soft]", dot: "bg-[--cs-risk]", label: "Non-Compliant", icon: XCircle },
  };

  return (
    <div className="space-y-6">
      {/* Vehicle compliance table */}
      {sections.map((section) => {
        const Icon = section.icon;
        return (
          <Card key={section.title}>
            <CardHeader className="pb-3">
              <CardTitle className="text-sm flex items-center gap-2">
                <div className={cn("rounded-lg p-1.5", section.bg)}>
                  <Icon className={cn("h-3.5 w-3.5", section.color)} />
                </div>
                {section.title}
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="overflow-x-auto">
                <table className="w-full">
                  <thead>
                    <tr className="border-b border-[var(--cs-border-subtle)]">
                      <th className="py-2 px-3 text-left text-[10px] font-semibold text-[var(--cs-text-muted)] uppercase tracking-wide">Vehicle</th>
                      <th className="py-2 px-3 text-left text-[10px] font-semibold text-[var(--cs-text-muted)] uppercase tracking-wide">Item</th>
                      <th className="py-2 px-3 text-left text-[10px] font-semibold text-[var(--cs-text-muted)] uppercase tracking-wide">Expiry / Due</th>
                      <th className="py-2 px-3 text-left text-[10px] font-semibold text-[var(--cs-text-muted)] uppercase tracking-wide">Status</th>
                      <th className="py-2 px-3 text-left text-[10px] font-semibold text-[var(--cs-text-muted)] uppercase tracking-wide">Requirement</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-50">
                    {section.rows.map(({ vehicle, item, expiry, required }) => {
                      const status = expiryStatus(expiry);
                      const cfg = EXP_CFG[status];
                      return (
                        <tr key={`${vehicle}-${item}`} className="hover:bg-[var(--cs-surface)]/50">
                          <td className="py-3 px-3">
                            <span className="text-xs font-bold text-[var(--cs-navy)] tracking-wide">{vehicle}</span>
                          </td>
                          <td className="py-3 px-3">
                            <span className="text-xs text-[var(--cs-text-secondary)]">{item}</span>
                          </td>
                          <td className="py-3 px-3">
                            <div className={cn("text-xs font-semibold", cfg.color)}>
                              {formatDate(expiry) || "Not recorded"}
                            </div>
                            {expiry && (
                              <div className="text-[10px] text-[var(--cs-text-muted)]">
                                {status === "expired" ? "Expired" : `${daysUntil(expiry)} days`}
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-3">
                            <div className="flex items-center gap-1.5">
                              <div className={cn("h-2 w-2 rounded-full", cfg.dot)} />
                              <span className={cn("text-[10px] font-medium", cfg.color)}>
                                {cfg.label}
                              </span>
                            </div>
                          </td>
                          <td className="py-3 px-3">
                            <span className="text-[10px] text-[var(--cs-text-muted)]">{required}</span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>
        );
      })}

      {/* Additional checks */}
      {additionalChecks.length > 0 && <div>
        <h3 className="text-sm font-semibold text-[var(--cs-text-secondary)] mb-3">Transport Safety Checks</h3>
        <div className="grid gap-3">
          {additionalChecks.map(({ label, description, status, lastChecked, note }) => {
            const cfg = statusCfg[status];
            const Icon = cfg.icon;
            return (
              <div key={label} className={cn("rounded-2xl border p-4 bg-white flex items-start gap-4", cfg.border)}>
                <div className={cn("rounded-xl p-2.5 shrink-0", cfg.bg)}>
                  <Icon className={cn("h-4 w-4", cfg.color)} />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-start justify-between gap-3 flex-wrap">
                    <div>
                      <div className="text-sm font-semibold text-[var(--cs-navy)]">{label}</div>
                      <div className="text-xs text-[var(--cs-text-muted)] mt-0.5">{description}</div>
                    </div>
                    <Badge className={cn("text-[9px] rounded-full border-0 shrink-0", cfg.bg, cfg.color)}>{cfg.label}</Badge>
                  </div>
                  {note && <div className="text-xs text-[var(--cs-text-secondary)] mt-2 italic">{note}</div>}
                  <div className="text-[10px] text-[var(--cs-text-muted)] mt-1">Last reviewed: {formatDate(lastChecked)}</div>
                </div>
              </div>
            );
          })}
        </div>
      </div>}

      {/* Renewal reminders */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-sm flex items-center gap-2">
            <div className="rounded-lg p-1.5 bg-[var(--cs-cara-gold-bg)]">
              <Calendar className="h-3.5 w-3.5 text-[var(--cs-cara-gold)]" />
            </div>
            Renewal Reminders
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="space-y-2">
            {due.map(({ label, expiry, days }) => {
                const isUrgent = days <= 30;
                return (
                  <div key={label} className={cn(
                    "flex items-center gap-3 rounded-xl px-4 py-3 border",
                    isUrgent ? "bg-[--cs-risk-bg] border-[--cs-risk-soft]" : "bg-[--cs-warning-bg] border-[--cs-warning-soft]"
                  )}>
                    <AlertCircle className={cn("h-4 w-4 shrink-0", isUrgent ? "text-[--cs-risk]" : "text-[--cs-warning]")} />
                    <div className="flex-1">
                      <span className="text-xs font-semibold text-[var(--cs-navy)]">{label}</span>
                      <span className="text-xs text-[var(--cs-text-muted)] ml-2">{days < 0 ? "ran out" : "due"} {formatDate(expiry)}</span>
                    </div>
                    <span className={cn("text-xs font-bold", isUrgent ? "text-[--cs-risk]" : "text-[--cs-warning]")}>{days < 0 ? "Overdue" : `${days} days`}</span>
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 text-xs shrink-0"
                      disabled
                      title="Contact your fleet provider or garage to book the renewal. Log the new date in the vehicle record once confirmed."
                    >
                      Book Renewal
                    </Button>
                  </div>
                );
              })}
            {undated.length > 0 && (
              <div className="rounded-xl border border-[--cs-warning-soft] bg-[--cs-warning-bg] px-4 py-3 text-xs text-[--cs-warning]">
                No date recorded for: {undated.map((r) => r.label).join(", ")}. Cara can&apos;t warn you when these run out.
              </div>
            )}
            {vehicles.length === 0 && <p className="text-xs text-[var(--cs-text-muted)]">No vehicles have been added yet.</p>}
            {vehicles.length > 0 && due.length === 0 && undated.length === 0 && (
              <div className="rounded-xl bg-[--cs-success-bg] border border-[--cs-success-soft] p-4 text-center text-sm text-[--cs-success]">
                <CheckCircle2 className="h-4 w-4 mx-auto mb-1" />No renewals due in the next 90 days.
              </div>
            )}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

// ── Main Page ─────────────────────────────────────────────────────────────────

export default function VehiclesPage() {
  const [tab, setTab] = useState<"fleet" | "history" | "compliance">("fleet");
  const [showCheckForm, setShowCheckForm] = useState(false);
  const [checkVehicleId, setCheckVehicleId] = useState<string | undefined>(undefined);
  const queryClient = useQueryClient();

  const { data: raw, isLoading, error } = useQuery({
    queryKey: ["vehicles"],
    queryFn: () => api.get<{ data: VehiclesData; meta: VehiclesMeta }>("/vehicles"),
  });

  const logCheck = useMutation({
    mutationFn: (body: Record<string, string | number>) =>
      api.post<{ data: VehicleCheck; linked_updates: string[]; not_updated: string[] }>("/vehicles", body),
    onSuccess: ({ data, linked_updates, not_updated }) => {
      queryClient.invalidateQueries({ queryKey: ["vehicles"] });
      setShowCheckForm(false);
      setCheckVehicleId(undefined);
      if (not_updated.length > 0) careToast.followUpIncomplete("The vehicle check", not_updated);
      else toastSuccess("Vehicle check recorded", linked_updates.join(" · ") || undefined);
      if (data.overall_result !== "pass") setTab("fleet");
    },
  });

  const handleRunCheck = (vehicleId: string) => {
    setCheckVehicleId(vehicleId);
    setShowCheckForm(true);
  };

  const TABS = [
    { id: "fleet" as const, label: "Fleet Overview", icon: Car },
    { id: "history" as const, label: "Check History", icon: ClipboardList },
    { id: "compliance" as const, label: "Transport Compliance", icon: Shield },
  ];

  const alertCount = raw?.meta.compliance_alerts || 0;

  return (
    <PageShell
      title="Vehicle Compliance"
      subtitle="Fleet management, vehicle checks, and transport compliance"
      caraContext={{ pageTitle: "Vehicle Fleet Management", sourceType: "document" }}
      quickCreateContext={{ module: "vehicles", defaultTaskCategory: "maintenance" }}
      actions={
        <div className="flex items-center gap-2">
          <ExportButton data={raw?.data?.vehicles ?? []} columns={VEHICLE_EXPORT_COLS} filename="vehicles" />
          <PrintButton title="Vehicles" subtitle="Vehicle Fleet Management" targetId="vehicles-content" />
          <SmartUploadButton variant="inline" label="Upload Certificate" uploadContext="Vehicles — MOT/service/insurance certificate upload" />
          <Button size="sm" onClick={() => setShowCheckForm(true)} disabled={!raw?.data.vehicles.length}>
            <Plus className="h-3.5 w-3.5 mr-1" />Log Check
          </Button>
          <CaraStudioQuickActionButton context={{ record_type: "risk_assessment" }} />
        </div>
      }
    >
      <div id="vehicles-content" className="space-y-6 animate-fade-in">
        {/* Tabs */}
        <div className="flex gap-1 bg-slate-100 rounded-2xl p-1 w-fit">
          {TABS.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              onClick={() => setTab(id)}
              className={cn(
                "flex items-center gap-1.5 px-4 py-2 rounded-xl text-sm font-medium transition-all relative",
                tab === id
                  ? "bg-white text-[var(--cs-navy)] shadow-sm"
                  : "text-[var(--cs-text-secondary)] hover:text-[var(--cs-navy)]"
              )}
            >
              <Icon className="h-3.5 w-3.5" />
              {label}
              {id === "fleet" && alertCount > 0 && (
                <span className="absolute -top-1 -right-1 h-4 w-4 rounded-full bg-[--cs-warning] text-white text-[9px] font-bold flex items-center justify-center">
                  {alertCount}
                </span>
              )}
            </button>
          ))}
        </div>

        {isLoading && (
          <div className="flex items-center justify-center py-16 text-[var(--cs-text-muted)]">
            <div className="flex flex-col items-center gap-2">
              <div className="h-8 w-8 animate-spin rounded-full border-2 border-[var(--cs-border)] border-t-slate-600" />
              <span className="text-sm">Loading vehicle data...</span>
            </div>
          </div>
        )}

        {error && (
          <div className="rounded-2xl bg-[--cs-risk-bg] border border-[--cs-risk-soft] p-4 text-sm text-[--cs-risk]">
            {error.message}
          </div>
        )}

        {raw && (
          <>
            {tab === "fleet" && (
              <FleetOverviewTab data={raw.data} meta={raw.meta} onRunCheck={handleRunCheck} />
            )}
            {tab === "history" && (
              <CheckHistoryTab data={raw.data} onLogCheck={() => setShowCheckForm(true)} />
            )}
            {tab === "compliance" && (
              <TransportComplianceTab data={raw.data} />
            )}
          </>
        )}
      </div>

      {showCheckForm && raw && (
        <VehicleCheckForm
          vehicles={raw.data.vehicles}
          onClose={() => { setShowCheckForm(false); setCheckVehicleId(undefined); }}
          onSubmit={(data) => logCheck.mutate(data)}
          isPending={logCheck.isPending}
          preVehicleId={checkVehicleId}
        />
      )}
      <CareEventsPanel
        title="Care Events — Transport Safety"
        category="general"
        days={28}
        defaultCollapsed
      />
      <CaraPanel
        mode="assist"
        pageContext="Vehicle Fleet Management — vehicle register, MOT/service records, insurance, pre-use checks, driver records, transport safety, Reg 40 premises/transport compliance evidence"
        recordType="risk_assessment"
        className="mt-6"
      />
    </PageShell>
  );
}

// Fix for ClipboardList import missing
const ClipboardList = ({ className }: { className?: string }) => (
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}>
    <rect width="8" height="4" x="8" y="2" rx="1" ry="1"/>
    <path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/>
    <path d="M12 11h4"/><path d="M12 16h4"/><path d="M8 11h.01"/><path d="M8 16h.01"/>
  </svg>
);
