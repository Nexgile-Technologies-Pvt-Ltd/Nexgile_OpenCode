/**
 * Jira in depth (ACT-4) with the real program as processes of its own, for the cloud and for a server of the company: two of them plan sprints and end them, link issues, log work, release versions and make
 * many issues in one step, and are killed and stopped again and again, also in the moment in which Jira has done its work and the answer is still on its way. Jira knows no key of ours, so what a program wrote
 * down before it fell has to be enough. Afterwards everything is there once, and each run is done.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { DEV_JIRA, type FakeApps, jiraToken, startFakeApps } from '../../../../infra/dev/fake-apps.ts'
import { allDone, names } from './falling-programs.ts'
import { entry, FREE, filesOfOffice } from './google-office.ts'
import { ProgramsWithSystems, type SlowLine, slowLine } from './programs-with-systems.ts'

setDefaultTimeout(600_000)

/** For each of the two. */
const KILLS = Number(process.env.KILLS ?? 26)
/** So many cases for each of the nine actions. */
const EACH = Number(process.env.EACH ?? 3)
const MANY = 8

const file = (value: unknown): string => JSON.stringify(value)
const text = { type: 'string', maxLength: 200 }
const BOARD = 'Payments board'
/** Final, and done once for each case. The read says whether it was done. */
const once = (read: string, given: Record<string, unknown>, expects: string) =>
  ({ effect: 'final', undo: null, key: ['${run.caseId}'], ...FREE, check: { read, with: given, expect: expects, late: '3s' } })

/** What is done in Jira: with which action, what the case brings beside its title, and how the package looks whether it is there. */
const WORK = {
  'make-sprint': { takes: { name: '${input.title}' }, values: { board: BOARD }, check: once('sprints', {}, 'len(where(${output}, "name", "==", ${input.name})) == 1') },
  'move-to-sprint': { takes: { sprint: '${input.sprint}', issues: ['${input.issue}'] }, values: {}, check: once('in-sprint', { sprint: '${input.sprint}' }, 'len(${output}) == 1') },
  'start-sprint': { takes: { sprint: '${input.sprint}' }, values: { startsAt: '2030-04-08T07:00:00Z', endsAt: '2030-04-19T15:00:00Z' }, check: once('sprints', {}, 'len(where(where(${output}, "sprint", "==", ${input.sprint}), "state", "==", "running")) == 1') },
  'close-sprint': { takes: { sprint: '${input.sprint}' }, values: { openTo: 'backlog' }, check: once('sprints', {}, 'len(where(where(${output}, "sprint", "==", ${input.sprint}), "state", "==", "closed")) == 1') },
  'link-issues': { takes: { issue: '${input.issue}', other: '${input.other}' }, values: { relation: 'blocks' }, check: once('links', { issue: '${input.issue}' }, 'len(where(${output.links}, "issue", "==", ${input.other})) == 1') },
  'write-work-log': { takes: { issue: '${input.issue}', text: '${input.title}' }, values: { time: '1h 30m' }, check: once('work-logs', { issue: '${input.issue}' }, 'len(where(${output}, "text", "==", ${input.text})) == 1') },
  'make-version': { takes: { name: '${input.title}' }, values: { project: 'PAY' }, check: once('versions', {}, 'len(where(${output}, "name", "==", ${input.name})) == 1') },
  'release-version': { takes: { version: '${input.version}' }, values: { project: 'PAY' }, check: once('versions', {}, 'len(where(where(${output}, "version", "==", ${input.version}), "state", "==", "released")) == 1') },
  'make-issues': {
    takes: { issues: Array.from({ length: MANY }, (_, n) => ({ kind: 'Task', title: `\${input.title} no ${n}` })) }, values: { project: 'PAY' },
    check: once('issues', {}, 'len(merge(${input.issues}, ${output}, "title", "both")) == len(${input.issues})'),
  },
} as const
type Action = keyof typeof WORK
const ACTIONS = Object.keys(WORK) as Action[]
const FIELDS = ['title', 'sprint', 'issue', 'other', 'version']

const workflow = (id: Action): [string, string] => [`workflows/${id}.yaml`, file({
  id, title: `Do ${id}`, time_zone: 'Europe/Berlin', case: { key: '${input.title}' }, triggers: [{ id: 'by-hand', kind: 'manual' }],
  input: { type: 'object', properties: Object.fromEntries(FIELDS.map((name) => [name, text])), required: FIELDS },
  steps: [{ id: 'work', title: 'Do it', kind: 'action', action: id, with: WORK[id].takes, retry: { attempts: 5, wait: '1s' }, on_failure: 'stop' }], deadline: '1d',
})]

function filesOf(app: string): Array<[string, string]> {
  const one = (id: string, action: string, takes: string[], values: Record<string, unknown> = {}, decides?: Record<string, unknown>) =>
    entry(id, { app, connection: 'jira', action, title: id, takes: [...takes, ...Object.keys(values)], values, limit: 200, ...(decides && { decides }) })
  return [
    one('sprints', 'list-sprints', [], { board: BOARD }), one('in-sprint', 'find-issues-on-board', ['sprint'], { board: BOARD, where: 'sprint' }), one('links', 'read-links', ['issue']),
    one('work-logs', 'read-work-logs', ['issue']), one('versions', 'list-versions', [], { project: 'PAY' }), one('issues', 'find-issues', [], { project: ['PAY'] }),
    ...ACTIONS.flatMap((id) => [one(id, id, Object.keys(WORK[id].takes), WORK[id].values, WORK[id].check), workflow(id)]),
  ]
}

