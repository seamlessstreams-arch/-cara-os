"use client";

// ══════════════════════════════════════════════════════════════════════════════
// CARA — WRITE, FINISH AND SUBMIT A CARE EVENT
//
// One dialog for a new entry and for one already saved as a draft, including
// the draft an amendment makes, so nothing staff start can be left stranded.
//
// It never says more than the server confirmed: a refusal stays on screen in
// the server's words with everything staff typed still in place, and an entry
// that was only partly added to the home's records says which parts are not.
// ══════════════════════════════════════════════════════════════════════════════

import React, { useMemo, useState } from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from "@/components/ui/dialog";
import {
  AlertCircle, AlertTriangle, ArrowLeft, BarChart2, BookOpen, CheckCircle2, Eye,
  FileText, FolderOpen, ListChecks, Loader2, Route, Shield, Zap,
} from "lucide-react";
import { api } from "@/hooks/use-api";
import { toastInfo } from "@/lib/toast";
import { cn, todayStr } from "@/lib/utils";
import { errorMessage } from "@/lib/http/error-message";
import { classifyCareEvent, type ClassificationResult } from "@/lib/care-events/routing-engine";
import {
  CARE_EVENT_CATEGORY_LABEL, ROUTE_TYPE_LABEL,
  type CareEvent, type CareEventCategory, type EvidencePrompt, type RouteType, type RoutingSummary,
} from "@/types/care-events";

const NO_CHILD = "none";
const CATEGORIES = Object.entries({
  ...CARE_EVENT_CATEGORY_LABEL, complaint: "Complaint / Request", food: "Food / Nutrition",
}) as [CareEventCategory, string][];

// ── What staff have typed ─────────────────────────────────────────────────────

interface EntryForm {
  title: string;
  content: string;
  category: CareEventCategory;
  /** "" until somebody chooses; NO_CHILD is a choice. */
  child_id: string;
  event_date: string;
  event_time: string;
  mood_score: string;
  is_significant: boolean;
}

const blankForm = (): EntryForm => ({
  title: "", content: "", category: "general", child_id: "",
  event_date: todayStr(), event_time: new Date().toTimeString().slice(0, 5), mood_score: "", is_significant: false,
});

const formFrom = (e: CareEvent): EntryForm => ({
  title: e.title, content: e.content, category: e.category, child_id: e.child_id ?? NO_CHILD,
  event_date: e.event_date, event_time: e.event_time ?? "",
  mood_score: e.mood_score === null ? "" : String(e.mood_score), is_significant: e.is_significant,
});

const sameForm = (a: EntryForm, b: EntryForm) =>
  (Object.keys(a) as (keyof EntryForm)[]).every((k) => a[k] === b[k]);

const answersFrom = (e: CareEvent | null): Record<string, string> =>
  Object.fromEntries((e?.evidence_prompts ?? []).map((p) => [p.id, p.answer ?? ""]));

/** A request that never got an answer rejects with a TypeError. */
const whatWentWrong = (err: unknown): string =>
  err instanceof TypeError
    ? "Cara couldn't be reached. Check the internet connection and try again. What you typed is still here."
    : errorMessage(err, "Something went wrong. Please try again.");

// ── What will happen ──────────────────────────────────────────────────────────

const ROUTE_ICONS: Partial<Record<RouteType, React.ReactNode>> = {
  management_oversight: <AlertCircle className="w-3.5 h-3.5 text-amber-600" />,
  reg40_triage: <Shield className="w-3.5 h-3.5 text-red-600" />,
  reg45_evidence: <BookOpen className="w-3.5 h-3.5 text-indigo-600" />,
  annex_a_evidence: <FileText className="w-3.5 h-3.5 text-purple-600" />,
  filing_cabinet: <FolderOpen className="w-3.5 h-3.5 text-orange-600" />,
  safeguarding_record: <Shield className="w-3.5 h-3.5 text-red-700" />,
};

