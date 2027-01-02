/**
 * Up to when the tables of a question go, asked of their database with one small question, and kept: the newest row only ever gets newer, so a table that was up to date a moment ago is so now. Where it is
 * not, the database is asked once more, because it may have been filled since.
 *
 * It only adds a sentence to an answer that is there. So whatever goes wrong here leaves the answer as it is.
 */
import type { CheckedQuestion } from '@nexgile/agent-spec/asked'
import { isPlan, mayBeTold, type Missing, missingOf, type Newest, questionOfNewest, type Reach } from './reach.ts'
import type { QuestionTable } from './question.ts'

/** What is not up to date is asked again after this time, and so is a table that could not be asked. */
const AGAIN_MS = 60_000
const AGAIN_AFTER_FAILURE_MS = 5 * 60_000
/** No table is up to date for longer than this without being asked: its newest rows can be taken away. */
const KEPT_MS = 60 * 60_000
const MOST_KNOWN = 1_000

export interface ReachAt extends Reach {
  fields: QuestionTable['fields']
  /** By which clock the company counts its days here. */
  zone: string
  /** Everything that makes its rows others: the place of the table, and the person when they see some of them only. */
  key: unknown
}

export class KnownReaches {
  private readonly known = new Map<string, { at: number; newest: Newest | null }>()
  private readonly now: () => Date

  constructor(now: () => Date) {
    this.now = now
  }

  /** Those that end too early. `ask` puts a question to the same database, for the same person. It never rejects. */
  async missingOf<Of extends ReachAt>(reaches: readonly Of[], today: string, ask: (question: CheckedQuestion, of: Of) => Promise<ReadonlyArray<ReadonlyArray<string | null>>>): Promise<Array<{ of: Of; missing: Missing }>> {
    const all: Array<{ of: Of; missing: Missing }> = []
    for (const of of reaches) {
      if (!mayBeTold(of.fields[of.field])) continue
      const key = JSON.stringify([of.key, of.id, of.field, of.fields[of.field], of.zone, today])
      const missing = (newest: Newest) => missingOf(of, newest, this.now(), of.zone)
      const before = this.known.get(key)
      const age = before ? this.now().getTime() - before.at : Infinity
      if (before?.newest === null && age < AGAIN_AFTER_FAILURE_MS) continue
      if (before?.newest && age < KEPT_MS && (before.newest.isPlanned || missing(before.newest) === null)) continue
      let newest = before?.newest && age < AGAIN_MS ? before.newest : null
      if (newest === null) {
        newest = await asked(async (isLater) => (await ask(questionOfNewest(of, { today }, of, isLater), of)).flatMap(([time]) => time ?? []), (found) => missing(found) !== null)
        if (this.known.size >= MOST_KNOWN) this.known.clear()
        this.known.set(key, { at: this.now().getTime(), newest })
      }
      const found = newest === null || newest.isPlanned ? null : missing(newest)
      if (found) all.push({ of, missing: found })
    }
    return all
  }
}

/** Null: the database did not say it. */
async function asked(times: (isLater: boolean) => Promise<string[]>, isMissing: (newest: Newest) => boolean): Promise<Newest | null> {
  try {
    const newest = { times: await times(false), isPlanned: false }
    return isMissing(newest) ? { ...newest, isPlanned: isPlan((await times(true)).length) } : newest
  } catch {
    return null
  }
}
