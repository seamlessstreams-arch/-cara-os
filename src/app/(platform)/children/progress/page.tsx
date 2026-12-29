"use client";

import React, { useState, useMemo } from "react";
import { useHomeId } from "@/lib/auth/use-home-id";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { ilFetch } from "@/lib/intelligence/il-fetch";
import { formatDate, todayStr } from "@/lib/utils";
import { FeedError } from "@/components/audit/feed-error";
import { useStaffName } from "@/components/staff/staff-select";
import { useRecordChildren } from "@/components/young-people/use-record-children";
import { isLiveTenant } from "@/lib/db/live-mode";
import { buildProgressSummary, progressSummaryText } from "@/lib/progress/progress-summary";
import { SmartLinkBadge } from "@/components/intelligence/smart-link-panel";
import { PageShell } from "@/components/layout/page-shell";
import { CaraPanel } from "@/components/cara/cara-panel";
import { CaraStudioQuickActionButton } from "@/components/cara/studio-quick-action-button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";
import {
  Target,
  TrendingUp,
  Calendar,
  Plus,
  BookOpen,
  Heart,
  Users,
  Star,
  Shield,
  Activity,
  Brain,
  Sparkles,
  ChevronRight,
  MessageSquare,
} from "lucide-react";

// ── inlined intelligence layer hooks ──────────────────────────────────────────

function useProgressGoals(childId?: string) {
  const query = new URLSearchParams({ type: "goals" });
  if (childId) query.set("childId", childId);

  return useQuery({
    queryKey: ["il", "progress", "goals", childId],
    queryFn: () => ilFetch<{ ok: boolean; data: unknown[]; persisted: boolean }>(`/progress?${query}`),
  });
}

function useProgressEntries(childId?: string) {
  const query = new URLSearchParams({ type: "entries" });
  if (childId) query.set("childId", childId);

  return useQuery({
    queryKey: ["il", "progress", "entries", childId],
    queryFn: () => ilFetch<{ ok: boolean; data: unknown[]; persisted: boolean }>(`/progress?${query}`),
  });
}

function useProgressSnapshots(childId?: string) {
  const query = new URLSearchParams({ type: "snapshots" });
  if (childId) query.set("childId", childId);

  return useQuery({
    queryKey: ["il", "progress", "snapshots", childId],
    queryFn: () => ilFetch<{ ok: boolean; data: unknown[]; persisted: boolean }>(`/progress?${query}`),
  });
}

function useCreateProgressRecord() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: Record<string, unknown>) =>
      ilFetch("/progress", { method: "POST", body: JSON.stringify(data) }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["il", "progress"] });
    },
  });
}

// ── Types ────────────────────────────────────────────────────────────────────

type ProgressArea =
  | "education"
  | "health"
  | "emotional_wellbeing"
  | "safety"
  | "relationships"
  | "family_time"
  | "independence"
  | "behaviour_support"
  | "identity"
  | "wishes_and_feelings"
  | "community"
  | "placement_stability";

type GoalStatus = "on_track" | "at_risk" | "achieved" | "not_started" | "active" | "paused" | "closed";

interface Goal {
  id: string;
  title: string;
  area: ProgressArea;
  status: GoalStatus;
  targetDate: string;
  description: string;
  /** Not kept for goals added on a live home, so nothing is shown there. */
  progress: number | null;
}

interface ProgressEntry {
  id: string;
  date: string;
  area: ProgressArea;
  description: string;
  impactNote: string;
  staffMember: string;
}

interface OutcomeScore {
  domain: string;
  score: number;
  previousScore: number | null;
  trend: "up" | "down" | "stable" | null;
}

// ── Constants ────────────────────────────────────────────────────────────────

