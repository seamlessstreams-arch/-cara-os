// ══════════════════════════════════════════════════════════════════════════════
// CARA API — Catch-all handler for /api/v1/[...slug]
//
// Consolidates 434 standardised v1 collection routes into a single
// serverless function to stay within Vercel's function limit.
//
// Routing: the first slug segment is looked up in SLUG_MAP to find the
// corresponding db collection name. Unknown slugs return 404.
// ══════════════════════════════════════════════════════════════════════════════

import { readJsonBody } from "@/lib/http/read-json";
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db/store";
import { isLiveTenant } from "@/lib/db/live-mode";
import { dal, genericRowUpdate } from "@/lib/db/dal";
import { fromGenericRow } from "@/lib/supabase/recording";
import { createServerClient } from "@/lib/supabase/server";
import * as sq from "@/lib/supabase/queries";
import { dispatchHomeHandler } from "@/lib/intelligence-api/home-dispatcher";
import { auditFromRequest, extractRequestAuditContext, recordEntityAudit } from "@/lib/audit/audit-recorder";
import { getRequestIdentity } from "@/lib/auth-guard";
import { loadFailure, saveFailure } from "@/lib/http/storage-error";
import { CORE_LISTS } from "@/lib/recording/core-lists";
import { CORE_RECORDS, type CoreRecord } from "@/lib/recording/core-records";
import { PERMISSIONS, type Permission } from "@/lib/permissions";
import { requireSensitiveAccess } from "@/lib/permissions/sensitive-access";

