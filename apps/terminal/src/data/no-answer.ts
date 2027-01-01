/** Why there is no answer: what the program ends with, a name for a script, and a sentence for a person. */
import type { CompanyMapValueReason } from '@nexgile/platform-client/schemas/company-map-numbers'
import { CloudAwayError, CloudRefusedError, NotSignedInError } from '../cloud/client'
import { FailedError, type ExitCode } from '../exit-codes'
import { clean } from '../screen/text'

/**
 * Scripts depend on them (docs/terminal/data.md). `refused`: the same question gets no answer again. `noRight`: whoever asks may not. `away`: later it can work.
 * For a chat 3, 4 and 5 say something else (`exit-codes.ts`).
 */
export const DATA_EXIT = { answered: 0, refused: 3, noRight: 4, away: 5 } as const satisfies Record<string, ExitCode>
export type DataEnd = Exclude<keyof typeof DATA_EXIT, 'answered'>

export class NoAnswer extends FailedError {
  constructor(readonly end: DataEnd, readonly why: string, message: string, /** What can be asked instead */ readonly instead: readonly string[] = []) {
    super(message)
    this.name = 'NoAnswer'
  }
}

/** What the platform refused with, as an end of this command. Null: it is none of these. */
export function endOf(error: unknown): NoAnswer | null {
  if (error instanceof NoAnswer) return error
  if (error instanceof CloudAwayError) return new NoAnswer('away', 'away', error.retryAfterSeconds === undefined ? error.message : `${error.host} takes no more questions just now. Try again in ${error.retryAfterSeconds} seconds.`)
  if (error instanceof NotSignedInError) return new NoAnswer('noRight', 'signed_out', error.message)
  if (!(error instanceof CloudRefusedError)) return null
  const { status, code } = error.refusal
  if (status === 401) return new NoAnswer('noRight', 'signed_out', error.message)
  return new NoAnswer(status === 403 || status === 404 ? 'noRight' : 'refused', code, error.message)
}

/** Why a number that was asked by its name has no value: its sources were asked, or nobody was. The platform has a sentence for each. */
const REASONS: Readonly<Record<CompanyMapValueReason, DataEnd>> = {
  not_chosen: 'noRight', nobody: 'noRight', private_split: 'noRight', not_there: 'noRight', grew: 'noRight', closed: 'noRight', no_partner: 'refused', other: 'refused', too_many_lines: 'refused', limit: 'refused', changed: 'away', away: 'away',
}
export function noValue(route: string, { details, message }: { details?: unknown; message: string }): NoAnswer | null {
  const reason = typeof details === 'object' && details !== null ? (details as { reason?: unknown }).reason : null
  return typeof reason === 'string' && Object.hasOwn(REASONS, reason) ? new NoAnswer(REASONS[reason as CompanyMapValueReason], reason, clean(message).replace(`${route}: `, '')) : null
}
