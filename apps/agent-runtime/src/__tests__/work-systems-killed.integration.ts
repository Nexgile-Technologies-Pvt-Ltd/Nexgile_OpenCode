/**
 * The systems for issues, pages and tasks (CNX-7) with the real program as processes of its own: two of them make issues, pages, tasks, cards and rows
 * in eight systems and write comments, and are killed and stopped again and again, also in the moment in which a system has done its work and the
 * answer is still on its way. None of the eight knows a key of ours, so what a program wrote down before it fell has to be enough. Afterwards each
 * one is there once, and each run is done.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import {
  asanaToken, CLICKUP_WORKSPACE, clickupToken, confluenceToken, DEV_ASANA, DEV_CONFLUENCE, DEV_JIRA, DEV_TRELLO, type FakeApps, githubToken, jiraToken, linearKey, notionToken, startFakeApps, trelloToken,
} from '../../../../infra/dev/fake-apps.ts'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { allDone, FallingPrograms, names, runsOf } from './falling-programs.ts'
import { entry, FREE, officeFiles } from './google-office.ts'
import { activate } from './orders.ts'
import { killAll } from './own-process.ts'
import { type SlowLine, slowLine } from './programs-with-systems.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'

setDefaultTimeout(600_000)

const AREA = '/api/v1/areas/finance'
const KILLS = Number(process.env.KILLS ?? 52)
/** So many new things for each system, and as many comments. */
const EACH = 6

/** Fields of a call that are always the same, some of them with a number that the made-up system gave. */
type Fixed = Record<string, string | number> | ((state: any) => Record<string, string | number>)
interface System {
  settings?: object
  key: string
  /** The action that makes something, what is always the same in it, and how the package looks whether it is there. */
  make: string
  into: Fixed
  find: string
  /** Where the search looks, when the system wants to know that. */
  where?: Fixed
  /** The thing that gets the comments: its fields in the action, by what the made-up system holds. */
  about: Fixed
  /** Where the made-up system keeps the things of this kind. Each has a title and its comments. */
  list: 'issues' | 'pages' | 'tasks' | 'cards'
}
const tasksOf: Fixed = ({ databases }) => ({ database: databases.find(({ title }: any) => title === 'Tasks: Tasks').id })
const SYSTEMS: Readonly<Record<string, System>> = {
  jira: {
    settings: { fields: { cloud: DEV_JIRA.cloud, site: DEV_JIRA.site } }, key: jiraToken('mia', true),
    make: 'make-issue', into: { project: 'PAY', kind: 'Task' }, find: 'find-issues', about: { issue: 'PAY-2' }, list: 'issues',
  },
  confluence: {
    settings: { fields: { cloud: DEV_CONFLUENCE.cloud, site: DEV_CONFLUENCE.site } }, key: confluenceToken('mia', true),
    make: 'make-page', into: { space: 'OPS' }, find: 'find-pages', about: ({ pages }) => ({ page: pages.find(({ title }: any) => title === 'Sales').id }), list: 'pages',
  },
  github: {
    key: githubToken('mia'),
    make: 'make-issue', into: { repo: 'acme/shop' }, find: 'find-issues', where: { owner: 'acme' }, about: { repo: 'acme/shop', issue: 1 }, list: 'issues',
  },
  linear: {
    key: linearKey('eddie'),
    make: 'make-issue', into: { team: 'ENG' }, find: 'find-issues', about: { issue: 'ENG-1' }, list: 'issues',
  },
  asana: {
    settings: { fields: { workspace: DEV_ASANA.workspace } }, key: asanaToken('eddie'),
    make: 'make-task', into: { project: 'Website' }, find: 'find-tasks', about: ({ tasks }) => ({ task: tasks[0].gid }), list: 'tasks',
  },
  trello: {
    settings: { fields: { api_key: DEV_TRELLO.key } }, key: trelloToken('eddie'),
    make: 'make-card', into: { board: 'Website', list: 'To do' }, find: 'find-cards', where: { board: 'Website' }, about: ({ cards }) => ({ card: cards[0].id }), list: 'cards',
  },
  clickup: {
    settings: { fields: { workspace: CLICKUP_WORKSPACE } }, key: clickupToken('eddie'),
    make: 'make-task', into: { list: 'Shop' }, find: 'find-tasks', about: ({ tasks }) => ({ task: tasks[0].id }), list: 'tasks',
  },
  notion: {
    key: notionToken('connection'),
    make: 'make-row', into: tasksOf, find: 'find-rows', where: tasksOf, about: ({ pages }) => ({ page: pages.find(({ title }: any) => title === 'Handbook').id }), list: 'pages',
  },
}
const NAMES = Object.keys(SYSTEMS)
const file = (value: unknown): string => JSON.stringify(value)

