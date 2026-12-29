"use client";

import { useState, useMemo } from "react";
import { currentUserId } from "@/lib/auth/current-user";
import { PageShell } from "@/components/layout/page-shell";
import { CaraStudioQuickActionButton } from "@/components/cara/studio-quick-action-button";
import { PrintButton } from "@/components/ui/print-button";
import { ExportButton, type ExportColumn } from "@/components/ui/export-button";
import { Card, CardContent } from "@/components/ui/card";
import { FlatList, FlatListRow, FlatListRowDetail, type RowSeverity } from "@/components/ui/list-row";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Plus,
  Search,
  ChevronDown,
  ChevronUp,
  AlertTriangle,
  CheckCircle2,
  Clock,
  ClipboardCheck,
  Calendar,
  Loader2,
} from "lucide-react";
import { cn, todayStr } from "@/lib/utils";
import { getStaffName, getYPName, STAFF } from "@/lib/seed-data";
import { toast } from "sonner";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import type { MedicationStockCheck, StockCheckType, StockCheckStatus, StockCheckItem } from "@/types/extended";
import { STOCK_CHECK_TYPE_LABEL, STOCK_CHECK_STATUS_LABEL } from "@/types/extended";
import { CareEventsPanel } from "@/components/care-events/care-events-panel";

import { api } from "@/hooks/use-api";
import type { NewRecord } from "@/types/new-record";
const MEDICATION_STOCK_CHECKS_KEY = "medication-stock-checks";
const MEDICATION_STOCK_CHECKS_API = "/api/v1/medication-stock-checks";

function useMedicationStockChecks() {
  return useQuery<{ data: MedicationStockCheck[] }>({
    queryKey: [MEDICATION_STOCK_CHECKS_KEY],
    queryFn: () => api.get<{ data: MedicationStockCheck[] }>(MEDICATION_STOCK_CHECKS_API),
  });
}

function useCreateMedicationStockCheck() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: NewRecord<MedicationStockCheck>) =>
      api.post(MEDICATION_STOCK_CHECKS_API, data),
    onSuccess: () => qc.invalidateQueries({ queryKey: [MEDICATION_STOCK_CHECKS_KEY] }),
  });
}

const CHECK_TYPE_CLR: Record<StockCheckType, string> = {
  weekly: "bg-blue-100 text-blue-800",
  monthly_audit: "bg-purple-100 text-purple-800",
};

const STATUS_ROW: Record<StockCheckStatus, RowSeverity> = {
  balanced: "success",
  discrepancy: "risk",
  action_required: "warning",
};
const STATUS_TEXT: Record<StockCheckStatus, string> = {
  balanced: "text-[--cs-success]",
  discrepancy: "text-[--cs-risk]",
  action_required: "text-[--cs-warning]",
};

const d = (n: number) => { const dt = new Date(); dt.setDate(dt.getDate() + n); return dt.toISOString().slice(0, 10); };

const BLANK_FORM = { check_type: "weekly" as StockCheckType, status: "" as StockCheckStatus | "", witnessed_by: "", notes: "" };

