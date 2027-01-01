/**
 * Confluence in depth (ACT-5) with the real program as processes of its own, for the cloud and for a server of the company: two of them make spaces, posts and copies, change pages, move them, close them and
 * answer notes, and are killed and stopped again and again, also in the moment in which Confluence has done its work and the answer is still on its way. Confluence knows no key of ours, so what a program wrote
 * down before it fell has to be enough. Afterwards everything is there once, and each run is done.
 */
import { APPS } from '@nexgile/agent-connectors/all'
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { confluenceToken, DEV_CONFLUENCE, type FakeApps, startFakeApps } from '../../../../infra/dev/fake-apps.ts'
import { allDone, names } from './falling-programs.ts'
import { entry, FREE, filesOfOffice } from './google-office.ts'
import { ProgramsWithSystems, type SlowLine, slowLine } from './programs-with-systems.ts'

setDefaultTimeout(600_000)

/** For each of the two. 26 make 52 in all, with `KILLS=26 EACH=3`. */
const KILLS = Number(process.env.KILLS ?? 4)
/** So many cases for each action. */
const EACH = Number(process.env.EACH ?? 1)

const file = (value: unknown): string => JSON.stringify(value)
const text = { type: 'string', maxLength: 200 }
/** Final, and done once for each case. The read says whether it was done. */
const once = (read: string, given: Record<string, unknown>, expects: string, late = '3s') =>
  ({ effect: 'final', undo: null, key: ['${run.caseId}'], ...FREE, check: { read, with: given, expect: expects, late } })
const itsPage = { page: '${input.page}' }
const called = (read: string, late?: string) => once(read, {}, 'len(where(${output}, "title", "==", ${input.title})) == 1', late)
const TEMPLATE = [{ name: 'Customer', value: 'Contoso & Sons' }, { name: 'Goal', value: 'Sell more' }, { name: 'State', value: 'Planned' }]

/** What is done in Confluence: with which action, what the case brings, and how the package looks whether it is there. */
const WORK = {
  'make-space': { takes: { space: '${input.key}', name: '${input.title}' }, values: {}, check: once('spaces', {}, 'len(where(${output}, "space", "==", ${input.space})) == 1') },
  // the search of the cloud knows it a minute later
  'make-post': { takes: { title: '${input.title}' }, values: { space: 'SALES', text: 'It opens in **May**.' }, check: called('posts', '3m') },
  'change-page': { takes: { ...itsPage, addText: '${input.title}' }, values: {}, check: once('page', itsPage, '${output.version} == "3"') },
  'go-back-to-version': { takes: itsPage, values: { version: '1' }, check: once('page', itsPage, '${output.version} == "3"') },
  'move-page': { takes: { ...itsPage, target: '${input.target}' }, values: {}, check: once('page', itsPage, '${output.parent} == ${input.target}') },
  'restrict-page': { takes: itsPage, values: { mayOpen: ['group:Finance'] }, check: once('doors', itsPage, '${output.everybody} == "nothing"') },
  'answer-note': { takes: { ...itsPage, note: '${input.note}', text: '${input.title}' }, values: {}, check: once('notes', itsPage, 'len(where(${output}, "text", "==", ${input.text})) == 1') },
  'write-property': { takes: { ...itsPage, value: '${input.title}' }, values: { key: 'state' }, check: once('properties', itsPage, 'len(where(${output}, "value", "==", ${input.value})) == 1') },
  'copy-page': { takes: { ...itsPage, title: '${input.title}' }, values: {}, check: called('pages') },
  'make-page-from-template': { takes: { template: '${input.template}', title: '${input.title}' }, values: { space: 'OPS', fields: TEMPLATE }, check: called('pages') },
} as const
type Action = keyof typeof WORK
const FIELDS = ['title', 'key', 'page', 'target', 'note', 'template']