const workflow = (id: string, given: Record<string, string>): [string, string] => [`workflows/${id}.yaml`, file({
  id, title: `Do ${id}`, time_zone: 'Europe/Berlin', case: { key: '${input.order}' }, triggers: [{ id: 'by-hand', kind: 'manual' }], input: { type: 'object', properties: { order: { type: 'string', maxLength: 100 } }, required: ['order'] },
  steps: [{ id: 'work', title: 'Do it', kind: 'action', action: id, with: given, retry: { attempts: 5, wait: '1s' }, on_failure: 'stop' }], deadline: '1d',
})]
function filesOf(name: string, state: unknown): Array<[string, string]> {
  const { make, find } = SYSTEMS[name]!
  const [into, where, about] = [SYSTEMS[name]!.into, SYSTEMS[name]!.where ?? {}, SYSTEMS[name]!.about].map((one) => (typeof one === 'function' ? one(state) : one)) as [Record<string, string>, Record<string, string>, Record<string, string>]
  const once = (field: string, read: string, expects: string, given: object) => ({ effect: 'final', undo: null, key: [`\${input.${field}}`], ...FREE, check: { read, with: given, expect: expects, late: '3s' } })
  const one = (id: string, action: string, takes: string[], values: Record<string, unknown>, decides?: Record<string, unknown>) =>
    entry(`${name}-${id}`, { app: name, action, title: `${name}: ${id}`, takes: [...takes, ...Object.keys(values)], values, ...(decides && { decides }) })
  return [
    one('there', find, ['words'], where),
    one('make', make, ['title'], into, once('title', `${name}-there`, 'len(${output}) == 1', { words: '${input.title}' })),
    one('comments', 'read-comments', [], about),
    one('comment', 'write-comment', ['text'], about, once('text', `${name}-comments`, 'contains(join(pick(${output}, "text"), " | "), ${input.text})', {})),
    workflow(`${name}-make`, { title: '${input.order}' }),
    workflow(`${name}-comment`, { text: 'It is about ${input.order}.' }),
  ]
}

let apps: FakeApps
let line: SlowLine
let t: TestInstallation
let text = ''
let otto: TestCaller
const programs = new FallingPrograms(() => t, () => text)
const secretOf = (name: string): string => `KEY_OF_${name.toUpperCase()}`

beforeAll(async () => {
  apps = await startFakeApps({ port: 0 })
  line = slowLine(apps.url)
  const connections = NAMES.map((name) => `      ${name}: ${file({ kind: 'app', settings: { app: name, sign_in: 'key', ...SYSTEMS[name]!.settings, made_up: line.url }, secret: { env: secretOf(name) }, test: true })}\n`).join('')
  t = await createInstallation((sound) => (text = sound.replace('    roles:\n      administrator: { people: [owner@acme.test] }\n', `    features: [connections]\n    connections:\n${connections}    roles:\n      administrator: { people: [owner@acme.test] }\n`)))
  for (const name of NAMES) t.env[secretOf(name)] = SYSTEMS[name]!.key
  const program = await t.start({ fetch: undefined, env: t.env })
  await activate(program, {
    ...officeFiles(),
    'connections.yaml': file({ connections: Object.fromEntries(NAMES.map((name) => [name, { kind: 'app', app: name, title: name, access: 'itself' }])) }),
    ...Object.fromEntries(NAMES.flatMap((name) => filesOf(name, apps.state(name as never)))),
    'tests/comes-back.yaml': file({ id: 'comes-back', title: 'A card is made', workflow: 'trello-make', input: { order: 'one' }, must: true, expect: { actions: [{ action: 'trello-make', times: 1 }] } }),
  })
  const ada = await addPerson(program, 'Ada', { finance: ['administrator'] })
  const until = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10)
  for (const name of NAMES) {
    for (const id of [`${name}-make`, `${name}-comment`]) expect([id, (await call(program, ada, 'PUT', `${AREA}/identities/workflow/orders/${id}`, { sponsor: ada.id, until, connections: { [name]: name } })).status]).toEqual([id, 200])
  }
  otto = await addPerson(program, 'Otto', { finance: ['operator'] })
  await program.stop()
}, 60_000)
afterAll(async () => {
  killAll()
  await t?.drop()
  await line?.close()
  await apps?.stop()
})

