import { dal } from "@/lib/db";

/** The signed-in person's name, or their id when Cara doesn't hold one. */
export async function staffName(staffId: string): Promise<string> {
  return (await dal.staff.findById(staffId))?.full_name || staffId;
}

/** Who to name on an emergency alert. Never holds the alert up: if the staff list
 *  can't be read it goes out without a name. */
export async function staffNameForAlert(staffId: string): Promise<string> {
  try {
    return (await dal.staff.findById(staffId))?.full_name || "a member of staff";
  } catch {
    return "a member of staff";
  }
}
