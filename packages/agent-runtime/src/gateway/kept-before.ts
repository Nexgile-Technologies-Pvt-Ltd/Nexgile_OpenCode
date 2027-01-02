/**
 * What the systems behind the actions of an area keep otherwise than it was sent, known from the last times (docs/agents/kept-otherwise.md): an agent hears that a text would be
 * cut before it goes out, and whoever says yes sees where it will end.
 */
import type { Clock, JsonObject, RunScope } from '../contracts/index.ts'
import type { RuntimeKeys } from '../record/index.ts'
import { type OtherwiseOf, type OtherwiseRow, knownOtherwise, type Store } from '../store/index.ts'
import { wasToldInRun } from './changed-back.ts'
import { WOULD_BE_CUT, wouldMeet } from './kept-otherwise.ts'

/** After this time a longer text goes out once more, and the system shows whether it still cuts it. */
export const KNOWN_FOR_MS = 90 * 86_400_000
/** So long nobody asks the database again: it changes rarely, and each action asks. */
const FRESH_MS = 30_000
const MOST_REMEMBERED = 2_000

export class KeptBefore {
  private readonly seen = new Map<string, { at: number; rows: Promise<OtherwiseRow[]> }>()

  constructor(private readonly parts: { store: Store; keys: RuntimeKeys; clock: Pick<Clock, 'now'> }) {}

  /** What is known of this action, the newest included when this program has seen it itself. */
  known(areaId: string, of: OtherwiseOf): Promise<OtherwiseRow[]> {
    const key = nameOf(areaId, of)
    const now = this.parts.clock.now().getTime()
    const before = this.seen.get(key)
    if (before && now >= before.at && now - before.at < FRESH_MS) return before.rows
    const rows = this.parts.store.inArea(areaId, (tx) => knownOtherwise(tx, of, new Date(now - KNOWN_FOR_MS)), 'gateway.kept')
    if (this.seen.size >= MOST_REMEMBERED) this.seen.clear()
    this.seen.set(key, { at: now, rows })
    rows.catch(() => this.seen.delete(key))
    return rows
  }

  /** Something new was written down for this action. */
  forget(areaId: string, of: OtherwiseOf): void {
    this.seen.delete(nameOf(areaId, of))
  }

  /** Of what is known, what this input would meet too. */
  async ahead(areaId: string, of: OtherwiseOf, input: JsonObject): Promise<Array<OtherwiseRow & { letters: number }>> {
    return (await this.known(areaId, of)).flatMap((row) => {
      const met = wouldMeet(row, input)
      return met === null ? [] : [{ ...row, letters: met.letters }]
    })
  }

  /** Whether an agent was told in this run that this action would cut these fields: who asks once more has its reason. */
  isTold(scope: RunScope, requestKey: string, action: string, fields: readonly string[]): Promise<boolean> {
    return wasToldInRun(this.parts, scope, requestKey, WOULD_BE_CUT, (details) => details.action === action && Array.isArray(details.fields) && fields.every((field) => (details.fields as unknown[]).includes(field)))
  }
}

const nameOf = (areaId: string, { package: name, action, connection }: OtherwiseOf): string => [areaId, name, action, connection].join('\n')
