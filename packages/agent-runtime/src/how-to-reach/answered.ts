/** Whether a person has answered whoever wanted one (docs/agents/for-a-person.md). On the page "Requests of people" somebody says so, and the letters stay in the case. */
import type { RunScope } from '../contracts/index.ts'
import { openSaid, placeOf } from '../person-requests/asks.ts'
import { type RuntimeKeys, unwrapUnlessLost } from '../record/index.ts'
import { listCaseKeys, listWantsPersonNear, type Store } from '../store/index.ts'

export class AnsweredByPerson {
  constructor(private readonly parts: { store: Store; keys: RuntimeKeys }) {}

  /** Of a sentence that wants a person, in a letter of this time. A letter that says it once more after the answer of a person wants one again. */
  async in({ areaId, caseId, runId }: RunScope): Promise<(sentence: string, at: Date | null) => boolean> {
    const near = await this.parts.store.inArea(areaId, async (tx) => {
      const rows = await listWantsPersonNear(tx, { runId, caseId })
      const keys = rows.length === 0 ? new Map<string, Uint8Array>() : await listCaseKeys(tx, [...new Set(rows.map((one) => one.caseId))].toSorted())
      return rows.map(({ caseId: of, said, decidedAt }) => {
        const key = keys.get(of)
        const opened = key && unwrapUnlessLost(this.parts.keys, { areaId, caseId: of }, key)
        return { decidedAt, sentence: (said && opened && openSaid(opened, placeOf(areaId, of), said)?.sentence) ?? null }
      })
    }, 'how_to_reach.answered')
    const [open, over] = [near.filter(({ decidedAt }) => decidedAt === null), near.filter(({ decidedAt }) => decidedAt !== null)]
    return (sentence, at) => !open.some((one) => one.sentence === sentence) && over.some((one) => one.sentence === sentence || (at !== null && one.decidedAt! >= at))
  }
}