// ---------------------------------------------------------------------------
// Slug -> db collection mapping (434 entries)
// ---------------------------------------------------------------------------
const SLUG_MAP: Record<string, string> = {
  "absence-tracking": "absenceTracking",
  "accident-book": "accidentBook",
  "activities": "activities",
  // "activity-feed": "incidents",  // ← dedicated route: /api/v1/activity-feed/route.ts
  "adhd-plans": "adhdPlans",
  "admissions": "admissionReferrals",
  "adoption-records": "adoptionRecords",
  "advocacy": "advocacyRecords",
  "after-care": "afterCareRecords",
  "agency-feedback": "agencyFeedback",
  "agency-inductions": "agencyInductions",
  "agency-staff-log": "agencyStaffLog",
  "alert-notifications": "alertNotifications",
  "allergy-plans": "allergyPlans",
  "annex-a-readiness": "annexAEvidenceQueue",
  "annual-development-reviews": "annualDevelopmentReviews",
  "annual-health-assessments": "annualHealthAssessments",
  "annual-outcomes": "annualOutcomes",
  "appointments": "appointments",
  "asbestos-records": "asbestosRecords",
  "aspiration-records": "aspirationRecords",
  "asthma-plans": "asthmaPlans",
  "attachment-profiles": "attachmentProfiles",
  // "audits": "audits",  // ← dedicated route: /api/v1/audits/route.ts
  "autism-plans": "autismPlans",
  "bcp-scenarios": "bcpScenarios",
  "bedroom-profiles": "bedroomProfiles",
  "bedtime-routines": "bedtimeRoutines",
  "behaviour-log": "behaviourLog",
  "behaviour-map-entries": "behaviourMapEntries",
  "behaviour-support-plans": "behaviourSupportPlans",
  "belongings-records": "belongingsRecords",
  "bereavement-records": "bereavementRecords",
  "board-reports": "boardReports",
  "body-map": "bodyMap",
  "bullying-incidents": "bullyingIncidents",
  "camhs-referrals": "camhsReferrals",
  "card-records": "cardRecords",
  "care-anniversary-records": "careAnniversaryRecords",
  // "care-event-audit": "careEvents",  // ← dedicated route: /api/v1/care-event-audit/route.ts
  // (the audit LOG, not the events — this mapping returned the wrong collection in
  // the wrong shape, so the Audit Trail page rendered empty in both modes)
  // Base care-events CRUD is served by the dedicated route at
  // src/app/api/v1/care-events/route.ts (which classifies on create). This map
  // entry is a defensive fallback only — it must resolve to the careEvents
  // collection, never to staff (a prior copy/paste pointed it at "staff").
  "care-events": "careEvents",
  "case-file-audits": "caseFileAudits",
  "cctv-accesses": "cctvAccesses",
  "charity-grant-records": "charityGrantRecords",
  "child-bank-accounts": "childBankAccounts",
  "child-expert-entries": "childExpertEntries",
  "child-feedback-loops": "childFeedbackLoops",
  "child-friendly-policies": "childFriendlyPolicies",
  "child-injury-records": "childInjuryRecords",
  "child-key-documents": "childKeyDocuments",
  "child-led-meetings": "childLedMeetings",
  "child-phone-records": "childPhoneRecords",
  "child-photo-entries": "childPhotoEntries",
  "child-pledges": "childPledges",
  "child-staff-feedback": "childStaffFeedback",
  "childrens-meeting-records": "childrensMeetingRecords",
  "childrens-rights": "childrensRights",
  "chosen-family-records": "chosenFamilyRecords",
  // "chronology-entries": "chronology",  // ← dedicated route: /api/v1/young-people/[id]/chronology/route.ts
  "civic-records": "civicRecords",
  "cleaning-entries": "cleaningEntries",
  "clothing-allowance-records": "clothingAllowanceRecords",
  "clothing-shopping-trips": "clothingShoppingTrips",
  "club-records": "clubRecords",
  "cme-records": "cmeRecords",
  "cohort-analyses": "cohortAnalyses",
  "commissioning-feedback-records": "commissioningFeedbackRecords",
  "communication-book-entries": "communicationBookEntries",
  "communication-profiles": "communicationProfiles",
  "community-engagements": "communityEngagements",
  "community-feedback-records": "communityFeedbackRecords",
  "complaint-outcome-records": "complaintOutcomeRecords",
  "complaint-trends": "complaintTrends",
  "compliments": "compliments",
  "consent-records": "consentRecords",
  "consequence-records": "consequenceRecords",
  "contact-directory-entries": "contactDirectoryEntries",
  "contact-plans": "contactPlans",
  "contact-supervision-sessions": "contactSupervisionSessions",
  "contextual-safeguarding-risks": "contextualSafeguardingRisks",
  "continence-plans": "continencePlans",
  "cooking-baking-records": "cookingBakingRecords",
  "correspondence-entries": "correspondenceEntries",
  "court-attendance-records": "courtAttendanceRecords",
  "cp-conferences": "cpConferences",
  "cpd-records": "cpdRecords",
  "creative-project-records": "creativeProjectRecords",
  "critical-incident-debrief-records": "criticalIncidentDebriefRecords",
  "cultural-identity-plans": "culturalIdentityPlans",
  "cultural-religious-mentors": "culturalReligiousMentors",
  "cultural-visits": "culturalVisits",
  "curiosity-log-entries": "curiosityLogEntries",
  "cycling-bike-records": "cyclingBikeRecords",
  "daily-log": "dailyLog",
  "daily-risk-briefings": "dailyRiskBriefings",
  "daily-routine-plans": "dailyRoutinePlans",
  // "dashboard" — has dedicated route at /api/v1/dashboard/route.ts
  "data-breach-records": "dataBreachRecords",
  "data-protection-records": "dataProtectionRecords",
  "deaf-hearing-support-records": "deafHearingSupportRecords",
  "debrief-records": "debriefRecords",
  "delegated-authority": "delegatedAuthority",
  "dental-records": "dentalRecords",
  "device-policy-records": "devicePolicyRecords",
  "diabetic-care-plans": "diabeticCarePlans",
  "dietary-plans": "dietaryPlans",
  "digital-literacy-skill-records": "digitalLiteracySkillRecords",
  "digital-plans": "digitalPlans",
  "discharge-records": "dischargeRecords",
  "disclosures": "disclosures",
  "disruption-prevention-plans": "disruptionPreventionPlans",
  "diversity-calendar-events": "diversityCalendarEvents",
  "doc-intelligence": "uploadedDocuments",
  // "documents": "documents",  // ← dedicated route: /api/v1/documents/route.ts
  "dol-records": "dolRecords",
  "driving-records": "drivingRecords",
  "duty-log-entries": "dutyLogEntries",
  "eating-support-plans": "eatingSupportPlans",
  "edu-attendance-records": "eduAttendanceRecords",
  "education-records": "educationRecords",
  "ehcp-records": "ehcpRecords",
  "emergency-child-contacts": "emergencyChildContacts",
  "emergency-medication-protocols": "emergencyMedicationProtocols",
  "emergency-plans": "emergencyPlans",
  "emergency-referrals": "emergencyReferrals",
  "emotional-vocab-records": "emotionalVocabRecords",
  "environmental-risks": "environmentalRisks",
  "epilepsy-seizure-plans": "epilepsySeizurePlans",
  "equality-initiatives": "equalityInitiatives",
  "equality-training": "equalityTraining",
  "escalations": "escalations",
  "evacuation-plans": "evacuationPlans",
  "expenses": "expenses",
  "exploitation-screenings": "exploitationScreenings",
  "external-visitors": "externalVisitors",
  "extracurricular-club-records": "extracurricularClubRecords",
  "family-relationship-records": "familyRelationshipRecords",
  "family-time-sessions": "familyTimeSessions",
  "fire-drills": "fireDrills",
  "fire-equipment-checks": "fireEquipmentChecks",
  "fire-risk-items": "fireRiskItems",
  "first-aider-records": "firstAiderRecords",
  "first-relationship-records": "firstRelationshipRecords",
  "food-budget-week-records": "foodBudgetWeekRecords",
  "food-hygiene-records": "foodHygieneRecords",
  // "forms": "careForms",  // ← dedicated route: /api/v1/forms/route.ts
  "friendship-maps": "friendshipMaps",
  "funeral-records": "funeralRecords",
  "garden-plot-records": "gardenPlotRecords",
  "genogram-entries": "genogramEntries",
  "gift-records": "giftRecords",
  "governance-meetings": "governanceMeetings",
  "grab-bags": "grabBags",
  "grief-records": "griefRecords",
  "hair-appointments": "hairAppointments",
  "handover-audits": "handoverAudits",
  "hate-incidents": "hateIncidents",
  "health-assessments": "healthAssessments",
  // "health-check" — has dedicated route at /api/v1/health-check/route.ts
  "health-monitoring": "healthMonitoring",
  "health-passports": "healthPassports",
  "health-records": "healthRecordEntries",
  "healthcare-plans": "healthcarePlans",
  "heritage-language-records": "heritageLanguageRecords",
  "holiday-records": "holidayRecords",
  "home-emergency-contacts": "homeEmergencyContacts",
  "home-policies": "homePolicies",
  "homework-sessions": "homeworkSessions",
  "house-meetings": "houseMeetings",
  "house-rules": "houseRules",
  "household-tasks": "householdTasks",
  "immigration-uasc-records": "immigrationUascRecords",
  "immunisation-records": "immunisationRecords",
  "impact-assessments": "impactAssessments",
  "improvement-objectives": "improvementObjectives",
  "incident-trends": "incidentTrends",
  "incidents": "incidents",
  "incoming-correspondence": "incomingCorrespondence",
  "independence-living-assessments": "independenceLivingAssessments",
  "independence-pathways": "independencePathways",
  "independence-skills-records": "independenceSkillsRecords",
  "independent-travel-records": "independentTravelRecords",
  "infection-records": "infectionRecords",
  "inspection-history": "inspectionHistory",
  "insurance-policies": "insurancePolicies",
  "inventory-items": "inventoryItems",
  "iro-correspondences": "iroCorrespondences",
  // "key-dates": "youngPeople",  // ← dedicated route: /api/v1/key-dates/route.ts
  "key-records": "keyRecords",
  "key-working": "keyWorkingSessions",
  "keywork-sessions": "keyworkerSessions",
  "kitchen-hygiene-checks": "kitchenHygieneChecks",
  "kpi-entries": "kpiEntries",
  "lac-review-preps": "lacReviewPreps",
  "lac-reviews": "lacReviews",
  "lado-referrals": "ladoReferrals",
  "laundry-self-care-records": "laundrySelfCareRecords",
  "leaving-care-packages": "leavingCarePackages",
  "lessons-learned": "lessonsLearned",
  "lgbtq-inclusion-records": "lgbtqInclusionRecords",
  "life-story-entries": "lifeStoryEntries",
  "local-offer-sections": "localOfferSections",
  "locality-risks": "localityRisks",
  "location-assessment-areas": "locationAssessmentAreas",
  "lone-working-records": "loneWorkingRecords",
  "lone-working-risk-assessments": "loneWorkingRiskAssessments",
  "maintenance": "maintenance",
  "maintenance-schedule-items": "maintenanceScheduleItems",
  "management-oversight": "careEvents",
  "management-walkrounds": "managementWalkrounds",
  "mar-entries": "marEntries",
  "matching-referrals": "matchingReferrals",
  "meal-plans": "mealPlans",
  "med-training-records": "medTrainingRecords",
  "media-publicity-consents": "mediaPublicityConsents",
  "medication": "medications",
  "medication-audits": "medicationAuditRecords",
  "medication-error-investigations": "medicationErrorInvestigations",
  "medication-errors": "medicationErrors",
  "medication-near-misses": "medicationNearMisses",
  "medication-stock-checks": "medicationStockChecks",
  "medication-storage-audits": "medicationStorageAudits",
  "memorial-occasion-records": "memorialOccasionRecords",
  "menstrual-health-plans": "menstrualHealthPlans",
  "mental-health-check-ins": "mentalHealthCheckIns",
  "missing-episodes": "missingEpisodes",
  "mobility-disability-plans": "mobilityDisabilityPlans",
  "money-records": "moneyRecords",
  "multi-agency-meetings": "multiAgencyMeetings",
  "multi-disciplinary-formulations": "multiDisciplinaryFormulations",
  "needs-assessments": "needsAssessments",
  "night-anxiety-support-records": "nightAnxietySupportRecords",
  "night-checks": "nightChecks",
  "night-logs": "nightLogs",
  "night-staff-guidance-sections": "nightStaffGuidanceSections",
  "night-staff-handovers": "nightStaffHandovers",
  "notifiable-events": "notifiableEvents",
  "notification-log-entries": "notificationLogEntries",
  "notifications": "notifications",
  "occupational-therapy-records": "occupationalTherapyRecords",
  "ofsted-action-items": "ofstedActionItems",
  "ofsted-engagement-records": "ofstedEngagementRecords",
  "on-call-shifts": "onCallShifts",
  "online-gaming-records": "onlineGamingRecords",
  "online-safety-agreements": "onlineSafetyAgreements",
  "online-safety-incidents": "onlineSafetyIncidents",
  "operational-meetings": "operationalMeetings",
  "opticians-records": "opticiansRecords",
  "ortho-records": "orthoRecords",
  "outcome-measures": "outcomeMeasures",
  "outcome-metrics": "outcomeMetrics",
  "outcome-star-assessments": "outcomeStarAssessments",
  "outdoor-activity-risk-assessments": "outdoorActivityRiskAssessments",
  "parent-partnership-records": "parentPartnershipRecords",
  "parental-responsibility-records": "parentalResponsibilityRecords",
  "participation-entries": "participationEntries",
  "pathway-plans": "pathwayPlans",
  "peer-dynamics": "peerDynamics",
  "peer-group-dynamics": "peerGroupDynamics",
  "pep-records": "pepRecords",
  "personal-passports": "personalPassports",
  "pest-records": "pestRecords",
  "pet-records": "petRecords",
  "petty-cash-entries": "pettyCashEntries",
  "photo-album-records": "photoAlbumRecords",
  "photo-consent-records": "photoConsentRecords",
  "photo-id-records": "photoIdRecords",
  "physical-activity-entries": "physicalActivityEntries",
  "physio-ot-plans": "physioOtPlans",
  "placement-anniversary-entries": "placementAnniversaryEntries",
  "placement-budget-trackers": "placementBudgetTrackers",
  "placement-end-summaries": "placementEndSummaries",
  "placement-impact-assessments": "placementImpactAssessments",
  "placement-meetings": "placementMeetings",
  "placement-objectives": "placementObjectives",
  "placement-stability-meetings": "placementStabilityMeetings",
  "placement-stability-records": "placementStabilityRecords",
  "pocket-money-accounts": "pocketMoneyAccounts",
  "pocket-money-transactions": "pocketMoneyTransactions",
  "police-contact-records": "policeContactRecords",
  "policy-impact-analyses": "policyImpactAnalyses",
  "policy-review-records": "policyReviewRecords",
  "positive-achievements": "positiveAchievements",
  "positive-handling": "positiveHandling",
  "post-incident-child-debriefs": "postIncidentChildDebriefs",
  "pre-admission-checklists": "preAdmissionChecklists",
  "prevent-records": "preventRecords",
  "prevent-screenings": "preventScreenings",
  "professional-consultations": "professionalConsultations",
  "professional-fee-records": "professionalFeeRecords",
  "professional-meeting-attendances": "professionalMeetingAttendances",
  "professional-network-contacts": "professionalNetworkContacts",
  "property-damage-records": "propertyDamageRecords",
  "protocol-drills": "protocolDrills",
  "qa-audit-records": "qaAuditRecords",
  "quality-of-care-reviews": "qualityOfCareReviews",
  "readiness-items": "readinessItems",
  // Base recruitment is served by the dedicated route at
  // src/app/api/v1/recruitment/route.ts (the overview). This catch-all entry is a
  // defensive fallback only — point it at the candidate collection, not
  // conditionalOffers (which is just one part of a candidate's record).
  "recruitment": "candidateProfiles",
  "referral-tracker-records": "referralTrackerRecords",
  "reg22-records": "reg22Records",
  "reg35-notifications": "reg35Notifications",
  "reg40-staff-entries": "reg40StaffEntries",
  "reg40-triage": "careEvents",
  "reg44-action-records": "reg44ActionRecords",
  "reg45-evidence": "reg45EvidenceQueue",
  "reg46-reviews": "reg46Reviews",
  "registration-change-records": "registrationChangeRecords",
  "regulatory-correspondence-letters": "regulatoryCorrespondenceLetters",
  "religious-festival-records": "religiousFestivalRecords",
  "religious-observance-records": "religiousObservanceRecords",
  "resolution-meetings": "resolutionMeetings",
  "restraints": "restraints",
  "restrictions-log-records": "restrictionsLogRecords",
  "return-interviews": "returnInterviews",
  "ri-governance-reports": "riGovernanceReports",
  "rights-literacy-records": "rightsLiteracyRecords",
  "risk-appetite-domains": "riskAppetiteDomains",
  "risk-assessments": "riskAssessments",
  "risk-management-plan-records": "riskManagementPlanRecords",
  "risk-register-entries": "riskRegisterEntries",
  "rite-records": "riteRecords",
  "room-allocation-records": "roomAllocationRecords",
  "room-search-records": "roomSearchRecords",
  "rse-tracker-records": "rseTrackerRecords",
  "safe-touch-protocol-records": "safeTouchProtocolRecords",
  "safeguarding-supervision-records": "safeguardingSupervisionRecords",
  "safer-recruitment-records": "saferRecruitmentRecords",
  "safety-check-records": "safetyCheckRecords",
  "salt-records": "saltRecords",
  "sanction-rewards": "sanctionRewards",
  "school-engagement-events": "schoolEngagementEvents",
  "secure-storage-records": "secureStorageRecords",
  "self-evaluation-areas": "selfEvaluationAreas",
  "self-harm-safety-plan-records": "selfHarmSafetyPlanRecords",
  "self-soothing-toolkits": "selfSoothingToolkits",
  "sensory-equipment-records": "sensoryEquipmentRecords",
  "sensory-profile-records": "sensoryProfileRecords",
  "sensory-room-usage-records": "sensoryRoomUsageRecords",
  "serious-incident-review-records": "seriousIncidentReviewRecords",
  "service-improvement-records": "serviceImprovementRecords",
  "service-user-agreement-records": "serviceUserAgreementRecords",
  "shift-checklists": "shiftChecklists",
  "shift-note-records": "shiftNoteRecords",
  // "shift-summary": "youngPeople",  // ← dedicated route: /api/v1/shift-summary/route.ts
  "sibling-contact-protocol-records": "siblingContactProtocolRecords",
  "significant-events": "significantEvents",
  "skin-condition-plans": "skinConditionPlans",
  "sleep-assessment-records": "sleepAssessmentRecords",
  "sleep-in-records": "sleepInRecords",
  "sleep-log": "sleepLog",
  "smoking-vaping-records": "smokingVapingRecords",
  "social-worker-contact-records": "socialWorkerContactRecords",
  "spld-support-plans": "spldSupportPlans",
  // "staff": "staff",  // ← dedicated route: /api/v1/staff/route.ts (enriched with supervision/training/shift data)
  "staff-communication-preference-records": "staffCommunicationPreferenceRecords",
  "staff-competency-records": "staffCompetencyRecords",
  "staff-debrief-records": "staffDebriefRecords",
  "staff-disciplinary-records": "staffDisciplinaryRecords",
  "staff-exit-interview-records": "staffExitInterviewRecords",
  "staff-grievance-records": "staffGrievanceRecords",
  "staff-handbook-acknowledgement-records": "staffHandbookAcknowledgementRecords",
  "staff-induction-records": "staffInductionRecords",
  "staff-meeting-records": "staffMeetingRecords",
  "staff-recognition-records": "staffRecognitionRecords",
  "staff-reflection-records": "staffReflectionRecords",
  "staff-safer-caring-records": "staffSaferCaringRecords",
  "staff-shadowing-records": "staffShadowingRecords",
  "staff-sickness-records": "staffSicknessRecords",
  "staff-supervision-theme-records": "staffSupervisionThemeRecords",
  "staff-wellbeing-records": "staffWellbeingRecords",
  "stakeholder-feedback-records": "stakeholderFeedbackRecords",
  "statutory-check-records": "statutoryCheckRecords",
  "statutory-visit-records": "statutoryVisitRecords",
  "strategic-risk-records": "strategicRiskRecords",
  "style-identity-records": "styleIdentityRecords",
  "subject-access-request-records": "subjectAccessRequestRecords",
  "substance-screenings": "substanceScreenings",
  "success-factors": "successFactors",
  // "supervision": "supervisions",  // ← dedicated route: /api/v1/supervision/route.ts
  "supervision-matrix-records": "supervisionMatrixRecords",
  "supervision-tracker-records": "supervisionTrackerRecords",
  "swim-records": "swimRecords",
  "tasks": "tasks",
  "therapeutic-child-impact": "therapeuticChildImpact",
  "therapeutic-input-records": "therapeuticInputRecords",
  "therapeutic-staff-training": "therapeuticStaffTraining",
  "timeline-events": "timelineEvents",
  "tracked-documents": "trackedDocuments",
  "training-matrix-rows": "trainingMatrixRows",
  "trans-affirming-plans": "transAffirmingPlans",
  "transition-planning-records": "transitionPlanningRecords",
  "transport-log-records": "transportLogRecords",
  "transport-risk-assessments": "transportRAs",
  "trauma-therapy-logs": "traumaTherapyLogs",
  "trip-plans": "tripPlans",
  "tutoring-records": "tutoringRecords",
  "unannounced-visit-records": "unannouncedVisitRecords",
  "uniform-records": "uniformRecords",
  "utility-bills": "utilityBills",
  "utility-monitoring-records": "utilityMonitoringRecords",
  "vehicle-pre-use-checks": "vehiclePreUseChecks",
  "vision-care-records": "visionCareRecords",
  "visitor-reports": "visitorReports",
  "visitors": "visitors",
  "visitors-feedback-records": "visitorsFeedbackRecords",
  "volunteer-records": "volunteerRecords",
  "wake-up-routines": "wakeUpRoutines",
  "warm-welcome-packs": "warmWelcomePacks",
  "water-hygiene-records": "waterHygieneRecords",
  "wb-investigation-records": "wbInvestigationRecords",
  "welcome-tours": "welcomeTours",
  "welfare-checks": "welfareCheckRounds",
  "welfare-protocols": "welfareProtocols",
  "wellbeing-pulse-survey-records": "wellbeingPulseSurveyRecords",
  "whistleblowing-records": "whistleblowingRecords",
  "window-checks": "windowChecks",
  "work-exp-records": "workExpRecords",
  "young-carer-records": "youngCarerRecords",
  "young-people": "youngPeople",
  "yp-feedback": "ypFeedback",
  "yp-jobs": "ypJobs",
  "yp-savings-account-records": "ypSavingsAccountRecords",
};

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