const workflow = (id: Action): [string, string] => [`workflows/${id}.yaml`, file({
  id, title: `Do ${id}`, time_zone: 'Europe/Berlin', case: { key: '${input.title}' }, triggers: [{ id: 'by-hand', kind: 'manual' }],
  input: { type: 'object', properties: Object.fromEntries(FIELDS.map((name) => [name, text])), required: FIELDS },
  steps: [{ id: 'work', title: 'Do it', kind: 'action', action: id, with: WORK[id].takes, retry: { attempts: 5, wait: '1s' }, on_failure: 'stop' }], deadline: '1d',
})]

function filesOf(app: string, actions: readonly Action[]): Array<[string, string]> {
  const one = (id: string, action: string, takes: string[], values: Record<string, unknown> = {}, decides?: Record<string, unknown>) =>
    entry(id, { app, connection: 'wiki', action, title: id, takes: [...takes, ...Object.keys(values)], values, limit: 500, ...(decides && { decides }) })
  return [
    one('spaces', 'find-spaces', []), one('posts', 'find-posts', [], { space: ['SALES'] }), one('page', 'read-page', ['page']), one('doors', 'read-who-may-open', ['page']), one('notes', 'read-notes-in-text', ['page']),
    one('properties', 'read-properties', ['page']), one('pages', 'list-pages-of-space', [], { space: 'OPS' }),
    ...actions.flatMap((id) => [one(id, id, Object.keys(WORK[id].takes), WORK[id].values, WORK[id].check), workflow(id)]),
  ]
}

const KINDS = [
  { app: 'confluence', service: 'confluence', fields: { cloud: DEV_CONFLUENCE.cloud, site: DEV_CONFLUENCE.site }, isCloud: true },
  { app: 'confluence-data-center', service: 'confluence_data_center', fields: { host: DEV_CONFLUENCE.host }, isCloud: false },
] as const

