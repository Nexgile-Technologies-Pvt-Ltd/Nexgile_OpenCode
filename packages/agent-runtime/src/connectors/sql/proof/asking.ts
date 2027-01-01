/** How a step of the check of a database asks: over the door, remembering its slowest answer, and with a word for what it does not get. */
import { isBusy, type Json, type ToolOutcome } from '../../../contracts/index.ts'
import { Noted, Refused, type StepOf, stepsWith } from '../../../proof/noted.ts'
import { NotNow, type ProofStep } from '../../../proof/proof.ts'
import { type StepName, versionIn } from '../../../proof/results.ts'
import type { DatabaseDoor, DatabaseRead } from './door.ts'

/** The most rows that one read gives. */
export const PAGE = 1_000
export const AT_ONCE = 4
const READ_MS = 30_000

export type Rows = Array<Record<string, Json>>

export const refusedBy = (outcome: Exclude<ToolOutcome, { kind: 'done' }>): Refused => new Refused(outcome.code, 'message' in outcome ? outcome.message : null)

export class Asking extends Noted {
  constructor(private readonly door: DatabaseDoor, signal: AbortSignal) {
    super(signal)
  }

  async outcome(asked: DatabaseRead, signal = this.signal): Promise<ToolOutcome> {
    const outcome = await this.timed(() => this.door.read({ timeoutMs: READ_MS, ...asked }, signal))
    if (outcome.kind === 'done') return outcome
    const { code } = outcome
    const words = 'message' in outcome ? outcome.message : null
    if (code === 'no_login') throw new NotNow('sign_in', code, undefined, words)
    if (isBusy(code) || code === 'busy' || code === 'too_many_calls') throw new NotNow('busy', code, undefined, words)
    if (AWAY.has(code)) throw new NotNow('away', code, undefined, words)
    return outcome
  }
  async rows(asked: DatabaseRead): Promise<{ rows: Rows; more: boolean; notes: number }> {
    const outcome = await this.outcome(asked)
    if (outcome.kind !== 'done') throw refusedBy(outcome)
    return { rows: outcome.output as Rows, more: outcome.more === true, notes: outcome.notes?.length ?? 0 }
  }
}
const AWAY = new Set(['connection_lost', 'not_reachable', 'conflict', 'settings_away', 'closed'])

export type StepOfDatabase = StepOf<Asking, StepName<'database'>>
export const stepWith = (door: DatabaseDoor): StepOfDatabase => stepsWith((signal) => new Asking(door, signal))

/** Signs in, and looks at what the account may do. `heard` gets the version. */
export const firstSteps = (door: DatabaseDoor, heard: (version: string | null) => void): ProofStep[] => [
  {
    step: 'sign_in',
    async run(signal) {
      const said = await door.account(signal)
      if (said.ok) { heard(versionIn(said.report.version)); return }
      if (said.code === 'busy' || isBusy(said.code)) throw new NotNow('busy', said.code, undefined, said.message)
      if (AWAY.has(said.code) || said.code === 'timeout') throw new NotNow('away', said.code, undefined, said.message)
      return { state: 'refused', because: said.code, words: said.message }
    },
  },
  {
    step: 'rights', needs: ['sign_in'],
    async run(signal) {
      const said = await door.account(signal)
      if (!said.ok) throw new NotNow('away', said.code)
      const { refusal, canChange, isUnproven } = said.report
      if (isUnproven && refusal === null && canChange === null) return { why: 'not_said', ms: null }
      // the name of a table of the company stays out
      const right = canChange === null ? (refusal === null ? null : 'everything') : (/^[A-Z][A-Z_ ]*[A-Z]/.exec(canChange)?.[0] ?? 'a change')
      return right === null ? undefined : { differs: [{ what: 'right', at: null, ours: 'only reads', theirs: right }] }
    },
  },
]

/** Each person gets the own rows, all of them and no other. */
export function onlyOwn({ rows }: { rows: Rows }, person: string, wanted: number, asking: Asking): void {
  const others = rows.filter(({ owner }) => owner !== person).length
  if (others > 0) asking.apart('added', null, 'no row of others', `${others} rows of others`)
  if (rows.length - others !== wanted) asking.apart('count', null, `${wanted} own rows`, `${rows.length - others} own rows`)
}

/** A database that counts without an end, such as Oracle, gives a number as its digits. */
export const digitsOf = (value: Json | undefined): Json => (typeof value === 'string' && /^-?\d{1,15}$/.test(value) ? Number(value) : (value ?? null))
