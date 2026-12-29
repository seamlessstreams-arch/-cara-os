"use client";

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  ArrowUpRight,
  CheckCircle2,
  Clock,
  ListTodo,
  Send,
  User,
  Loader2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { api } from "@/hooks/use-api";
import { toastSuccess } from "@/lib/toast";
import { cn, daysFromNow } from "@/lib/utils";
import type { Task } from "@/types";
import type { SuggestedAction } from "@/lib/cara/orchestrator/types";

// ══════════════════════════════════════════════════════════════════════════════
// CaraSuggestedActionsPanel — priority-coded next-step suggestions
//
// Shows suggested actions from the orchestrator, each with priority colour,
// owner suggestion, and buttons to create a task or send to manager.
// ══════════════════════════════════════════════════════════════════════════════

const PRIORITY_CONFIG: Record<
  SuggestedAction["priority"],
  { label: string; icon: typeof AlertCircle; className: string }
> = {
  immediate: {
    label: "Immediate",
    icon: AlertCircle,
    className: "border-red-200 bg-red-50 text-red-700",
  },
  today: {
    label: "Today",
    icon: Clock,
    className: "border-orange-200 bg-orange-50 text-orange-700",
  },
  this_week: {
    label: "This Week",
    icon: Clock,
    className: "border-amber-200 bg-amber-50 text-amber-700",
  },
  this_month: {
    label: "This Month",
    icon: Clock,
    className: "border-blue-200 bg-blue-50 text-blue-700",
  },
  monitor: {
    label: "Monitor",
    icon: CheckCircle2,
    className: "border-slate-200 bg-slate-50 text-slate-600",
  },
};

/** What each label means for the task it becomes. */
const TASK_TIMING: Record<SuggestedAction["priority"], { priority: Task["priority"]; dueInDays: number | null }> = {
  immediate: { priority: "urgent", dueInDays: 0 },
  today: { priority: "high", dueInDays: 0 },
  this_week: { priority: "medium", dueInDays: 7 },
  this_month: { priority: "low", dueInDays: 30 },
  monitor: { priority: "low", dueInDays: null },
};

export function CaraSuggestedActionsPanel({ actions, className }: { actions: SuggestedAction[]; className?: string }) {
  const qc = useQueryClient();
  const [createdTasks, setCreatedTasks] = useState<Set<number>>(new Set());

  // One at a time, each ticked off as it is saved, so a refusal part-way
  // through leaves the screen showing exactly which tasks exist.
  const create = useMutation({
    mutationFn: async ({ indexes, toManager }: { indexes: number[]; toManager: boolean }) => {
      for (const index of indexes) {
        const action = actions[index];
        const { priority, dueInDays } = TASK_TIMING[action.priority];
        await api.post("/tasks", {
          title: action.title,
          description: [action.description, action.rationale && `Why Cara suggested it: ${action.rationale}`].filter(Boolean).join("\n\n"),
          priority,
          due_date: dueInDays === null ? null : daysFromNow(dueInDays),
          assigned_role: toManager ? "registered_manager" : action.ownerRole,
          tags: ["cara-suggested"],
          auto_generated: true,
        });
        setCreatedTasks((prev) => new Set(prev).add(index));
      }
    },
    onSuccess: (_, { toManager }) => {
      if (toManager) toastSuccess("Tasks created for the manager");
    },
    onSettled: () => qc.invalidateQueries({ queryKey: ["tasks"] }),
  });
  const waiting = actions.map((_, index) => index).filter((index) => !createdTasks.has(index));
  const sendingAll = create.isPending && create.variables.toManager;

  if (actions.length === 0) return null;

  return (
    <div className={cn("space-y-3", className)}>
      <div className="flex items-center justify-between">
        <h4 className="flex items-center gap-1.5 text-sm font-medium text-[var(--cs-navy)]">
          <ListTodo className="size-4" />
          Suggested Actions ({actions.length})
        </h4>
        <Button
          variant="outline"
          size="sm"
          onClick={() => create.mutate({ indexes: waiting, toManager: true })}
          disabled={create.isPending || waiting.length === 0}
          className="gap-1.5"
        >
          {sendingAll ? (
            <Loader2 className="size-3.5 animate-spin" />
          ) : (
            <Send className="size-3.5" />
          )}
          Send all to manager
        </Button>
      </div>

      <div className="space-y-2">
        {actions.map((action, index) => {
          const priorityCfg = PRIORITY_CONFIG[action.priority];
          const PriorityIcon = priorityCfg.icon;
          const isCreated = createdTasks.has(index);
          const isCreating = create.isPending && !create.variables.toManager && create.variables.indexes[0] === index;

          return (
            <Card key={index} className="p-3 hover:shadow-none">
              <div className="space-y-2">
                {/* Header */}
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-[var(--cs-navy)]">
                      {action.title}
                    </p>
                    <p className="mt-0.5 text-xs text-[var(--cs-text-secondary)]">
                      {action.description}
                    </p>
                  </div>
                  <Badge className={cn("shrink-0 gap-1 text-[10px]", priorityCfg.className)}>
                    <PriorityIcon className="size-3" />
                    {priorityCfg.label}
                  </Badge>
                </div>

                {/* Footer: owner + action button */}
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-1 text-xs text-[var(--cs-text-gentle)]">
                    <User className="size-3" />
                    Suggested owner: {action.ownerRole.replace(/_/g, " ")}
                  </span>

                  {isCreated ? (
                    <span className="flex items-center gap-1 text-xs text-emerald-600">
                      <CheckCircle2 className="size-3.5" />
                      Task created
                    </span>
                  ) : (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => create.mutate({ indexes: [index], toManager: false })}
                      disabled={create.isPending}
                      className="h-7 gap-1 text-xs"
                    >
                      {isCreating ? (
                        <Loader2 className="size-3 animate-spin" />
                      ) : (
                        <ArrowUpRight className="size-3" />
                      )}
                      Create task
                    </Button>
                  )}
                </div>

                {/* Rationale */}
                {action.rationale && (
                  <p className="text-[11px] italic text-[var(--cs-text-gentle)]">
                    {action.rationale}
                  </p>
                )}
              </div>
            </Card>
          );
        })}
      </div>
    </div>
  );
}
