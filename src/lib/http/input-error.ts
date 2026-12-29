/** Something for the person filling in the form to put right. Nothing has been
 *  stored. The message goes on their screen as it stands, so write it for them.
 *  saveFailure() turns it into a 400. */
export class InputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InputError";
  }
}
