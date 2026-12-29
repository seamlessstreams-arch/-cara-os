/** Everything a form has to send for a new record; storage adds the rest.
 *
 *  Typing a form's data as Partial<T> lets it leave a field out, and the page then
 *  breaks for everybody on `record.field.length`. What nobody was asked goes in
 *  blank ("", [], null), never as a guess. */
export type NewRecord<T> = Omit<T, "id" | "home_id" | "created_at" | "updated_at" | "created_by" | "updated_by">;