interface RouteContext {
  params: Promise<{ slug: string[] }>;
}

/** Which records, and which one of them (/admissions/<id>). The
 *  `/api/v1/home-:engine` rewrite turns /home-policies into /home/policies. */
function addressOf(slug: string[]) {
  return slug[0] === "home" && slug.length > 1
    ? { slugKey: `home-${slug[1]}`, id: slug[2] }
    : { slugKey: slug[0], id: slug[1] };
}

// ---------------------------------------------------------------------------
// Dual-mode accessor: Supabase generic_records when enabled, else in-memory db.
//
// CORE / service-backed collections (dedicated routes, real Supabase tables, or
// service writers like sign-in / comms / the event spine) stay on the in-memory
// store here so this catch-all can't fork them away from their other access paths
// — they move to their real Supabase tables in a later batch. Every other
// (extended) record type — whose ONLY access path is this catch-all — persists to
// the generic_records catch-all table when Supabase is enabled. When Supabase is
// OFF, every collection falls back to the in-memory store (identical to before).
// ---------------------------------------------------------------------------

function sb() {
  return createServerClient();
}
function homeId(): string {
  return process.env.SUPABASE_HOME_ID ?? "a0000000-0000-0000-0000-000000000001";
}

const CORE_COLLECTIONS = new Set<string>([
  // dal-covered core domain (real Supabase tables)
  "staff", "youngPeople", "tasks", "incidents", "missingEpisodes",
  "leave", "training", "medications", "medicationAdministrations", "dailyLog",
  "supervisions", "documents", "documentReadReceipts", "expenses", "careForms",
  "audits", "maintenance", "chronology", "handovers", "buildings", "buildingChecks",
  "vehicles", "vehicleChecks", "notifications", "vacancies", "candidateProfiles",
  "candidateChecks", "candidateReferences",
  // service-backed (sign-in / comms / emergency / event spine)
  "signInVerifications", "emergencyAlerts", "commsChannels", "commsMessages",
  "commsMessageActions", "commsMessageReceipts", "cornerstoneEvents", "careEvents",
]);

