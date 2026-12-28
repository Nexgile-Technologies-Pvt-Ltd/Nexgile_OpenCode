/**
 * What a test out of a case (QUA-3) holds of real people, for whoever has to find or to give out what the Runtime holds of a person: the values behind
 * the made-up ones, and what somebody typed about it. It stands in no event of the run.
 */
import { openBody } from '../case-tests/body.ts'
import type { Json } from '../contracts/index.ts'
import { type CaseTestState, getCaseTest, listCaseTests, type Store } from '../store/index.ts'

export interface HeldInCaseTest {
  test: string
  state: CaseTestState
  madeBy: string
  at: Date
  /** What stands behind the made-up values, in the order in which they were found. A key or a password is never given out. */
  replaced: Array<{ value: string; isSecret: boolean }>
  /** Why somebody sent it back. */
  why: string | null
  /** Everything else that it says, for a search. */
  rest: Json
  /** Nobody can read it any more. */
  isLost: boolean
}

export async function caseTestsOf(store: Pick<Store, 'inArea' | 'objects'>, place: { areaId: string; runId: string }, caseKey: Uint8Array | null): Promise<HeldInCaseTest[]> {
  const { areaId, runId } = place
  const rows = await store.inArea(areaId, async (tx) => {
    const found = []
    for (const { id } of await listCaseTests(tx, { runIds: [runId], limit: 200 })) found.push((await getCaseTest(tx, id))!)
    return found
  }, 'record.case_tests')
  return Promise.all(rows.map(async ({ id, state, madeBy, madeAt, body: bytes }) => {
    const body = await openBody(store, place, id, caseKey, bytes)
    // of the days only how far they were moved is held
    const pieces = body?.made.state.pieces.filter(({ kind }) => kind !== 'date') ?? []
    const replaced = [...new Map(pieces.map(({ real, kind }) => [real, { value: real, isSecret: kind === 'secret' }])).values()]
    return { test: id, state, madeBy, at: madeAt, isLost: bytes !== null && body === null, replaced, why: body?.why ?? null, rest: body && ([body.made.data, body.right] as unknown as Json) }
  }))
}
