// ══════════════════════════════════════════════════════════════════════════════
// Cara INTELLIGENCE — POST-SAVE INTELLIGENCE HOOK
//
// Called after every major form submission (incident, daily log, key work,
// missing episode, restraint, complaint, safeguarding concern, management
// oversight). Creates golden thread entries and detects child voice.
//
// This is the "one-entry-multiple-output" integration point.
// ══════════════════════════════════════════════════════════════════════════════

import { createGoldenThreadEvent } from "./golden-thread";
import { detectChildVoice, createChildVoiceSegment } from "./child-voice";
import { runSafeguardingScan } from "./cara-safeguarding-patterns";

// Saving one of these changes what the structured safeguarding scan would detect,
// so the save re-runs the scan to refresh patterns + early warnings. Other event
// types (complaints, management oversight, daily logs) are not scan inputs and
// must not trigger it.
const SAFEGUARDING_SCAN_TABLES = new Set([
  "incidents",
  "missing_episodes",
  "restraints",
  "cs_restraint_records",
]);

export async function runPostSaveIntelligence(input: {
  homeId: string;
  childId?: string | null;
  sourceTable: string;
  sourceId: string;
  title: string;
  summary: string;
  eventType: string;
  createdBy: string;
  eventDate?: string;
}) {
  const voice = detectChildVoice(input.summary);

  await createGoldenThreadEvent({
    homeId: input.homeId,
    childId: input.childId,
    eventType: input.eventType,
    title: input.title,
    summary: input.summary,
    sourceTable: input.sourceTable,
    sourceId: input.sourceId,
    eventDate: input.eventDate,
    createdBy: input.createdBy,
    childVoicePresent: voice.hasDirectQuote,
    managementOversightPresent: input.sourceTable === "management_oversight",
  });

  if (input.childId && voice.possibleQuotes.length) {
    for (const quote of voice.possibleQuotes.slice(0, 3)) {
      await createChildVoiceSegment({
        homeId: input.homeId,
        childId: input.childId,
        sourceTable: input.sourceTable,
        sourceId: input.sourceId,
        directQuote: quote,
        staffObservation: input.summary,
        aiDetected: true,
      });
    }
  }

  // Re-run the structured safeguarding scan when the saved record is one of its
  // inputs, so early warnings refresh automatically instead of only when a
  // manager opens the page. The scan is idempotent (it merges into the open
  // pattern per (type, child)), so a re-scan never duplicates. A failure here
  // must never fail the staff member's save — swallow and log.
  let safeguardingRescanTriggered = false;
  if (SAFEGUARDING_SCAN_TABLES.has(input.sourceTable)) {
    try {
      await runSafeguardingScan(input.homeId);
      safeguardingRescanTriggered = true;
    } catch (err) {
      console.error("[post-save-intelligence] safeguarding rescan failed:", err);
    }
  }

  return {
    goldenThreadCreated: true,
    childVoiceDetected: voice.hasDirectQuote,
    childVoiceWarning: voice.warning,
    safeguardingRescanTriggered,
  };
}