// Core entities routed through the dual-mode dal: reads come from the real Supabase
// table when on (in-memory store when off); writes use the dal where it provides them,
// else fall back to the store. Takes precedence over CORE_COLLECTIONS; entities are
// added as their writers are converted. youngPeople/medications = read-only (no
// writers).
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const DAL_MAP: Record<string, any> = {
  youngPeople: dal.youngPeople,
  medications: dal.medications,
  dailyLog: dal.dailyLog,
  incidents: dal.incidents,
  tasks: dal.tasks,
  // Every other dual-mode dal accessor whose table now exists on a live tenant.
  // Before this, the dispatcher routed these to the in-memory store: on a live
  // tenant (store gated empty, never hydrated from Supabase) that meant a create
  // wrote to the ephemeral store — lost on the next cold start — and the read
  // came back empty. So recording a shift, a supervision, a handover, a
  // chronology entry, a missing episode, a care form, staff training, etc. via
  // the catch-all silently failed to persist. Routing them through the dal makes
  // the write hit Postgres and the read reflect it. Demo is unchanged: with no
  // service-role key sb() is null, so the dal falls back to the same store.
  candidateProfiles: dal.candidateProfiles,
  careForms: dal.careForms,
  documents: dal.documents,
  // Care events about education are kept here too, so the page shows both.
  educationRecords: dal.educationRecords,
  expenses: dal.expenses,
  keyWorkingSessions: dal.keyWorkingSessions,
  keyworkerSessions: dal.keyworkerSessions,
  maintenance: dal.maintenance,
  missingEpisodes: dal.missingEpisodes,
  notifiableEvents: dal.notifiableEvents,
  notifications: dal.notifications,
  staff: dal.staff,
  supervisions: dal.supervisions,
};

