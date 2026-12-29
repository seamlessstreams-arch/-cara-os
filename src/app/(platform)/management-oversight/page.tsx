"use client";

// ══════════════════════════════════════════════════════════════════════════════
// CARA — MANAGEMENT OVERSIGHT QUEUE
// Connected to Care Event routing — shows all events requiring manager action
// ══════════════════════════════════════════════════════════════════════════════

import React, { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/hooks/use-api";
import type { CareEvent } from "@/types/care-events";
import type { CareEventRef, QueueTask } from "@/lib/care-events/compliance-queues";
import { PageShell } from "@/components/layout/page-shell";
import { CaraPanel } from "@/components/cara/cara-panel";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  ShieldCheck,
  Clock,
  AlertTriangle,
  CheckCircle2,
  Calendar,
  Zap,
  ChevronDown,
  ChevronUp,
  Loader2,
  Eye,
} from "lucide-react";
import { cn, formatDate, todayStr } from "@/lib/utils";
import { usePermissions } from "@/hooks/use-permissions";
import { PERMISSIONS } from "@/lib/permissions";
import { getStaffName, getYPName } from "@/lib/seed-data";
import { careToast } from "@/lib/toast";
import { Tick } from "@/components/forms/questions";
import { toast } from "sonner";
import Link from "next/link";
import { CareEventsPanel } from "@/components/care-events/care-events-panel";
import { CaraStudioQuickActionButton } from "@/components/cara/studio-quick-action-button";

// ── Data ──────────────────────────────────────────────────────────────────────

interface OversightMeta {
  total: number;
  active: number;
  urgent: number;
  overdue: number;
}

function useManagementOversight(status?: "active" | "completed") {
  return useQuery({
    queryKey: ["management-oversight", { status }],
    queryFn: () =>
      api.get<{ data: QueueTask[]; meta: OversightMeta }>(`/management-oversight${status ? `?status=${status}` : ""}`),
  });
}

function useSignOff() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload: { task_id: string; manager_signature: boolean; evidence_note?: string }) =>
      api.patch<{ data: CareEvent; not_updated: string[] }>("/management-oversight", payload),
    onSuccess: () => {
      for (const list of ["management-oversight", "care-events", "care-event", "reg45-evidence", "annex-a-readiness", "filing-cabinet"]) {
        queryClient.invalidateQueries({ queryKey: [list] });
      }
    },
  });
}

// ── Status / priority colours ─────────────────────────────────────────────────

const PRIORITY_CLR: Record<string, string> = {
  urgent: "bg-red-100 text-red-800 border-red-200",
  high: "bg-orange-100 text-orange-800 border-orange-200",
  medium: "bg-yellow-100 text-yellow-800 border-yellow-200",
  low: "bg-green-100 text-green-800 border-green-200",
};

const STATUS_CLR: Partial<Record<QueueTask["status"], string>> = {
  pending: "bg-slate-100 text-slate-700",
  completed: "bg-emerald-100 text-emerald-700",
};
const STATUS_LABEL: Partial<Record<QueueTask["status"], string>> = {
  pending: "waiting for a manager",
  completed: "signed off",
};

const CATEGORY_CLR: Record<string, string> = {
  behaviour: "bg-amber-100 text-amber-800",
  safeguarding: "bg-red-100 text-red-800",
  health: "bg-blue-100 text-blue-800",
  missing_episode: "bg-purple-100 text-purple-800",
  physical_intervention: "bg-orange-100 text-orange-800",
  restraint: "bg-orange-100 text-orange-800",
  incident: "bg-red-100 text-red-800",
  general: "bg-slate-100 text-slate-700",
};

// ── Oversight task card ────────────────────────────────────────────────────────

/** Who the entry is about, who recorded it and when it happened. */
const sourceLine = (event: CareEventRef) =>
  [
    event.child_id && `About ${getYPName(event.child_id)}`,
    event.staff_id && `recorded by ${getStaffName(event.staff_id)}`,
    formatDate(event.event_date),
  ].filter(Boolean).join(" · ");

