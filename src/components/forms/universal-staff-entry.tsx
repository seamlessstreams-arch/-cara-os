"use client";

// Record anything about a colleague. It is kept as a staff note.

import { AlertTriangle, ClipboardList, Eye, GraduationCap, Heart, User } from "lucide-react";
import {
  initialsOf, RecordAnythingForm, type RecordAnythingHostProps, type RecordKind,
} from "@/components/forms/record-anything-form";
import { NoteInfo } from "@/components/forms/recorded-notes";
import { useStaff, useStaffName } from "@/components/staff/staff-select";
import { classifyStaffRecord, type StaffClassificationResult } from "@/lib/record-classifier/staff-record-classifier";

const KINDS: Record<string, RecordKind> = {
  supervision: { icon: ClipboardList, color: "text-blue-600", bg: "bg-blue-50", label: "Supervision" },
  training_record: { icon: GraduationCap, color: "text-purple-600", bg: "bg-purple-50", label: "Training" },
  observation: { icon: Eye, color: "text-teal-600", bg: "bg-teal-50", label: "Practice Observation" },
  wellbeing_check: { icon: Heart, color: "text-pink-600", bg: "bg-pink-50", label: "Wellbeing Check-In" },
  performance_support: { icon: AlertTriangle, color: "text-amber-600", bg: "bg-amber-50", label: "Performance Support" },
};

const read = (text: string, chosenType: string | null) => classifyStaffRecord(text, undefined, chosenType);
const whatHappens = (type: string, _text: string, reading: StaffClassificationResult) => (
  <NoteInfo kind={type} urgent={reading.requires_immediate_action}>
    Kept as a staff note. Only you and the people who manage staff can read it, not the person it is about.
  </NoteInfo>
);

export function UniversalStaffEntry({ staffId, ...host }: RecordAnythingHostProps & { staffId: string }) {
  const { staff, isLoading } = useStaff();
  const nameOf = useStaffName();
  const known = staff.some((s) => s.id === staffId);
  const name = isLoading ? "Loading…" : known ? nameOf(staffId) : "Name not available";

  return (
    <RecordAnythingForm
      {...host}
      name={name}
      badge={known ? initialsOf(name) : <User className="h-4 w-4" />}
      placeholder="Record anything about this staff member — a supervision, training completed, an observation, a wellbeing check, or a concern..."
      kinds={KINDS}
      read={read}
      whatHappens={whatHappens}
      about={{ subject_staff_id: staffId }}
      inYourName="This is saved in your name."
      sourceModule="universal_staff_entry"
    />
  );
}
