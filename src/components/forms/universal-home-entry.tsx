"use client";

// Record anything about the home. A repair goes on the maintenance list;
// everything else is kept as a home note.

import { useQuery } from "@tanstack/react-query";
import { Car, ClipboardCheck, FileText, Flame, Home, ShieldCheck, Wrench } from "lucide-react";
import {
  RecordAnythingForm, type RecordAnythingHostProps, type RecordKind,
} from "@/components/forms/record-anything-form";
import { NoteInfo } from "@/components/forms/recorded-notes";
import { api } from "@/hooks/use-api";
import { classifyHomeRecord, type HomeClassificationResult } from "@/lib/record-classifier/home-record-classifier";

const KINDS: Record<string, RecordKind> = {
  fire_drill: { icon: Flame, color: "text-red-600", bg: "bg-red-50", label: "Fire Safety" },
  health_safety_check: { icon: ShieldCheck, color: "text-emerald-600", bg: "bg-emerald-50", label: "Health & Safety Check" },
  maintenance_request: { icon: Wrench, color: "text-amber-600", bg: "bg-amber-50", label: "Maintenance" },
  vehicle_check: { icon: Car, color: "text-blue-600", bg: "bg-blue-50", label: "Vehicle Check" },
  home_audit: { icon: ClipboardCheck, color: "text-purple-600", bg: "bg-purple-50", label: "Home Audit" },
  observation: { icon: FileText, color: "text-slate-600", bg: "bg-slate-50", label: "Home Note" },
};

const read = (text: string, chosenType: string | null) => classifyHomeRecord(text, undefined, chosenType);
const whatHappens = (type: string, _text: string, reading: HomeClassificationResult) => (
  <NoteInfo kind={type} urgent={reading.requires_immediate_action}>
    {type === "maintenance_request" ? "This goes on the maintenance list." : "Kept as a home note, which everyone who works here can read."}
  </NoteInfo>
);

export function UniversalHomeEntry(host: RecordAnythingHostProps) {
  const { data } = useQuery({
    queryKey: ["home-profile"],
    queryFn: () => api.get<{ data: { home: { name: string } | null } }>("/home-profile").then((r) => r.data),
    staleTime: 30 * 60_000,
    gcTime: 60 * 60_000,
  });

  return (
    <RecordAnythingForm
      {...host}
      name={data?.home?.name?.trim() || "This home"}
      badge={<Home className="h-5 w-5" />}
      placeholder="Record anything about the home — a fire drill, a health & safety check, a repair needed, a vehicle check, or an audit..."
      kinds={KINDS}
      read={read}
      whatHappens={whatHappens}
      about={{}}
      inYourName="This is saved in your name."
      sourceModule="universal_home_entry"
    />
  );
}