function OversightTaskCard({ task, onSignOff }: { task: QueueTask; onSignOff: (task: QueueTask) => void }) {
  const [expanded, setExpanded] = useState(false);
  const canSignOff = usePermissions().can(PERMISSIONS.APPROVE_FORMS);
  const isOverdue = task.status !== "completed" && !!task.due_date && task.due_date < todayStr();

  return (
    <Card
      className={cn(
        "border transition-all",
        isOverdue && "border-red-200 bg-red-50/30",
        task.status === "completed" && "opacity-60",
        task.priority === "urgent" && task.status !== "completed" && "border-red-300 shadow-sm"
      )}
    >
      <CardContent className="p-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex-1 min-w-0">
            {/* Priority + status badges */}
            <div className="flex flex-wrap items-center gap-1.5 mb-2">
              <Badge className={cn("text-xs border", PRIORITY_CLR[task.priority] ?? PRIORITY_CLR.medium)}>
                {task.priority.toUpperCase()}
              </Badge>
              <Badge variant="outline" className={cn("text-xs", STATUS_CLR[task.status] ?? "")}>
                {STATUS_LABEL[task.status] ?? task.status.replace(/_/g, " ")}
              </Badge>
              {task.care_event && (
                <Badge
                  variant="outline"
                  className={cn(
                    "text-xs capitalize",
                    CATEGORY_CLR[task.care_event.category] ?? "bg-slate-100 text-slate-700"
                  )}
                >
                  {task.care_event.category.replace(/_/g, " ")}
                </Badge>
              )}
              {isOverdue && (
                <Badge className="text-xs bg-red-100 text-red-800 border-red-200">
                  OVERDUE
                </Badge>
              )}
            </div>

            <h3 className="font-medium text-slate-900 text-sm">{task.title}</h3>

            {task.care_event && <p className="text-xs text-slate-500 mt-0.5">{sourceLine(task.care_event)}</p>}

            <div className="flex flex-wrap gap-3 mt-2 text-xs text-slate-500">
              {task.status !== "completed" && task.due_date && (
                <span className={cn("flex items-center gap-1", isOverdue && "text-red-600 font-medium")}>
                  <Calendar className="h-3 w-3" />
                  Due {formatDate(task.due_date)}
                </span>
              )}
              {task.status === "completed" && task.completed_by && (
                <span className="flex items-center gap-1">
                  <CheckCircle2 className="h-3 w-3" />
                  Signed off by {getStaffName(task.completed_by)}
                  {task.completed_at && ` on ${formatDate(task.completed_at)}`}
                </span>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {task.care_event && (
              <Link href={`/care-events/${task.care_event.id}`} title="View care event">
                <Button aria-label="View" variant="ghost" size="sm" className="h-7 w-7 p-0">
                  <Eye className="h-3.5 w-3.5" />
                </Button>
              </Link>
            )}
            <Button
              variant="ghost"
              size="sm"
              className="h-7 w-7 p-0"
              onClick={() => setExpanded(!expanded)}
            >
              {expanded ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
            </Button>
            {canSignOff && task.status === "pending" && (
              <Button size="sm" className="h-7 text-xs" onClick={() => onSignOff(task)}>
                <CheckCircle2 className="h-3 w-3 mr-1" />
                Sign off
              </Button>
            )}
          </div>
        </div>

        {expanded && (
          <div className="mt-3 pt-3 border-t border-slate-100 space-y-2">
            <p className="text-sm text-slate-700">{task.description}</p>
            {task.evidence_note && (
              <div className="bg-slate-50 rounded p-2">
                <p className="text-xs font-medium text-slate-500 mb-0.5">Manager&apos;s note</p>
                <p className="text-xs text-slate-700">{task.evidence_note}</p>
              </div>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

// ── Sign-off dialog ────────────────────────────────────────────────────────────

function SignOffDialog({ task, onClose }: { task: QueueTask; onClose: () => void }) {
  const signOff = useSignOff();
  const [note, setNote] = useState("");
  const [signed, setSigned] = useState(false);

  const handleSignOff = () => {
    signOff.mutate(
      { task_id: task.id, manager_signature: signed, evidence_note: note || undefined },
      {
        onSuccess: ({ not_updated }) => {
          if (not_updated.length > 0) careToast.followUpIncomplete("Your sign-off", not_updated);
          else toast.success("Entry verified and signed in your name");
          onClose();
        },
      }
    );
  };

  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Sign off this entry</DialogTitle>
          <DialogDescription>
            Signing off verifies the entry. It becomes the home&apos;s final record and can only be changed by an amendment.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          <div className="bg-slate-50 rounded-lg p-3 space-y-1.5">
            <p className="text-sm font-medium text-slate-900">{task.title}</p>
            {task.care_event && <p className="text-xs text-slate-500">{sourceLine(task.care_event)}</p>}
            <p className="text-xs text-slate-700">{task.description}</p>
            <Link href={`/care-events/${task.id}`} className="inline-block text-xs font-medium text-indigo-600 hover:underline">
              Read the full entry, or return it to the person who recorded it
            </Link>
          </div>
          <div>
            <Label htmlFor="evidence_note" className="text-sm">
              Your oversight note <span className="text-slate-400">(optional)</span>
            </Label>
            <Textarea
              id="evidence_note"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="What you checked, and anything you did about it"
              rows={3}
              className="mt-1 text-sm"
            />
          </div>
          <Tick checked={signed} onChange={setSigned}>
            I have read the full entry and I am signing it off
          </Tick>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={handleSignOff} disabled={!signed || signOff.isPending}>
            {signOff.isPending && <Loader2 className="h-4 w-4 mr-1 animate-spin" />}
            {signOff.isPending ? "Saving…" : "Sign and verify"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ── Main page ─────────────────────────────────────────────────────────────────

export default function ManagementOversightPage() {
  const [filter, setFilter] = useState<"active" | "all" | "completed">("active");
  const [signingOff, setSigningOff] = useState<QueueTask | null>(null);

  const { data, isLoading, isError } = useManagementOversight(filter === "all" ? undefined : filter);

  const tasks = data?.data ?? [];
  const meta = data?.meta;

  const FILTERS: Array<{ key: typeof filter; label: string }> = [
    { key: "active", label: "Active" },
    { key: "all", label: "All" },
    { key: "completed", label: "Completed" },
  ];

  return (
    <PageShell
      title="Management Oversight Queue"
      subtitle="Care events and tasks requiring manager review, verification or sign-off"
      caraContext={{ pageTitle: "Management Oversight Queue", sourceType: "general" }}
      actions={
        <CaraStudioQuickActionButton context={{ record_type: "management_oversight" }} />
      }
    >
      <CaraPanel
        mode="oversee"
        pageContext="Management Oversight Queue"
        recordType="management_oversight"
        userRole="registered_manager"
        className="mb-6"
      />
      {/* Stats bar */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-6">
        {[
          {
            label: "Active",
            value: meta?.active ?? "–",
            icon: <Clock className="h-4 w-4 text-blue-600" />,
            colour: "bg-blue-50 border-blue-100",
          },
          {
            label: "Urgent",
            value: meta?.urgent ?? "–",
            icon: <AlertTriangle className="h-4 w-4 text-red-600" />,
            colour: "bg-red-50 border-red-100",
          },
          {
            label: "Overdue",
            value: meta?.overdue ?? "–",
            icon: <AlertTriangle className="h-4 w-4 text-orange-600" />,
            colour: "bg-orange-50 border-orange-100",
          },
          {
            label: "Total",
            value: meta?.total ?? "–",
            icon: <Zap className="h-4 w-4 text-slate-500" />,
            colour: "bg-slate-50 border-slate-100",
          },
        ].map((stat) => (
          <Card key={stat.label} className={cn("border", stat.colour)}>
            <CardContent className="p-3 flex items-center gap-2">
              {stat.icon}
              <div>
                <p className="text-lg font-bold text-slate-900">{stat.value}</p>
                <p className="text-xs text-slate-500">{stat.label}</p>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      {/* Filter tabs */}
      <div className="flex gap-1 mb-4 border-b border-slate-100 pb-3">
        {FILTERS.map((f) => (
          <button
            key={f.key}
            onClick={() => setFilter(f.key)}
            className={cn(
              "px-3 py-1.5 rounded-md text-sm font-medium transition-colors",
              filter === f.key
                ? "bg-slate-900 text-white"
                : "text-slate-600 hover:bg-slate-100"
            )}
          >
            {f.label}
          </button>
        ))}
      </div>

      {/* Task list */}
      {isLoading ? (
        <div className="flex items-center justify-center py-12 text-slate-400">
          <Loader2 className="h-6 w-6 animate-spin mr-2" />
          Loading oversight queue...
        </div>
      ) : isError ? (
        <Card className="border-amber-200 bg-amber-50">
          <CardContent className="p-6 text-sm text-amber-900">
            The queue couldn&apos;t be loaded, so there may be entries waiting that you can&apos;t see here. Refresh the page to try again.
          </CardContent>
        </Card>
      ) : tasks.length === 0 ? (
        <Card className="border-dashed">
          <CardContent className="p-8 text-center">
            <ShieldCheck className="h-10 w-10 text-slate-300 mx-auto mb-3" />
            <p className="font-medium text-slate-600">{filter === "active" ? "Nothing is waiting for a manager" : "No items to show"}</p>
            <p className="text-sm text-slate-400 mt-1">
              {filter === "completed"
                ? "Entries appear here once a manager has signed them off."
                : "Entries that need a manager appear here as soon as staff submit them."}
            </p>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-3">
          {tasks.map((task) => (
            <OversightTaskCard key={task.id} task={task} onSignOff={setSigningOff} />
          ))}
        </div>
      )}

      {signingOff && <SignOffDialog task={signingOff} onClose={() => setSigningOff(null)} />}
      <CareEventsPanel
        title="Care Events Awaiting Review"
        status="manager_review_required"
        days={28}
        defaultCollapsed
      />
    </PageShell>
  );
}