interface AsyncCollection {
  findAll(): Promise<unknown[]>;
  findByChild: ((childId: string) => Promise<unknown[]>) | null;
  findById: ((id: string) => Promise<unknown>) | null;
  create: ((data: Record<string, unknown>) => Promise<unknown>) | null;
  update: ((id: string, data: Record<string, unknown>) => Promise<unknown>) | null;
  patch: ((id: string, data: Record<string, unknown>) => Promise<unknown>) | null;
}

const asList = (d: unknown): unknown[] => (Array.isArray(d) ? d : d == null ? [] : [d]);

/** Resolve a slug to a dual-mode async accessor, or null if the slug is unknown. */
function resolveAccessor(slug: string): AsyncCollection | null {
  const collectionName = SLUG_MAP[slug];
  if (!collectionName) return null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const mem = (db as Record<string, any>)[collectionName] as Record<string, (...args: unknown[]) => unknown> | undefined;
  if (!mem || typeof mem !== "object") return null;

  // On a live tenant the in-memory store is ephemeral (blanked, lost on cold
  // start): a write that falls back to it LOOKS saved and then vanishes. That
  // silent loss is worse than an honest error on a children's-records system,
  // so in live mode mem-backed writes are withheld (null → the handler's
  // "does not support create/update" response) instead of pretend-saving.
  // Reads may still fall back — an empty list is the true live state.
  const live = isLiveTenant();

  // Dal-routed core entities: reads via the dual-mode dal (real table on, store off);
  // writes via dal where available, else the store.
  const dalCol = (DAL_MAP[collectionName]);
  if (dalCol) {
    return {
      // Guarded like every sibling below: a dal accessor need not expose findAll
      // (dal.notifications has only findForUser/create). Unguarded, adding such an
      // accessor to DAL_MAP threw `dalCol.findAll is not a function` on every GET
      // — a 500 the client surfaced as "Failed to fetch notifications".
      findAll:
        typeof dalCol.findAll === "function" ? async () => asList(await dalCol.findAll())
        : async () => asList(typeof mem.findAll === "function" ? mem.findAll() : typeof mem.getAll === "function" ? mem.getAll() : []),
      // Never the store: on a live home it is empty, and a child's page said they
      // had no missing episodes.
      findByChild: async (childId: string) =>
        typeof dalCol.findByChild === "function" ? asList(await dalCol.findByChild(childId))
        : asList(await dalCol.findAll()).filter((row) => {
            const about = row as { child_id?: string | null; linked_child_id?: string | null };
            return (about.child_id ?? about.linked_child_id) === childId;
          }),
      findById:
        typeof dalCol.findById === "function" ? async (id: string) => (await dalCol.findById(id)) ?? null
        : async (id: string) =>
            asList(await dalCol.findAll()).find(
              (x) => typeof x === "object" && x !== null && (x as { id?: unknown }).id === id,
            ) ?? null,
      create:
        typeof dalCol.create === "function" ? async (d: Record<string, unknown>) => dalCol.create(d)
        : !live && typeof mem.create === "function" ? async (d: Record<string, unknown>) => mem.create!(d) : null,
      update:
        typeof dalCol.update === "function" ? async (id: string, d: Record<string, unknown>) => (await dalCol.update(id, d)) ?? null
        : !live && typeof mem.update === "function" ? async (id: string, d: Record<string, unknown>) => mem.update!(id, d) ?? null : null,
      patch:
        typeof dalCol.patch === "function" ? async (id: string, d: Record<string, unknown>) => (await dalCol.patch(id, d)) ?? null
        : typeof dalCol.update === "function" ? async (id: string, d: Record<string, unknown>) => (await dalCol.update(id, d)) ?? null
        : !live && typeof mem.patch === "function" ? async (id: string, d: Record<string, unknown>) => mem.patch!(id, d) ?? null
        : !live && typeof mem.update === "function" ? async (id: string, d: Record<string, unknown>) => mem.update!(id, d) ?? null
        : null,
    };
  }

  const c = sb();

  // In-memory path: Supabase off, or a core/service collection kept here for now.
  if (!c || CORE_COLLECTIONS.has(collectionName)) {
    return {
      findAll: async () => asList(typeof mem.findAll === "function" ? mem.findAll() : typeof mem.getAll === "function" ? mem.getAll() : []),
      findByChild: typeof mem.findByChild === "function" ? async (id: string) => asList(mem.findByChild!(id)) : null,
      findById: typeof mem.findById === "function" ? async (id: string) => mem.findById!(id) ?? null : null,
      create: !live && typeof mem.create === "function" ? async (d: Record<string, unknown>) => mem.create!(d) : null,
      update: !live && typeof mem.update === "function" ? async (id: string, d: Record<string, unknown>) => mem.update!(id, d) ?? null : null,
      patch:
        !live && typeof mem.patch === "function" ? async (id: string, d: Record<string, unknown>) => mem.patch!(id, d) ?? null
        : !live && typeof mem.update === "function" ? async (id: string, d: Record<string, unknown>) => mem.update!(id, d) ?? null
        : null,
    };
  }

  // Supabase-enabled extended record type → the generic_records catch-all table.
  // All Supabase calls fall back to the in-memory store if the table doesn't
  // exist yet (e.g. migrations not run against this Supabase project).
  const memFindAll = () => asList(typeof mem.findAll === "function" ? mem.findAll() : typeof mem.getAll === "function" ? mem.getAll() : []);
  const memFindByChild = (childId: string) => asList(typeof mem.findByChild === "function" ? mem.findByChild(childId) : []);
  const memCreate = (data: Record<string, unknown>) => typeof mem.create === "function" ? mem.create(data) as unknown : null;
  const read = async (childId?: string): Promise<unknown[]> => {
    try {
      return (await sq.getGenericRecords(c, homeId(), collectionName, childId ? { child_id: childId } : undefined)).map(fromGenericRow);
    } catch (err) {
      // Live: an empty list would read as "nothing recorded", so say Cara could not look.
      if (live) throw err;
      return childId ? memFindByChild(childId) : memFindAll();
    }
  };
  const stored = async (id: string) => {
    const row = await sq.getGenericRecordById(c, id);
    return row?.record_type === collectionName ? row : null;
  };
  const change = async (id: string, data: Record<string, unknown>) => {
    const existing = await stored(id);
    return existing && fromGenericRow(await sq.updateGenericRecord(c, id, genericRowUpdate(existing, data)));
  };
  return {
    findAll: () => read(),
    findByChild: read,
    findById: async (id: string) => {
      const row = await stored(id);
      return row && fromGenericRow(row);
    },
    create: async (data: Record<string, unknown>) => {
      try {
        const { id: _id, child_id, staff_id, created_by, ...rest } = (data);
        void _id;
        const row = await sq.createGenericRecord(c, {
          home_id: homeId(),
          record_type: collectionName,
          data: rest,
          child_id: typeof child_id === "string" ? child_id : undefined,
          staff_id: typeof staff_id === "string" ? staff_id : undefined,
          created_by: typeof created_by === "string" ? created_by : undefined,
        });
        return fromGenericRow(row);
      } catch (err) {
        // Live: a failed durable insert must surface (500), never pretend-save
        // into the ephemeral store. Demo: the store IS the data — fall back.
        if (live) throw err;
        return memCreate(data);
      }
    },
    update: change,
    patch: change,
  };
}

