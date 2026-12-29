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
import { allDone, names } from './falling-programs.ts'
import { entry, FREE, officeFiles } from './google-office.ts'
import { ProgramsWithSystems, type SlowLine, slowLine } from './programs-with-systems.ts'

setDefaultTimeout(600_000)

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
  id, title: `Do ${id}`, time_zone: 'Europe/Berlin', case: { key: '${input.title}' }, triggers: [{ id: 'by-hand', kind: 'manual' }], input: { type: 'object', properties: { title: { type: 'string', maxLength: 100 } }, required: ['title'] },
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
    workflow(`${name}-make`, { title: '${input.title}' }),
    workflow(`${name}-comment`, { text: 'It is about ${input.title}.' }),
  ]
}

let apps: FakeApps
let line: SlowLine
let programs: ProgramsWithSystems

beforeAll(async () => {
  apps = await startFakeApps({ port: 0 })
  line = slowLine(apps.url)
  const systems = Object.fromEntries(NAMES.map((name) => [name, { settings: { sign_in: 'key', ...SYSTEMS[name]!.settings }, key: SYSTEMS[name]!.key, workflows: [`${name}-make`, `${name}-comment`] }]))
  programs = await ProgramsWithSystems.open(line, systems, {
    ...officeFiles(),
    'connections.yaml': file({ connections: Object.fromEntries(NAMES.map((name) => [name, { kind: 'app', app: name, title: name, access: 'itself' }])) }),
    ...Object.fromEntries(NAMES.flatMap((name) => filesOf(name, apps.state(name as never)))),
    'tests/comes-back.yaml': file({ id: 'comes-back', title: 'A card is made', workflow: 'trello-make', input: { title: 'one' }, must: true, expect: { actions: [{ action: 'trello-make', times: 1 }] } }),
  })
}, 60_000)
afterAll(async () => {
  await programs?.drop()
  await line?.close()
  await apps?.stop()
})

/** What is to be done: so many new things in each system, and as many comments. */
const workOf = (word: string, each: number) =>
  NAMES.flatMap((name) => ['make', 'comment'].flatMap((what) => names(`${word} ${what} ${name} `, each).map((title) => ({ name, what, title }))))
type Work = ReturnType<typeof workOf>
const order = ({ name, what, title }: Work[number]) => programs.order(`${name}-${what}`, { title })
/** How often it is in its system. */
const there = ({ name, what, title }: Work[number]): number => {
  const all = apps.state(name as never)[SYSTEMS[name]!.list] as Array<{ title?: string; name?: string; comments: Array<{ text?: string; body?: string; html?: string }> }>
  if (what === 'make') return all.filter(({ title: is, name: called }) => (is ?? called) === title).length
  return all.flatMap(({ comments }) => comments).filter(({ text, body, html }) => (text ?? body ?? html)!.includes(`It is about ${title}.`)).length
}
async function expectDone(work: Work): Promise<void> {
  const titles = work.map(({ title }) => title)
  const states = await programs.whenOver(titles)
  expect(titles.map((title) => [title, states[title]])).toEqual(allDone(titles))
  expect(work.map((one) => [one.title, there(one)])).toEqual(titles.map((title) => [title, 1]))
  expect(await programs.unknown()).toEqual([])
}

test(`two programs are killed ${KILLS} times while they make things in eight systems and write comments: each is there once, and each run is done`, async () => {
  const work = workOf('killed', EACH)
  const falls = await programs.fallWhile(KILLS, () => Promise.all(work.map(async (one) => { await Bun.sleep(Math.random() * KILLS * 600); await order(one) })))
  await expectDone(work)
  // else nothing was tried
  console.log(`${falls} falls, ${work.length} runs, ${line.cut.before} calls cut on their way, ${line.cut.after} answers cut on their way back`)
  expect(falls).toBeGreaterThanOrEqual(KILLS)
  expect(line.cut.before + line.cut.after).toBeGreaterThan(KILLS / 10)
})

test('the database is away for 30 seconds in the middle: afterwards each is there once', async () => {
  const work = workOf('away', 1)
  const program = await programs.withoutDatabase(30_000, () => work.map(order))
  await expectDone(work)
  expect(program.child.exitCode).toBeNull()
})

test('no key is in the log of a program or in a table afterwards', async () => {
  expect(await programs.keysSeen()).toEqual([])
  await programs.stopAll()
})
