"use client";

// Record anything about a child. An incident goes to Incidents; everything else
// becomes a signed Care Event.

import {
  AlertTriangle, BookOpen, Clock, FileText, Heart, MessageCircle, Shield, Sparkles, Users,
} from "lucide-react";
import { EnterOnceIndicator } from "@/components/forms/enter-once-indicator";
import {
  initialsOf, RecordAnythingForm, type RecordAnythingHostProps, type RecordKind,
} from "@/components/forms/record-anything-form";
import { useChildren } from "@/components/young-people/child-select";
import { childDisplayName } from "@/lib/people/child-display-name";
import { classifyRecord, type ClassificationResult } from "@/lib/record-classifier/record-classifier";
import { destinationsFor, isSerious } from "@/lib/recording/anything-types";

const KINDS: Record<string, RecordKind> = {
  daily_log: { icon: FileText, color: "text-blue-600", bg: "bg-blue-50", label: "Daily Log" },
  incident: { icon: AlertTriangle, color: "text-red-600", bg: "bg-red-50", label: "Incident" },
  safeguarding_concern: { icon: Shield, color: "text-red-700", bg: "bg-red-100", label: "Safeguarding Concern" },
  missing_from_care: { icon: AlertTriangle, color: "text-red-600", bg: "bg-red-50", label: "Missing from Care" },
  restraint: { icon: Shield, color: "text-orange-600", bg: "bg-orange-50", label: "Physical Intervention" },
  health_update: { icon: Heart, color: "text-emerald-600", bg: "bg-emerald-50", label: "Health Update" },
  education_update: { icon: BookOpen, color: "text-purple-600", bg: "bg-purple-50", label: "Education Update" },
  family_contact: { icon: Users, color: "text-pink-600", bg: "bg-pink-50", label: "Family Contact" },
  key_work_session: { icon: MessageCircle, color: "text-violet-600", bg: "bg-violet-50", label: "Key Work Session" },
  welfare_check: { icon: Clock, color: "text-indigo-600", bg: "bg-indigo-50", label: "Welfare Check" },
};

const read = (text: string, chosenType: string | null) => classifyRecord(text, undefined, chosenType);
const whatHappens = (type: string, text: string, reading: ClassificationResult) => (
  <EnterOnceIndicator destinations={destinationsFor(type, text, isSerious(reading))} />
);

export function UniversalChildEntry({ childId, ...host }: RecordAnythingHostProps & { childId: string }) {
  const { children, isLoading } = useChildren({ includeFormer: true });
  const child = children.find((c) => c.id === childId);
  const name = isLoading ? "Loading…" : childDisplayName(child, "Name not available");

  return (
    <RecordAnythingForm
      {...host}
      name={name}
      badge={child ? initialsOf(name) : <Sparkles className="h-4 w-4" />}
      placeholder="Just tell us what happened, what you did, or what you noticed about this child today..."
      kinds={KINDS}
      read={read}
      whatHappens={whatHappens}
      about={{ child_id: childId }}
      inYourName="Saving signs this in your name."
      sourceModule="universal_child_entry"
    />
  );
}
