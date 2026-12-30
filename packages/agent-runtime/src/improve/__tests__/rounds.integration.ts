/** A low score of a round that somebody asked for (EVA-4, #2189) is something that went wrong, as one of the daily sample is: the case is found, once, with the words of the judge. */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { createContentChecks, DEFAULT_CONTENT_POLICY, MemoryHiddenValues, processMeaningFinder } from '../../content-checks/index.ts'
import type { RunScope } from '../../contracts/index.ts'
import { closeWords, type Writer } from '../../quality/reasons.ts'
import { type RecordWorld, recordWorld, finished } from '../../record/__tests__/db.ts'
import { readCaseKey } from '../../record/run-record.ts'
import { deleteRound, findWrong, listWrongWaiting, moveRun } from '../../store/index.ts'
import { wordsOfCase } from '../words.ts'

setDefaultTimeout(60_000)
let w: RecordWorld
const meanings = processMeaningFinder()
beforeAll(async () => {
  w = await recordWorld()
})
afterAll(async () => {
  await meanings.close()
  await w?.drop()
})

async function ended(): Promise<RunScope> {
  const scope = await w.newRun()
  // with the first words of its record the case has a key
  await w.record.append(finished(scope, 'read', null))
  await w.t.store.inArea(scope.areaId, (tx) => moveRun(tx, scope.runId, { from: ['running'], to: 'done', at: w.clock.now() }))
  return scope
}
const closed = ({ areaId, runId, caseId }: RunScope, writer: Writer, text: string) =>
  w.t.store.inArea(areaId, async (tx) => closeWords(w.t.store.objects, { areaId, runId }, writer, await readCaseKey(w.keys, tx, { areaId, caseId }), text))

/** What judges said of the work of this agent in a round. */
async function round({ areaId, runId, ...rest }: RunScope, agent: string, said: Array<{ judge: string; result: number; reason: string }>): Promise<string> {
  const [id, at] = [crypto.randomUUID(), w.clock.now()]
  await w.sql`insert into quality_rounds (area_id, id, name, made_by_kind, made_by, asked_at, chosen, found, runs, works, agents) values (${areaId}, ${id}, 'A round', 'person', 'sam', ${at}, '{}', 1, 1, 1, '[]')`
  await w.sql`insert into quality_round_works (area_id, round_id, run_id, agent, package, version, kind, place, state, score, is_low, ended_at) values (${areaId}, ${id}, ${runId}, ${agent}, 'refunds', '1.0.0', 'run', 1, 'judged', 2, ${said.some(({ result }) => result < 4)}, ${at})`
  for (const { judge, result, reason } of said) {
    const bytes = await closed({ areaId, runId, ...rest }, { round: id, agent, judge }, reason)
    await w.sql`insert into quality_round_scores (area_id, round_id, run_id, agent, judge, title, result, least, most, good_from, reason, at) values (${areaId}, ${id}, ${runId}, ${agent}, ${judge}, 'Polite', ${result}, 1, 5, 4, ${bytes}, ${at})`
  }
  return id
}

test('a low score of a round is a case that went wrong, once, with what its judges wrote', async () => {
  const [low, good] = [await ended(), await ended()]
  const [polite, tone] = ['judge:refunds/polite', 'ready:tone@1']
  await round(low, 'reader', [{ judge: polite, result: 2, reason: 'It sends the customer away.' }, { judge: tone, result: 5, reason: 'It is friendly.' }])
  // another round says the same, and one looks at another agent of the run
  const second = await round(low, 'reader', [{ judge: polite, result: 2, reason: 'It sends the customer away.' }, { judge: tone, result: 1, reason: 'It shouts.' }])
  await round(low, 'writer', [{ judge: polite, result: 5, reason: 'All is well.' }])
  await round(good, 'reader', [{ judge: polite, result: 5, reason: 'It greets.' }])

  const work = { package: 'refunds', from: new Date(w.clock.now().getTime() - 86_400_000) }
  const found = async () => {
    await w.t.store.inArea('finance', (tx) => findWrong(tx, work))
    return w.t.store.inArea('finance', (tx) => listWrongWaiting(tx, work, { but: [], limit: 10 }))
  }
  const rows = await found()
  expect(rows).toEqual([{ id: expect.any(String), kind: 'low_score', runId: low.runId, testId: null, agent: 'reader' }])
  const content = createContentChecks({ values: new MemoryHiddenValues(), policyOf: () => DEFAULT_CONTENT_POLICY, meanings })
  const words = await wordsOfCase({ store: w.t.store, keys: w.keys, clock: w.clock, record: w.record as never, content }, 'finance', rows[0]!, new AbortController().signal)
  expect(words?.text.split('\n').toSorted()).toEqual(['A judge found it not good, in “Polite”: It sends the customer away.', 'A judge found it not good, in “Polite”: It shouts.'])
  // nobody finds it a second time, and it stays when the round is deleted
  await w.t.store.inArea('finance', (tx) => deleteRound(tx, second))
  expect(await found()).toEqual(rows)
})
