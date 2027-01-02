/**
 * Two programs that answer each other, and a workflow that starts itself (docs/agents/starts.md, "Runs in a row"), with a whole program, the made-up Google
 * and the made-up ClickUp: a robot answers each answer of the desk, and a workflow makes a task for each new task. Both would go on all night.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { packageOf } from '@nexgile/agent-runtime/triggers/testing'
import { CLICKUP_WORKSPACE, clickupToken } from '../../../../infra/dev/fake-apps.ts'
import { AccountsWorld } from './accounts-world.ts'
import type { TestBrowser } from './browser.ts'
import { entry, FREE, MIA, officeFiles, officeKey, officeLine } from './google-office.ts'
import { installedRelease } from './installed-release.ts'
import { until } from './test-runs.ts'

const AREA = '/api/v1/areas/finance'
const TEXT = { type: 'string', maxLength: 400 }
const workflow = (id: string, trigger: object, fields: readonly string[], action: object, key: string): [path: string, text: string] => [`workflows/${id}.yaml`, JSON.stringify({
  id, title: `Do ${id}`, time_zone: 'Europe/Berlin', case: { key }, triggers: [{ id: 'came', kind: 'app', ...trigger }],
  input: { type: 'object', properties: Object.fromEntries(fields.map((name) => [name, { ...TEXT, title: name }])), required: fields },
  steps: [{ id: 'work', title: 'Work', kind: 'action', on_failure: 'stop', ...action }, { id: 'done', title: 'Done', kind: 'end', result: 'done' }], deadline: '1d',
})]
const FILES: Record<string, string> = {
  ...officeFiles(
    entry('answers', { action: 'find-mails', title: 'Answers of the desk with these words', takes: ['words'], values: { person: MIA, from: MIA } }),
    entry('answer', { action: 'answer-mail', title: 'Answer a mail', takes: ['mail', 'to', 'text'], decides: { effect: 'final', undo: null, key: ['${input.mail}'], check: { read: 'answers', with: { words: '${input.text}' }, expect: 'len(${output}) == 1', late: '10s' }, ...FREE } }),
    entry('tasks', { app: 'clickup', action: 'find-tasks', title: 'Tasks with this title', takes: ['words'], values: {} }),
    entry('add-task', { app: 'clickup', action: 'make-task', title: 'Add a task', takes: ['title'], values: { list: 'Shop' }, decides: { effect: 'final', undo: null, key: ['${input.title}'], check: { read: 'tasks', with: { words: '${input.title}' }, expect: 'len(${output}) >= 1', late: '10s' }, ...FREE } }),
    workflow('desk', { connection: 'office', start: 'mail-came', version: '2', with: { person: MIA }, input: { mail: '${output.mail}', from: '${output.from}' } }, ['mail', 'from'],
      { action: 'answer', with: { mail: '${input.mail}', to: ['${input.from}'], text: 'Thank you for ${input.mail}.' } }, '${input.mail}'),
    workflow('copies', { connection: 'clickup', start: 'task-made', version: '1', with: { list: 'Shop', alsoOwn: true }, input: { title: '${output.title}' } }, ['title'], { action: 'add-task', with: { title: 'Follow up ${input.title}' } }, '${input.title}'),
  ),
  'connections.yaml': JSON.stringify({ connections: { office: { kind: 'app', app: 'google-workspace', title: 'The mails of the desk', access: 'itself' }, clickup: { kind: 'app', app: 'clickup', title: 'ClickUp', access: 'itself' } } }),
  'tests/comes-back.yaml': JSON.stringify({ id: 'comes-back', title: 'An answer', workflow: 'desk', input: { mail: 'm-1', from: 'nora@example.test' }, must: true, expect: { actions: [{ action: 'answer', times: 1 }] } }),
}

let world: AccountsWorld
let otto: TestBrowser
beforeAll(async () => {
  world = await AccountsWorld.open(
    (_, apps) => `${officeLine(apps, [MIA])}\n      clickup: ${JSON.stringify({
      kind: 'app', settings: { app: 'clickup', sign_in: 'key', fields: { workspace: CLICKUP_WORKSPACE }, made_up: apps.url }, secret: { env: 'CLICKUP_KEY' }, events: { secret: { env: 'CLICKUP_EVENTS' } }, test: true,
    })}`,
    async (apps) => ({ ...(await officeKey(apps)), CLICKUP_KEY: clickupToken('eddie'), CLICKUP_EVENTS: 'the secret of the events of ClickUp' }),
  )
  otto = (await world.openAs('otto', '/sign-in')).browser
  await world.apps.do('clickup', 'webhook', { request_url: `${world.address}/api/v1/connection-events/finance.clickup`, secret: 'the secret of the events of ClickUp' })
  const release = await installedRelease(world.program, { files: packageOf(FILES) })
  expect((await world.ask(otto, 'POST', `${AREA}/releases/${release}/activate`, { reason: 'For a test' })).status).toBe(200)
  const olivia = (await world.openAs('olivia', '/sign-in')).browser
  const { id: sponsor } = (await world.ask(olivia, 'GET', '/api/v1/me')).body
  const day = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10)
  for (const id of ['desk', 'copies']) {
    const answer = await world.ask(olivia, 'PUT', `${AREA}/identities/workflow/orders/${id}`, { sponsor, until: day, connections: { office: 'office', clickup: 'clickup' } })
    expect([answer.status, answer.body.error]).toEqual([200, undefined])
  }
}, 60_000)
afterAll(() => world?.drop())

const runs = async (of: string) => [...(await world.t.owner`select id, state from runs where workflow = ${of} order by id`)] as Array<{ id: string; state: string }>
const inState = async (of: string, state: string) => (await runs(of)).filter((run) => run.state === state)
const stops = async () => (await world.ask(otto, 'GET', `${AREA}/stops`)).body.stops as Array<{ stopId: string; covers: string; id: string; by: string; byName: string; reason: string; waitingRuns: number }>
const troubles = async () => (await world.ask(otto, 'GET', `${AREA}/troubles`)).body.troubles as Array<{ code: string; about: object }>
const mailbox = (): any[] => (world.apps.state('google') as any).mailboxes.mia.messages
const ours = () => mailbox().filter(({ text }) => /^Thank you for/.test(text))

/** The robot at the other end answers the newest mail of the desk. */
const robot = async () => {
  const last = ours().at(-1)
  await world.apps.do('google', 'mail', { to: 'mia', from: 'otto', answers: last.id, text: 'I am away.', headers: { 'Auto-Submitted': 'auto-replied' } })
  await Bun.sleep(1_050)
  await world.program.runtime.appAsker.hurryConnection('finance', 'office')
}

