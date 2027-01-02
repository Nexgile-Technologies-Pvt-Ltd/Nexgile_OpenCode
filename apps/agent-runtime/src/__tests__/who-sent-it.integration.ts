/**
 * An email says that it comes from Anna (docs/agents/who-sent-it.md), with a whole program and the made-up Google: whoever is asked for a yes reads when nothing
 * proves it, whether the mail began the run or the run has read it, and a workflow that wants proven senders starts with no other mail.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { packageOf } from '@nexgile/agent-runtime/triggers/testing'
import { AccountsWorld } from './accounts-world.ts'
import type { TestBrowser } from './browser.ts'
import { entry, FREE, MIA, officeFiles, officeKey, officeLine } from './google-office.ts'
import { installedRelease } from './installed-release.ts'
import { until } from './test-runs.ts'

const AREA = '/api/v1/areas/finance'
const TEXT = { type: 'string', maxLength: 400 }
const ASKS = { approval: { when: 'always', by: 'role:operator', deadline: '1h', stand_in: 'role:administrator' }, limit: FREE.limit }
const workflow = (id: string, trigger: object, fields: readonly string[], ...steps: object[]): [path: string, text: string] => [`workflows/${id}.yaml`, JSON.stringify({
  id, title: `Do ${id}`, time_zone: 'Europe/Berlin', case: { key: '${input.mail}' }, triggers: [{ id: 'came', ...trigger }],
  input: { type: 'object', properties: Object.fromEntries(fields.map((name) => [name, { ...TEXT, title: name }])), required: fields },
  steps: [...steps, { id: 'done', title: 'Done', kind: 'end', result: 'done' }], deadline: '1d',
})]
const came = (more: object) => ({ kind: 'app', connection: 'office', start: 'mail-came', version: '3', with: { person: MIA, ...more }, input: { mail: '${output.mail}', from: '${output.from}', sender: '${output.sender}' } })
const ANSWER = { id: 'work', title: 'Answer it', kind: 'action', on_failure: 'stop', action: 'answer', with: { mail: '${input.mail}', to: [MIA], text: 'Done: ${input.mail}.' } }
const FILES: Record<string, string> = {
  ...officeFiles(
    entry('answers', { action: 'find-mails', title: 'Answers with these words', takes: ['words'], values: { person: MIA, from: MIA } }),
    entry('one-mail', { action: 'read-mail', title: 'Read a mail', takes: ['mail'] }),
    entry('answer', { action: 'answer-mail', title: 'Answer a mail', takes: ['mail', 'to', 'text'], decides: { effect: 'final', undo: null, key: ['${input.mail}'], check: { read: 'answers', with: { words: '${input.text}' }, expect: 'len(${output}) > 0' }, ...ASKS } }),
    workflow('each', came({}), ['mail', 'from', 'sender'], ANSWER),
    workflow('proven', came({ onlyProven: true }), ['mail', 'from', 'sender']),
    workflow('by-hand', { kind: 'manual' }, ['mail'], { id: 'read', title: 'Read it', kind: 'read', read: 'one-mail', with: { mail: '${input.mail}' }, on_failure: 'stop' }, ANSWER),
  ),
  'tests/comes-back.yaml': JSON.stringify({ id: 'comes-back', title: 'A mail', workflow: 'proven', input: { mail: 'm-1', from: 'nora@example.test', sender: 'proven' }, must: true, expect: { result: 'done' } }),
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
  for (const id of ['each', 'by-hand', 'proven']) {
    const answer = await world.ask(olivia, 'PUT', `${AREA}/identities/workflow/orders/${id}`, { sponsor, until: day, connections: { office: 'office' } })
    expect([answer.status, answer.body.error]).toEqual([200, undefined])
  }
}, 60_000)
afterAll(() => world?.drop())

const runs = async (of: string) => [...(await world.t.owner`select r.id, c.key, r.mail_sender as sender from runs r join cases c on c.area_id = r.area_id and c.id = r.case_id where r.workflow = ${of} order by r.id`)] as Array<{ id: string; key: string; sender: string | null }>
const arrived = async (proof: 'good' | 'none' | 'bad'): Promise<string> => {
  const { id } = (await world.apps.do('google', 'mail', { to: 'mia', from: 'otto', subject: 'Our new bank account', text: 'Please take the new one from now on.', proof })) as { id: string }
  await Bun.sleep(1_050)
  await world.program.runtime.appAsker.hurryConnection('finance', 'office')
  return id
}
const asked = async (run: string) => {
  let found: any
  await until('somebody is asked', async () => (found = (await world.ask(otto, 'GET', `${AREA}/inbox?limit=100`)).body.entries.find((one: any) => one.kind === 'approval' && one.run === run)) !== undefined, 30_000)
  return { entry: found, approval: (await world.ask(otto, 'GET', `${AREA}/approvals/${found.id}`)).body }
}

test.each([['good', null], ['none', 'not_proven'], ['bad', 'failed']] as const)('a mail with a proof that is %s: whoever is asked reads %s', async (proof, is) => {
  const mail = await arrived(proof)
  let run: { id: string; sender: string | null } | undefined
  await until('a run of it', async () => (run = (await runs('each')).find(({ key }) => key === mail)) !== undefined, 30_000)
  expect(run!.sender).toBe(is)
  const { entry: line, approval } = await asked(run!.id)
  expect([line.mailSender, approval.mailSender]).toEqual([is, is])

  // one that somebody begins by hand, and that reads this mail
  const begun = await world.ask(otto, 'POST', `${AREA}/workflows/by-hand/runs`, { input: { mail } })
  expect([begun.status, begun.body.error]).toEqual([201, undefined])
  expect((await asked(begun.body.runId)).approval.mailSender).toBe(is)
  expect((await runs('by-hand')).find(({ id }) => id === begun.body.runId)!.sender).toBeNull()
}, 90_000)

test('a workflow that wants proven senders has started with these alone', async () => {
  const all = (await runs('each')).map(({ key }) => key)
  expect(all.length).toBe(3)
  await until('the other workflow has looked', async () => (await runs('proven')).length > 0, 30_000)
  expect((await runs('proven')).map(({ key }) => key)).toEqual([all[0]!])
}, 60_000)
