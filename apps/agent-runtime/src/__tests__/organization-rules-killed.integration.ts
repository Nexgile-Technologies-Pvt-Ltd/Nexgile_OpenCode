/**
 * 50 letters with names in them while versions of the organisation's rules come in and the program is killed again and again (SAF-1). The area itself hides
 * nothing: that no name stays anywhere is the work of the rules alone, and no version is lost or taken twice.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import type { OrganizationRules } from '@nexgile/agent-spec/content-rules'
import { rulesFile } from '@nexgile/agent-runtime/organization-rules/testing'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { KilledLetters, LETTERS } from './killed-letters.ts'
import type { OwnProcess } from './own-process.ts'
import { RELEASE_KEY } from './test-program.ts'

setDefaultTimeout(240_000)
const FIRST = ['Magdalena', 'Oliver', 'Chiara', 'Tobias', 'Eleanor']
const FAMILY = ['Hollerbach', 'Whitcombe', 'Zimmermann', 'Fernández', 'Lefebvre', 'Kowalczyk', 'Brandstetter', 'Ashworth', 'Moreau', 'Steinbrück']
const nameOf = (i: number) => `${FIRST[i % 5]} ${FAMILY[Math.floor(i / 5) % 10]}`
const letterOf = (i: number) => `Good morning,\n\nMy name is ${nameOf(i)}. Please send my contract to my new address.\n\n${nameOf(i)}`
/** Each version hides names, and says something else besides. */
const HIDES = { name: 'hide' } as const
const rulesOf = (number: number): OrganizationRules => ({ content: { places: { input: HIDES, from_outside: HIDES, to_model: { ...HIDES, phone: number % 2 ? 'hide' : 'note' } }, own: [{ name: `Of version ${number}`, words: [`word-of-${number}`], then: 'note' }] } })

const letters = new KilledLetters()
let admin: TestCaller
/** The versions that somebody heard to be in, and how often one was sent. */
let known = 1
let sent = 0
const upload = async (url: string, number: number) => {
  sent++
  return call({ url } as Program, admin, 'POST', '/api/v1/areas/finance/organization-rules/versions', new Blob([(await rulesFile(RELEASE_KEY.signer, number, rulesOf(number))) as never], { type: 'application/json' })).catch(() => null)
}
beforeAll(async () => {
  await letters.open({ area: '    features: [organization_rules]\n' })
  const program = await letters.t.start({ env: letters.t.env })
  const areas = letters.t.settings().areas.map(({ id }) => id)
  admin = await addPerson(program, 'Olivia', Object.fromEntries(areas.map((id) => [id, ['administrator']])))
  expect((await upload(program.url, 1))?.status).toBe(200)
  await program.stop()
  letters.beside = async ({ url }: OwnProcess) => {
    // the same version comes again until somebody has heard that it is in, and then it says that it is there
    const answer = await upload(url, known + 1)
    if (answer && (answer.status === 200 || answer.body.error?.reason === 'older_number')) known++
    else if (answer) expect([answer.status, answer.body.error?.code]).toEqual([503, expect.anything()])
  }
})
afterAll(() => letters.close())

test('50 letters, a new version every moment, and the program is killed at random: no name stays anywhere, and each version is in once', async () => {
  const program = await letters.killedAgain(letterOf, Number(process.env.KILLED_SEED ?? 2033))
  expect(letters.given.map(({ number }) => number).sort()).toEqual(Array.from({ length: LETTERS }, (_, i) => `L-${i}`).sort())
  for (const { number, body } of letters.given) expect(body).toMatchObject({ to: nameOf(Number(number.slice(2))) })

  const rows = (await letters.t.owner`select change, number from organization_rules order by change`) as Array<{ change: number; number: number }>
  const all = Array.from({ length: rows.length }, (_, i) => i + 1)
  expect(rows).toEqual(all.map((n) => ({ change: n, number: n })))
  expect(rows.length).toBeGreaterThanOrEqual(known)
  // the area has each version in its record, in the order in which they came
  const now = (await letters.ask(program, '/organization-rules', {}, admin))!.body
  expect(now.version.number).toBe(rows.length)
  const told = (await letters.t.owner`select (details ->> 'number')::int as version from area_events where area_id = 'finance' and type = 'organization_rules.taken' order by number`) as Array<{ version: number }>
  expect(told.map(({ version }) => version)).toEqual(all)
  console.log(`${rows.length} versions came in, sent ${sent} times`)

  for (const one of letters.heard) expect(FAMILY.filter((name) => one.includes(name))).toEqual([])
  for await (const { table, text } of letters.rows()) expect([table, FAMILY.filter((name) => text.includes(name))]).toEqual([table, []])
  await letters.stop(program)
})
