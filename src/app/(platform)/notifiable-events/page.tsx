"use client";

import { useState, useMemo } from "react";
import { useAuthContext } from "@/contexts/auth-context";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  Bell, Plus, Search, ArrowUpDown, Filter,
  AlertTriangle, CheckCircle2, Clock, Send,
  ChevronDown, ChevronUp, Shield, FileText, Loader2, Save,
} from "lucide-react";
import { PageShell } from "@/components/layout/page-shell";
import { ExportButton, type ExportColumn } from "@/components/ui/export-button";
import { PrintButton } from "@/components/ui/print-button";
import { CaraPanel } from "@/components/cara/cara-panel";
import { CaraStudioQuickActionButton } from "@/components/cara/studio-quick-action-button";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from "@/components/ui/dialog";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { cn, formatDate, todayStr } from "@/lib/utils";
import { getStaffName, getYPName, STAFF, YOUNG_PEOPLE } from "@/lib/seed-data";
import { SmartLinkPanel } from "@/components/intelligence/smart-link-panel";
import { FlatList, FlatListRow, FlatListRowDetail, type RowSeverity } from "@/components/ui/list-row";
import {
  NOTIFIABLE_EVENT_LABELS as EVENT_LABELS, NOTIFIABLE_EVENT_TYPES as EVENT_TYPES, NOTIFIED_PARTY_LABELS,
  type NotifiableEvent, type NotifiableEventType, type NotifiableNotification, type NotifiableStatus, type NotifiedParty,
} from "@/types/extended";
import { usePermissions } from "@/hooks/use-permissions";
import { PERMISSIONS } from "@/lib/permissions";
import { CareEventsPanel } from "@/components/care-events/care-events-panel";
import { toast } from "sonner";

import { api } from "@/hooks/use-api";
import { EmptyState } from "@/components/ui/empty-state";
// ── Inlined from ex-hook use-notifiable-events ─────────────────────────────

const NOTIFIABLE_EVENTS_KEY = "notifiable-events";
const NOTIFIABLE_EVENTS_API = "/api/v1/notifiable-events";

function useNotifiableEvents(childId?: string) {
  return useQuery<{ data: NotifiableEvent[] }>({
    queryKey: childId ? [NOTIFIABLE_EVENTS_KEY, childId] : [NOTIFIABLE_EVENTS_KEY],
    queryFn: () => api.get<{ data: NotifiableEvent[] }>(childId ? `${NOTIFIABLE_EVENTS_API}?child_id=${childId}` : NOTIFIABLE_EVENTS_API),
  });
}

function useCreateNotifiableEvent() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: Omit<NotifiableEvent, "id" | "ofsted_status">) =>
      api.post(NOTIFIABLE_EVENTS_API, data),
    onSuccess: () => qc.invalidateQueries({ queryKey: [NOTIFIABLE_EVENTS_KEY] }),
  });
}

function useRecordNotified(eventId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: { party: NotifiedParty; notified_date: string; method: string; reference: string }) =>
      api.patch<{ data: NotifiableEvent }>(`${NOTIFIABLE_EVENTS_API}/${eventId}`, data),
    onSuccess: () => qc.invalidateQueries({ queryKey: [NOTIFIABLE_EVENTS_KEY] }),
  });
}

const METHODS = ["Phone", "Email", "Portal", "Letter", "In person"];

/* ── create form ─────────────────────────────────────────────────────── */

const EMPTY_FORM = (reportedBy = "") => ({
  date: todayStr(),
  event_type: "" as NotifiableEventType | "",
  child_id: "none",
  summary: "",
  detail: "",
  immediate_action: "",
  reported_by: reportedBy,
  follow_up: "",
  lesson_learned: "",
  ofsted_notified: false,
  ofsted_date: "",
  ofsted_method: "",
  ofsted_reference: "",
  la_notified: false,
  la_date: "",
  la_method: "",
  placing_notified: false,
  placing_date: "",
  placing_method: "",
});

