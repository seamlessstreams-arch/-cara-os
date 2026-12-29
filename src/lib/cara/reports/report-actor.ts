import { NextResponse, type NextRequest } from "next/server";
import { requirePermissionAsync } from "@/lib/auth-guard";
import { appRoleToCaraRole, caraCan, type CaraPermission } from "@/lib/cara/cara-permissions";
import { PERMISSIONS } from "@/lib/permissions";
import { requireOnShift } from "@/lib/permissions/require-on-shift";

const STEPS = {
  read: { needs: "cara.summarise", refusal: "Your role can't open Cara's reports." },
  write: { needs: "cara.generate_drafts", refusal: "Your role can't write reports." },
  decide: { needs: "cara.approve_outputs", refusal: "Only a manager can do this." },
} satisfies Record<string, { needs: CaraPermission; refusal: string }>;

/** Who is working on a report: always the signed-in person, never whoever the page
 *  says. Or the refusal to send back when the step isn't theirs to do. A report is
 *  made of a child's records, so it follows the same clocked-in rule they do. */
export async function reportActor(req: NextRequest, step: keyof typeof STEPS) {
  const who = await requirePermissionAsync(req, PERMISSIONS.VIEW_YOUNG_PEOPLE);
  if (who instanceof NextResponse) return who;
  const { needs, refusal } = STEPS[step];
  if (!caraCan(appRoleToCaraRole(who.role), needs)) return NextResponse.json({ ok: false, error: refusal }, { status: 403 });
  return (await requireOnShift(req, who)) ?? who;
}

export const noSuchReport = () => NextResponse.json({ ok: false, error: "That report can't be found." }, { status: 404 });