describe.each([...KINDS])('$app', ({ app, service, fields, isCloud }) => {
  /** A data center has no copies and no templates for a program. */
  const actions = (Object.keys(WORK) as Action[]).filter((id) => Object.hasOwn(APPS[app]!.actions, id))
  let apps: FakeApps
  let line: SlowLine
  let programs: ProgramsWithSystems
  const state = (): any => apps.state(service)

  beforeAll(async () => {
    apps = await startFakeApps({ port: 0 })
    // people are asked for with POST, and that changes nothing
    line = slowLine(apps.url, (method, path) => method !== 'GET' && !path.endsWith('/users-bulk'))
    const settings = { app, sign_in: 'key', fields, asks_nobody: actions.filter((id) => APPS[app]!.actions[id]!.asks_first) }
    programs = await ProgramsWithSystems.open(line, { wiki: { settings, key: confluenceToken('mia', isCloud), workflows: actions } }, {
      ...filesOfOffice({ wiki: { kind: 'app', app, title: 'Confluence', access: 'itself' } }), ...Object.fromEntries(filesOf(app, actions)),
      'tests/comes-back.yaml': file({
        id: 'comes-back', title: 'A property is written', workflow: 'write-property', input: { title: 'one', key: 'ONE', page: '1', target: '2', note: '3', template: '4' }, must: true, expect: { actions: [{ action: 'write-property', times: 1 }] },
      }),
    })
  }, 60_000)
  afterAll(async () => {
    await programs?.drop()
    await line?.close()
    await apps?.stop()
  })

  interface Work { action: Action; title: string; key: string; page: string; target: string; note: string; template: string }
  const does = async (command: string, input: object): Promise<any> => apps.do(service, command as never, input as never)
  let count = 0
  /** So many cases for each action, with what each needs there before: a page of its own with two versions and a note in its text, and another one to go below. */
  async function workOf(word: string, each: number): Promise<Work[]> {
    const all: Work[] = []
    for (const action of actions) for (const title of names(`${word} ${action} `, each)) {
      const [page, target] = [`First of ${title}`, `Second of ${title}`]
      for (const one of [page, target]) await does('page', { space: 'OPS', title: one, text: `The first text of ${one}.` })
      await does('change', { page, text: `The text of ${page}.`, person: 'eddie' })
      const { comment } = await does('comment', { page, text: 'Is this right?', words: 'text', person: 'eddie' })
      const of = (name: string): string => state().pages.find((one: any) => one.title === name).id
      all.push({ action, title, key: `K${word.toUpperCase()}${++count}`, page: of(page), target: of(target), note: comment, template: isCloud ? templates[0]!.template : 'none' })
    }
    return all
  }
  let templates: Array<{ template: string }> = []
  beforeAll(async () => {
    if (isCloud) templates = [await does('template', { name: 'For the killed', space: 'OPS', text: ['Customer', 'Goal', 'State'].map((name) => `<p>${name}: <at:var at:name="${name}" /></p>`).join('') })]
  })
  const order = ({ action, ...input }: Work) => programs.order(action, input)
  /** How often it is there, and how it is. */
  function there({ action, title, key, page, target, note }: Work): unknown {
    const { pages, posts, spaces } = state()
    const one = pages.find(({ id }: any) => id === page)
    switch (action) {
      case 'make-space': return spaces.filter((space: any) => space.key === key).length
      case 'make-post': return posts.filter((post: any) => post.title === title).length
      // so many versions, and the line stands there once
      case 'change-page': return one.version === 3 && one.text.split('\n').filter((line: string) => line === title).length === 1 ? 1 : one
      case 'go-back-to-version': return one.version === 3 && one.text.includes('The first text') ? 1 : one
      case 'move-page': return one.parent === target ? 1 : one.parent
      case 'restrict-page': return one.may_open?.some((name: string) => name.includes('Finance')) ? 1 : one.may_open
      case 'answer-note': return one.comments.filter((comment: any) => comment.answers === note && comment.text === title).length
      case 'write-property': return Object.values(one.properties).filter((value) => value === title).length
      case 'copy-page': case 'make-page-from-template': return pages.filter((made: any) => made.title === title).length
    }
  }
  async function expectDone(work: Work[]): Promise<void> {
    const titles = work.map(({ title }) => title)
    // a post whose answer was cut is looked for until the search of the cloud must know it: three minutes
    const states = await programs.whenOver(titles, 260_000)
    expect(titles.map((title) => [title, states[title]])).toEqual(allDone(titles))
    expect(work.map((one) => [one.title, there(one)])).toEqual(titles.map((title) => [title, 1]))
    expect(await programs.unknown()).toEqual([])
  }

  test(`two programs are killed ${KILLS} times while they make spaces, posts and copies, change, move and close pages and answer notes: everything is there once, and each run is done`, async () => {
    const work: Work[] = []
    let falls = 0
    // of a few kills none may meet a call that is on its way: then once more, with other cases
    for (let round = 1; round <= 6 && (round === 1 || line.cut.before + line.cut.after === 0); round++) {
      if (round > 1) await programs.stopAll()
      const cases = await workOf(`killed${round}`, EACH)
      work.push(...cases)
      falls += await programs.fallWhile(KILLS, () => Promise.all(cases.map(async (one) => { await Bun.sleep(Math.random() * KILLS * 600); await order(one) })), { patienceMs: 6_000 })
    }
    await expectDone(work)
    // else nothing was tried
    console.log(`${app}: ${falls} falls, ${work.length} runs, ${line.cut.before} calls cut on their way, ${line.cut.after} answers cut on their way back`)
    expect(falls).toBeGreaterThanOrEqual(KILLS)
    expect(line.cut.before + line.cut.after).toBeGreaterThan(0)
  })

  test('the database is away for 30 seconds in the middle: afterwards everything is there once', async () => {
    const work = await workOf('away', 1)
    const program = await programs.withoutDatabase(30_000, () => work.map(order))
    await expectDone(work)
    expect(program.child.exitCode).toBeNull()
    expect(await programs.keysSeen()).toEqual([])
    await programs.stopAll()
  })
})