function json(data: unknown, status = 200) {
  return NextResponse.json(data, { status });
}

function notFound(slug: string) {
  return json({ error: `Unknown v1 route: ${slug}` }, 404);
}

// HQ API-call meter — records request volume across the main API surface for the
// platform-owner cockpit. Metadata only (route family + method); best-effort,
// never blocks or fails the request. `intelligence` flags decision endpoints.
function meterApiCall(slugKey: string, method: string): void {
  const intelligence = /intelligence|briefing|readiness|analysis|oversight|composite|score|360/.test(slugKey);
  void import("@/lib/hq/usage-meter")
    .then((m) => m.recordApiCall({ feature: slugKey, method, intelligence }))
    .catch(() => {});
}

// ---------------------------------------------------------------------------
// Concerns people raise, and records about how staff behave. /api/operations
// already keeps these to the people who deal with them; the lists the screens use
// are served here, so the same rule applies. Anyone signed in may raise a concern.
// ---------------------------------------------------------------------------
const CONFIDENTIAL: Record<string, { entityType: string; view: Permission; manage: Permission; anyoneMayRaise?: true }> = {
  "whistleblowing-records": { entityType: "whistleblowing", view: PERMISSIONS.VIEW_WHISTLEBLOWING, manage: PERMISSIONS.MANAGE_WHISTLEBLOWING, anyoneMayRaise: true },
  "wb-investigation-records": { entityType: "whistleblowing_investigation", view: PERMISSIONS.VIEW_WHISTLEBLOWING, manage: PERMISSIONS.MANAGE_WHISTLEBLOWING },
  "staff-disciplinary-records": { entityType: "staff_disciplinary", view: PERMISSIONS.VIEW_DISCIPLINARY, manage: PERMISSIONS.MANAGE_DISCIPLINARY },
  "staff-grievance-records": { entityType: "staff_grievance", view: PERMISSIONS.VIEW_STAFF_HR_CONFIDENTIAL, manage: PERMISSIONS.MANAGE_STAFF_HR_CONFIDENTIAL },
  "staff-exit-interview-records": { entityType: "staff_exit_interview", view: PERMISSIONS.VIEW_STAFF_HR_CONFIDENTIAL, manage: PERMISSIONS.MANAGE_STAFF_HR_CONFIDENTIAL },
  "staff-sickness-records": { entityType: "staff_sickness", view: PERMISSIONS.VIEW_STAFF_HR_CONFIDENTIAL, manage: PERMISSIONS.MANAGE_STAFF_HR_CONFIDENTIAL },
  "lado-referrals": { entityType: "allegation", view: PERMISSIONS.VIEW_ALLEGATIONS, manage: PERMISSIONS.MANAGE_ALLEGATIONS },
};