function CreateNotifiableEventDialog({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const createMutation = useCreateNotifiableEvent();
  // A Reg 40 notification is a named person's account. It used to default to
  // the seed id "staff_darren" on every tenant.
  const { currentUser, identityUnresolved } = useAuthContext();
  const today = todayStr();

  const [form, setForm] = useState(() => EMPTY_FORM(currentUser?.id));

  const set = (k: keyof typeof form, v: string | boolean) =>
    setForm((p) => ({ ...p, [k]: v }));

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.event_type || !form.summary.trim() || !form.detail.trim() || !form.immediate_action.trim()) {
      toast.error("Please fill in all required fields.");
      return;
    }
    const halfFilled = [
      form.ofsted_notified && !(form.ofsted_date && form.ofsted_method) && "Ofsted",
      form.la_notified && !(form.la_date && form.la_method) && "the local authority",
      form.placing_notified && !(form.placing_date && form.placing_method) && "the placing authority",
    ].filter(Boolean);
    if (halfFilled.length > 0) {
      toast.error(`Please say when and how ${halfFilled.join(" and ")} was told.`);
      return;
    }

    // Whether Ofsted was told in time is worked out from these dates when it is saved.
    const told = (notified: boolean, date: string, method: string, reference: string): NotifiableNotification =>
      notified
        ? { body: form.detail.trim(), notified_date: date, method, reference: reference.trim() || null }
        : { body: "", notified_date: null, method: "", reference: null };

    createMutation.mutate({
      date: form.date,
      event_type: form.event_type,
      child_id: form.child_id === "none" ? null : form.child_id,
      summary: form.summary.trim(),
      detail: form.detail.trim(),
      immediate_action: form.immediate_action.trim(),
      reported_by: form.reported_by || currentUser?.id || "",
      ofsted: told(form.ofsted_notified, form.ofsted_date, form.ofsted_method, form.ofsted_reference),
      local_authority: told(form.la_notified, form.la_date, form.la_method, ""),
      placing: told(form.placing_notified, form.placing_date, form.placing_method, ""),
      follow_up: form.follow_up.trim(),
      lesson_learned: form.lesson_learned.trim(),
    }, {
      onSuccess: () => {
        toast.success(form.ofsted_notified ? "Notifiable event recorded" : "Notifiable event recorded. Ofsted still has to be told.");
        setForm(EMPTY_FORM(currentUser?.id));
        onClose();
      },
    });
  };

  return (
    <Dialog open={open} onOpenChange={onClose}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Bell className="h-5 w-5 text-[--cs-risk]" />
            Record Notifiable Event
          </DialogTitle>
          <p className="text-xs text-muted-foreground pt-1">
            Regulation 40 — Ofsted and placing authorities must be notified without delay, and within 24 hours.
          </p>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-5 py-2">
          {/* Core details */}
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label htmlFor="ne-date">Date *</Label>
              <Input
                id="ne-date"
                type="date"
                value={form.date}
                max={today}
                onChange={(e) => set("date", e.target.value)}
                required
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="ne-type">Event Type *</Label>
              <Select value={form.event_type} onValueChange={(v) => set("event_type", v)}>
                <SelectTrigger id="ne-type">
                  <SelectValue placeholder="Select event type…" />
                </SelectTrigger>
                <SelectContent>
                  {EVENT_TYPES.map((t) => (
                    <SelectItem key={t} value={t}>{EVENT_LABELS[t]}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label htmlFor="ne-child">Young Person (if applicable)</Label>
              <Select value={form.child_id} onValueChange={(v) => set("child_id", v)}>
                <SelectTrigger id="ne-child">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">— Not child-specific —</SelectItem>
                  {YOUNG_PEOPLE.filter((y) => y.status === "current").map((y) => (
                    <SelectItem key={y.id} value={y.id}>
                      {y.first_name} {y.last_name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="ne-reporter">Reported By *</Label>
              <Select value={form.reported_by} onValueChange={(v) => set("reported_by", v)}>
                <SelectTrigger id="ne-reporter">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {STAFF.filter((s) => s.employment_status === "active").map((s) => (
                    <SelectItem key={s.id} value={s.id}>{s.full_name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="space-y-1">
            <Label htmlFor="ne-summary">Summary *</Label>
            <Input
              id="ne-summary"
              placeholder="One-sentence summary of the event…"
              value={form.summary}
              onChange={(e) => set("summary", e.target.value)}
              required
              maxLength={250}
            />
          </div>

          <div className="space-y-1">
            <Label htmlFor="ne-detail">Full Detail *</Label>
            <Textarea
              id="ne-detail"
              placeholder="Full account of what happened, who was involved, where, and when…"
              value={form.detail}
              onChange={(e) => set("detail", e.target.value)}
              rows={4}
              required
            />
          </div>

          <div className="space-y-1">
            <Label htmlFor="ne-action">Immediate Action Taken *</Label>
            <Textarea
              id="ne-action"
              placeholder="What immediate steps were taken to ensure the safety and welfare of the child(ren)?"
              value={form.immediate_action}
              onChange={(e) => set("immediate_action", e.target.value)}
              rows={3}
              required
            />
          </div>

          {/* Notification tracking */}
          <div className="rounded-lg border border-[--cs-warning-soft] bg-[--cs-warning-bg] p-4 space-y-4">
            <p className="text-sm font-semibold text-[--cs-warning] flex items-center gap-2">
              <Send className="h-4 w-4" /> Notification Tracker
            </p>

            {[
              {
                label: "Ofsted",
                notified: form.ofsted_notified,
                setNotified: (v: boolean) => set("ofsted_notified", v),
                date: form.ofsted_date,
                setDate: (v: string) => set("ofsted_date", v),
                method: form.ofsted_method,
                setMethod: (v: string) => set("ofsted_method", v),
                refField: true,
                ref: form.ofsted_reference,
                setRef: (v: string) => set("ofsted_reference", v),
              },
              {
                label: "Local Authority / LADO",
                notified: form.la_notified,
                setNotified: (v: boolean) => set("la_notified", v),
                date: form.la_date,
                setDate: (v: string) => set("la_date", v),
                method: form.la_method,
                setMethod: (v: string) => set("la_method", v),
                refField: false,
                ref: "",
                setRef: () => {},
              },
              {
                label: "Placing Authority / Social Worker",
                notified: form.placing_notified,
                setNotified: (v: boolean) => set("placing_notified", v),
                date: form.placing_date,
                setDate: (v: string) => set("placing_date", v),
                method: form.placing_method,
                setMethod: (v: string) => set("placing_method", v),
                refField: false,
                ref: "",
                setRef: () => {},
              },
            ].map((n) => (
              <div key={n.label} className="rounded-md bg-white border p-3 space-y-2">
                <div className="flex items-center gap-3">
                  <input
                    type="checkbox"
                    id={`notified-${n.label}`}
                    checked={n.notified}
                    onChange={(e) => n.setNotified(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300"
                  />
                  <label htmlFor={`notified-${n.label}`} className="text-sm font-medium cursor-pointer">
                    {n.label} notified
                  </label>
                  {n.notified ? (
                    <Badge className="ml-auto bg-[--cs-success-bg] text-[--cs-success] text-xs">Notified</Badge>
                  ) : (
                    <Badge className="ml-auto bg-[--cs-risk-bg] text-[--cs-risk] text-xs">Pending</Badge>
                  )}
                </div>
                {n.notified && (
                  <div className="grid grid-cols-2 gap-2 pt-1">
                    <div className="space-y-1">
                      <Label htmlFor="7dd1-date-notified" className="text-xs">Date notified *</Label>
                      <Input id="7dd1-date-notified"
                        type="date"
                        value={n.date}
                        max={today}
                        onChange={(e) => n.setDate(e.target.value)}
                        className="h-8 text-xs"
                      />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="7dd1-method" className="text-xs">Method *</Label>
                      <Select value={n.method} onValueChange={n.setMethod}>
                        <SelectTrigger id="7dd1-method" className="h-8 text-xs">
                          <SelectValue placeholder="How?" />
                        </SelectTrigger>
                        <SelectContent>
                          {METHODS.map((m) => (
                            <SelectItem key={m} value={m} className="text-xs">{m}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    {n.refField && (
                      <div className="col-span-2 space-y-1">
                        <Label htmlFor="7dd1-reference-case-number-optional" className="text-xs">Reference / Case number (optional)</Label>
                        <Input id="7dd1-reference-case-number-optional"
                          value={n.ref}
                          placeholder="Ofsted reference number…"
                          onChange={(e) => n.setRef(e.target.value)}
                          className="h-8 text-xs"
                        />
                      </div>
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>

          {/* Follow-up and lessons */}
          <div className="space-y-1">
            <Label htmlFor="ne-followup">Follow-Up Actions</Label>
            <Textarea
              id="ne-followup"
              placeholder="What follow-up actions are required? Who is responsible? By when?"
              value={form.follow_up}
              onChange={(e) => set("follow_up", e.target.value)}
              rows={2}
            />
          </div>

          <div className="space-y-1">
            <Label htmlFor="ne-lessons">Lessons Learned</Label>
            <Textarea
              id="ne-lessons"
              placeholder="What have we learned? How can we prevent recurrence or improve response?"
              value={form.lesson_learned}
              onChange={(e) => set("lesson_learned", e.target.value)}
              rows={2}
            />
          </div>

          <DialogFooter className="gap-2 pt-2">
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={createMutation.isPending || identityUnresolved || !currentUser} className="bg-red-600 hover:bg-red-700">
              {createMutation.isPending ? (
                <><Loader2 className="h-4 w-4 mr-2 animate-spin" /> Saving…</>
              ) : (
                <><Save className="h-4 w-4 mr-2" /> Record Event</>
              )}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/* ── who has been told ───────────────────────────────────────────────── */

function NotifiedCard({ event, party }: { event: NotifiableEvent; party: NotifiedParty }) {
  const canRecord = usePermissions().can(PERMISSIONS.MANAGE_INCIDENTS);
  const record = useRecordNotified(event.id);
  const [open, setOpen] = useState(false);
  const [told, setTold] = useState({ notified_date: "", method: "", reference: "" });
  const { notified_date, method, reference } = event[party];
  const field = `${event.id}-${party}`;

  const save = () => {
    if (!told.notified_date || !told.method) {
      toast.error("Please say when and how they were told.");
      return;
    }
    record.mutate({ party, ...told }, {
      onSuccess: () => {
        toast.success(`Recorded: ${NOTIFIED_PARTY_LABELS[party]} was told on ${formatDate(told.notified_date)}`);
        setOpen(false);
      },
    });
  };

  return (
    <div className={cn("rounded-lg border p-2.5 text-sm",
      notified_date ? "bg-[--cs-success-bg] border-[--cs-success-soft]" : "bg-[--cs-risk-bg] border-[--cs-risk-soft]"
    )}>
      <div className="flex items-center gap-1 mb-1">
        {notified_date ? <Send className="h-3 w-3 text-[--cs-success]" /> : <Clock className="h-3 w-3 text-[--cs-risk]" />}
        <span className="font-medium">{NOTIFIED_PARTY_LABELS[party]}</span>
      </div>
      {notified_date ? (
        <div className="text-xs text-muted-foreground">
          <p>Notified: {formatDate(notified_date)}</p>
          <p>Method: {method || "Not recorded"}</p>
          {reference && <p>Ref: {reference}</p>}
        </div>
      ) : open ? (
        <div className="space-y-1.5">
          <Label htmlFor={`${field}-date`} className="text-xs">Date they were told *</Label>
          <Input
            id={`${field}-date`} type="date" className="h-8 text-xs bg-white"
            min={event.date} max={todayStr()} value={told.notified_date}
            onChange={(e) => setTold({ ...told, notified_date: e.target.value })}
          />
          <Label htmlFor={`${field}-method`} className="text-xs">How *</Label>
          <Select value={told.method} onValueChange={(v) => setTold({ ...told, method: v })}>
            <SelectTrigger id={`${field}-method`} className="h-8 text-xs bg-white"><SelectValue placeholder="Select…" /></SelectTrigger>
            <SelectContent>
              {METHODS.map((m) => <SelectItem key={m} value={m} className="text-xs">{m}</SelectItem>)}
            </SelectContent>
          </Select>
          <Label htmlFor={`${field}-reference`} className="text-xs">Reference (optional)</Label>
          <Input
            id={`${field}-reference`} className="h-8 text-xs bg-white"
            value={told.reference} onChange={(e) => setTold({ ...told, reference: e.target.value })}
          />
          <div className="flex gap-2 pt-1">
            <Button size="sm" className="h-7 text-xs" onClick={save} disabled={record.isPending}>{record.isPending ? "Saving…" : "Save"}</Button>
            <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => setOpen(false)}>Cancel</Button>
          </div>
        </div>
      ) : (
        <div className="space-y-1.5">
          <p className="text-xs text-[--cs-risk] font-medium">Not recorded as told</p>
          {canRecord && (
            <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => setOpen(true)}>Record that they were told</Button>
          )}
        </div>
      )}
    </div>
  );
}

const NOTIFICATION_STATUS = ["pending", "notified_within_24h", "notified_late", "not_required"] as const;
const STATUS_ROW: Record<NotifiableStatus, RowSeverity> = {
  pending: "risk", notified_within_24h: "success", notified_late: "warning", not_required: "neutral",
};
const STATUS_TEXT: Record<NotifiableStatus, string> = {
  pending: "text-[--cs-risk]", notified_within_24h: "text-[--cs-success]", notified_late: "text-orange-700", not_required: "text-slate-600",
};
const STATUS_LABELS: Record<NotifiableStatus, string> = {
  pending: "Pending Notification",
  notified_within_24h: "Notified (Within 24h)",
  notified_late: "Notified (Late)",
  not_required: "Not Required",
};

/* ── component ───────────────────────────────────────────────────────── */
export default function NotifiableEventsPage() {
  const { data: neData, isLoading, isError, refetch } = useNotifiableEvents();
  const events = useMemo(() => neData?.data ?? [], [neData]);
  const [search, setSearch] = useState("");
  const [filterType, setFilterType] = useState("all");
  const [filterStatus, setFilterStatus] = useState("all");
  const [sortBy, setSortBy] = useState("date");
  const [expanded, setExpanded] = useState<string | null>(null);
  const [showNew, setShowNew] = useState(false);

  const filtered = useMemo(() => {
    let list = [...events];
    if (search) {
      const q = search.toLowerCase();
      list = list.filter(
        (e) =>
          e.summary.toLowerCase().includes(q) ||
          e.detail.toLowerCase().includes(q) ||
          (e.child_id && getYPName(e.child_id).toLowerCase().includes(q))
      );
    }
    if (filterType !== "all") list = list.filter((e) => e.event_type === filterType);
    if (filterStatus !== "all") list = list.filter((e) => e.ofsted_status === filterStatus);

    list.sort((a, b) => {
      switch (sortBy) {
        case "date": return b.date.localeCompare(a.date);
        case "type": return a.event_type.localeCompare(b.event_type);
        case "status": return NOTIFICATION_STATUS.indexOf(a.ofsted_status) - NOTIFICATION_STATUS.indexOf(b.ofsted_status);
        default: return 0;
      }
    });
    return list;
  }, [events, search, filterType, filterStatus, sortBy]);

  const total = events.length;
  const pending = events.filter((e) => e.ofsted_status === "pending").length;
  const notifiedOnTime = events.filter((e) => e.ofsted_status === "notified_within_24h").length;
  const late = events.filter((e) => e.ofsted_status === "notified_late").length;

  const exportCols: ExportColumn<NotifiableEvent>[] = [
    { header: "ID", accessor: (r: NotifiableEvent) => r.id },
    { header: "Date", accessor: (r: NotifiableEvent) => r.date },
    { header: "Event Type", accessor: (r: NotifiableEvent) => EVENT_LABELS[r.event_type] },
    { header: "Young Person", accessor: (r: NotifiableEvent) => r.child_id ? getYPName(r.child_id) : "General" },
    { header: "Summary", accessor: (r: NotifiableEvent) => r.summary },
    { header: "Ofsted Status", accessor: (r: NotifiableEvent) => STATUS_LABELS[r.ofsted_status] },
    { header: "Ofsted Ref", accessor: (r: NotifiableEvent) => r.ofsted.reference ?? "" },
    { header: "Ofsted Notified", accessor: (r: NotifiableEvent) => r.ofsted.notified_date?.slice(0, 10) ?? "Not recorded" },
    { header: "LA Notified", accessor: (r: NotifiableEvent) => r.local_authority.notified_date?.slice(0, 10) ?? "Not recorded" },
    { header: "SW Notified", accessor: (r: NotifiableEvent) => r.placing.notified_date?.slice(0, 10) ?? "Not recorded" },
    { header: "Immediate Action", accessor: (r: NotifiableEvent) => r.immediate_action },
    { header: "Follow-Up", accessor: (r: NotifiableEvent) => r.follow_up },
    { header: "Lessons Learned", accessor: (r: NotifiableEvent) => r.lesson_learned },
    { header: "Reported By", accessor: (r: NotifiableEvent) => getStaffName(r.reported_by) },
  ];

  return (
    <PageShell
      title="Notifiable Events"
      subtitle="Regulation 40 — events requiring notification to Ofsted and authorities"
      caraContext={{ pageTitle: "Notifiable Events", sourceType: "incident" }}
      actions={
        <div className="flex items-center gap-2">
          <PrintButton title="Notifiable Events" />
          <ExportButton data={filtered} columns={exportCols} filename="notifiable-events" />
          <Button onClick={() => setShowNew(true)}>
            <Plus className="h-4 w-4 mr-2" /> Record Event
          </Button>
          <CaraStudioQuickActionButton context={{ record_type: "management_oversight" }} />
        </div>
      }
    >
      <div id="print-area" className="space-y-6">
        <CaraPanel mode="assist" pageContext="Notifiable Events — Regulation 40 events requiring potential Ofsted notification, serious incidents, missing episodes, injuries" recordType="notifiable_event" userRole="registered_manager" className="mb-2" />
        {/* ── stats ─────────────────────────────────────────────── */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          {[
            { label: "Total Events", value: total, icon: Bell, colour: "text-[--cs-info]" },
            { label: "Pending Notification", value: pending, icon: Clock, colour: pending > 0 ? "text-[--cs-risk]" : "text-[--cs-success]" },
            { label: "Notified On Time", value: notifiedOnTime, icon: CheckCircle2, colour: "text-[--cs-success]" },
            { label: "Notified Late", value: late, icon: AlertTriangle, colour: late > 0 ? "text-orange-600" : "text-[var(--cs-text-muted)]" },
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

        {/* ── alerts ────────────────────────────────────────────── */}
        {pending > 0 && (
          <div className="rounded-lg border-l-4 border-[--cs-risk-soft] bg-[--cs-risk-bg] p-4">
            <div className="flex items-start gap-2">
              <AlertTriangle className="h-5 w-5 text-[--cs-risk] mt-0.5" />
              <p className="text-sm text-[--cs-risk]">
                <strong>{pending}</strong> event(s) pending Ofsted notification — Regulation 40 requires
                notification without delay and within 24 hours.
              </p>
            </div>
          </div>
        )}

        {/* ── filters ───────────────────────────────────────────── */}
        <div className="flex flex-wrap gap-3 items-end">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
            <Input
              placeholder="Search events, young people…"
              className="pl-9"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <div className="flex items-center gap-1">
            <Filter className="h-4 w-4 text-muted-foreground" />
            <Select value={filterType} onValueChange={setFilterType}>
              <SelectTrigger className="w-[180px]"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Event Types</SelectItem>
                {EVENT_TYPES.map((t) => (
                  <SelectItem key={t} value={t}>{EVENT_LABELS[t]}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <Select value={filterStatus} onValueChange={setFilterStatus}>
            <SelectTrigger className="w-[170px]"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Statuses</SelectItem>
              {NOTIFICATION_STATUS.map((s) => (
                <SelectItem key={s} value={s}>{STATUS_LABELS[s]}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <div className="flex items-center gap-1">
            <ArrowUpDown className="h-4 w-4 text-muted-foreground" />
            <Select value={sortBy} onValueChange={setSortBy}>
              <SelectTrigger className="w-[140px]"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="date">Date (Recent)</SelectItem>
                <SelectItem value="type">Event Type</SelectItem>
                <SelectItem value="status">Status</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>

        {/* ── list ──────────────────────────────────────────────── */}
        {isLoading ? (
          <div className="flex items-center justify-center py-12 text-muted-foreground gap-2">
            <Loader2 className="h-5 w-5 animate-spin" />
            <span className="text-sm">Loading events…</span>
          </div>
        ) : (
        <FlatList>
          {filtered.length === 0 && (
            <EmptyState error={isError} onRetry={() => { void refetch(); }} noun="notifiable events" compact title="No events match your filters." />
          )}
          {filtered.map((evt) => {
            const isExpanded = expanded === evt.id;
            return (
              <div key={evt.id}>
                <FlatListRow severity={STATUS_ROW[evt.ofsted_status]} onClick={() => setExpanded(isExpanded ? null : evt.id)} aria-expanded={isExpanded}>
                  <div className="flex items-center justify-between flex-1 min-w-0">
                  <div className="flex items-center gap-3 flex-1 min-w-0">
                    <Shield className="h-5 w-5 shrink-0 text-muted-foreground" />
                    <div className="min-w-0">
                      <p className="font-medium truncate">{EVENT_LABELS[evt.event_type]}</p>
                      <p className="text-xs text-muted-foreground mt-0.5">
                        {formatDate(evt.date)} · {evt.child_id ? getYPName(evt.child_id) : "General"} · {getStaffName(evt.reported_by)}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className={cn("text-[11px] font-semibold uppercase tracking-wide", STATUS_TEXT[evt.ofsted_status])}>
                      {STATUS_LABELS[evt.ofsted_status]}
                    </span>
                    {isExpanded ? <ChevronUp className="h-4 w-4 text-muted-foreground" /> : <ChevronDown className="h-4 w-4 text-muted-foreground" />}
                  </div>
                  </div>
                </FlatListRow>

                {isExpanded && (
                  <FlatListRowDetail>
                    <div className="rounded-lg bg-white border p-3">
                      <p className="text-xs text-muted-foreground mb-1 font-medium">Summary</p>
                      <p className="text-sm">{evt.summary}</p>
                    </div>
                    <div className="rounded-lg bg-white border p-3">
                      <p className="text-xs text-muted-foreground mb-1 font-medium">Full Detail</p>
                      <p className="text-sm">{evt.detail}</p>
                    </div>
                    <div className="rounded-lg bg-[--cs-info-bg] border border-[--cs-info-soft] p-3">
                      <p className="text-xs font-medium text-[--cs-info] mb-1">Immediate Action Taken</p>
                      <p className="text-sm">{evt.immediate_action || "Not recorded"}</p>
                    </div>

                    {/* notification tracker */}
                    <div>
                      <p className="text-sm font-medium mb-2">Notification Tracker</p>
                      <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
                        {(["ofsted", "local_authority", "placing"] as const).map((party) => (
                          <NotifiedCard key={party} event={evt} party={party} />
                        ))}
                      </div>
                    </div>

                    <div className="rounded-lg bg-[--cs-warning-bg] border border-[--cs-warning-soft] p-3">
                      <p className="text-xs font-medium text-[--cs-warning] mb-1">Follow-Up Actions</p>
                      <p className="text-sm">{evt.follow_up || "None recorded"}</p>
                    </div>

                    <div className="rounded-lg bg-[--cs-success-bg] border border-[--cs-success-soft] p-3">
                      <div className="flex items-center gap-1 mb-1">
                        <FileText className="h-4 w-4 text-[--cs-success]" />
                        <p className="text-xs font-medium text-[--cs-success]">Lessons Learned</p>
                      </div>
                      <p className="text-sm">{evt.lesson_learned || "None recorded"}</p>
                    </div>

                    {evt.child_id && <SmartLinkPanel sourceType="notifiable_event" sourceId={evt.id} childId={evt.child_id} compact />}
                  </FlatListRowDetail>
                )}
              </div>
            );
          })}
        </FlatList>
        )}

        {/* ── reg note ──────────────────────────────────────────── */}
        <div className="rounded-lg bg-blue-50 border border-blue-200 p-4 text-sm text-blue-900">
          <strong>Regulation 40:</strong> The registered person must notify Ofsted and relevant authorities
          without delay (and within 24 hours) of any event listed in Schedule 5 of the Children&apos;s Homes
          (England) Regulations 2015. This includes death, serious harm, involvement of police, use of
          restraint, allegations against staff, and any event that significantly affects the welfare of a child.
        </div>
      </div>

      <CreateNotifiableEventDialog open={showNew} onClose={() => setShowNew(false)} />
      <CareEventsPanel
        title="Care Events — Safeguarding & Behaviour"
        category={["safeguarding", "behaviour", "missing_episode", "physical_intervention"]}
        days={90}
        defaultCollapsed
      />
    </PageShell>
  );
}
