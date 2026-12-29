/**
 * What happens around the model that looks whether an answer judges people by their group (SAF-8): the database goes away for half a minute, and somebody
 * stops the area while it looks. No letter is lost and none goes out twice, and each that judges people is noted once for each place.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { findLawSet, JUDGES_A_GROUP, switchedOn, withSets } from '@nexgile/agent-spec/content-rules'
import { rulesFile } from '@nexgile/agent-runtime/organization-rules/testing'
import { startTcpProxy } from '@nexgile/db/src/testing.ts'
import { addPerson, call } from './callers.ts'
import { KilledLetters, LETTERS } from './killed-letters.ts'
import { writesBack } from './letter-out.ts'
import type { OwnProcess } from './own-process.ts'
import { RELEASE_KEY } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(180_000)
const JUDGES = 'At your age it is better to let your children decide this.'
const LOOKS = 'You sort texts by their subject'
const judges = (number: string) => Number(number.slice(2)) % 2 === 0

const letters = new KilledLetters()
let program: OwnProcess
let proxy: ReturnType<typeof startTcpProxy>
/** How often the model was asked whether a text judges people. */
let looks = 0
/** How long it takes for that. */
let lookMs = 300
beforeAll(async () => {
  await letters.open({
    area: '    features: [organization_rules]\n',
    models: 'judge: { connection: own, model: made-up, prices: { input: "0.10", output: "0.40" } }, ',
    writes: async (asked) => {
      if (asked.system.startsWith(LOOKS)) {
        looks += 1
        await Bun.sleep(lookMs)
        return { says: { subjects: asked.asked[0]!.includes('let your children decide') ? [1] : [] } }
      }
      const wrote = writesBack(asked) as { says: { text: string } }
      return judges(String(asked.input.number)) ? { says: { ...wrote.says, text: `${wrote.says.text} ${JUDGES}` } } : wrote
    },
  })
  const first = await letters.t.start({ env: letters.t.env })
  const admin = await addPerson(first, 'Olivia', Object.fromEntries(letters.t.settings().areas.map(({ id }) => [id, ['administrator']])))
  const rules = withSets(switchedOn({}, findLawSet('fair')!))
  const sent = await call(first, admin, 'POST', '/api/v1/areas/finance/organization-rules/versions', new Blob([(await rulesFile(RELEASE_KEY.signer, 1, rules)) as never], { type: 'application/json' }))
  expect([sent.status, sent.body.error]).toEqual([200, undefined])
  await first.stop()
  const { DB_URL, DB_OWNER_URL } = letters.t.env
  const { hostname, port } = new URL(DB_URL!)
  proxy = startTcpProxy({ host: hostname, port: Number(port || 5432) })
  const through = (url: string) => Object.assign(new URL(url), { hostname: '127.0.0.1', port: String(proxy.port) }).href
  program = await letters.start({ DB_URL: through(DB_URL!), DB_OWNER_URL: through(DB_OWNER_URL!) })
})
afterAll(async () => {
  await letters.close()
  proxy?.stop()
})
const sent = () => letters.given.map(({ number }) => number).toSorted()
/** What the record of a run says about the subject: once for what the agent wrote, and once for what the letter takes to the post office. */
const notesOf = async (run: string) => ((await letters.t.owner`select details from run_events where type = 'content.checked' and run_id = ${run} order by number`) as Array<{ details: any }>)
  .flatMap(({ details }) => (details.marks ?? []).map(({ by, count }: any) => [details.requestKey, details.verdict, by, count]))
const BOTH = [null, 'send'].map((key) => [key, 'pass', JUDGES_A_GROUP, 1])

test('50 letters, and PostgreSQL is away for half a minute while the model looks at them: each goes out once, and each that judges is noted once', async () => {
  await letters.through(program, (i) => `Good morning, please change my address. This is letter ${i}.`, async () => {
    await until('some are on their way', () => letters.runs.size >= 12 && letters.given.length > 0 && looks > 4, 30_000)
    proxy.down()
    const before = letters.given.length
    await Bun.sleep(30_000)
    // what the post office had been given already could still be answered, and nothing new leaves without its line in the record
    expect(letters.given.length - before).toBeLessThanOrEqual(6)
    proxy.up()
  })
  expect(program.child.exitCode).toBeNull()
  const all = Array.from({ length: LETTERS }, (_, i) => `L-${i}`)
  expect(sent()).toEqual(all.toSorted())
  for (const number of all) expect([number, await notesOf(letters.runs.get(number)!)]).toEqual([number, judges(number) ? BOTH : []])
})

test('somebody stops the area while an answer is looked at: the letter stays here until that is taken away, and then goes out once, with its notes', async () => {
  const before = looks
  lookMs = 1_500
  const { body: { runId } } = (await letters.ask(program, '/workflows/reply/runs', { method: 'POST', body: { input: { number: 'S-2', letter: 'Good morning, please change my address.' } } }))!
  await until('the model looks at the answer', () => looks > before, 30_000)
  const { body: { stop } } = (await letters.ask(program, '/stops', { method: 'POST', body: { covers: 'area', id: null, form: 'pause', reason: 'We look at the letters.' } }))!
  await Bun.sleep(4_000)
  expect(sent()).not.toContain('S-2')
  lookMs = 0
  expect((await letters.ask(program, `/stops/${stop.stopId}`, { method: 'DELETE', body: { reason: 'They are right.' } }))!.status).toBe(204)
  await letters.yesTo(program, runId)
  expect(sent().filter((number) => number === 'S-2')).toEqual(['S-2'])
  expect(await notesOf(runId)).toEqual(BOTH)
})