test('a robot that answers each answer gets five, and then the next run waits until a person lets it go on', async () => {
  await world.apps.do('google', 'mail', { to: 'mia', from: 'otto', subject: 'A question', text: 'Hello' })
  await Bun.sleep(1_050)
  await world.program.runtime.appAsker.hurryConnection('finance', 'office')
  for (let answers = 1; answers <= 5; answers++) {
    await until(`answer ${answers}`, async () => (await inState('desk', 'done')).length === answers, 30_000)
    expect(ours().length).toBe(answers)
    await robot()
  }
  await until('the sixth waits', async () => (await inState('desk', 'paused')).length === 1, 30_000)
  expect([(await runs('desk')).length, ours().length]).toEqual([6, 5])
  const [held] = await inState('desk', 'paused')
  const [stop, ...others] = await stops()
  expect([stop, others]).toMatchObject([{ covers: 'run', id: held!.id, by: 'server:rounds', waitingRuns: 1, reason: expect.stringContaining('run 6 in a row about the same thing') }, []])
  expect((await troubles()).filter(({ code }) => code === 'start.in_circles')).toMatchObject([{ about: { trigger: 'orders.desk.came' } }])

  expect((await world.ask(otto, 'DELETE', `${AREA}/stops/${stop!.stopId}`, { reason: 'The robot may have one more' })).status).toBeLessThan(300)
  await until('the sixth goes on', async () => (await inState('desk', 'done')).length === 6, 30_000)
  expect((await troubles()).filter(({ code }) => code === 'start.in_circles')).toEqual([])
  expect(ours().length).toBe(6)
  await robot()
  await until('the seventh is not held', async () => (await inState('desk', 'done')).length === 7, 30_000)
}, 150_000)

test('a workflow that makes a task for each new task is held after five of its own', async () => {
  await world.apps.do('clickup', 'task', { name: 'The cart', list: 'Shop', person: 'mia' })
  await until('one waits', async () => (await inState('copies', 'paused')).length === 1, 60_000)
  expect((await inState('copies', 'done')).length).toBe(5)
  const made = ((world.apps.state('clickup') as any).tasks as Array<{ name: string }>).filter(({ name }) => name.endsWith('The cart'))
  expect(made.length).toBe(6)
  expect((await stops()).map(({ reason }) => reason)).toEqual([expect.stringContaining('another run had just made what it is about')])
}, 90_000)
