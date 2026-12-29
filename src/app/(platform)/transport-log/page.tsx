"use client";

import { api } from "@/hooks/use-api";
import { StaffSelect } from "@/components/staff/staff-select";

// ── useHomeName (inlined from use-home-profile) ─────────────────────────────

interface HomeProfile {
  id: string;
  name: string;
  address: string;
  ofsted_urn: string | null;
}

interface HomeProfileResult {
  provisioned: boolean;
  home: HomeProfile | null;
}

function useHomeProfile() {
  return useQuery({
    queryKey: ["home-profile"],
    // apiFetch returns the route's envelope verbatim — {data: {...}} — so the
    // payload must be unwrapped here. Shipped without this, the hook read
    // undefined and served the fallback in BOTH modes: live looked correct by
    // coincidence (fallback is right there pre-provisioning), and the demo
    // sidebar quietly said "This home" instead of the seeded name.
    queryFn: () =>
      api.get<{ data: HomeProfileResult }>("/home-profile").then((r) => r.data),
    staleTime: 30 * 60_000,
    gcTime: 60 * 60_000,
  });
}

function useHomeName(fallback = "This home"): string {
  const { data } = useHomeProfile();
  return data?.home?.name?.trim() || fallback;
}
import React, { useState, useMemo } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { PageShell } from "@/components/layout/page-shell";
import { ExportButton, type ExportColumn } from "@/components/ui/export-button";
import { PrintButton } from "@/components/ui/print-button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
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
  Car, CheckCircle2, Clock, MapPin, Loader2,
} from "lucide-react";
import { cn, todayStr } from "@/lib/utils";
import { getStaffName, getYPName } from "@/lib/seed-data";
import type {
  TransportLogRecord,
  TransportLogPurpose,
  TransportLogBehaviour,
  TransportLogStatus,
  Vehicle,
} from "@/types/extended";
import {
  TRANSPORT_LOG_PURPOSE_LABEL,
  TRANSPORT_LOG_BEHAVIOUR_LABEL,
  TRANSPORT_LOG_STATUS_LABEL,
} from "@/types/extended";
import { CareEventsPanel } from "@/components/care-events/care-events-panel";
import { CaraPanel } from "@/components/cara/cara-panel";
import { CaraStudioQuickActionButton } from "@/components/cara/studio-quick-action-button";
import type { NewRecord } from "@/types/new-record";
import { ChildTicks, Tick, TickList } from "@/components/forms/questions";
import { toast } from "sonner";

function useTransportLogRecords() {
  return useQuery<TransportLogRecord[]>({
    queryKey: ["transport-log-records"],
    queryFn: async () => {
      const res = await fetch("/api/v1/transport-log-records");
      if (!res.ok) throw new Error("Failed to fetch transport log records");
      const json = await res.json(); return Array.isArray(json) ? json : (json?.data ?? []);
    },
  });
}

function useCreateTransportLogRecord() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: NewRecord<TransportLogRecord>) => api.post("/transport-log-records", data),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["transport-log-records"] }),
  });
}

// ── Local config ────────────────────────────────────────────────────────────

const PURPOSE_META: Record<TransportLogPurpose, { colour: string }> = {
  school_run:         { colour: "bg-blue-100 text-blue-700" },
  appointment:        { colour: "bg-purple-100 text-purple-700" },
  contact_visit:      { colour: "bg-teal-100 text-teal-700" },
  activity:           { colour: "bg-green-100 text-green-700" },
  emergency:          { colour: "bg-red-100 text-red-700" },
  respite_transport:  { colour: "bg-indigo-100 text-indigo-700" },
  court:              { colour: "bg-gray-100 text-gray-700" },
  other:              { colour: "bg-slate-100 text-[var(--cs-text-secondary)]" },
};

const BEHAVIOUR_META: Record<TransportLogBehaviour, { colour: string }> = {
  calm:       { colour: "bg-green-100 text-green-700" },
  unsettled:  { colour: "bg-yellow-100 text-yellow-700" },
  distressed: { colour: "bg-red-100 text-red-700" },
  aggressive: { colour: "bg-red-100 text-red-800" },
  mixed:      { colour: "bg-amber-100 text-amber-700" },
};

const STATUS_META: Record<TransportLogStatus, { colour: string }> = {
  completed:         { colour: "bg-green-100 text-green-700" },
  in_progress:       { colour: "bg-blue-100 text-blue-700" },
  cancelled:         { colour: "bg-gray-100 text-gray-700" },
  incident_reported: { colour: "bg-red-100 text-red-700" },
};

