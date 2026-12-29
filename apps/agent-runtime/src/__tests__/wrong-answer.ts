/** An answer out of tables that somebody found wrong, made in the store: the owner of a number of the map has not looked at it yet. */
import { putMark, putNotRight } from '@nexgile/agent-runtime/store'
import type { Program } from '../program.ts'
import { addPerson } from './callers.ts'
import { recordedRun } from './recorded-run.ts'

/** The address of the entry in the API. */
export async function wrongAnswer(program: Program, { area = 'finance', owner = 'finance-lead' }: { area?: string; owner?: string } = {}): Promise<string> {
  const { store, clock } = program.runtime
  const [runId, { id: personId }] = await Promise.all([recordedRun(program, { area, isOver: true }), addPerson(program, `reader-${crypto.randomUUID().slice(0, 8)}`)])
  const entry = `number/sum-${crypto.randomUUID().slice(0, 8)}`
  const at = clock.now()
  await store.inArea(area, async (tx) => {
    await putMark(tx, { runId, personId, mark: { isGood: false, wrong: 'time', why: null }, at })
    await putNotRight(tx, { runId, personId, wrong: 'time', entries: [{ package: 'refunds', entry, title: 'Sum', owner }], at })
  })
  return `/api/v1/areas/${area}/answers-not-right/refunds/${entry}`
}