const start = async (id: string, order: string): Promise<void> => {
  const key = crypto.randomUUID()
  await Bun.sleep(Math.random() * KILLS * 600)
  await programs.again(order, (url) => call({ url } as Program, otto, 'POST', `${AREA}/workflows/${id}/runs`, { input: { order } }, { 'idempotency-key': key }))
}

test(`two programs are killed ${KILLS} times while they make things in eight systems and write comments: each is there once, and each run is done`, async () => {
  const work = NAMES.flatMap((name) => [{ name, id: `${name}-make`, orders: names(`made ${name} `, EACH) }, { name, id: `${name}-comment`, orders: names(`said ${name} `, EACH) }])
  const falls = await programs.while(work.flatMap(({ id, orders }) => orders.map((order) => start(id, order))), KILLS, line.isBusy)
  const isGoing = async (): Promise<boolean> => (await t.owner`select 1 from runs where state in ('queued', 'running', 'waiting') limit 1`).length > 0
  for (const last = Date.now() + 300_000; (await isGoing()) && Date.now() < last; ) await Bun.sleep(300)
  const wrong = (await t.owner`select workflow, state, error ->> 'message' as why from runs where state <> 'done'`) as Array<{ workflow: string; state: string; why: string | null }>
  expect(wrong.map(({ workflow: id, state, why }) => `${id} ${state}: ${why}`)).toEqual([])
  for (const { id, orders } of work) expect([id, await runsOf(t, id, orders[0]!.slice(0, 5))]).toEqual([id, allDone(orders)])
  expect((await t.owner`select 1 from action_attempts where state = 'unknown'`).length).toBe(0)
  const there = (name: string, isMade: boolean, order: string): number => {
    const all = apps.state(name as never)[SYSTEMS[name]!.list] as Array<{ title?: string; name?: string; comments: Array<{ text?: string; body?: string; html?: string }> }>
    if (isMade) return all.filter(({ title, name: called }) => (title ?? called) === order).length
    return all.flatMap(({ comments }) => comments).filter(({ text: is, body, html }) => (is ?? body ?? html)!.includes(`It is about ${order}.`)).length
  }
  expect(work.flatMap(({ name, id, orders }) => orders.map((order) => [order, there(name, id.endsWith('-make'), order)]))).toEqual(work.flatMap(({ orders }) => orders.map((order) => [order, 1])))
  // else nothing was tried
  console.log(`${falls} falls, ${work.length * EACH} runs, ${line.cut.before} calls cut on their way, ${line.cut.after} answers cut on their way back`)
  expect(falls).toBeGreaterThanOrEqual(KILLS)
  expect(line.cut.before + line.cut.after).toBeGreaterThan(KILLS / 10)
})

test('no key is in the log of a program or in a table afterwards', async () => {
  const log = JSON.stringify([...programs.running].flatMap(({ lines }) => lines))
  const tables = (await t.owner`select table_schema as s, table_name as n from information_schema.tables where table_schema not in ('pg_catalog', 'information_schema') and table_type = 'BASE TABLE'`) as Array<{ s: string; n: string }>
  for (const { key } of Object.values(SYSTEMS)) {
    expect(log).not.toContain(key)
    for (const { s, n } of tables) expect([n, (await t.owner.unsafe(`select count(*)::int as n from "${s}"."${n}" x where x::text like $1`, [`%${key}%`]))[0].n]).toEqual([n, 0])
  }
  for (const program of [...programs.running]) await programs.end(program, 'SIGTERM')
})