/** Miles driven, or null when the start or the end wasn't written down. */
const milesOf = (e: TransportLogRecord) =>
  e.mileage_start === null || e.mileage_end === null ? null : e.mileage_end - e.mileage_start;
const milesText = (e: TransportLogRecord) => {
  const miles = milesOf(e);
  return miles === null ? "Not recorded" : `${miles.toFixed(1)} mi`;
};

// ── Component ────────────────────────────────────────────────────────────────

export default function TransportLogPage() {
  const homeName = useHomeName();
  const { data: records = [], isLoading } = useTransportLogRecords();
  const createMutation = useCreateTransportLogRecord();
  const { data: homeVehicles = [] } = useQuery({
    queryKey: ["vehicles", "names"],
    queryFn: () => api.get<{ data: { vehicles: Vehicle[] } }>("/vehicles")
      .then((r) => r.data.vehicles.map((v) => `${v.make} ${v.model} - ${v.registration}`)),
  });
  const [search, setSearch] = useState("");
  const [purposeFilter, setPurposeFilter] = useState("all");
  const [vehicleFilter, setVehicleFilter] = useState("all");
  const [driverFilter, setDriverFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [sortBy, setSortBy] = useState("newest");
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [showNew, setShowNew] = useState(false);

  // ── new journey form state ─────────────────────────────────────────────────
  const [nDate, setNDate] = useState(todayStr);
  const [nDriver, setNDriver] = useState("");
  const [nVehicle, setNVehicle] = useState("");
  const [nPurpose, setNPurpose] = useState<TransportLogPurpose | "">("");
  const [nDestination, setNDestination] = useState("");
  const [nPassengers, setNPassengers] = useState<string[]>([]);
  const [nBelted, setNBelted] = useState<string[]>([]);
  const [nLicenceChecked, setNLicenceChecked] = useState(false);
  const [nVehicleChecked, setNVehicleChecked] = useState(false);
  const [nIncident, setNIncident] = useState(false);
  const [nIncidentDetails, setNIncidentDetails] = useState("");
  const [nDepartureTime, setNDepartureTime] = useState("");
  const [nArrivalTime, setNArrivalTime] = useState("");
  const [nMileageStart, setNMileageStart] = useState("");
  const [nMileageEnd, setNMileageEnd] = useState("");
  const [nRoute, setNRoute] = useState("");
  const [nBehaviour, setNBehaviour] = useState<TransportLogBehaviour | "">("");
  const [nBehaviourNotes, setNBehaviourNotes] = useState("");
  const [nNotes, setNNotes] = useState("");

  // ── derived lists ──────────────────────────────────────────────────────────
  const driverIds = useMemo(() => [...new Set(records.map(e => e.driver))], [records]);
  const vehicleNames = useMemo(() => [...new Set(records.map(e => e.vehicle))], [records]);

  // ── filtering & sorting ────────────────────────────────────────────────────
  const filtered = useMemo(() => {
    let list = [...records];
    if (purposeFilter !== "all") list = list.filter(e => e.purpose === purposeFilter);
    if (vehicleFilter !== "all") list = list.filter(e => e.vehicle === vehicleFilter);
    if (driverFilter !== "all") list = list.filter(e => e.driver === driverFilter);
    if (statusFilter !== "all") list = list.filter(e => e.status === statusFilter);
    if (search) {
      const q = search.toLowerCase();
      list = list.filter(e =>
        e.destination.toLowerCase().includes(q) ||
        getStaffName(e.driver).toLowerCase().includes(q) ||
        e.passengers.some(p => getYPName(p.young_person_id).toLowerCase().includes(q)) ||
        e.vehicle.toLowerCase().includes(q) ||
        e.notes.toLowerCase().includes(q)
      );
    }
    list.sort((a, b) => {
      switch (sortBy) {
        case "newest": return b.date.localeCompare(a.date) || b.departure_time.localeCompare(a.departure_time);
        case "oldest": return a.date.localeCompare(b.date) || a.departure_time.localeCompare(b.departure_time);
        case "mileage": return (milesOf(b) ?? 0) - (milesOf(a) ?? 0);
        default: return 0;
      }
    });
    return list;
  }, [records, search, purposeFilter, vehicleFilter, driverFilter, statusFilter, sortBy]);

  // ── summary stats ──────────────────────────────────────────────────────────
  const stats = useMemo(() => {
    const today = todayStr();
    const monthStart = `${today.slice(0, 7)}-01`;
    const thisMonth = records.filter(e => e.date >= monthStart);
    const totalMileage = thisMonth.reduce((sum, e) => sum + (milesOf(e) ?? 0), 0);
    const incidents = thisMonth.filter(e => e.incident_during_journey).length;
    const daysInMonth = Number(today.slice(8));
    const avgPerDay = daysInMonth > 0 ? (thisMonth.length / daysInMonth).toFixed(1) : "0";
    return {
      totalJourneys: thisMonth.length,
      totalMileage: totalMileage.toFixed(1),
      incidents,
      avgPerDay,
    };
  }, [records]);

  // ── vehicle summaries ──────────────────────────────────────────────────────
  const vehicleSummaries = useMemo(() => {
    const map = new Map<string, { journeys: number; mileage: number; fuelCost: number; lastCheck: string }>();
    records.forEach(e => {
      const cur = map.get(e.vehicle) || { journeys: 0, mileage: 0, fuelCost: 0, lastCheck: "—" };
      cur.journeys++;
      cur.mileage += milesOf(e) ?? 0;
      if (e.fuel_cost) cur.fuelCost += e.fuel_cost;
      if (e.vehicle_checked && (cur.lastCheck === "—" || e.date > cur.lastCheck)) cur.lastCheck = e.date;
      map.set(e.vehicle, cur);
    });
    return map;
  }, [records]);

  // ── monthly mileage by vehicle ─────────────────────────────────────────────
  const monthlyMileage = useMemo(() => {
    const map = new Map<string, number>();
    const monthStart = `${todayStr().slice(0, 7)}-01`;
    records.filter(e => e.date >= monthStart).forEach(e => {
      const cur = map.get(e.vehicle) || 0;
      map.set(e.vehicle, cur + (milesOf(e) ?? 0));
    });
    return map;
  }, [records]);

  // ── export columns ────────────────────────────────────────────────────────
  const EXPORT_COLS: ExportColumn<TransportLogRecord>[] = [
    { header: "ID",                accessor: (r: TransportLogRecord) => r.id },
    { header: "Date",              accessor: (r: TransportLogRecord) => r.date },
    { header: "Driver",            accessor: (r: TransportLogRecord) => getStaffName(r.driver) },
    { header: "Vehicle",           accessor: (r: TransportLogRecord) => r.vehicle },
    { header: "Purpose",           accessor: (r: TransportLogRecord) => TRANSPORT_LOG_PURPOSE_LABEL[r.purpose] },
    { header: "Destination",       accessor: (r: TransportLogRecord) => r.destination },
    { header: "Passengers",        accessor: (r: TransportLogRecord) => r.passengers.map(p => getYPName(p.young_person_id)).join(", ") },
    { header: "Departure",         accessor: (r: TransportLogRecord) => r.departure_time },
    { header: "Arrival",           accessor: (r: TransportLogRecord) => r.arrival_time },
    { header: "Return",            accessor: (r: TransportLogRecord) => r.return_time || "N/A" },
    { header: "Mileage (Total)",   accessor: milesText },
    { header: "Behaviour",         accessor: (r: TransportLogRecord) => r.behaviour_during_journey ? TRANSPORT_LOG_BEHAVIOUR_LABEL[r.behaviour_during_journey] : "Not recorded" },
    { header: "Incident",          accessor: (r: TransportLogRecord) => r.incident_during_journey ? "Yes" : "No" },
    { header: "Status",            accessor: (r: TransportLogRecord) => TRANSPORT_LOG_STATUS_LABEL[r.status] },
  ];

  // ── create handler ─────────────────────────────────────────────────────────
  const handleCreate = () => {
    if (!nDate || !nDriver || !nVehicle.trim() || !nPurpose || !nDestination.trim() || !nDepartureTime) return;
    if (nIncident && !nIncidentDetails.trim()) { toast.error("Please say what happened on the journey."); return; }
    createMutation.mutate({
      date: nDate,
      driver: nDriver,
      driver_licence_checked: nLicenceChecked,
      vehicle: nVehicle.trim(),
      vehicle_checked: nVehicleChecked,
      passengers: nPassengers.map((id) => ({ young_person_id: id, seatbelt_worn: nBelted.includes(id), booster_seat: false })),
      purpose: nPurpose,
      destination: nDestination.trim(),
      departure_time: nDepartureTime,
      arrival_time: nArrivalTime,
      mileage_start: nMileageStart ? parseFloat(nMileageStart) : null,
      mileage_end: nMileageEnd ? parseFloat(nMileageEnd) : null,
      route_taken: nRoute,
      incident_during_journey: nIncident,
      incident_details: nIncident ? nIncidentDetails.trim() : null,
      behaviour_during_journey: nBehaviour,
      behaviour_notes: nBehaviourNotes,
      notes: nNotes,
      status: nIncident ? "incident_reported" : "completed",
      // This form doesn't ask about these.
      additional_staff: [],
      return_time: null,
      fuel_added: false,
      fuel_amount: null,
      fuel_cost: null,
    }, {
      onSuccess: () => {
        toast.success("Journey saved");
        setShowNew(false);
        setNDate(todayStr()); setNDriver(""); setNVehicle(""); setNPurpose("");
        setNDestination(""); setNPassengers([]); setNBelted([]); setNDepartureTime("");
        setNArrivalTime(""); setNMileageStart(""); setNMileageEnd("");
        setNRoute(""); setNBehaviour(""); setNBehaviourNotes(""); setNNotes("");
        setNLicenceChecked(false); setNVehicleChecked(false); setNIncident(false); setNIncidentDetails("");
      },
    });
  };

  if (isLoading) {
    return (
      <PageShell title="Transport Log" subtitle="Journey records, mileage tracking & safeguarding during transport">
        <div className="flex items-center justify-center py-12">
          <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
        </div>
      </PageShell>
    );
  }

  return (
    <PageShell
      title="Transport Log"
      subtitle="Journey records, mileage tracking & safeguarding during transport"
      caraContext={{ pageTitle: "Transport Log", sourceType: "document" }}
      actions={
        <div className="flex items-center gap-2">
          <PrintButton title="Transport Log" />
          <ExportButton data={filtered} columns={EXPORT_COLS} filename="transport-log" />
          <Button size="sm" onClick={() => setShowNew(true)}>
            <Plus className="h-4 w-4 mr-1" /> New Journey
          </Button>
          <CaraStudioQuickActionButton context={{ record_type: "daily_log" }} />
        </div>
      }
    >
      <div id="print-area" className="space-y-6">

        {/* ── Summary Strip ─────────────────────────────────────────────────── */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          {[
            { label: "Journeys This Month", value: stats.totalJourneys, icon: <Car className="h-4 w-4" />,            color: "text-blue-600" },
            { label: "Total Mileage",       value: `${stats.totalMileage} mi`, icon: <MapPin className="h-4 w-4" />,   color: "text-purple-600" },
            { label: "Incidents Reported",  value: stats.incidents, icon: <Filter className="h-4 w-4" />,              color: stats.incidents > 0 ? "text-red-600" : "text-green-600" },
            { label: "Avg Journeys/Day",    value: stats.avgPerDay, icon: <Clock className="h-4 w-4" />,               color: "text-amber-600" },
          ].map(s => (
            <Card key={s.label}>
              <CardContent className="p-3 flex items-center gap-3">
                <div className={cn("p-2 rounded-lg bg-muted", s.color)}>{s.icon}</div>
                <div>
                  <p className="text-xs text-muted-foreground">{s.label}</p>
                  <p className="text-lg font-bold">{s.value}</p>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>

        {/* ── Vehicle Summary Cards ─────────────────────────────────────────── */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {[...vehicleSummaries.entries()].map(([vehicle, data]) => (
            <Card key={vehicle}>
              <CardHeader className="pb-2 pt-3 px-4">
                <CardTitle className="text-sm font-medium flex items-center gap-2">
                  <Car className="h-4 w-4 text-muted-foreground" />
                  {vehicle}
                </CardTitle>
              </CardHeader>
              <CardContent className="px-4 pb-3">
                <div className="grid grid-cols-2 md:grid-cols-4 gap-2 text-xs">
                  <div><p className="text-muted-foreground">Journeys</p><p className="font-semibold">{data.journeys}</p></div>
                  <div><p className="text-muted-foreground">Total Mileage</p><p className="font-semibold">{data.mileage.toFixed(1)} mi</p></div>
                  <div><p className="text-muted-foreground">Fuel Costs</p><p className="font-semibold">{data.fuelCost > 0 ? `£${data.fuelCost.toFixed(2)}` : "—"}</p></div>
                  <div><p className="text-muted-foreground">Last Pre-Journey Check</p><p className="font-semibold">{data.lastCheck}</p></div>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>

        {/* ── Filter Bar ────────────────────────────────────────────────────── */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 min-w-[200px] max-w-xs">
            <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input placeholder="Search journeys..." value={search} onChange={e => setSearch(e.target.value)} className="pl-9 h-9" />
          </div>
          <Select value={purposeFilter} onValueChange={setPurposeFilter}>
            <SelectTrigger className="w-[150px] h-9"><SelectValue placeholder="Purpose" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Purposes</SelectItem>
              {(Object.entries(TRANSPORT_LOG_PURPOSE_LABEL) as [TransportLogPurpose, string][]).map(([k, v]) => (
                <SelectItem key={k} value={k}>{v}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={vehicleFilter} onValueChange={setVehicleFilter}>
            <SelectTrigger className="w-[180px] h-9"><SelectValue placeholder="Vehicle" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Vehicles</SelectItem>
              {vehicleNames.map(v => <SelectItem key={v} value={v}>{v}</SelectItem>)}
            </SelectContent>
          </Select>
          <Select value={driverFilter} onValueChange={setDriverFilter}>
            <SelectTrigger className="w-[150px] h-9"><SelectValue placeholder="Driver" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Drivers</SelectItem>
              {driverIds.map(id => <SelectItem key={id} value={id}>{getStaffName(id)}</SelectItem>)}
            </SelectContent>
          </Select>
          <Select value={statusFilter} onValueChange={setStatusFilter}>
            <SelectTrigger className="w-[160px] h-9"><SelectValue placeholder="Status" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Statuses</SelectItem>
              {(Object.entries(TRANSPORT_LOG_STATUS_LABEL) as [TransportLogStatus, string][]).map(([k, v]) => (
                <SelectItem key={k} value={k}>{v}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <div className="flex items-center gap-1">
            <ArrowUpDown className="h-4 w-4 text-muted-foreground" />
            <Select value={sortBy} onValueChange={setSortBy}>
              <SelectTrigger className="w-[140px] h-9"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="newest">Newest First</SelectItem>
                <SelectItem value="oldest">Oldest First</SelectItem>
                <SelectItem value="mileage">Most Mileage</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>

        <p className="text-xs text-muted-foreground">
          {filtered.length} journey{filtered.length !== 1 ? "s" : ""}
          {(search || purposeFilter !== "all" || vehicleFilter !== "all" || driverFilter !== "all" || statusFilter !== "all") && " (filtered)"}
        </p>

        {/* ── Journey Cards ─────────────────────────────────────────────────── */}
        <div className="space-y-3">
          {filtered.length === 0 && (
            <div className="text-center py-12 text-muted-foreground">
              <Car className="h-10 w-10 mx-auto mb-2 opacity-40" />
              <p className="font-medium">No journeys found</p>
            </div>
          )}

          {filtered.map(entry => {
            const isOpen = expandedId === entry.id;
            const pm = PURPOSE_META[entry.purpose];
            const sm = STATUS_META[entry.status];
            const isIncident = entry.incident_during_journey;
            const borderColour = isIncident ? "border-l-red-500" : entry.status === "in_progress" ? "border-l-blue-400" : "border-l-green-400";

            return (
              <div key={entry.id} className={cn("rounded-lg border bg-card overflow-hidden border-l-4", borderColour)}>
                <button
                  onClick={() => setExpandedId(isOpen ? null : entry.id)}
                  className="w-full flex items-center gap-3 p-3 text-left hover:bg-muted/50 transition-colors"
                >
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap mb-1">
                      <Badge className={cn("text-xs", pm.colour)}>{TRANSPORT_LOG_PURPOSE_LABEL[entry.purpose]}</Badge>
                      <Badge className={cn("text-xs", sm.colour)}>{TRANSPORT_LOG_STATUS_LABEL[entry.status]}</Badge>
                      {isIncident && <Badge variant="destructive" className="text-xs">Incident</Badge>}
                    </div>
                    <p className="font-medium text-sm">{entry.destination}</p>
                    <div className="flex items-center gap-3 text-xs text-muted-foreground mt-1 flex-wrap">
                      <span>{entry.date}</span>
                      <span>{entry.departure_time}{entry.arrival_time && ` — ${entry.arrival_time}`}</span>
                      <span className="flex items-center gap-1"><Car className="h-3 w-3" />{entry.vehicle.split(" - ").pop()}</span>
                      <span>Driver: {getStaffName(entry.driver)}</span>
                      {milesOf(entry) !== null && <span>{milesText(entry)}</span>}
                    </div>
                  </div>
                  {isOpen ? <ChevronUp className="h-4 w-4 shrink-0 text-muted-foreground" /> : <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground" />}
                </button>

                {isOpen && (
                  <div className="border-t px-4 py-3 space-y-4 bg-muted/30 text-sm">
                    <div>
                      <p className="text-xs font-semibold text-muted-foreground uppercase mb-1">Passengers</p>
                      <div className="flex flex-wrap gap-2">
                        {entry.passengers.length === 0 && <span className="text-xs text-muted-foreground">No children recorded</span>}
                        {entry.passengers.map((p, i) => (
                          <div key={i} className="flex items-center gap-1.5 text-xs border rounded px-2 py-1 bg-background">
                            <span className="font-medium">{getYPName(p.young_person_id)}</span>
                            {p.seatbelt_worn && <Badge variant="outline" className="text-[10px] bg-green-50 text-green-700 px-1">Seatbelt</Badge>}
                            {p.booster_seat && <Badge variant="outline" className="text-[10px] bg-blue-50 text-blue-700 px-1">Booster</Badge>}
                          </div>
                        ))}
                      </div>
                      {entry.additional_staff.length > 0 && (
                        <p className="text-xs text-muted-foreground mt-1">
                          Additional staff: {entry.additional_staff.map(id => getStaffName(id)).join(", ")}
                        </p>
                      )}
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      <div>
                        <p className="text-xs font-semibold text-muted-foreground uppercase mb-1">Route Taken</p>
                        <p className="text-xs">{entry.route_taken || "Not recorded"}</p>
                      </div>
                      <div>
                        <p className="text-xs font-semibold text-muted-foreground uppercase mb-1">Mileage</p>
                        <div className="flex items-center gap-3 text-xs">
                          <span>Start: {entry.mileage_start?.toLocaleString() ?? "Not recorded"}</span>
                          <span className="text-muted-foreground">→</span>
                          <span>End: {entry.mileage_end?.toLocaleString() ?? "Not recorded"}</span>
                          {milesOf(entry) !== null && <Badge variant="outline" className="text-xs font-semibold">{milesText(entry)}</Badge>}
                        </div>
                      </div>
                    </div>

                    <div className="grid grid-cols-3 gap-3">
                      <div><p className="text-xs font-semibold text-muted-foreground uppercase mb-1">Departure</p><p className="text-xs">{entry.departure_time}</p></div>
                      <div><p className="text-xs font-semibold text-muted-foreground uppercase mb-1">Arrival</p><p className="text-xs">{entry.arrival_time || "Not recorded"}</p></div>
                      <div><p className="text-xs font-semibold text-muted-foreground uppercase mb-1">Return</p><p className="text-xs">{entry.return_time || "Not recorded"}</p></div>
                    </div>

                    <div>
                      <p className="text-xs font-semibold text-muted-foreground uppercase mb-1">Behaviour During Journey</p>
                      <div className="flex items-center gap-2 mb-1">
                        {entry.behaviour_during_journey
                          ? <Badge className={cn("text-xs", BEHAVIOUR_META[entry.behaviour_during_journey].colour)}>{TRANSPORT_LOG_BEHAVIOUR_LABEL[entry.behaviour_during_journey]}</Badge>
                          : <span className="text-xs text-muted-foreground">Not recorded</span>}
                      </div>
                      {entry.behaviour_notes && <p className="text-xs">{entry.behaviour_notes}</p>}
                    </div>

                    {isIncident && (
                      <div className="bg-red-50 border border-red-200 rounded-lg p-3">
                        <p className="text-xs font-semibold text-red-800 uppercase mb-1">Incident During Journey</p>
                        <p className="text-xs text-red-900">{entry.incident_details}</p>
                      </div>
                    )}

                    {entry.fuel_added && (
                      <div className="bg-blue-50 border border-blue-200 rounded-lg p-3">
                        <p className="text-xs font-semibold text-blue-800 uppercase mb-1">Fuel Added</p>
                        <div className="flex items-center gap-4 text-xs text-blue-900">
                          {entry.fuel_amount && <span>{entry.fuel_amount}L</span>}
                          {entry.fuel_cost && <span>£{entry.fuel_cost.toFixed(2)}</span>}
                        </div>
                      </div>
                    )}

                    <div className="grid grid-cols-2 gap-2">
                      <div className="flex items-center gap-1.5 text-xs">
                        {entry.driver_licence_checked
                          ? <CheckCircle2 className="h-3.5 w-3.5 text-green-600" />
                          : <Filter className="h-3.5 w-3.5 text-red-600" />}
                        <span>Driver licence checked</span>
                      </div>
                      <div className="flex items-center gap-1.5 text-xs">
                        {entry.vehicle_checked
                          ? <CheckCircle2 className="h-3.5 w-3.5 text-green-600" />
                          : <Filter className="h-3.5 w-3.5 text-red-600" />}
                        <span>Pre-journey vehicle check</span>
                      </div>
                    </div>

                    {entry.notes && (
                      <div>
                        <p className="text-xs font-semibold text-muted-foreground uppercase mb-1">Notes</p>
                        <p className="text-xs">{entry.notes}</p>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* ── Monthly Mileage Summary ───────────────────────────────────────── */}
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium">Monthly Mileage Summary</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b">
                    <th className="text-left py-2 pr-4 font-medium text-muted-foreground">Vehicle</th>
                    <th className="text-right py-2 px-4 font-medium text-muted-foreground">Journeys</th>
                    <th className="text-right py-2 px-4 font-medium text-muted-foreground">Mileage</th>
                    <th className="text-right py-2 pl-4 font-medium text-muted-foreground">Fuel Costs</th>
                  </tr>
                </thead>
                <tbody>
                  {[...vehicleSummaries.entries()].map(([vehicle, data]) => (
                    <tr key={vehicle} className="border-b last:border-0">
                      <td className="py-2 pr-4 font-medium">{vehicle}</td>
                      <td className="py-2 px-4 text-right">{data.journeys}</td>
                      <td className="py-2 px-4 text-right">{(monthlyMileage.get(vehicle) || 0).toFixed(1)} mi</td>
                      <td className="py-2 pl-4 text-right">{data.fuelCost > 0 ? `£${data.fuelCost.toFixed(2)}` : "—"}</td>
                    </tr>
                  ))}
                  <tr className="font-semibold">
                    <td className="py-2 pr-4">Total</td>
                    <td className="py-2 px-4 text-right">{records.length}</td>
                    <td className="py-2 px-4 text-right">{stats.totalMileage} mi</td>
                    <td className="py-2 pl-4 text-right">
                      £{[...vehicleSummaries.values()].reduce((s, v) => s + v.fuelCost, 0).toFixed(2)}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>

        {/* ── Regulatory Note ───────────────────────────────────────────────── */}
        <div className="rounded-lg border border-dashed p-4">
          <div className="flex items-start gap-3">
            <Car className="h-5 w-5 text-muted-foreground shrink-0 mt-0.5" />
            <div className="text-xs text-muted-foreground space-y-1">
              <p className="font-semibold">Regulatory Context</p>
              <p>
                <strong>Regulation 12 (Protection of Children)</strong> requires that all transport of
                looked-after children is conducted safely with appropriate checks. Driver licence validity must
                be confirmed before every journey. Vehicles must have valid MOT, insurance, and tax. Pre-journey
                checks should be completed and documented. Business insurance must cover the transport of children
                in care. Any incidents during transport must be recorded, reported to the placing authority, and
                reviewed by the Registered Manager within 24 hours.
              </p>
            </div>
          </div>
        </div>
      </div>

      {/* ══ New Journey Dialog ══════════════════════════════════════════════ */}
      <Dialog open={showNew} onOpenChange={setShowNew}>
        <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Record New Journey</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label htmlFor="21f0-date" className="text-sm font-medium mb-1 block">Date *</Label>
                <Input id="21f0-date" type="date" value={nDate} onChange={e => setNDate(e.target.value)} />
              </div>
              <div>
                <Label htmlFor="21f0-driver" className="text-sm font-medium mb-1 block">Driver *</Label>
                <StaffSelect value={nDriver} onChange={setNDriver} />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label htmlFor="21f0-vehicle" className="text-sm font-medium mb-1 block">Vehicle *</Label>
                <Input id="21f0-vehicle" list="21f0-vehicles" placeholder="Choose, or type the registration" value={nVehicle} onChange={e => setNVehicle(e.target.value)} />
                <datalist id="21f0-vehicles">{homeVehicles.map(v => <option key={v} value={v} />)}</datalist>
              </div>
              <div>
                <Label htmlFor="21f0-purpose" className="text-sm font-medium mb-1 block">Purpose *</Label>
                <Select value={nPurpose} onValueChange={v => setNPurpose(v as TransportLogPurpose)}>
                  <SelectTrigger id="21f0-purpose"><SelectValue placeholder="Select purpose" /></SelectTrigger>
                  <SelectContent>
                    {(Object.entries(TRANSPORT_LOG_PURPOSE_LABEL) as [TransportLogPurpose, string][]).map(([k, v]) => (
                      <SelectItem key={k} value={k}>{v}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div>
              <Label htmlFor="21f0-destination" className="text-sm font-medium mb-1 block">Destination *</Label>
              <Input id="21f0-destination" placeholder="e.g. Broadfield Academy" value={nDestination} onChange={e => setNDestination(e.target.value)} />
            </div>
            <div className="space-y-2">
              <Tick checked={nLicenceChecked} onChange={setNLicenceChecked}>Driver&apos;s licence checked</Tick>
              <Tick checked={nVehicleChecked} onChange={setNVehicleChecked}>Vehicle checked before setting off</Tick>
            </div>
            <ChildTicks label="Children travelling" ticked={nPassengers} onChange={setNPassengers} />
            {nPassengers.length > 0 && (
              <TickList label="Wearing a seat belt" options={nPassengers.map((id) => ({ id, name: getYPName(id) }))} ticked={nBelted} onChange={setNBelted} />
            )}
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label htmlFor="21f0-departure-time" className="text-sm font-medium mb-1 block">Departure Time *</Label>
                <Input id="21f0-departure-time" type="time" value={nDepartureTime} onChange={e => setNDepartureTime(e.target.value)} />
              </div>
              <div>
                <Label htmlFor="21f0-arrival-time" className="text-sm font-medium mb-1 block">Arrival Time</Label>
                <Input id="21f0-arrival-time" type="time" value={nArrivalTime} onChange={e => setNArrivalTime(e.target.value)} />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label htmlFor="21f0-mileage-start" className="text-sm font-medium mb-1 block">Mileage Start</Label>
                <Input id="21f0-mileage-start" type="number" placeholder="e.g. 45230" value={nMileageStart} onChange={e => setNMileageStart(e.target.value)} />
              </div>
              <div>
                <Label htmlFor="21f0-mileage-end" className="text-sm font-medium mb-1 block">Mileage End</Label>
                <Input id="21f0-mileage-end" type="number" placeholder="e.g. 45238" value={nMileageEnd} onChange={e => setNMileageEnd(e.target.value)} />
              </div>
            </div>
            <div>
              <Label htmlFor="21f0-route-taken" className="text-sm font-medium mb-1 block">Route Taken</Label>
              <Input id="21f0-route-taken" placeholder={`e.g. ${homeName} > A52 > School`} value={nRoute} onChange={e => setNRoute(e.target.value)} />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label htmlFor="21f0-behaviour" className="text-sm font-medium mb-1 block">Behaviour</Label>
                <Select value={nBehaviour} onValueChange={v => setNBehaviour(v as TransportLogBehaviour)}>
                  <SelectTrigger id="21f0-behaviour"><SelectValue placeholder="Select" /></SelectTrigger>
                  <SelectContent>
                    {(Object.entries(TRANSPORT_LOG_BEHAVIOUR_LABEL) as [TransportLogBehaviour, string][]).map(([k, v]) => (
                      <SelectItem key={k} value={k}>{v}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div>
              <Label htmlFor="21f0-behaviour-notes" className="text-sm font-medium mb-1 block">Behaviour Notes</Label>
              <Textarea id="21f0-behaviour-notes" placeholder="How was the young person during the journey?" value={nBehaviourNotes} onChange={e => setNBehaviourNotes(e.target.value)} rows={2} />
            </div>
            <Tick checked={nIncident} onChange={setNIncident}>Something happened on the journey</Tick>
            {nIncident && (
              <div>
                <Label htmlFor="21f0-incident" className="text-sm font-medium mb-1 block">What happened? *</Label>
                <Textarea id="21f0-incident" value={nIncidentDetails} onChange={e => setNIncidentDetails(e.target.value)} rows={2} />
                <p className="mt-1 text-xs text-[--cs-risk]">Saving this doesn&apos;t alert anyone. Record it on the Incidents page as well, so your manager is told.</p>
              </div>
            )}
            <div>
              <Label htmlFor="21f0-notes" className="text-sm font-medium mb-1 block">Notes</Label>
              <Textarea id="21f0-notes" placeholder="Any additional notes..." value={nNotes} onChange={e => setNNotes(e.target.value)} rows={2} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowNew(false)}>Cancel</Button>
            <Button onClick={handleCreate} disabled={!nDate || !nDriver || !nVehicle.trim() || !nPurpose || !nDestination.trim() || !nDepartureTime || createMutation.isPending}>
              {createMutation.isPending ? "Saving…" : "Save Journey"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <CareEventsPanel
        title="Care Events — Transport & Activities"
        category={["activity", "general"]}
        days={28}
        defaultCollapsed
      />
      <CaraPanel
        mode="assist"
        pageContext="Transport Log — vehicle journeys, driver records, destinations, journey purposes, mileage, transport risk assessment compliance, safeguarding during transport"
        recordType="daily_log"
        className="mt-6"
      />
    </PageShell>
  );
}