/** A refusal, or null when this person may go on. */
async function refusal(req: NextRequest, slugKey: string, action: "view" | "create" | "update"): Promise<NextResponse | null> {
  const rule = CONFIDENTIAL[slugKey];
  if (!rule || (action === "create" && rule.anyoneMayRaise)) return null;
  const allowed = await requireSensitiveAccess(req, action === "view" ? rule.view : rule.manage, { entityType: rule.entityType, action });
  return allowed instanceof NextResponse ? allowed : null;
}

/** "Raise anonymously" is a promise: nothing stored may say who it was. */
async function raiseAnonymously(slugKey: string, create: (data: Record<string, unknown>) => unknown, body: Record<string, unknown>) {
  const { created_by: _createdBy, staff_id: _staffId, ...concern } = body;
  const saved = (await create({ ...concern, raised_by: "Anonymous" })) as { id: string };
  void recordEntityAudit({
    entityType: slugKey.replaceAll("-", "_"), entityId: saved.id, action: "create", performedBy: "anonymous", metadata: { raised_anonymously: true },
  });
  return json({ data: saved }, 201);
}

// ---------------------------------------------------------------------------
// GET /api/v1/[slug]
// ---------------------------------------------------------------------------
export async function GET(req: NextRequest, ctx: RouteContext) {
  try {
    const { slug } = await ctx.params;
    const { slugKey } = addressOf(slug);

    // Proxy /api/v1/home/[engine] to the home intelligence dispatcher.
    // This handles Vercel routing when the dedicated home/[engine] route
    // is bypassed in favour of this catch-all. The rewrite sends home-* DATA
    // collections (home-emergency-contacts, home-policies) this way too: those
    // have no engine, so they carry on below.
    if (slug[0] === "home" && slug.length >= 2) {
      const handler = dispatchHomeHandler(slug[1]);
      if (handler) return handler();
    }

    meterApiCall(slugKey, req.method);
    const collection = resolveAccessor(slugKey);
    if (!collection) return notFound(slugKey);
    const refused = await refusal(req, slugKey, "view");
    if (refused) return refused;

    const params = req.nextUrl.searchParams;
    const childId = params.get("child_id");
    const list = childId && collection.findByChild ? await collection.findByChild(childId) : await collection.findAll();
    const answer = CORE_LISTS[slugKey];
    return json(answer ? await answer(list as never[], params) : { data: list, meta: { total: list.length } });
  } catch (err) {
    return loadFailure("These records", err);
  }
}

