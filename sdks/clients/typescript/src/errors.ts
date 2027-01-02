/** What can go wrong. A program that wants to catch all of it catches `NexgileError`. No error holds the key. */

export class NexgileError extends Error {
  override name = this.constructor.name
}

export interface WrongField {
  field: string
  message: string
  code?: string
}

/** The Runtime has answered, and it is a no. `reason` is the word to look at, such as `input_wrong` (docs/agents/starts.md). */
export class Refused extends NexgileError {
  readonly code: string
  readonly reason: string | null
  /** What is wrong in the input, field by field. */
  readonly fields: WrongField[]
  /** The words of the area for whoever has written the text. */
  readonly say: string | null
  /** The number of the request. The log of the Runtime has its line under it, so give it to whoever runs the Runtime. */
  readonly requestId: string | null

  constructor(readonly status: number, readonly details: Record<string, unknown>, readonly retryAfterMs: number | null = null) {
    const text = (name: string): string | null => (typeof details[name] === 'string' ? details[name] : null)
    // over A2A the word stands one level deeper
    const deeper = Array.isArray(details.details) ? (details.details[0] as { reason?: string } | undefined) : undefined
    const [reason, code] = [text('reason') ?? deeper?.reason ?? null, String(details.code ?? '')]
    const fields = Array.isArray(details.fields) ? (details.fields as WrongField[]) : []
    // mostly only the text of an error gets into a log
    const number = status >= 500 && text('requestId') !== null ? ` (request ${text('requestId')})` : ''
    super([`${status} ${reason ?? code}: ${text('message') ?? `The Runtime has answered ${status}.`}${number}`, ...fields.map(({ field, message }) => `  ${field}: ${message}`)].join('\n'))
    this.reason = reason
    this.code = code
    this.fields = fields
    this.say = text('say')
    this.requestId = text('requestId')
  }
}

/** There was no answer, also not after some time of trying. */
export class NotReached extends NexgileError {}

/** The time that the caller gave is over. A run goes on all the same. */
export class TookTooLong extends NexgileError {
  constructor() {
    super('It was not done in the time that was given.')
  }
}

/** The caller has stopped it with the `signal`. A run goes on all the same. */
export class Stopped extends NexgileError {
  constructor() {
    super('It was stopped.')
  }
}

/** The run is over without a result: it has failed, was canceled, or was not done in its time. */
export class RunFailed extends NexgileError {
  readonly code: string | null

  constructor(readonly runId: string, readonly state: string, readonly problem: Record<string, unknown>) {
    const code = typeof problem.code === 'string' ? problem.code : null
    super(`The run ${runId} is over with ${state}${code === null ? '' : `: ${code}`}.`)
    this.code = code
  }
}

/** Somebody has looked into the file, and nobody gets it: `code` is `virus`, `two_kinds`, `changed`, … */
export class FileRefused extends NexgileError {
  constructor(name: string, readonly code: string, message: string) {
    super(`The file ${name} was refused: ${message}`)
  }
}

/** A call that is not from the Runtime, or an old one. */
export class WrongSignature extends NexgileError {}
