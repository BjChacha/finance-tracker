/** Raised before any network call: an empty period has nothing to analyse. */
export class EmptyPeriodError extends Error {
  constructor() {
    super("A report needs at least one transaction in the selected period");
    this.name = "EmptyPeriodError";
  }
}
