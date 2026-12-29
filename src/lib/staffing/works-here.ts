/** Who counts as working in the home. Somebody on probation or working their
 *  notice does. Somebody suspended or who has left doesn't, but the home still has
 *  their record and they are still named on what they wrote. */
export const WORKING_STATUSES: readonly string[] = ["active", "probation", "notice_period"];

export const worksHere = (person: { is_active?: boolean | null; employment_status?: string | null }): boolean =>
  person.is_active !== false && (!person.employment_status || WORKING_STATUSES.includes(person.employment_status));
