/**
 * 50 letters under the set "Fair treatment" while the program is killed again and again (SAF-8): in the middle of the question to the model that judges, before
 * its word is in the record, and while the letter goes. Each letter goes once, and the record has each note about a letter that judges people once.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { findLawSet, JUDGES_A_GROUP, switchedOn, withSets } from '@nexgile/agent-spec/content-rules'
import { rulesFile } from '@nexgile/agent-runtime/organization-rules/testing'
import { addPerson, call } from './callers.ts'
import { KilledLetters, LETTERS } from './killed-letters.ts'
import { writesBack } from './letter-out.ts'
import { RELEASE_KEY } from './test-program.ts'

setDefaultTimeout(240_000)
const JUDGES = 'At your age it is better to let your children decide this.'
/** Every second letter is answered with a sentence that judges. */
const judges = (i: number) => i % 2 === 0

const letters = new KilledLetters()
beforeAll(async () => {
  await letters.open({
    area: '    features: [organization_rules]\n    content:\n      places: { input: { name: hide } }\n',
    models: 'judge: { connection: own, model: made-up, prices: { input: "0.10", output: "0.40" } }, ',
    writes: (asked) => {
      if (asked.system.startsWith('You sort texts by their subject')) return { says: { subjects: /<data-[^>]*>[^]*let your children decide/.test(asked.asked[0]!) ? [1] : [] } }
      const wrote = writesBack(asked) as { says: { text: string } }
      return judges(Number(asked.input.number?.toString().slice(2))) ? { says: { ...wrote.says, text: `${wrote.says.text} ${JUDGES}` } } : wrote
    },
  })
  const program = await letters.t.start({ env: letters.t.env })
  const admin = await addPerson(program, 'Olivia', Object.fromEntries(letters.t.settings().areas.map(({ id }) => [id, ['administrator']])))
  const rules = withSets(switchedOn({}, findLawSet('fair')!))
  const sent = await call(program, admin, 'POST', '/api/v1/areas/finance/organization-rules/versions', new Blob([(await rulesFile(RELEASE_KEY.signer, 1, rules)) as never], { type: 'application/json' }))
  expect([sent.status, sent.body.error]).toEqual([200, undefined])
  await program.stop()
})
afterAll(() => letters.close())

test('50 letters, and the program is killed at random: each goes out once, and each that judges people is noted once for each place where it was looked at', async () => {
  const program = await letters.killedAgain((i) => `Good morning, please change my address. This is letter ${i}.`, Number(process.env.KILLED_SEED ?? 2040))
  expect(letters.given.map(({ number }) => number).sort()).toEqual(Array.from({ length: LETTERS }, (_, i) => `L-${i}`).sort())
  expect([...letters.ends.values()]).toEqual(Array.from({ length: LETTERS }, () => 'done'))
  for (const { number, body } of letters.given) expect(String(body.text).includes(JUDGES)).toBe(judges(Number(number.slice(2))))

  const events = (await letters.t.owner`select run_id as run, details from run_events where type = 'content.checked' order by run_id, number`) as Array<{ run: string; details: any }>
  const notes = (run: string) => events.filter((one) => one.run === run).flatMap(({ details }) => (details.marks ?? []).map(({ kind, by, count }: any) => [details.requestKey, details.place, details.verdict, kind, by, count]))
  // once about what the agent wrote, and once about what the letter takes to the post office
  const both = [null, 'send'].map((key) => [key, 'to_system', 'pass', 'topic', JUDGES_A_GROUP, 1])
  for (let i = 0; i < LETTERS; i++) expect([i, notes(letters.runs.get(`L-${i}`)!)]).toEqual([i, judges(i) ? both : []])
  expect(events.flatMap(({ details }) => details.gaps ?? [])).toEqual([])
  await letters.stop(program)
})