// ---------------------------------------------------------------------------
// POST /api/v1/[slug]
// ---------------------------------------------------------------------------

// HQ usage metering — which catch-all creates count as platform activity.
// Metadata only (kind + actor label); record content never leaves the route.
const HQ_USAGE_KINDS: Record<string, string> = {
  "incidents": "incident",
  "missing-episodes": "missing",
  "daily-log": "daily_log",
};

async function saveCoreRecord(req: NextRequest, slugKey: string, core: CoreRecord, body: Record<string, unknown>): Promise<NextResponse> {
  // Who recorded it comes from the session. The form also sends a name, and on
  // a live home that is never taken as true.
  const identity = await getRequestIdentity(req);
  if (identity instanceof NextResponse) return identity;
  try {
    const outcome = await core.save(body, identity.userId);
    const { id, reference, severity } = outcome.data;
    await recordEntityAudit({
      ...extractRequestAuditContext(req), entityType: core.entity, entityId: id, action: "create",
      performedBy: identity.userId, metadata: { reference, severity },
    });
    const usageKind = HQ_USAGE_KINDS[slugKey];
    if (usageKind) {
      void import("@/lib/hq/hq-service")
        .then((m) => m.logUsageEvent(usageKind, { userLabel: identity.userId }))
        .catch(() => {});
    }
    return json(outcome, 201);
  } catch (err) {
    return saveFailure(core.what, err);
  }
}

/** Everything else the forms send. What changed, and who changed it, goes in the audit trail. */
function auditRecord(
  req: NextRequest, slugKey: string, userId: string, action: "create" | "update", saved: unknown, before?: Record<string, unknown>,
) {
  const after = saved as { id?: unknown } | null;
  if (typeof after?.id !== "string") return;
  auditFromRequest(req, {
    entityType: slugKey.replaceAll("-", "_"), entityId: after.id, action, performedBy: userId,
    ...(before ? { before, after: { ...after } } : {}),
  });
}

export async function POST(req: NextRequest, ctx: RouteContext) {
  try {
    const { slugKey } = addressOf((await ctx.params).slug);
    meterApiCall(slugKey, req.method);
    const collection = resolveAccessor(slugKey);
    if (!collection) return notFound(slugKey);

    const sent = await readJsonBody(req);
    if (!sent.ok) return sent.response;
    const body = sent.data;

    // The everyday records are checked, and some set off records of their own
    // (chronology, tasks, the manager's alert). They have no route file, so this
    // is where they are created.
    const core = CORE_RECORDS[slugKey];
    if (core) return await saveCoreRecord(req, slugKey, core, body);

    const who = await getRequestIdentity(req);
    if (who instanceof NextResponse) return who;

    // Sent with the id of a record that is already here: that one is changed.
    if (body.id && collection.update && collection.findById) {
      const existing = await collection.findById(body.id);
      if (existing) {
        const refused = await refusal(req, slugKey, "update");
        if (refused) return refused;
        const before = { ...existing };
        const updated = await collection.update(body.id, { ...body, updated_by: who.userId });
        auditRecord(req, slugKey, who.userId, "update", updated, before);
        return json({ data: updated });
      }
    }

    if (!collection.create) {
      return json({ error: `Collection "${slugKey}" does not support create` }, 405);
    }
    const refused = await refusal(req, slugKey, "create");
    if (refused) return refused;
    if (CONFIDENTIAL[slugKey]?.anyoneMayRaise && body.anonymous === true) return await raiseAnonymously(slugKey, collection.create, body);
    const created = await collection.create({ ...body, created_by: who.userId });
    auditRecord(req, slugKey, who.userId, "create", created);
    return json({ data: created }, 201);
  } catch (err) {
    return saveFailure("This record", err);
  }
}

// ---------------------------------------------------------------------------
// PUT and PATCH /api/v1/[slug]/[id], or with the id in what is sent
// ---------------------------------------------------------------------------
async function changeRecord(req: NextRequest, ctx: RouteContext, how: "update" | "patch") {
  try {
    const { slugKey, id: idInAddress } = addressOf((await ctx.params).slug);
    meterApiCall(slugKey, req.method);
    const collection = resolveAccessor(slugKey);
    if (!collection) return notFound(slugKey);

    const sent = await readJsonBody(req);
    if (!sent.ok) return sent.response;
    const { id: idSent, ...data } = sent.data;
    const id = idInAddress ?? idSent;
    if (!id) return json({ error: "Missing required field: id" }, 400);

    // The everyday records are changed at their own address (/tasks/<id>), which
    // checks who may do what. patch falls back to update inside the accessor.
    const save = CORE_RECORDS[slugKey] ? null : collection[how];
    if (!save) return json({ error: `Collection "${slugKey}" does not support ${how}` }, 405);

    const who = await getRequestIdentity(req);
    if (who instanceof NextResponse) return who;
    const refused = await refusal(req, slugKey, "update");
    if (refused) return refused;

    const before = { ...((await collection.findById?.(id)) as Record<string, unknown> | null) };
    const record = await save(id, { ...data, updated_by: who.userId });
    if (!record) return json({ error: "Not found" }, 404);
    auditRecord(req, slugKey, who.userId, "update", record, before);
    return json({ data: record });
  } catch (err) {
    return saveFailure("This change", err);
  }
}

export async function PUT(req: NextRequest, ctx: RouteContext) {
  return changeRecord(req, ctx, "update");
}

export async function PATCH(req: NextRequest, ctx: RouteContext) {
  return changeRecord(req, ctx, "patch");
}