export default function MedicationStockCheckPage() {
  const { data: res, isLoading } = useMedicationStockChecks();
  const data: MedicationStockCheck[] = useMemo(() => res?.data ?? [], [res]);

  const [search, setSearch] = useState("");
  const [filterType, setFilterType] = useState("all");
  const [filterStatus, setFilterStatus] = useState("all");
  const [sortBy, setSortBy] = useState("date-desc");
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [showNew, setShowNew] = useState(false);
  const createCheck = useCreateMedicationStockCheck();
  const [scForm, setScForm] = useState(BLANK_FORM);
  const setSC = (k: string, v: unknown) => setScForm((p) => ({ ...p, [k]: v }));

  const handleSaveCheck = async (e: React.FormEvent) => {
    e.preventDefault();
    const notes = scForm.notes.trim();
    if (!scForm.status) {
      toast.error("Please say what the check found.");
      return;
    }
    if (scForm.status !== "balanced" && !notes) {
      toast.error("Please describe the problem in the notes.");
      return;
    }
    await createCheck.mutateAsync({
      date: todayStr(),
      check_type: scForm.check_type,
      checked_by: currentUserId(),
      witnessed_by: scForm.witnessed_by,
      status: scForm.status,
      items: [],
      notes,
    });
    toast.success("Stock check logged.");
    setScForm(BLANK_FORM);
    setShowNew(false);
  };

  const toggle = (id: string) => setExpanded((p) => ({ ...p, [id]: !p[id] }));

  const filtered = useMemo(() => {
    let rows = data.filter((r) => {
      if (filterType !== "all" && r.check_type !== filterType) return false;
      if (filterStatus !== "all" && r.status !== filterStatus) return false;
      if (search) {
        const q = search.toLowerCase();
        return (
          r.notes.toLowerCase().includes(q) ||
          r.items.some((i: StockCheckItem) =>
            i.medication.toLowerCase().includes(q) ||
            getYPName(i.yp).toLowerCase().includes(q)
          ) ||
          getStaffName(r.checked_by).toLowerCase().includes(q)
        );
      }
      return true;
    });
    rows = [...rows].sort((a, b) => {
      switch (sortBy) {
        case "date-desc": return b.date.localeCompare(a.date);
        case "date-asc": return a.date.localeCompare(b.date);
        case "status": {
          const order = ["discrepancy", "action_required", "balanced"];
          return order.indexOf(a.status) - order.indexOf(b.status);
        }
        default: return 0;
      }
    });
    return rows;
  }, [data, search, filterType, filterStatus, sortBy]);

  const today = d(0);
  const thisMonthPrefix = today.slice(0, 7);

  const lastCheckDate = data.length > 0
    ? [...data].sort((a, b) => b.date.localeCompare(a.date))[0].date
    : "—";

  const checksThisMonth = data.filter((r) => r.date.startsWith(thisMonthPrefix)).length;

  const discrepanciesThisMonth = data.filter(
    (r) => r.date.startsWith(thisMonthPrefix) && r.status === "discrepancy"
  ).length;

  const expiryThreshold = d(14);
  const expiringItems = data.flatMap((r) =>
    r.items.filter((i: StockCheckItem) => i.expiry_date <= expiryThreshold && i.expiry_date >= today)
  );
  const uniqueExpiring = expiringItems.filter(
    (item: StockCheckItem, idx: number, arr: StockCheckItem[]) =>
      arr.findIndex((x: StockCheckItem) => x.yp === item.yp && x.medication === item.medication) === idx
  );

  const exportCols: ExportColumn<MedicationStockCheck>[] = [
    { header: "Date", accessor: (r) => r.date },
    { header: "Type", accessor: (r) => STOCK_CHECK_TYPE_LABEL[r.check_type] },
    { header: "Status", accessor: (r) => STOCK_CHECK_STATUS_LABEL[r.status] },
    { header: "Checked By", accessor: (r) => getStaffName(r.checked_by) },
    { header: "Witnessed By", accessor: (r) => getStaffName(r.witnessed_by) },
    { header: "Items Checked", accessor: (r) => String(r.items.length) },
    { header: "Discrepancies", accessor: (r) => String(r.items.filter((i: StockCheckItem) => i.discrepancy).length) },
    { header: "Notes", accessor: (r) => r.notes },
  ];

  if (isLoading) return <PageShell title="Medication Stock Check" subtitle="Loading…"><div className="flex items-center justify-center py-12"><Loader2 className="h-8 w-8 animate-spin text-muted-foreground" /></div></PageShell>;

  return (
    <PageShell
      title="Medication Stock Check"
      subtitle="Physical stock counts, reconciliation & expiry monitoring"
      caraContext={{ pageTitle: "Medication Stock Check", sourceType: "medication" }}
      actions={
        <div className="flex items-center gap-2">
          <PrintButton title="Medication Stock Check Records" />
          <ExportButton data={filtered} columns={exportCols} filename="medication-stock-check" />
          <Button size="sm" onClick={() => setShowNew(true)}><Plus className="h-4 w-4 mr-1" /> New Stock Check</Button>
          <CaraStudioQuickActionButton context={{ record_type: "medication" }} />
        </div>
      }
    >
      <div id="print-area">
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-6">
          {[
            { label: "Last Check", value: lastCheckDate, icon: Calendar, clr: "text-[--cs-info]" },
            { label: "Checks This Month", value: checksThisMonth, icon: ClipboardCheck, clr: "text-[--cs-success]" },
            { label: "Discrepancies This Month", value: discrepanciesThisMonth, icon: AlertTriangle, clr: "text-[--cs-risk]" },
            { label: "Expiry Warnings", value: uniqueExpiring.length, icon: Clock, clr: "text-[--cs-warning]" },
          ].map((s) => (
            <Card key={s.label}>
              <CardContent className="pt-4 pb-3 text-center">
                <s.icon className={cn("h-5 w-5 mx-auto mb-1", s.clr)} />
                <p className="text-2xl font-bold">{s.value}</p>
                <p className="text-xs text-muted-foreground">{s.label}</p>
              </CardContent>
            </Card>
          ))}
        </div>

        {uniqueExpiring.length > 0 && (
          <div className="bg-[--cs-warning-bg] border border-[--cs-warning-soft] rounded-lg p-3 mb-6 flex items-start gap-2">
            <AlertTriangle className="h-5 w-5 text-[--cs-warning] shrink-0 mt-0.5" />
            <div className="text-sm">
              <p className="font-semibold text-[--cs-warning]">
                {uniqueExpiring.length} medication(s) expiring within 14 days
              </p>
              <ul className="mt-1 space-y-0.5">
                {uniqueExpiring.map((item: StockCheckItem, idx: number) => (
                  <li key={idx} className="text-[--cs-warning]">
                    {getYPName(item.yp)} — {item.medication} (expires {item.expiry_date})
                  </li>
                ))}
              </ul>
              <p className="text-[--cs-warning] mt-1">
                Review whether repeat prescriptions are needed or stock should be returned to pharmacy before expiry.
              </p>
            </div>
          </div>
        )}

        {discrepanciesThisMonth > 0 && (
          <div className="bg-[--cs-risk-bg] border border-[--cs-risk-soft] rounded-lg p-3 mb-6 flex items-start gap-2">
            <AlertTriangle className="h-5 w-5 text-[--cs-risk] shrink-0 mt-0.5" />
            <div className="text-sm">
              <p className="font-semibold text-[--cs-risk]">
                {discrepanciesThisMonth} stock discrepancy(ies) recorded this month
              </p>
              <p className="text-[--cs-risk]">
                All discrepancies must be investigated, documented, and reported to the Registered Manager.
              </p>
            </div>
          </div>
        )}

        <div className="flex flex-wrap gap-3 mb-6">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
            <input
              placeholder="Search medication, staff, notes..."
              className="w-full rounded-md border border-input bg-background px-3 py-2 pl-9 text-sm ring-offset-background placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <select
            className="rounded-md border border-input bg-background px-3 py-2 text-sm"
            value={filterType}
            onChange={(e) => setFilterType(e.target.value)}
          >
            <option value="all">All Types</option>
            <option value="weekly">Weekly</option>
            <option value="monthly_audit">Monthly Audit</option>
          </select>
          <select
            className="rounded-md border border-input bg-background px-3 py-2 text-sm"
            value={filterStatus}
            onChange={(e) => setFilterStatus(e.target.value)}
          >
            <option value="all">All Statuses</option>
            <option value="balanced">Balanced</option>
            <option value="discrepancy">Discrepancy</option>
            <option value="action_required">Action Required</option>
          </select>
          <select
            className="rounded-md border border-input bg-background px-3 py-2 text-sm"
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value)}
          >
            <option value="date-desc">Newest First</option>
            <option value="date-asc">Oldest First</option>
            <option value="status">By Status</option>
          </select>
        </div>

        <FlatList>
          {filtered.map((r) => {
            const open = expanded[r.id];
            const discrepancyCount = r.items.filter((i: StockCheckItem) => i.discrepancy).length;
            const itemExpiryWarnings = r.items.filter(
              (i: StockCheckItem) => i.expiry_date <= expiryThreshold && i.expiry_date >= today
            );

            return (
              <div key={r.id}>
                <FlatListRow severity={STATUS_ROW[r.status]} onClick={() => toggle(r.id)} aria-expanded={!!open}>
                  <div className="flex items-start justify-between flex-1 min-w-0">
                    <div className="space-y-1 min-w-0">
                      <p className="text-base font-semibold text-[var(--cs-navy)] flex items-center gap-2 flex-wrap">
                        {r.date}
                        <Badge variant="outline" className={CHECK_TYPE_CLR[r.check_type]}>
                          {STOCK_CHECK_TYPE_LABEL[r.check_type]}
                        </Badge>
                        <span className={cn("text-[11px] font-semibold uppercase tracking-wide", STATUS_TEXT[r.status])}>
                          {STOCK_CHECK_STATUS_LABEL[r.status]}
                        </span>
                      </p>
                      <p className="text-sm text-muted-foreground">
                        Checked by {getStaffName(r.checked_by)} · {r.witnessed_by ? `Witnessed by ${getStaffName(r.witnessed_by)}` : "No witness recorded"} · {r.items.length > 0 ? `${r.items.length} items` : "no medicines listed"}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {discrepancyCount > 0 && (
                        <span className="text-[11px] font-semibold uppercase tracking-wide text-[--cs-risk]">{discrepancyCount} discrepancy</span>
                      )}
                      {itemExpiryWarnings.length > 0 && (
                        <span className="text-[11px] font-semibold uppercase tracking-wide text-[--cs-warning]">
                          {itemExpiryWarnings.length} expiry warning
                        </span>
                      )}
                      {open ? (
                        <ChevronUp className="h-4 w-4 text-muted-foreground" />
                      ) : (
                        <ChevronDown className="h-4 w-4 text-muted-foreground" />
                      )}
                    </div>
                  </div>
                </FlatListRow>

                {open && (
                  <FlatListRowDetail className="text-sm">
                    {r.items.length > 0 && (
                      <div className="overflow-x-auto">
                        <table className="w-full text-sm">
                          <thead>
                            <tr className="border-b text-left text-xs text-muted-foreground">
                              <th className="py-2 pr-3">Young Person</th>
                              <th className="py-2 pr-3">Medication</th>
                              <th className="py-2 pr-3 text-center">Expected</th>
                              <th className="py-2 pr-3 text-center">Actual</th>
                              <th className="py-2 pr-3 text-center">Unit</th>
                              <th className="py-2 pr-3 text-center">Expiry</th>
                              <th className="py-2 text-center">Status</th>
                            </tr>
                          </thead>
                          <tbody>
                            {r.items.map((item: StockCheckItem, idx: number) => {
                              const expiringSoon = item.expiry_date <= expiryThreshold && item.expiry_date >= today;
                              return (
                                <tr
                                  key={idx}
                                  className={cn(
                                    "border-b last:border-0",
                                    item.discrepancy && "bg-[--cs-risk-bg]",
                                    expiringSoon && !item.discrepancy && "bg-[--cs-warning-bg]"
                                  )}
                                >
                                  <td className="py-2 pr-3">{getYPName(item.yp)}</td>
                                  <td className="py-2 pr-3 font-medium">{item.medication}</td>
                                  <td className="py-2 pr-3 text-center">{item.expected_count}</td>
                                  <td className={cn(
                                    "py-2 pr-3 text-center font-medium",
                                    item.discrepancy ? "text-[--cs-risk]" : "text-[--cs-success]"
                                  )}>
                                    {item.actual_count}
                                  </td>
                                  <td className="py-2 pr-3 text-center text-muted-foreground">{item.unit}</td>
                                  <td className={cn(
                                    "py-2 pr-3 text-center",
                                    expiringSoon && "text-[--cs-warning] font-medium"
                                  )}>
                                    {item.expiry_date}
                                    {expiringSoon && <span className="ml-1">⚠</span>}
                                  </td>
                                  <td className="py-2 text-center">
                                    {item.discrepancy ? (
                                      <Badge variant="destructive" className="text-xs">Discrepancy</Badge>
                                    ) : (
                                      <Badge variant="outline" className="bg-[--cs-success-bg] text-[--cs-success] text-xs">
                                        <CheckCircle2 className="h-3 w-3 mr-1" /> Match
                                      </Badge>
                                    )}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    )}

                    <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                      <div className="bg-muted/40 rounded p-2 text-center">
                        <p className="font-medium text-xs">Total Items</p>
                        <p className="text-lg font-bold">{r.items.length}</p>
                      </div>
                      <div className={cn("rounded p-2 text-center", discrepancyCount > 0 ? "bg-[--cs-risk-bg]" : "bg-[--cs-success-bg]")}>
                        <p className="font-medium text-xs">Discrepancies</p>
                        <p className="text-lg font-bold">{discrepancyCount}</p>
                      </div>
                      <div className={cn("rounded p-2 text-center", itemExpiryWarnings.length > 0 ? "bg-[--cs-warning-bg]" : "bg-muted/40")}>
                        <p className="font-medium text-xs">Expiry Warnings</p>
                        <p className="text-lg font-bold">{itemExpiryWarnings.length}</p>
                      </div>
                      <div className={cn("rounded p-2 text-center", r.status === "balanced" ? "bg-[--cs-success-bg]" : r.status === "discrepancy" ? "bg-[--cs-risk-bg]" : "bg-[--cs-warning-bg]")}>
                        <p className="font-medium text-xs">Overall</p>
                        <p className="text-sm font-bold">{STOCK_CHECK_STATUS_LABEL[r.status]}</p>
                      </div>
                    </div>

                    {r.notes && (
                      <div>
                        <p className="font-medium mb-1">Notes</p>
                        <p className="text-muted-foreground">{r.notes}</p>
                      </div>
                    )}

                    <div className="flex justify-between items-center pt-2 border-t text-xs text-muted-foreground">
                      <span>Checked by: {getStaffName(r.checked_by)} · {r.witnessed_by ? `Witnessed: ${getStaffName(r.witnessed_by)}` : "No witness recorded"}</span>
                      <span>{r.date}</span>
                    </div>
                  </FlatListRowDetail>
                )}
              </div>
            );
          })}
        </FlatList>

        <div className="mt-6 bg-muted/30 rounded-lg p-4 text-xs text-muted-foreground">
          <p className="font-semibold mb-1">Regulatory Framework</p>
          <p>
            Children&apos;s Homes (England) Regulations 2015, Reg 23 — the registered person must make arrangements for the handling, recording, safekeeping, safe administration and disposal of medicines received into the children&apos;s home. Accurate medication records must be maintained including stock counts, reconciliation against MAR charts, and expiry date monitoring. All stock checks must be witnessed by a second member of staff. Discrepancies must be investigated, documented, and reported to the Registered Manager. Controlled drugs require additional two-person witnessed counts in line with the Misuse of Drugs Act 1971.
          </p>
        </div>
      </div>
      <CareEventsPanel
        title="Care Events — Medication"
        category="medication"
        days={28}
        defaultCollapsed
      />
      <Dialog open={showNew} onOpenChange={setShowNew}>
        <DialogContent className="max-w-md">
          <DialogHeader><DialogTitle>New Stock Check</DialogTitle></DialogHeader>
          <form onSubmit={handleSaveCheck} className="space-y-3 py-2">
            <div><Label htmlFor="2ed3-check-type">Check Type</Label><Select value={scForm.check_type} onValueChange={(v) => setSC("check_type", v)}><SelectTrigger id="2ed3-check-type" className="mt-1"><SelectValue /></SelectTrigger><SelectContent>{(Object.keys(STOCK_CHECK_TYPE_LABEL) as StockCheckType[]).map((k) => (<SelectItem key={k} value={k}>{STOCK_CHECK_TYPE_LABEL[k]}</SelectItem>))}</SelectContent></Select></div>
            <div><Label htmlFor="2ed3-status">What did it find? *</Label><Select value={scForm.status} onValueChange={(v) => setSC("status", v)}><SelectTrigger id="2ed3-status" className="mt-1"><SelectValue placeholder="Select…" /></SelectTrigger><SelectContent>{(Object.keys(STOCK_CHECK_STATUS_LABEL) as StockCheckStatus[]).map((k) => (<SelectItem key={k} value={k}>{STOCK_CHECK_STATUS_LABEL[k]}</SelectItem>))}</SelectContent></Select></div>
            <div><Label htmlFor="2ed3-witnessed-by">Witnessed By</Label><Select value={scForm.witnessed_by} onValueChange={(v) => setSC("witnessed_by", v)}><SelectTrigger id="2ed3-witnessed-by" className="mt-1"><SelectValue placeholder="Select witness…" /></SelectTrigger><SelectContent>{STAFF.filter((s) => s.employment_status === "active").map((s) => (<SelectItem key={s.id} value={s.id}>{s.full_name}</SelectItem>))}</SelectContent></Select></div>
            <div><Label htmlFor="2ed3-notes">Notes</Label><Textarea id="2ed3-notes" className="mt-1" rows={2} value={scForm.notes} onChange={(e) => setSC("notes", e.target.value)} /></div>
            <DialogFooter><Button type="button" variant="outline" onClick={() => setShowNew(false)}>Cancel</Button><Button type="submit" disabled={createCheck.isPending}>{createCheck.isPending ? "Saving…" : "Log Check"}</Button></DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </PageShell>
  );
}
