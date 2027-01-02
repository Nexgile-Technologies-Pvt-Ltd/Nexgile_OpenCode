/**
 * Below the answer stands the old mail (docs/agents/old-mails.md), with a whole program and the made-up Google: a workflow that looks for a word finds it in what
 * the sender has written now, and not in what was written to them before, and the run shows both apart.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { packageOf } from '@nexgile/agent-runtime/triggers/testing'
import { AccountsWorld } from './accounts-world.ts'
import type { TestBrowser } from './browser.ts'
import { entry, MIA, officeFiles, officeKey, officeLine } from './google-office.ts'
import { installedRelease } from './installed-release.ts'
import { until } from './test-runs.ts'

const AREA = '/api/v1/areas/finance'
const TEXT = { type: 'string', maxLength: 4_000 }
const OLDER = { type: 'array', title: 'Older mails', maxItems: 50, items: { type: 'object', properties: { head: { ...TEXT, title: 'Above it', nullable: true }, text: { ...TEXT, title: 'Text' } }, required: ['head', 'text'] } }
const workflow = (id: string, version: string, more: readonly string[]): [path: string, text: string] => [`workflows/${id}.yaml`, JSON.stringify({
  id, title: `Answers, ${id}`, time_zone: 'Europe/Berlin', case: { key: '${input.mail}' },
  triggers: [{ id: 'came', kind: 'app', connection: 'office', start: 'mail-came', version, with: { person: MIA }, input: Object.fromEntries(['mail', 'text', ...more].map((name) => [name, `\${output.${name}}`])) }],
  input: { type: 'object', properties: { mail: { ...TEXT, title: 'Number of the mail' }, text: { ...TEXT, title: 'What they write' }, ...(more.includes('older') && { older: OLDER }) }, required: ['mail', 'text', ...more] },
  steps: [
    { id: 'wants', title: 'Do they cancel?', kind: 'choose', branches: [{ id: 'yes', title: 'They cancel', when: "contains(${input.text}, 'cancel')", steps: [{ id: 'cancelled', title: 'Cancelled', kind: 'end', result: 'cancelled' }] }], otherwise: { steps: [] } },
    { id: 'goes-on', title: 'The order goes on', kind: 'end', result: 'goes-on' },
  ],
  deadline: '1d',
})]
const FILES: Record<string, string> = {
  ...officeFiles(entry('one-mail', { action: 'read-mail', title: 'Read a mail', takes: ['mail'] }), workflow('in-parts', '4', ['older']), workflow('in-one', '3', [])),
  'tests/comes-back.yaml': JSON.stringify({ id: 'comes-back', title: 'A mail', workflow: 'in-parts', input: { mail: 'm-1', text: 'Please send it.', older: [] }, must: true, expect: { result: 'goes-on' } }),
}

let world: AccountsWorld
let otto: TestBrowser
beforeAll(async () => {
  world = await AccountsWorld.open((_, apps) => officeLine(apps, [MIA]), officeKey)
  otto = (await world.openAs('otto', '/sign-in')).browser
  const release = await installedRelease(world.program, { files: packageOf(FILES) })
  expect((await world.ask(otto, 'POST', `${AREA}/releases/${release}/activate`, { reason: 'For a test' })).status).toBe(200)
  const olivia = (await world.openAs('olivia', '/sign-in')).browser
  const { id: sponsor } = (await world.ask(olivia, 'GET', '/api/v1/me')).body
  const day = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10)
  for (const id of ['in-parts', 'in-one']) {
    const answer = await world.ask(olivia, 'PUT', `${AREA}/identities/workflow/orders/${id}`, { sponsor, until: day, connections: { office: 'office' } })
    expect([answer.status, answer.body.error]).toEqual([200, undefined])
  }
}, 60_000)
afterAll(() => world?.drop())

/** What the run that this mail began was given, and how it ended. */
async function ended(workflow: string, mail: string): Promise<{ input: any; result: string }> {
  let run: string | undefined
  await until(`the run of ${workflow}`, async () => {
    [{ id: run } = { id: undefined }] = (await world.t.owner`select r.id from runs r join cases c on c.area_id = r.area_id and c.id = r.case_id where r.workflow = ${workflow} and c.key = ${mail}`) as unknown as Array<{ id: string | undefined }>
    return run !== undefined && (await world.ask(otto, 'GET', `${AREA}/runs/${run}`)).body.state === 'done'
  }, 30_000)
  const events = (await world.ask(otto, 'GET', `${AREA}/runs/${run}/events`)).body.events.map(({ event }: any) => event)
  return { input: events.find(({ type }: any) => type === 'run.started').input, result: events.findLast(({ output }: any) => output?.result !== undefined).output.result }
}
const arrives = async (subject: string, text: string): Promise<string> => {
  const { id } = (await world.apps.do('google', 'mail', { to: 'mia', from: 'otto', subject, text, proof: 'good' })) as { id: string }
  await Bun.sleep(1_050)
  await world.program.runtime.appAsker.hurryConnection('finance', 'office')
  return id
}
const HEAD = 'On Mon, 3 Dec 2026 at 10:12, Mia Member <mia@example.test> wrote:'
const OLD = 'You can still cancel the order until Friday.'

test('a word in the old mail below the answer moves nothing, and the run shows both apart', async () => {
  const mail = await arrives('Re: Your order', `No, please send it.\n\n${HEAD}\n> ${OLD}\n`)
  const run = await ended('in-parts', mail)
  expect([run.result, run.input]).toEqual(['goes-on', { mail, text: 'No, please send it.', older: [{ head: HEAD, text: OLD }] }])
  // a package with the version before goes on as it did
  const before = await ended('in-one', mail)
  expect([before.result, before.input.text]).toEqual(['cancelled', expect.stringContaining(OLD)])
}, 60_000)

test('the same word in what they write now does, above an old mail and in a mail that they pass on', async () => {
  const mail = await arrives('Re: Your order', `Then please cancel it.\n\n${HEAD}\n> ${OLD}\n`)
  expect((await ended('in-parts', mail)).result).toBe('cancelled')
  const passedOn = await arrives('Fwd: Your order', `---------- Forwarded message ---------\nFrom: Kim <kim@example.test>\nSubject: Your order\n\nPlease cancel it.`)
  expect(await ended('in-parts', passedOn)).toMatchObject({ result: 'cancelled', input: { text: expect.stringContaining('From: Kim <kim@example.test>'), older: [] } })
}, 60_000)