const AREA_META: Record<ProgressArea, { label: string; color: string; icon: React.ReactNode }> = {
  education: { label: "Education", color: "bg-blue-100 text-blue-800", icon: <BookOpen className="h-3.5 w-3.5" /> },
  health: { label: "Health", color: "bg-green-100 text-green-800", icon: <Activity className="h-3.5 w-3.5" /> },
  emotional_wellbeing: { label: "Emotional Wellbeing", color: "bg-purple-100 text-purple-800", icon: <Heart className="h-3.5 w-3.5" /> },
  safety: { label: "Safety", color: "bg-red-100 text-red-800", icon: <Shield className="h-3.5 w-3.5" /> },
  relationships: { label: "Relationships", color: "bg-pink-100 text-pink-800", icon: <Users className="h-3.5 w-3.5" /> },
  family_time: { label: "Family Time", color: "bg-orange-100 text-orange-800", icon: <Users className="h-3.5 w-3.5" /> },
  independence: { label: "Independence", color: "bg-amber-100 text-amber-800", icon: <Star className="h-3.5 w-3.5" /> },
  behaviour_support: { label: "Behaviour Support", color: "bg-rose-100 text-rose-800", icon: <Brain className="h-3.5 w-3.5" /> },
  identity: { label: "Identity", color: "bg-indigo-100 text-indigo-800", icon: <Sparkles className="h-3.5 w-3.5" /> },
  wishes_and_feelings: { label: "Wishes & Feelings", color: "bg-sky-100 text-sky-800", icon: <MessageSquare className="h-3.5 w-3.5" /> },
  community: { label: "Community", color: "bg-teal-100 text-teal-800", icon: <Users className="h-3.5 w-3.5" /> },
  placement_stability: { label: "Placement Stability", color: "bg-slate-100 text-[var(--cs-navy)]", icon: <Shield className="h-3.5 w-3.5" /> },
};

const STATUS_META: Record<GoalStatus, { label: string; color: string }> = {
  on_track: { label: "On Track", color: "bg-green-100 text-green-800" },
  at_risk: { label: "At Risk", color: "bg-amber-100 text-amber-800" },
  achieved: { label: "Achieved", color: "bg-blue-100 text-blue-800" },
  not_started: { label: "Not Started", color: "bg-gray-100 text-gray-800" },
  active: { label: "Active", color: "bg-green-100 text-green-800" },
  paused: { label: "Paused", color: "bg-amber-100 text-amber-800" },
  closed: { label: "Closed", color: "bg-gray-100 text-gray-800" },
};

const OUTCOME_DOMAINS = [
  ["Education", "education"], ["Health", "health"], ["Emotional Wellbeing", "emotional_wellbeing"], ["Safety", "safety"],
  ["Relationships", "relationships"], ["Independence", "independence"], ["Engagement", "engagement"],
] as const;

/** A saved record can carry an area this page has no badge for. */
const areaOf = (area: string) => AREA_META[area as ProgressArea] ?? { label: "General", color: "bg-slate-100 text-[var(--cs-navy)]", icon: null };

// ── Adding a goal, or something that happened ────────────────────────────────