const KINDS = [
  { app: 'jira', service: 'jira', fields: { cloud: DEV_JIRA.cloud, site: DEV_JIRA.site }, isCloud: true },
  { app: 'jira-data-center', service: 'jira_data_center', fields: { host: DEV_JIRA.host }, isCloud: false },
] as const

describe.each([...KINDS])('$app', ({ app, service, fields, isCloud }) => {
  let apps: FakeApps
  let line: SlowLine
  let programs: ProgramsWithSystems
  const state = (): any => apps.state(service)

  beforeAll(async () => {
    apps = await startFakeApps({ port: 0 })
    line = slowLine(apps.url, (method, path) => method !== 'GET' && !/\/(?:search|bulkfetch)/.test(path))
    const settings = { app, sign_in: 'key', fields, asks_nobody: ['start-sprint', 'close-sprint', 'release-version'] }
    programs = await ProgramsWithSystems.open(line, { jira: { settings, key: jiraToken('olivia', isCloud), workflows: ACTIONS } }, {
      ...filesOfOffice({ jira: { kind: 'app', app, title: 'Jira', access: 'itself' } }), ...Object.fromEntries(filesOf(app)),
      'tests/comes-back.yaml': file({ id: 'comes-back', title: 'Work is logged', workflow: 'write-work-log', input: { title: 'one', sprint: '1', issue: 'PAY-1', other: 'PAY-2', version: '1' }, must: true, expect: { actions: [{ action: 'write-work-log', times: 1 }] } }),
    })
  }, 60_000)
  afterAll(async () => {
    await programs?.drop()
    await line?.close()
    await apps?.stop()
  })

  interface Work { action: Action; title: string; sprint: string; issue: string; other: string; version: string }
  const does = async (command: string, input: object): Promise<any> => apps.do(service, command as never, input as never)
  /** So many cases for each action, with what each needs there before: a sprint with an issue, one that runs, and a version. */
  async function workOf(word: string, each: number): Promise<Work[]> {
    const all: Work[] = []
    for (const action of ACTIONS) for (const title of names(`${word} ${action} `, each)) {
      const [issue, other] = [(await does('issue', { project: 'PAY', title: `First of ${title}` })).issue, (await does('issue', { project: 'PAY', title: `Second of ${title}` })).issue]
      const { sprint } = await does('sprint', { board: BOARD, name: `Of ${title}` })
      if (action === 'start-sprint' || action === 'close-sprint') await does('sprint', { sprint: `Of ${title}`, issues: [issue], ...(action === 'close-sprint' && { state: 'active' }) })
      const { version } = await does('version', { project: 'PAY', name: `Of ${title}` })
      all.push({ action, title, sprint: String(sprint), issue, other, version: String(version) })
    }
    // the search of the cloud is behind
    await apps.forward(120_000)
    return all
  }
  const order = ({ action, ...input }: Work) => programs.order(action, input)
  /** How often it is there, and how it is. */
  function there({ action, title, sprint, issue, other, version }: Work): unknown {
    const { sprints, issues, versions, work, links } = state()
    const one = sprints.find(({ id }: any) => String(id) === sprint)
    switch (action) {
      case 'make-sprint': return sprints.filter(({ name }: any) => name === title).length
      case 'move-to-sprint': return one.issues.join() === issue ? 1 : one.issues
      case 'start-sprint': return one.state === 'active' ? 1 : one.state
      case 'close-sprint': return one.state === 'closed' ? 1 : one.state
      case 'link-issues': return links.filter(({ from, to }: any) => from === issue && to === other).length
      case 'write-work-log': return work.filter((log: any) => log.issue === issue).length
      case 'make-version': return versions.filter(({ name }: any) => name === title).length
      case 'release-version': return versions.filter(({ id, isReleased }: any) => String(id) === version && isReleased).length
      case 'make-issues': return issues.filter((made: any) => made.title.startsWith(`${title} no `)).length / MANY
    }
  }
  async function expectDone(work: Work[]): Promise<void> {
    const titles = work.map(({ title }) => title)
    const states = await programs.whenOver(titles)
    expect(titles.map((title) => [title, states[title]])).toEqual(allDone(titles))
    expect(work.map((one) => [one.title, there(one)])).toEqual(titles.map((title) => [title, 1]))
    expect(await programs.unknown()).toEqual([])
  }

  test(`two programs are killed ${KILLS} times while they plan and end sprints, link, log work, release and make ${MANY} issues at once: everything is there once, and each run is done`, async () => {
    const work = await workOf('killed', EACH)
    const falls = await programs.fallWhile(KILLS, () => Promise.all(work.map(async (one) => { await Bun.sleep(Math.random() * KILLS * 600); await order(one) })))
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
