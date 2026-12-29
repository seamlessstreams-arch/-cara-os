"use client";

// ══════════════════════════════════════════════════════════════════════════════
// HR — LETTER GENERATOR (UI)
//
// Pick a letter type, fill in the context, generate the draft, see the HR
// Process Guardian's review, edit if needed, approve it, and record that it was
// sent. The server decides who can do each step, and won't let a letter the
// Guardian says not to approve yet through without the RI's written reason.
// ══════════════════════════════════════════════════════════════════════════════

import { useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { PageShell } from "@/components/ui/page-shell";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { SavedForPerson, savedKey, SignedInAs, useHrActor } from "@/components/hr/hr-work";
import { StaffSelect } from "@/components/staff/staff-select";
import { api } from "@/hooks/use-api";
import { errorMessage } from "@/lib/http/error-message";
import { staffNameOrText } from "@/lib/seed-data";
import { cn, formatDate } from "@/lib/utils";
import {
  Sparkles,
  Loader2,
  AlertTriangle,
  CheckCircle2,
  Send,
  Pencil,
  XCircle,
  ShieldCheck,
  Mail,
  Scale,
} from "lucide-react";

const LETTER_TYPES = [
  { value: "investigation_invite", label: "Investigation invite" },
  { value: "witness_invite", label: "Witness invite" },
  { value: "disciplinary_invite", label: "Disciplinary invite" },
  { value: "grievance_invite", label: "Grievance invite" },
  { value: "suspension", label: "Suspension" },
  { value: "suspension_review", label: "Suspension review" },
  { value: "no_further_action", label: "No further action" },
  { value: "informal_concern", label: "Informal concern note" },
  { value: "written_warning", label: "Written warning" },
  { value: "final_written_warning", label: "Final written warning" },
  { value: "dismissal", label: "Dismissal" },
  { value: "appeal_invite", label: "Appeal invite" },
  { value: "appeal_outcome", label: "Appeal outcome" },
  { value: "probation_review", label: "Probation review" },
  { value: "probation_extension", label: "Probation extension" },
  { value: "probation_confirmation", label: "Probation confirmation" },
  { value: "failed_probation", label: "Failed probation" },
  { value: "sickness_meeting", label: "Sickness meeting" },
  { value: "welfare_meeting", label: "Welfare meeting" },
  { value: "occupational_health_referral", label: "Occupational health referral" },
  { value: "return_to_work_outcome", label: "Return to work outcome" },
  { value: "capability_meeting", label: "Capability meeting" },
  { value: "performance_improvement_plan", label: "Performance improvement plan" },
  { value: "mediation_invite", label: "Mediation invite" },
  { value: "whistleblowing_acknowledgement", label: "Whistleblowing acknowledgement" },
  { value: "safeguarding_allegation_holding", label: "Safeguarding allegation holding" },
];

interface Flag {
  category: string;
  severity: "info" | "advisory" | "warning" | "block";
  message: string;
  suggestion?: string;
}

interface GuardianReview {
  fairnessScore: number;
  fairnessJudgement: "safe_to_approve" | "review_recommended" | "do_not_approve_yet";
  flags: Flag[];
  proportionality: { rating: string; rationale: string };
  rightsCheck: {
    rightToBeAccompanied: boolean;
    appealRightsCommunicated: boolean;
    representationOffered: boolean;
    rationale: string;
  };
  suggestedSaferWording?: string;
  caraConfidence: number;
  llmUsed: boolean;
}

interface Letter {
  id?: string;
  letter_type: string;
  status: string;
  draft_body: string;
  approved_body?: string | null;
  approved_by?: string | null;
  approved_at?: string | null;
  sent_at?: string | null;
}

interface Result {
  letter: Letter;
  guardianReview?: GuardianReview;
  persisted: boolean;
}

const LETTERS = "/api/hr/letters";

const typeLabel = (type?: string) => LETTER_TYPES.find((t) => t.value === type)?.label ?? "Letter";

/** Where a letter has got to. */
function progress(letter: Letter): string {
  const approved = letter.approved_by ? `Approved by ${staffNameOrText(letter.approved_by)} on ${formatDate(letter.approved_at)}.` : "";
  if (letter.status === "sent") return `${approved} Marked as sent on ${formatDate(letter.sent_at)}.`;
  if (letter.status === "withdrawn") return "This letter has been withdrawn.";
  return approved || "This letter is waiting for approval.";
}

const DONE = { edit: "The new wording is saved.", approve: "Approved.", send: "Marked as sent.", withdraw: "Withdrawn." };

const JUDGEMENT_COLOUR: Record<GuardianReview["fairnessJudgement"], string> = {
  safe_to_approve: "bg-emerald-100 text-emerald-800 border-emerald-200",
  review_recommended: "bg-amber-100 text-amber-800 border-amber-200",
  do_not_approve_yet: "bg-red-100 text-red-800 border-red-200",
};

const SEVERITY_COLOUR: Record<Flag["severity"], string> = {
  info: "bg-slate-100 text-[var(--cs-text-secondary)] border-[var(--cs-border)]",
  advisory: "bg-blue-100 text-blue-800 border-blue-200",
  warning: "bg-amber-100 text-amber-800 border-amber-200",
  block: "bg-red-100 text-red-800 border-red-200",
};

export default function HrLettersPage() {
  const actor = useHrActor();
  const queryClient = useQueryClient();

  // Letter selection
  const [letterType, setLetterType] = useState("disciplinary_invite");
  const [staffId, setStaffId] = useState("");
  const [caseId, setCaseId] = useState("");

  // Letter context
  const [recipientName, setRecipientName] = useState("");
  const [homeName, setHomeName] = useState("");
  const [meetingDate, setMeetingDate] = useState("");
  const [meetingTime, setMeetingTime] = useState("");
  const [meetingLocation, setMeetingLocation] = useState("");
  const [managerName, setManagerName] = useState("");
  const [managerRole, setManagerRole] = useState("Registered Manager");
  const [contactName, setContactName] = useState("");
  const [contactDetails, setContactDetails] = useState("");
  const [effectiveFromDate, setEffectiveFromDate] = useState("");
  const [reviewDate, setReviewDate] = useState("");
  const [appealDeadlineDays, setAppealDeadlineDays] = useState(5);
  const [concernNarrative, setConcernNarrative] = useState("");
  const [outcomeNarrative, setOutcomeNarrative] = useState("");
  const [basisNarrative, setBasisNarrative] = useState("");
  const [improvementsExpected, setImprovementsExpected] = useState("");
  const [supportProvided, setSupportProvided] = useState("");

  // Engine state
  const [generating, setGenerating] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Decision state
  const [editedBody, setEditedBody] = useState("");
  const [editing, setEditing] = useState(false);
  const [seniorRiskAcceptance, setSeniorRiskAcceptance] = useState("");
  const [decisionPending, setDecisionPending] = useState<null | string>(null);
  const [decisionMessage, setDecisionMessage] = useState<string | null>(null);

  const canGenerate = useMemo(() => staffId.length > 0 && recipientName.trim().length > 0, [staffId, recipientName]);

  async function handleGenerate() {
    setGenerating(true);
    setError(null);
    setResult(null);
    setDecisionMessage(null);
    try {
      const { data, not_updated = [] } = await api.post<{ data: Result; not_updated?: string[] }>(LETTERS, {
        letterType,
        staffId,
        caseId: caseId.trim() || undefined,
        letterContext: {
          recipientName: recipientName.trim(),
          homeName: homeName.trim() || undefined,
          caseRefDisplay: caseId.trim() || undefined,
          meetingDate: meetingDate || undefined,
          meetingTime: meetingTime || undefined,
          meetingLocation: meetingLocation || undefined,
          managerName: managerName.trim() || undefined,
          managerRole: managerRole.trim() || undefined,
          contactName: contactName.trim() || undefined,
          contactDetails: contactDetails.trim() || undefined,
          effectiveFromDate: effectiveFromDate || undefined,
          reviewDate: reviewDate || undefined,
          appealDeadlineDays: Number.isFinite(appealDeadlineDays) ? appealDeadlineDays : 5,
          concernNarrative: concernNarrative.trim() || undefined,
          outcomeNarrative: outcomeNarrative.trim() || undefined,
          basisNarrative: basisNarrative.trim() || undefined,
          improvementsExpected: improvementsExpected.trim() || undefined,
          supportProvided: supportProvided.trim() || undefined,
        },
      });
      show(data, not_updated.join(" "));
      queryClient.invalidateQueries({ queryKey: savedKey(LETTERS, staffId) });
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setGenerating(false);
    }
  }

  function show(next: Result, message = "") {
    setResult(next);
    setEditedBody(next.letter.approved_body || next.letter.draft_body);
    setEditing(false);
    setSeniorRiskAcceptance("");
    setDecisionMessage(message || null);
  }

  async function openSaved(id: string) {
    setError(null);
    try {
      show((await api.get<{ data: Result }>(`${LETTERS}?id=${encodeURIComponent(id)}`)).data);
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  async function decide(decision: keyof typeof DONE) {
    if (!result) return;
    setDecisionPending(decision);
    setDecisionMessage(null);
    try {
      const { data, not_updated = [] } = await api.patch<{ data: { letter: Letter }; not_updated?: string[] }>(LETTERS, {
        letterId: result.letter.id,
        decision,
        editedBody: decision === "edit" || decision === "approve" ? editedBody : undefined,
        seniorRiskAcceptance: seniorRiskAcceptance.trim() || undefined,
      });
      show({ ...result, letter: data.letter }, [DONE[decision], ...not_updated].join(" "));
      queryClient.invalidateQueries({ queryKey: savedKey(LETTERS, staffId) });
    } catch (e) {
      setDecisionMessage(errorMessage(e));
    } finally {
      setDecisionPending(null);
    }
  }

  const guardian = result?.guardianReview;
  const open = !!result && ["cara_draft", "manager_review"].includes(result.letter.status);
  const approved = result?.letter.status === "approved";
  const blocking = open && guardian?.fairnessJudgement === "do_not_approve_yet";
  // The demo shows a letter but doesn't keep it, so there is nothing to decide on.
  const busy = decisionPending !== null || !result?.letter.id;

  return (
    <PageShell title="HR — Letter Generator">
      <div className="mb-6 flex items-start gap-3 rounded-lg border border-[var(--cs-cara-gold-soft)] bg-[var(--cs-cara-gold-bg)] p-4 text-sm text-[var(--cs-navy)]">
        <Sparkles className="h-5 w-5 mt-0.5 text-[var(--cs-cara-gold)]" />
        <div>
          <div className="font-semibold">Cara suggested draft, never final</div>
          <p className="text-[var(--cs-navy)]">
            Pick a letter type, fill in the context, and Cara will produce a starting-point draft and run it through
            the HR Process Guardian. The Guardian checks fairness, ACAS alignment, safeguarding handling,
            proportionality, discrimination risk, evidence quality, representation rights, appeal rights, and the
            wording itself. While the Guardian says not to approve a letter yet, only the Responsible Individual
            can approve it, with a written reason. Cara doesn&apos;t send letters: print or email it yourself, then
            mark it as sent here.
          </p>
        </div>
      </div>

      <Card className="mb-6">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Mail className="h-4 w-4 text-[var(--cs-cara-gold)]" /> Letter setup
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <SignedInAs needs="letter.draft" />
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            <div>
              <label htmlFor="6a1d-letter-type" className="block text-xs font-semibold text-[var(--cs-text-secondary)] mb-1">Letter type</label>
              <Select value={letterType} onValueChange={setLetterType}>
                <SelectTrigger id="6a1d-letter-type"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {LETTER_TYPES.map((t) => (
                    <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div>
              <label htmlFor="6a1d-staff-id" className="block text-xs font-semibold text-[var(--cs-text-secondary)] mb-1">Member of staff *</label>
              <StaffSelect id="6a1d-staff-id" value={staffId} onChange={setStaffId} includeFormer />
            </div>
            <div>
              <label htmlFor="6a1d-case-id-optional" className="block text-xs font-semibold text-[var(--cs-text-secondary)] mb-1">Case reference (optional)</label>
              <Input id="6a1d-case-id-optional" value={caseId} onChange={(e) => setCaseId(e.target.value)} />
            </div>
          </div>
          {actor.can("case.read") ? (
            <SavedForPerson path={LETTERS} staffId={staffId} what="letters" label={(item) => typeLabel(item.letter_type)} onOpen={openSaved} />
          ) : null}

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            <Field label="Recipient's name *" value={recipientName} onChange={setRecipientName} />
            <Field label="Home's name" value={homeName} onChange={setHomeName} />
            <Field label="Manager's name" value={managerName} onChange={setManagerName} />
            <Field label="Manager's role" value={managerRole} onChange={setManagerRole} />
            <Field label="Contact's name (welfare or questions)" value={contactName} onChange={setContactName} />
            <Field label="Contact's details" value={contactDetails} onChange={setContactDetails} />
            <Field label="Meeting date" type="date" value={meetingDate} onChange={setMeetingDate} />
            <Field label="Meeting time" type="time" value={meetingTime} onChange={setMeetingTime} />
            <Field label="Meeting place" value={meetingLocation} onChange={setMeetingLocation} />
            <Field label="Takes effect from" type="date" value={effectiveFromDate} onChange={setEffectiveFromDate} />
            <Field label="Review date" type="date" value={reviewDate} onChange={setReviewDate} />
            <Field label="Days to appeal" type="number" value={String(appealDeadlineDays)} onChange={(v) => setAppealDeadlineDays(Math.max(1, parseInt(v || "5", 10)))} />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            <div>
              <label htmlFor="6a1d-concern-narrative" className="block text-xs font-semibold text-[var(--cs-text-secondary)] mb-1">Concern narrative</label>
              <Textarea id="6a1d-concern-narrative" value={concernNarrative} onChange={(e) => setConcernNarrative(e.target.value)} className="min-h-[80px] text-sm" />
            </div>
            <div>
              <label htmlFor="6a1d-outcome-narrative" className="block text-xs font-semibold text-[var(--cs-text-secondary)] mb-1">Outcome narrative</label>
              <Textarea id="6a1d-outcome-narrative" value={outcomeNarrative} onChange={(e) => setOutcomeNarrative(e.target.value)} className="min-h-[80px] text-sm" />
            </div>
            <div>
              <label htmlFor="6a1d-basis-narrative" className="block text-xs font-semibold text-[var(--cs-text-secondary)] mb-1">Basis narrative</label>
              <Textarea id="6a1d-basis-narrative" value={basisNarrative} onChange={(e) => setBasisNarrative(e.target.value)} className="min-h-[80px] text-sm" />
            </div>
            <div>
              <label htmlFor="6a1d-improvements-expected" className="block text-xs font-semibold text-[var(--cs-text-secondary)] mb-1">Improvements expected</label>
              <Textarea id="6a1d-improvements-expected" value={improvementsExpected} onChange={(e) => setImprovementsExpected(e.target.value)} className="min-h-[80px] text-sm" />
            </div>
            <div className="lg:col-span-2">
              <label htmlFor="6a1d-support-that-will-be-provided" className="block text-xs font-semibold text-[var(--cs-text-secondary)] mb-1">Support that will be provided</label>
              <Textarea id="6a1d-support-that-will-be-provided" value={supportProvided} onChange={(e) => setSupportProvided(e.target.value)} className="min-h-[80px] text-sm" />
            </div>
          </div>

          <div className="flex items-center justify-end gap-2">
            <Button onClick={handleGenerate} disabled={!canGenerate || generating || !actor.can("letter.draft")} className="gap-2">
              {generating ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
              {generating ? "Generating..." : "Generate draft and run Guardian"}
            </Button>
          </div>
          {error ? (
            <div className="flex items-center gap-2 text-sm text-red-700 bg-red-50 border border-red-200 rounded-md px-3 py-2">
              <AlertTriangle className="h-4 w-4" /> {error}
            </div>
          ) : null}
        </CardContent>
      </Card>

      {result ? (
        <>
          {/* Guardian summary tiles */}
          {guardian ? (
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
              <Card>
                <CardContent className="p-4">
                  <div className="text-xs uppercase text-[var(--cs-text-muted)] mb-1">Fairness score</div>
                  <div className="text-3xl font-semibold text-[var(--cs-navy)]">{guardian.fairnessScore}<span className="text-base text-[var(--cs-text-muted)]">/100</span></div>
                </CardContent>
              </Card>
              <Card>
                <CardContent className="p-4">
                  <div className="text-xs uppercase text-[var(--cs-text-muted)] mb-1">Judgement</div>
                  <Badge className={cn("border", JUDGEMENT_COLOUR[guardian.fairnessJudgement])}>
                    {guardian.fairnessJudgement.replace(/_/g, " ")}
                  </Badge>
                </CardContent>
              </Card>
              <Card>
                <CardContent className="p-4">
                  <div className="text-xs uppercase text-[var(--cs-text-muted)] mb-1">Proportionality</div>
                  <div className="text-sm text-[var(--cs-navy)]">{guardian.proportionality.rating}</div>
                  <div className="text-xs text-[var(--cs-text-muted)] mt-0.5 line-clamp-2">{guardian.proportionality.rationale}</div>
                </CardContent>
              </Card>
              <Card>
                <CardContent className="p-4">
                  <div className="text-xs uppercase text-[var(--cs-text-muted)] mb-1">Cara confidence</div>
                  <div className="text-3xl font-semibold text-[var(--cs-navy)]">{Math.round(guardian.caraConfidence * 100)}%</div>
                  <div className="text-xs text-[var(--cs-text-muted)] mt-0.5">{guardian.llmUsed ? "LLM-enhanced" : "Deterministic only"}</div>
                </CardContent>
              </Card>
            </div>
          ) : null}

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 mb-6">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center justify-between gap-2 text-base">
                  <span className="flex items-center gap-2">
                    <Mail className="h-4 w-4 text-[var(--cs-cara-gold)]" /> Draft letter
                  </span>
                  {open ? (
                    <Button variant="outline" size="sm" onClick={() => setEditing((v) => !v)} className="gap-1.5">
                      <Pencil className="h-3.5 w-3.5" /> {editing ? "Stop editing" : "Edit"}
                    </Button>
                  ) : null}
                </CardTitle>
              </CardHeader>
              <CardContent>
                {editing ? (
                  <Textarea value={editedBody} onChange={(e) => setEditedBody(e.target.value)} className="min-h-[360px] text-sm" />
                ) : (
                  <pre className="whitespace-pre-wrap text-sm text-[var(--cs-navy)] font-sans">{editedBody}</pre>
                )}
              </CardContent>
            </Card>

            <div className="space-y-4">
              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2 text-base">
                    <ShieldCheck className="h-4 w-4 text-[var(--cs-text-muted)]" /> Rights check
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  {guardian ? (
                    <ul className="text-sm space-y-1.5">
                      <RightsLine label="Right to be accompanied" ok={guardian.rightsCheck.rightToBeAccompanied} />
                      <RightsLine label="Appeal rights communicated" ok={guardian.rightsCheck.appealRightsCommunicated} />
                      <RightsLine label="Representation offered" ok={guardian.rightsCheck.representationOffered} />
                    </ul>
                  ) : (
                    <p className="text-xs text-[var(--cs-text-muted)]">Guardian was not run.</p>
                  )}
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2 text-base">
                    <AlertTriangle className="h-4 w-4 text-amber-500" /> Flags
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  {!guardian ? (
                    <p className="text-xs text-[var(--cs-text-muted)]">Guardian was not run.</p>
                  ) : guardian.flags.length === 0 ? (
                    <p className="text-sm text-emerald-700">No issues flagged.</p>
                  ) : (
                    <ul className="space-y-3">
                      {guardian.flags.map((f, i) => (
                        <li key={i} className="border-l-2 pl-3" style={{ borderColor: f.severity === "block" ? "#fecaca" : f.severity === "warning" ? "#fde68a" : "#bfdbfe" }}>
                          <div className="flex items-center gap-2 mb-1 flex-wrap">
                            <Badge className={cn("border text-xs", SEVERITY_COLOUR[f.severity])}>{f.severity}</Badge>
                            <span className="text-xs text-[var(--cs-text-muted)]">{f.category}</span>
                          </div>
                          <p className="text-sm text-[var(--cs-navy)]">{f.message}</p>
                          {f.suggestion ? <p className="text-xs text-[var(--cs-text-secondary)] mt-1 italic">Suggestion: {f.suggestion}</p> : null}
                        </li>
                      ))}
                    </ul>
                  )}
                </CardContent>
              </Card>

              {open && guardian?.suggestedSaferWording ? (
                <Card>
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2 text-base">
                      <Scale className="h-4 w-4 text-[var(--cs-text-muted)]" /> Suggested safer wording
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    <pre className="whitespace-pre-wrap text-sm text-[var(--cs-navy)] font-sans">{guardian.suggestedSaferWording}</pre>
                    <Button variant="outline" size="sm" className="mt-3 gap-1.5" onClick={() => setEditedBody(guardian.suggestedSaferWording ?? editedBody)}>
                      <Pencil className="h-3.5 w-3.5" /> Use as draft
                    </Button>
                  </CardContent>
                </Card>
              ) : null}
            </div>
          </div>

          <Card className="mb-6">
            <CardHeader>
              <CardTitle className="text-base">Decision</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <p className="text-sm text-[var(--cs-text-secondary)]">
                {typeLabel(result.letter.letter_type)}. {result.persisted ? progress(result.letter) : "The demo doesn't keep letters, so there is nothing to approve here."}
              </p>

              {blocking ? (
                <div className="rounded-md border border-red-200 bg-red-50 p-3 space-y-2">
                  <div className="flex items-start gap-2 text-sm text-red-800">
                    <AlertTriangle className="h-4 w-4 mt-0.5" />
                    <div>
                      <div className="font-semibold">The Process Guardian says not to approve this yet</div>
                      <p>Change the wording and have it checked again, or the Responsible Individual can approve it as it stands with a written reason of at least 30 characters, which is kept.</p>
                    </div>
                  </div>
                  {actor.role === "ri" ? (
                    <Textarea
                      aria-label="Your reason for approving it as it stands"
                      value={seniorRiskAcceptance}
                      onChange={(e) => setSeniorRiskAcceptance(e.target.value)}
                      placeholder="As Responsible Individual, I have considered the Guardian's findings and accept the following residual risk because..."
                      className="min-h-[80px] text-sm"
                    />
                  ) : null}
                </div>
              ) : null}

              <div className="flex flex-wrap gap-2">
                {open ? (
                  <Button variant="outline" onClick={() => decide("edit")} disabled={busy || !actor.can("letter.draft") || editedBody === result.letter.draft_body} className="gap-1.5">
                    {decisionPending === "edit" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Pencil className="h-4 w-4" />}
                    Save new wording
                  </Button>
                ) : null}
                {open && actor.can("letter.approve") ? (
                  <Button onClick={() => decide("approve")} disabled={busy || (blocking && actor.role !== "ri")} className="gap-1.5 bg-emerald-600 hover:bg-emerald-700">
                    {decisionPending === "approve" ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
                    Approve
                  </Button>
                ) : null}
                {approved && actor.can("letter.send") ? (
                  <Button onClick={() => decide("send")} disabled={busy} className="gap-1.5">
                    {decisionPending === "send" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                    Mark as sent
                  </Button>
                ) : null}
                {(open && actor.can("letter.draft")) || (approved && actor.can("letter.approve")) ? (
                  <Button variant="outline" onClick={() => decide("withdraw")} disabled={busy} className="gap-1.5 border-red-200 text-red-700 hover:bg-red-50">
                    {decisionPending === "withdraw" ? <Loader2 className="h-4 w-4 animate-spin" /> : <XCircle className="h-4 w-4" />}
                    Withdraw
                  </Button>
                ) : null}
              </div>

              {decisionMessage ? (
                <div role="status" className="text-sm text-[var(--cs-text-secondary)] bg-slate-50 border border-[var(--cs-border)] rounded-md px-3 py-2">{decisionMessage}</div>
              ) : null}
            </CardContent>
          </Card>
        </>
      ) : (
        <Card>
          <CardContent className="p-6 text-sm text-[var(--cs-text-secondary)]">
            <p className="font-medium text-[var(--cs-navy)] mb-1">No letter open</p>
            <p>Pick a letter type and fill in the context. Cara generates a starting-point draft and runs it through the Process Guardian.</p>
          </CardContent>
        </Card>
      )}
    </PageShell>
  );
}

function Field({ label, value, onChange, type }: { label: string; value: string; onChange: (value: string) => void; type?: string }) {
  return (
    <label className="block text-xs font-semibold text-[var(--cs-text-secondary)]">
      {label}
      <Input type={type} value={value} onChange={(e) => onChange(e.target.value)} className="mt-1 font-normal" />
    </label>
  );
}

function RightsLine({ label, ok }: { label: string; ok: boolean }) {
  return (
    <li className="flex items-center gap-2">
      {ok ? <CheckCircle2 className="h-4 w-4 text-emerald-500" /> : <XCircle className="h-4 w-4 text-amber-500" />}
      <span className={cn("text-sm", ok ? "text-[var(--cs-navy)]" : "text-amber-800")}>{label}</span>
    </li>
  );
}