function ProgressDialog({ kind, childId, childName, homeId, onClose }: {
  kind: "goal" | "entry"; childId: string; childName: string; homeId: string; onClose: () => void;
}) {
  const save = useCreateProgressRecord();
  const goal = kind === "goal";
  const [words, setWords] = useState("");
  const [area, setArea] = useState("");
  const [date, setDate] = useState(goal ? "" : todayStr());
  const [more, setMore] = useState("");
  const missing = [
    !words.trim() && (goal ? "the goal" : "what happened"), !area && "the area", !goal && !date && "the date",
  ].filter(Boolean).join(", ");

  const submit = () => save.mutate(
    goal ? { type: "goal", childId, homeId, title: words, goalArea: area, targetDate: date || null, description: more }
      : { type: "entry", childId, homeId, whatHappened: words, area, entryDate: date, impactOnChild: more },
    { onSuccess: onClose },
  );

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !save.isPending) onClose(); }}>
      <DialogContent>
        <DialogHeader><DialogTitle>{goal ? "New goal" : "New progress entry"} for {childName}</DialogTitle></DialogHeader>
        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="progress-words">{goal ? "What is the goal? *" : "What happened? *"}</Label>
            {goal ? <Input id="progress-words" value={words} onChange={(e) => setWords(e.target.value)} />
              : <Textarea id="progress-words" rows={3} value={words} onChange={(e) => setWords(e.target.value)} />}
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <Label htmlFor="progress-area">Area *</Label>
              <Select value={area} onValueChange={setArea}>
                <SelectTrigger id="progress-area"><SelectValue placeholder="Choose an area" /></SelectTrigger>
                <SelectContent>
                  {Object.entries(AREA_META).map(([key, meta]) => <SelectItem key={key} value={key}>{meta.label}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="progress-date">{goal ? "Target date" : "Date *"}</Label>
              <Input id="progress-date" type="date" max={goal ? undefined : todayStr()} value={date} onChange={(e) => setDate(e.target.value)} />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="progress-more">{goal ? "How will you know it has been reached?" : "What difference did it make for them?"}</Label>
            <Textarea id="progress-more" rows={3} value={more} onChange={(e) => setMore(e.target.value)} />
          </div>
          {missing && <p className="text-xs text-muted-foreground">Still needed: {missing}.</p>}
        </div>
        <DialogFooter>
          <Button variant="outline" disabled={save.isPending} onClick={onClose}>Cancel</Button>
          <Button disabled={!!missing || save.isPending} onClick={submit}>{save.isPending ? "Saving…" : goal ? "Save goal" : "Save entry"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ── Demo Data ────────────────────────────────────────────────────────────────
// Seed data now lives in src/lib/intelligence/fallback-store.ts and is served
// via /api/intelligence/progress. The page renders an empty state until the
// API responds.

// ── Component ────────────────────────────────────────────────────────────────

export default function ChildProgressPage() {
  const { children, childId: selectedChild, childName, setChildId: setSelectedChild } = useRecordChildren();
  const nameOf = useStaffName();
  const [adding, setAdding] = useState<"goal" | "entry" | null>(null);
  const [showCaraDraft, setShowCaraDraft] = useState(false);
    
  /* ── API hooks (live data via intelligence-layer fallback store) ───────── */
  const { data: goalsData, error: goalsError } = useProgressGoals(selectedChild);
  const { data: entriesData, error: entriesError } = useProgressEntries(selectedChild);
  const { data: snapshotsData, error: snapshotsError } = useProgressSnapshots(selectedChild);
  const createRecord = useCreateProgressRecord();
  const homeId = useHomeId();
  const [copied, setCopied] = useState(false);

  const goals = useMemo<Goal[]>(
    () => (goalsData?.persisted && Array.isArray(goalsData.data)
      ? (goalsData.data as Record<string, unknown>[]).map((row) => ({
        id: row.id as string,
        title: (row.title as string) ?? "",
        area: (row.goal_area as ProgressArea) ?? "education",
        status: ((row.status as GoalStatus) ?? "on_track"),
        targetDate: (row.target_date as string) ?? "",
        description: (row.description as string) ?? "",
        progress: (row.progress as number) ?? null,
      }))
      : []),
    [goalsData],
  );

  const progressEntries = useMemo<ProgressEntry[]>(
    () => (entriesData?.persisted && Array.isArray(entriesData.data)
      ? (entriesData.data as Record<string, unknown>[]).map((row) => ({
        id: row.id as string,
        date: (row.entry_date as string) ?? "",
        area: (row.area as ProgressArea) ?? "education",
        description: (row.what_happened as string) ?? "",
        impactNote: (row.impact_on_child as string) ?? "",
        staffMember: ((row.staff_member as string) ?? (row.created_by as string)) ?? "",
      }))
      : []),
    [entriesData],
  );

  const outcomes = useMemo<OutcomeScore[]>(() => {
    if (!(snapshotsData?.persisted && Array.isArray(snapshotsData.data) && snapshotsData.data.length > 0)) {
      return [];
    }
    // The demo's rows carry the score before; a live home's are compared with the snapshot before.
    const [row, before] = snapshotsData.data as Record<string, unknown>[];
    return OUTCOME_DOMAINS.flatMap(([domain, key]): OutcomeScore[] => {
      const score = row[`${key}_score`];
      if (score === null || score === undefined) return [];
      const last = row[`${key}_previous_score`] ?? before?.[`${key}_score`];
      const previousScore = last === null || last === undefined ? null : Number(last);
      const trend = (row[`${key}_trend`] as OutcomeScore["trend"])
        ?? (previousScore === null ? null : Number(score) > previousScore ? "up" : Number(score) < previousScore ? "down" : "stable");
      return [{ domain, score: Number(score), previousScore, trend }];
    });
  }, [snapshotsData]);

  /* The progress narrative, composed from THIS child's records. It replaced
   * three hardcoded paragraphs that said the same thing about the same child
   * whichever child was selected — see src/lib/progress/progress-summary.ts. */
  const summaryInput = useMemo(
    () => ({
      childName,
      goals: goals.map((g) => ({ title: g.title, status: g.status, progress: g.progress ?? 0, area: g.area as string })),
      entries: progressEntries.map((e) => ({ date: e.date, area: e.area as string, description: e.description, impactNote: e.impactNote })),
      // A domain with no score recorded is not a domain scoring zero.
      outcomes: outcomes.filter((o) => o.score > 0 || (o.previousScore ?? 0) > 0),
    }),
    [childName, goals, progressEntries, outcomes],
  );
  const summary = useMemo(() => buildProgressSummary(summaryInput), [summaryInput]);
  const summaryText = useMemo(() => progressSummaryText(summaryInput), [summaryInput]);

  const copySummary = () => {
    void navigator.clipboard.writeText(summaryText);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const getScoreColor = (score: number) => {
    if (score >= 8) return "bg-green-500";
    if (score >= 6) return "bg-blue-500";
    if (score >= 4) return "bg-amber-500";
    return "bg-red-500";
  };

  const getTrendIcon = (trend: OutcomeScore["trend"]) => {
    if (trend === null) return null;
    if (trend === "up") return <TrendingUp className="h-4 w-4 text-green-600" />;
    if (trend === "down") return <TrendingUp className="h-4 w-4 text-red-600 rotate-180" />;
    return <ChevronRight className="h-4 w-4 text-gray-400" />;
  };

  return (
    <PageShell
      title="Progress & Outcomes"
      subtitle="Track goals, milestones, and outcome scores over time"
      caraContext={{ pageTitle: "Progress & Outcomes", sourceType: "care_plan" }}
      actions={<CaraStudioQuickActionButton context={{ record_type: "care_plan" }} />}
    >
      <div className="space-y-6">
        {/* Child Selector & Actions */}
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <Select value={selectedChild} onValueChange={setSelectedChild}>
              <SelectTrigger className="w-[200px]">
                <SelectValue placeholder="Select child" />
              </SelectTrigger>
              <SelectContent>
                {children.map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    {c.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" disabled={!selectedChild} onClick={() => setAdding("goal")}>
              <Plus className="h-4 w-4 mr-1" />
              Add Goal
            </Button>
            <Button variant="outline" size="sm" disabled={!selectedChild} onClick={() => setAdding("entry")}>
              <Plus className="h-4 w-4 mr-1" />
              Add Progress Entry
            </Button>
          </div>
        </div>

        {adding && (
          <ProgressDialog key={`${adding}-${selectedChild}`} kind={adding} childId={selectedChild} childName={childName} homeId={homeId} onClose={() => setAdding(null)} />
        )}

        {/* Goals Section */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Target className="h-5 w-5 text-blue-600" />
              Goals
            </CardTitle>
          </CardHeader>
          <CardContent>
            {goalsError ? <FeedError error={goalsError} /> : goalsData && goals.length === 0 && (
              <p className="text-sm text-muted-foreground">No goals recorded for {childName || "this child"} yet.</p>
            )}
            <div className="grid gap-4 md:grid-cols-2">
              {goals.map((goal) => (
                <div
                  key={goal.id}
                  className="border rounded-lg p-4 space-y-3 hover:border-blue-200 transition-colors"
                >
                  <div className="flex items-start justify-between gap-2">
                    <h4 className="font-medium text-sm leading-tight">{goal.title}</h4>
                    <Badge className={cn("text-xs shrink-0", STATUS_META[goal.status].color)}>
                      {STATUS_META[goal.status].label}
                    </Badge>
                  </div>
                  <Badge className={cn("text-xs", areaOf(goal.area).color)}>
                    {areaOf(goal.area).label}
                  </Badge>
                  <p className="text-sm text-muted-foreground">{goal.description}</p>
                  {goal.progress !== null && <div className="space-y-1">
                    <div className="flex items-center justify-between text-xs text-muted-foreground">
                      <span>Progress</span>
                      <span>{goal.progress}%</span>
                    </div>
                    <div className="h-2 bg-gray-100 rounded-full overflow-hidden">
                      <div
                        className={cn(
                          "h-full rounded-full transition-all",
                          goal.status === "achieved"
                            ? "bg-blue-500"
                            : goal.status === "at_risk"
                            ? "bg-amber-500"
                            : "bg-green-500"
                        )}
                        style={{ width: `${goal.progress}%` }}
                      />
                    </div>
                  </div>}
                  <div className="flex items-center gap-2 text-xs text-muted-foreground">
                    <span className="flex items-center gap-1">
                      <Calendar className="h-3 w-3" />
                      {goal.targetDate ? `Target: ${formatDate(goal.targetDate)}` : "No target date"}
                    </span>
                    <SmartLinkBadge sourceType="child_progress" sourceId={goal.id} />
                  </div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>

        {/* Outcome Scores */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Activity className="h-5 w-5 text-purple-600" />
              Outcome Scores
            </CardTitle>
          </CardHeader>
          <CardContent>
            {snapshotsError ? <FeedError error={snapshotsError} /> : snapshotsData && outcomes.length === 0 && (
              <p className="text-sm text-muted-foreground">No outcome scores recorded yet.</p>
            )}
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              {outcomes.map((outcome) => (
                <div key={outcome.domain} className="border rounded-lg p-3 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-medium">{outcome.domain}</span>
                    {getTrendIcon(outcome.trend)}
                  </div>
                  <div className="flex items-end gap-2">
                    <span className="text-2xl font-bold">{outcome.score}</span>
                    <span className="text-xs text-muted-foreground mb-1">/10</span>
                    {outcome.previousScore !== null && outcome.previousScore !== outcome.score && (
                      <span className="text-xs text-muted-foreground mb-1">
                        (was {outcome.previousScore})
                      </span>
                    )}
                  </div>
                  <div className="h-2 bg-gray-100 rounded-full overflow-hidden">
                    <div
                      className={cn("h-full rounded-full transition-all", getScoreColor(outcome.score))}
                      style={{ width: `${outcome.score * 10}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>

        {/* Progress Timeline */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <TrendingUp className="h-5 w-5 text-green-600" />
              Progress Timeline
            </CardTitle>
          </CardHeader>
          <CardContent>
            {entriesError ? <FeedError error={entriesError} /> : entriesData && progressEntries.length === 0 && (
              <p className="text-sm text-muted-foreground">No progress recorded for {childName || "this child"} yet.</p>
            )}
            <div className="space-y-4">
              {progressEntries.map((entry, idx) => (
                <div
                  key={entry.id}
                  className={cn(
                    "relative pl-6 pb-4",
                    idx < progressEntries.length - 1 && "border-l-2 border-gray-200 ml-2"
                  )}
                >
                  <div className="absolute left-0 top-1 w-4 h-4 rounded-full bg-white border-2 border-blue-400 -translate-x-[7px]" />
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs text-muted-foreground font-medium">
                        {formatDate(entry.date)}
                      </span>
                      <Badge className={cn("text-xs", areaOf(entry.area).color)}>
                        {areaOf(entry.area).label}
                      </Badge>
                      <span className="text-xs text-muted-foreground">by {isLiveTenant() ? nameOf(entry.staffMember) : entry.staffMember}</span>
                    </div>
                    <p className="text-sm">{entry.description}</p>
                    {entry.impactNote && (
                      <div className="bg-green-50 border border-green-100 rounded-md p-2">
                        <p className="text-xs text-green-800">
                          <span className="font-medium">Impact: </span>
                          {entry.impactNote}
                        </p>
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>

        {/* Cara Summary */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Sparkles className="h-5 w-5 text-indigo-600" />
              Cara Progress Summary
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {!showCaraDraft ? (
              <Button
                variant="outline"
                onClick={() => setShowCaraDraft(true)}
                className="w-full sm:w-auto"
              >
                <Sparkles className="h-4 w-4 mr-2" />
                Request Cara Progress Summary
              </Button>
            ) : (
              <div className="space-y-3">
                <div className="flex items-center gap-2">
                  <Badge className="bg-indigo-100 text-indigo-800 text-xs">
                    Built from this child&apos;s records
                  </Badge>
                </div>
                <div className="bg-indigo-50 border border-indigo-100 rounded-lg p-4 space-y-3">
                  {summary.paragraphs.map((p, i) => (
                    <p key={i} className="text-sm text-indigo-900">{p}</p>
                  ))}
                </div>
                {summary.hasContent && (
                  <div className="flex flex-wrap items-center gap-2">
                    <Button size="sm" variant="outline" onClick={copySummary}>
                      {copied ? "Copied" : "Copy to Clipboard"}
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={createRecord.isPending}
                      onClick={() =>
                        createRecord.mutate({
                          type: "entry",
                          childId: selectedChild,
                          homeId,
                          entryDate: todayStr(),
                          area: "general",
                          whatHappened: summaryText,
                        })
                      }
                    >
                      {createRecord.isPending ? "Saving…" : "Add to Report"}
                    </Button>
                    {createRecord.isError && (
                      <span className="text-xs text-red-600">
                        Not saved — {(createRecord.error as Error).message}. Nothing was recorded.
                      </span>
                    )}
                    {createRecord.isSuccess && (
                      <span className="text-xs text-emerald-700">
                        Saved as a progress entry for {childName}.
                      </span>
                    )}
                  </div>
                )}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
      <CaraPanel
        mode="assist"
        pageContext="Progress & Outcomes — goals, milestones, outcome scores, SDQ scores, wellbeing measures, educational progress, Reg 45 outcomes evidence, ILACS quality of care evidence"
        recordType="care_plan"
        className="mt-6"
      />
    </PageShell>
  );
}
