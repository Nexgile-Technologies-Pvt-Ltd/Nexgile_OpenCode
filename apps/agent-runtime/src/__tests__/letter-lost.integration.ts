/**
 * The program dies in the one moment in which nobody can know whether an action happened: it has noted that the letter goes out, and the post office has
 * not got it. The next program does not send it a second time by itself. It waits until no late letter can come, looks, and the run
 * says that nobody knows it. A person looks at the post office and lets the step go again, and the letter is out once.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { KilledLetters, LETTERS } from './killed-letters.ts'
import { killProcess } from './own-process.ts'

setDefaultTimeout(240_000)
const letters = new KilledLetters()
beforeAll(() => letters.open({ area: '', finds: false }), 60_000)
afterAll(() => letters.close())

test('a letter that was on its way when the program was killed is never sent twice, and never lost without a word', async () => {
  const first = await letters.start()
  const onItsWay = letters.loseNext()
  const run = (await letters.ask(first, '/workflows/reply/runs', { method: 'POST', body: { input: { number: 'L-0', letter: 'Good morning' } } }))!.body.runId as string
  letters.runs.set('L-0', run)
  await Promise.all([letters.yesTo(first, run).catch(() => {}), onItsWay.then(() => killProcess(first))])
  expect(letters.given).toEqual([])

  const next = await letters.start()
  await letters.through(next, () => 'Good morning')
  expect(letters.lookedAt).toEqual(['L-0'])
  expect(letters.given.map(({ number }) => number).toSorted()).toEqual(Array.from({ length: LETTERS }, (_, i) => `L-${i}`).toSorted())
  // the record says what the program did not know, who has looked, and that the step ran again
  const events = (await letters.t.owner`select type from run_events where run_id = ${run} order by number`) as Array<{ type: string }>
  const types = events.map(({ type }) => type)
  expect(types.filter((type) => ['action.sent', 'action.unknown', 'action.failed', 'step.retried', 'action.done'].includes(type))).toEqual(['action.unknown', 'action.failed', 'step.retried', 'action.done'])
  await letters.stop(next)
})
