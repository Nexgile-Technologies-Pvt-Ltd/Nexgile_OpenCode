/**
 * What goes wrong between a product and a document system, whoever makes the calls: a word of ours and our own sentence, never the
 * system's text, which can hold names. Each product has its own list of words (`Code`); the readers know those that they look at.
 */
export class ConnectionProblem<Code extends string = string> extends Error {
  override readonly name = 'ConnectionProblem'
  constructor(
    readonly code: Code,
    message: string,
    /** The blocked range (`address_private`), the place (`place_invalid`). */
    readonly detail?: string,
    /** The rights that are missing (`rights_missing`), by name. */
    readonly rights: readonly string[] = [],
  ) {
    super(message)
  }
}

/** The system cannot answer now, and may say when we may ask again. */
export class BusyProblem<Code extends string = string> extends ConnectionProblem<Code> {
  constructor(
    code: Code,
    message: string,
    /** Its `Retry-After` as it came, seconds or a date; null when it has none. */
    readonly retryAfter: string | null,
  ) {
    super(code, message)
  }
}
