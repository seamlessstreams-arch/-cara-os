"use client";

// ══════════════════════════════════════════════════════════════════════════════
// Cara Compose — worked example
//
// Demonstrates the ARIACompose widget against three of the most common
// children's-home long-text fields: a daily log entry, an incident note, and
// a management oversight comment. Any other module can drop CaraCompose into
// its existing forms with one line.
//
// All four flows go through:
//   POST /api/cara/generate        (server-side auth + permission + audit)
//   /api/cara/transcribe           (voice dictation, audio discarded after)
//   PATCH /api/cara/generate       (manager decision: approve / reject / edit)
// ══════════════════════════════════════════════════════════════════════════════

import { useState } from "react";
import { PageShell } from "@/components/ui/page-shell";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Sparkles, BookOpen, AlertTriangle } from "lucide-react";
import { CaraCompose } from "@/components/cara/cara-compose";
import { useAuthContext } from "@/contexts/auth-context";
import { useHomeId } from "@/lib/auth/use-home-id";
import { appRoleToCaraRole } from "@/lib/cara/cara-permissions";

export default function CaraComposePage() {
  const { currentUser, currentRole } = useAuthContext();
  const who = { actorUserId: currentUser?.id ?? "", actorRole: appRoleToCaraRole(currentRole), homeId: useHomeId() };

  const [dailyLog, setDailyLog] = useState("");
  const [incidentNotes, setIncidentNotes] = useState("");
  const [oversight, setOversight] = useState("");

  return (
    <PageShell title="Cara — Compose">
      <div className="mb-6 flex items-start gap-3 rounded-lg border border-[var(--cs-cara-gold-soft)] bg-[var(--cs-cara-gold-bg)] p-4 text-sm text-[var(--cs-navy)]">
        <Sparkles className="h-5 w-5 mt-0.5 text-[var(--cs-cara-gold)]" />
        <div>
          <div className="font-semibold">Cara suggested draft, never final</div>
          <p className="text-[var(--cs-navy)]">
            This page demonstrates the universal Cara layer in action. Each field
            below has the Cara microphone button and the Ask Cara command picker.
            Cara runs on the server, every output is labelled as a draft, and
            every approve, edit, reject or rewrite-request is audit-logged. The
            same widget drops into any long-text field across Cara.
          </p>
        </div>
      </div>

      {/* Daily log */}
      <Card className="mb-6">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <BookOpen className="h-4 w-4 text-blue-500" /> Daily log entry
          </CardTitle>
        </CardHeader>
        <CardContent>
          <CaraCompose
            value={dailyLog}
            onChange={setDailyLog}
            {...who}
            sourceModule="daily_log"
            sourceField="narrative"
            defaultCommand="professionalise_record"
            label="Narrative"
            placeholder="Write the daily log narrative, or tap the mic to dictate."
          />
        </CardContent>
      </Card>

      {/* Incident notes */}
      <Card className="mb-6">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <AlertTriangle className="h-4 w-4 text-amber-500" /> Incident notes
          </CardTitle>
        </CardHeader>
        <CardContent>
          <CaraCompose
            value={incidentNotes}
            onChange={setIncidentNotes}
            {...who}
            sourceModule="incident"
            sourceField="narrative"
            defaultCommand="draft_incident_record"
            commands={[
              { id: "draft_incident_record", label: "Draft incident record", permission: "cara.generate_drafts" },
              { id: "check_incident_chronology", label: "Check chronology", permission: "cara.analyse_risk" },
              { id: "incident_risk_analysis", label: "Risk analysis", permission: "cara.analyse_risk" },
              { id: "identify_missing_incident_information", label: "Missing information", permission: "cara.analyse_risk" },
              { id: "suggest_incident_follow_up_tasks", label: "Suggest follow-up tasks", permission: "cara.create_tasks" },
              { id: "draft_social_worker_update", label: "Draft SW update", permission: "cara.generate_drafts" },
              { id: "draft_parent_carer_update", label: "Draft parent / carer update", permission: "cara.generate_drafts" },
            ]}
            label="Notes"
            placeholder="Note what happened, who was involved, and when. Cara can structure this into an incident record."
          />
        </CardContent>
      </Card>

      {/* Management oversight */}
      <Card className="mb-6">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Sparkles className="h-4 w-4 text-[var(--cs-cara-gold)]" /> Management oversight comment
          </CardTitle>
        </CardHeader>
        <CardContent>
          <CaraCompose
            value={oversight}
            onChange={setOversight}
            {...who}
            sourceModule="management_oversight"
            sourceField="comment"
            defaultCommand="draft_management_oversight"
            commands={[
              { id: "draft_management_oversight", label: "Draft oversight", permission: "cara.generate_drafts" },
              { id: "improve_management_oversight", label: "Improve oversight", permission: "cara.rewrite" },
              { id: "review_management_oversight_quality", label: "Review oversight quality", permission: "cara.summarise" },
              { id: "check_oversight_reflection", label: "Check reflection", permission: "cara.summarise" },
              { id: "check_oversight_challenge", label: "Check challenge", permission: "cara.summarise" },
              { id: "check_oversight_child_focus", label: "Check child focus", permission: "cara.summarise" },
              { id: "identify_management_actions", label: "Identify management actions", permission: "cara.summarise" },
            ]}
            label="Oversight"
            placeholder="Note what you have read and what you want to say. Cara will draft a reflective oversight for you to review."
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Adoption pattern</CardTitle>
        </CardHeader>
        <CardContent className="text-sm text-[var(--cs-text-secondary)] space-y-2">
          <p>
            Drop <code className="text-xs bg-slate-100 rounded px-1 py-0.5">CaraCompose</code> into any existing
            form. Pass the actor identity and role from your auth context, the
            source module and field for audit linkage, and a default command
            appropriate to the field. The mic button and command picker hide
            automatically for roles that don&apos;t hold the required Cara
            permission.
          </p>
          <p>
            The same widget covers daily logs, incidents, key-work sessions,
            management oversight, complaints, supervision notes, return-to-work
            notes, audit responses, meeting minutes, and any other long-text
            field that benefits from dictation, drafting, or reviewing for tone
            and missing information.
          </p>
        </CardContent>
      </Card>
    </PageShell>
  );
}
