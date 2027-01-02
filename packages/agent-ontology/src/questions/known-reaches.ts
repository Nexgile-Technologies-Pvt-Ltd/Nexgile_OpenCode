/**
 * Up to when the tables of a question go, asked of their database with one small question, and kept: the newest row only ever gets newer, so a table that was up to date a moment ago is so now. Where it is
 * not, the database is asked once more, because it may have been filled since.
 *
 * It only adds a sentence to an answer that is there. So whatever goes wrong here leaves the answer as it is.
 */
import type { CheckedQuestion } from '@nexgile/agent-spec/asked'
import { isPlan, mayBeTold, type Missing, missingOf, type Newest, olderThan, questionOfNewest, type Reach, type Which } from './reach.ts'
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
  /** Two questions can need the same at the same moment, such as one that is counted in two ways. */
  private readonly running = new Map<string, Promise<Newest | null>>()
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
      const since = before ? this.now().getTime() - before.at : Infinity
      // the clock of a machine can be set back, and then nothing is known from later on
      const age = since < 0 ? Infinity : since
      if (before?.newest === null && age < AGAIN_AFTER_FAILURE_MS) continue
      if (before?.newest && age < KEPT_MS && (before.newest.isPlanned || missing(before.newest) === null)) continue
      let newest = before?.newest && age < AGAIN_MS ? before.newest : null
      if (newest === null) {
        const asks = this.running.get(key) ?? asked(async (which) => (await ask(questionOfNewest(of, { today }, of, which), of)).flatMap(([time]) => time ?? []), (found) => missing(found) !== null)
        this.running.set(key, asks)
        newest = await asks
        this.running.delete(key)
        if (this.known.size >= MOST_KNOWN) this.known.clear()
        this.known.set(key, { at: this.now().getTime(), newest })
      }
      const found = newest === null || newest.isPlanned ? null : missing(newest)
      if (found) all.push({ of, missing: found })
    }
    return all
  }
}

/** So many more questions say how often such a table is filled. */
const MOST_OLDER = 2

/** Null: the database did not say it. */
async function asked(times: (which: Which) => Promise<string[]>, isMissing: (newest: Newest) => boolean): Promise<Newest | null> {
  try {
    const newest = { times: await times('newest'), isPlanned: false }
    for (let more = 0, from = olderThan(newest.times); more < MOST_OLDER && from !== null && isMissing(newest); more++) {
      const older = await times({ until: from })
      newest.times.push(...older)
      from = olderThan(older) && olderThan(newest.times)
    }
    return isMissing(newest) ? { ...newest, isPlanned: isPlan((await times('later')).length) } : newest
  } catch {
    return null
  }
}