function RoutingPreviewPanel({ preview, hasChild, questions }: { preview: ClassificationResult; hasChild: boolean; questions: EvidencePrompt[] }) {
  const required = questions.filter((q) => q.required).length;
  return (
    <div className="space-y-4">
      <div className="rounded-lg border border-blue-100 bg-blue-50 px-4 py-3">
        <div className="flex items-start gap-2">
          <Route className="w-4 h-4 text-blue-600 mt-0.5 shrink-0" />
          <div>
            <p className="text-sm font-medium text-blue-800">Routing preview</p>
            <p className="text-xs text-blue-600 mt-0.5">
              Saved as a draft. When you submit it, Cara will update {preview.routes.length} area{preview.routes.length !== 1 ? "s" : ""}.
            </p>
          </div>
        </div>
      </div>

      {!hasChild && (
        <p className="text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded px-3 py-2">
          No young person is selected, so nothing will be added to a child&apos;s own record.
        </p>
      )}

      <div className="space-y-1.5">
        {preview.routes.map((route) => (
          <div key={route} className="flex items-center gap-2 text-sm text-slate-700 bg-slate-50 rounded px-3 py-2">
            {ROUTE_ICONS[route] ?? <Zap className="w-3.5 h-3.5 text-slate-400" />}
            <span>{ROUTE_TYPE_LABEL[route] ?? route}</span>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap gap-1.5">
        {preview.requires_manager_review && (
          <span className="inline-flex items-center gap-1 text-xs bg-amber-50 text-amber-700 border border-amber-200 rounded px-2 py-1">
            <AlertCircle className="w-3 h-3" /> Manager review required
          </span>
        )}
        {preview.requires_reg40_triage && (
          <span className="inline-flex items-center gap-1 text-xs bg-red-50 text-red-700 border border-red-200 rounded px-2 py-1">
            <Shield className="w-3 h-3" /> Regulation 40 triage required
          </span>
        )}
        {preview.contributes_to_reg45 && (
          <span className="inline-flex items-center gap-1 text-xs bg-indigo-50 text-indigo-700 border border-indigo-200 rounded px-2 py-1">
            <BookOpen className="w-3 h-3" /> Reg 45 evidence suggested
          </span>
        )}
        {preview.contributes_to_annex_a && (
          <span className="inline-flex items-center gap-1 text-xs bg-purple-50 text-purple-700 border border-purple-200 rounded px-2 py-1">
            <FileText className="w-3 h-3" /> Annex A evidence suggested
          </span>
        )}
      </div>

      {required > 0 && (
        <div className="text-xs text-slate-500 flex items-center gap-1.5">
          <ListChecks className="w-3.5 h-3.5" />
          {required} evidence question{required !== 1 ? "s" : ""} to answer before you can submit.
        </div>
      )}
    </div>
  );
}

// ── What did happen ───────────────────────────────────────────────────────────

interface RoutingResult {
  success: boolean;
  routes_failed: number;
  routing_summary: RoutingSummary;
  routing_summary_text: string;
  errors: Array<{ route: RouteType; error: string }>;
}

const isFinished = (r: RoutingResult) => r.success && r.routes_failed === 0;

function RoutingResultBanner({ result, eventId }: { result: RoutingResult; eventId: string }) {
  const finished = isFinished(result);
  const { records_updated, tasks_created, reg45_count, annex_a_count, areas_updated } = result.routing_summary;
  const stats = [
    records_updated ? `${records_updated} record${records_updated !== 1 ? "s" : ""} updated` : null,
    tasks_created ? `${tasks_created} task${tasks_created !== 1 ? "s" : ""} created` : null,
    reg45_count ? `${reg45_count} Reg 45 evidence suggestion${reg45_count !== 1 ? "s" : ""}` : null,
    annex_a_count ? `${annex_a_count} Annex A update${annex_a_count !== 1 ? "s" : ""}` : null,
  ].filter(Boolean);

  return (
    <div className="space-y-3">
      <div role="status" className={cn("rounded-lg border p-4", finished ? "border-emerald-200 bg-emerald-50" : "border-amber-300 bg-amber-50")}>
        <div className="flex items-start gap-3">
          {finished
            ? <CheckCircle2 className="w-5 h-5 text-emerald-600 mt-0.5 shrink-0" />
            : <AlertTriangle className="w-5 h-5 text-amber-600 mt-0.5 shrink-0" />}
          <div>
            <p className={cn("text-sm font-medium", finished ? "text-emerald-800" : "text-amber-900")}>{result.routing_summary_text}</p>
            {areas_updated.length > 0 && (
              <p className={cn("text-xs mt-1", finished ? "text-emerald-600" : "text-amber-800")}>Areas updated: {areas_updated.join(", ")}</p>
            )}
            {result.errors.length > 0 && (
              <ul className="mt-2 space-y-1 text-xs text-amber-900">
                {result.errors.map((e) => (
                  <li key={e.route}><strong>Not updated — {ROUTE_TYPE_LABEL[e.route] ?? e.route}:</strong> {e.error}</li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </div>
      {stats.length > 0 && (
        <div className="grid grid-cols-2 gap-2">
          {stats.map((s) => (
            <div key={s} className="flex items-center gap-2 bg-slate-50 rounded px-3 py-2 text-xs text-slate-700">
              <BarChart2 className="w-3.5 h-3.5 text-slate-400" />
              {s}
            </div>
          ))}
        </div>
      )}
      <div className="flex flex-wrap gap-1.5 pt-1">
        {[
          { label: "Open this entry", href: `/care-events/${eventId}` },
          { label: "Reg 45 Evidence", href: "/regulation-45" },
          { label: "Annex A", href: "/annex-a" },
          { label: "Filing Cabinet", href: "/filing-cabinet" },
          { label: "Management Oversight", href: "/management-oversight" },
        ].map((link) => (
          <Link
            key={link.href}
            href={link.href}
            className="text-xs text-indigo-600 hover:text-indigo-800 border border-indigo-100 bg-indigo-50 rounded px-2 py-0.5 hover:bg-indigo-100 transition-colors"
          >
            {link.label} →
          </Link>
        ))}
      </div>
    </div>
  );
}

// ── The dialog ────────────────────────────────────────────────────────────────

type Step = "write" | "preview" | "questions" | "done";

/** Mount it to open it, and unmount it in `onClose`: every opening starts clean. */
export function CareEventDialog({ draft = null, onClose }: { draft?: CareEvent | null; onClose: () => void }) {
  const qc = useQueryClient();
  const { data: children } = useQuery({
    queryKey: ["young-people", "current"],
    queryFn: () => api.get<{ data: { id: string; first_name: string; last_name: string }[] }>("/young-people?status=current"),
  });

  const [step, setStep] = useState<Step>("write");
  const [form, setForm] = useState<EntryForm>(() => (draft ? formFrom(draft) : blankForm()));
  /** The entry as the server last stored it. Null until it has been. */
  const [saved, setSaved] = useState<CareEvent | null>(draft);
  const [answers, setAnswers] = useState<Record<string, string>>(() => answersFrom(draft));
  const [result, setResult] = useState<RoutingResult | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const preview = useMemo(() => (saved ? classifyCareEvent(saved) : null), [saved]);
  const questions = saved?.evidence_prompts ?? [];

  const change = (part: Partial<EntryForm>) => setForm((f) => ({ ...f, ...part }));

  function refreshEverywhere() {
    for (const key of ["care-events", "care-event", "care-event-audit", "dashboard", "reg45-evidence", "annex-a-evidence"]) {
      void qc.invalidateQueries({ queryKey: [key] });
    }
  }

  async function attempt(work: () => Promise<void>) {
    setBusy(true);
    setProblem(null);
    try {
      await work();
    } catch (err) {
      setProblem(whatWentWrong(err));
    } finally {
      setBusy(false);
    }
  }

  async function saveDraft() {
    if (!form.child_id) {
      setProblem("Choose a young person, or “Not specific to a child”.");
      return;
    }
    await attempt(async () => {
      if (!saved || !sameForm(form, formFrom(saved))) {
        const res = saved
          ? await api.patch<{ data: CareEvent }>(`/care-events/${saved.id}`, { action: "edit", ...form })
          : await api.post<{ data: CareEvent }>("/care-events", form);
        setSaved(res.data);
        setForm(formFrom(res.data));
        refreshEverywhere();
      }
      setStep("preview");
    });
  }

  async function submit() {
    if (!saved) return;
    if (questions.some((q) => q.required && !answers[q.id]?.trim())) {
      setProblem("Please answer the questions marked * before submitting.");
      return;
    }
    await attempt(async () => {
      const res = await api.patch<{ data: CareEvent; result: RoutingResult }>(`/care-events/${saved.id}`, {
        action: "submit", staff_signature: true, evidence_answers: answers,
      });
      setResult(res.result);
      setStep("done");
      refreshEverywhere();
    });
  }

  async function finishLater() {
    if (!saved) return;
    await attempt(async () => {
      if (step === "questions") {
        await api.patch(`/care-events/${saved.id}`, { action: "update_prompts", evidence_answers: answers });
      }
      refreshEverywhere();
      toastInfo("Saved as a draft", "It has not been submitted yet. Choose Continue on the Care Events page to finish it.");
      onClose();
    });
  }

  /** Closing part-way keeps the draft and the answers so far. If they cannot be
   *  saved the dialog says so, and closing again lets staff leave anyway. */
  function close() {
    if (busy) return;
    if ((step === "preview" || step === "questions") && !problem) void finishLater();
    else onClose();
  }

  const title: Record<Step, string> = {
    write: draft ? (draft.previous_version_id ? "Correct this entry" : "Finish this draft") : "New Care Event",
    preview: "Routing preview",
    questions: "Evidence questions",
    done: result && !isFinished(result) ? "Submitted, but not finished" : "Submitted",
  };
  const spinner = <Loader2 className="w-4 h-4 mr-2 animate-spin" />;
  /** A stray click or key must not throw away an account of what happened. */
  const onlyWhenDone = (e: { preventDefault: () => void }) => { if (step !== "done") e.preventDefault(); };

  return (
    <Dialog open onOpenChange={(open) => { if (!open) close(); }}>
      <DialogContent className="max-w-xl max-h-[85vh] overflow-y-auto" onInteractOutside={onlyWhenDone} onEscapeKeyDown={onlyWhenDone}>
        <DialogHeader>
          <DialogTitle>{title[step]}</DialogTitle>
        </DialogHeader>

        {step === "write" && (
          <div className="space-y-4 py-2">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label htmlFor="95a0-category" className="text-xs font-medium text-slate-600">Category *</label>
                <Select value={form.category} onValueChange={(v) => change({ category: v as CareEventCategory })}>
                  <SelectTrigger id="95a0-category">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {CATEGORIES.map(([value, label]) => (
                      <SelectItem key={value} value={value}>{label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <label htmlFor="95a0-young-person" className="text-xs font-medium text-slate-600">Young person *</label>
                <Select value={form.child_id} onValueChange={(v) => change({ child_id: v })}>
                  <SelectTrigger id="95a0-young-person">
                    <SelectValue placeholder="Select…" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NO_CHILD}>— Not specific to a child —</SelectItem>
                    {(children?.data ?? []).map((y) => (
                      <SelectItem key={y.id} value={y.id}>{y.first_name} {y.last_name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="space-y-1">
              <label htmlFor="95a0-title" className="text-xs font-medium text-slate-600">Title *</label>
              <Input id="95a0-title" value={form.title} onChange={(e) => change({ title: e.target.value })} placeholder="Brief summary" />
            </div>

            <div className="space-y-1">
              <label htmlFor="95a0-full-account" className="text-xs font-medium text-slate-600">Full account *</label>
              <Textarea id="95a0-full-account" rows={5} value={form.content} onChange={(e) => change({ content: e.target.value })} placeholder="Describe what happened, when, who was involved, what actions were taken…" />
            </div>

            <div className="grid grid-cols-3 gap-3">
              <div className="space-y-1">
                <label htmlFor="95a0-date" className="text-xs font-medium text-slate-600">Date</label>
                <Input id="95a0-date" type="date" max={todayStr()} value={form.event_date} onChange={(e) => change({ event_date: e.target.value })} />
              </div>
              <div className="space-y-1">
                <label htmlFor="95a0-time" className="text-xs font-medium text-slate-600">Time</label>
                <Input id="95a0-time" type="time" value={form.event_time} onChange={(e) => change({ event_time: e.target.value })} />
              </div>
              <div className="space-y-1">
                <label htmlFor="95a0-mood-1-10" className="text-xs font-medium text-slate-600">Mood (1–10)</label>
                <Input id="95a0-mood-1-10" type="number" min={1} max={10} step={1} value={form.mood_score} onChange={(e) => change({ mood_score: e.target.value })} placeholder="—" />
              </div>
            </div>

            <label className="flex items-center gap-2 text-sm text-slate-700 cursor-pointer">
              <input type="checkbox" checked={form.is_significant} onChange={(e) => change({ is_significant: e.target.checked })} className="rounded" />
              Mark as significant event
            </label>
          </div>
        )}

        {step === "preview" && preview && saved && (
          <div className="py-2">
            <RoutingPreviewPanel preview={preview} hasChild={saved.child_id !== null} questions={questions} />
          </div>
        )}

        {step === "questions" && (
          <div className="space-y-3 py-2">
            <p className="text-sm text-slate-600">Please answer these before submitting. Required questions are marked <span className="text-red-500">*</span></p>
            {questions.map((q) => (
              <div key={q.id} className="space-y-1">
                <label htmlFor={q.id} className="text-xs text-slate-600">
                  {q.question}
                  {q.required && <span className="text-red-500 ml-1">*</span>}
                </label>
                <Textarea
                  id={q.id}
                  rows={2}
                  value={answers[q.id] ?? ""}
                  onChange={(e) => setAnswers((a) => ({ ...a, [q.id]: e.target.value }))}
                  placeholder="Your answer…"
                  className="text-sm"
                />
              </div>
            ))}
          </div>
        )}

        {step === "done" && result && saved && (
          <div className="py-2">
            <RoutingResultBanner result={result} eventId={saved.id} />
          </div>
        )}

        {problem && (
          <div role="alert" className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-sm text-red-800">
            <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
            <span>{problem}</span>
          </div>
        )}
        {(step === "questions" || (step === "preview" && questions.length === 0)) && (
          <p className="text-xs text-slate-500">Submitting signs this entry in your name.</p>
        )}

        <DialogFooter>
          {step === "write" && (
            <>
              <Button variant="outline" onClick={close} disabled={busy}>Cancel</Button>
              <Button onClick={saveDraft} disabled={busy || !form.title.trim() || !form.content.trim()}>
                {busy ? spinner : <Eye className="w-4 h-4 mr-2" />}
                Preview routing
              </Button>
            </>
          )}
          {(step === "preview" || step === "questions") && (
            <>
              <Button variant="ghost" onClick={() => { setProblem(null); setStep(step === "questions" ? "preview" : "write"); }} disabled={busy}>
                <ArrowLeft className="w-4 h-4 mr-2" /> Back
              </Button>
              <Button variant="outline" onClick={finishLater} disabled={busy}>Finish later</Button>
              {step === "preview" && questions.length > 0 ? (
                <Button onClick={() => setStep("questions")} disabled={busy}>
                  <CheckCircle2 className="w-4 h-4 mr-2" /> Answer evidence questions
                </Button>
              ) : (
                <Button onClick={submit} disabled={busy}>
                  {busy ? spinner : <CheckCircle2 className="w-4 h-4 mr-2" />}
                  Submit &amp; route
                </Button>
              )}
            </>
          )}
          {step === "done" && <Button variant="outline" onClick={onClose}>Close</Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
