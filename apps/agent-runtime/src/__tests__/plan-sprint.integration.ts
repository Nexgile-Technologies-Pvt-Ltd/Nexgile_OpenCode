/**
 * The ready project "Plan a sprint" (ACT-4) through a whole program, with the made-up Jira of the cloud and the one of a data center: a sprint with 40 issues out of the backlog, by the rules of the package and
 * for the points of the team, that starts only after a yes, and its end with a page. An agent that names what it may not name brings nothing in, and what a run has planned is taken back.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { filesOfReady } from '@nexgile/agent-spec/app-store'
import { DEV_JIRA, type FakeApps, JIRA_FIELDS, jiraToken } from '../../../../infra/dev/fake-apps.ts'
import { type ScriptedModelServer, startScriptedModel } from '../package-tests/__tests__/scripted-model.ts'
import { AccountsWorld } from './accounts-world.ts'
import type { TestBrowser } from './browser.ts'
import { installedRelease } from './installed-release.ts'
import { until } from './test-runs.ts'
import { linesOfWord } from './written-word.ts'

const AREA = '/api/v1/areas/finance'
/** The people of the package are those of this installation. */
const ROLES = [['role:product-team', 'role:operator'], ['role:product-owner', 'role:administrator'], ['role:team-lead', 'role:approver']] as const
const asRole = (role: string): string => `Role::"${role.slice('role:'.length)}"`
/** Both kinds of Jira. The package is the same but for the app in `connections.yaml`, as its page in the app store says. */
interface Kind { app: 'jira' | 'jira-data-center'; service: 'jira' | 'jira_data_center'; fields: Record<string, string>; key: string }
const JIRAS: Kind[] = [
  { app: 'jira', service: 'jira', fields: { cloud: DEV_JIRA.cloud, site: DEV_JIRA.site }, key: jiraToken('olivia', true) },
  { app: 'jira-data-center', service: 'jira_data_center', fields: { host: DEV_JIRA.host }, key: jiraToken('olivia', false) },
]
const lineOf = ({ app, fields }: Kind, { url }: Pick<FakeApps, 'url'>): string => `      jira: ${JSON.stringify({ kind: 'app', settings: { app, sign_in: 'key', fields, made_up: url }, secret: { env: 'JIRA_KEY' }, test: true })}\n`
const BEGINS = '2030-04-08'
interface Planned { goal: string; room: string; ends: string; issues: Array<{ issue: string; title: string; points: string }> }
interface Plan { chosen: Array<{ issue: string; why: string }>; about: string }

describe.each(JIRAS)('$app', (jira) => {
  let world: AccountsWorld
  let model: ScriptedModelServer
  let [olivia, otto] = [] as unknown as [TestBrowser, TestBrowser]
  let plans: (asked: Planned) => Plan
  let writes: (() => { text: string }) | null
  const given: Planned[] = []
  const written: Array<{ done: string[]; open: string[] }> = []

  beforeAll(async () => {
    model = startScriptedModel()
    model.script = ({ input }) => {
      if (!('done' in input)) return given.push(input as unknown as Planned), { says: plans(input as unknown as Planned) as never }
      written.push(input as never)
      return { says: (writes?.() ?? 'no sentence that anybody can use') as never }
    }
    world = await AccountsWorld.open((_, apps) => lineOf(jira, apps), { JIRA_KEY: jira.key }, `
models:
  exchangeRates: { EUR: "1.10" }
  connections: { own: { kind: openai-compatible, address: "${model.url}", key: none } }
  areas: { finance: { main: { connection: own, model: made-up, prices: { input: "3.00", output: "15.00" } } } }
`, 'features: [connections, files, runs, flows]')
    olivia = (await world.openAs('olivia', '/sign-in')).browser
    otto = (await world.openAs('otto', '/sign-in')).browser
    const [decoder, encoder] = [new TextDecoder(), new TextEncoder()]
    const files = new Map([...(await filesOfReady('plan-sprint'))].map(([path, bytes]) => {
      const text = ROLES.reduce((now, [from, into]) => now.replaceAll(from, into).replaceAll(asRole(from), asRole(into)), decoder.decode(bytes))
      return [path, encoder.encode(path === 'connections.yaml' ? text.replace('app: jira\n', `app: ${jira.app}\n`) : text)]
    }))
    const release = await installedRelease(world.program, { files })
    expect((await world.ask(otto, 'POST', `${AREA}/releases/${release}/activate`, { reason: 'For a test' })).body.error).toBeUndefined()
    const { id: sponsor } = (await world.ask(olivia, 'GET', '/api/v1/me')).body
    const day = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10)
    for (const [kind, id, connections] of [['workflow', 'plan-sprint', { jira: 'jira' }], ['workflow', 'end-sprint', { jira: 'jira' }], ['agent', 'sprint-planner', {}], ['agent', 'sprint-writer', {}]] as const)
      expect([id, (await world.ask(olivia, 'PUT', `${AREA}/identities/${kind}/plan-sprint/${id}`, { sponsor, until: day, connections })).status]).toEqual([id, 200])
  }, 90_000)
  afterAll(async () => {
    await world?.drop()
    await model?.stop()
  }, 60_000)
  beforeEach(() => {
    plans = ({ issues }) => ({ chosen: issues.map(({ issue }) => ({ issue, why: 'The goal needs it.' })), about: 'This sprint brings the payment with an invoice.' })
    writes = () => ({ text: 'Shops can pay now. The rest goes on in the next sprint.' })
  })

  const state = (): any => world.apps.state(jira.service)
  const does = (command: string, input: object): Promise<any> => world.apps.do(jira.service, command, input as never) as Promise<any>
  const sprint = (called: string): any => state().sprints.find((one: any) => one.name === called)
  async function begin(workflow: string, input: object): Promise<string> {
    const { status, body } = await world.ask(otto, 'POST', `${AREA}/workflows/${workflow}/runs`, { input })
    expect([status, body.error]).toEqual([201, undefined])
    return body.runId
  }
  const plan = (more: object = {}) => begin('plan-sprint', { board: 'Everything', name: 'Sprint 1', goal: 'Our shops can pay with an invoice', points: 40, begins: BEGINS, weeks: 2, ...more })
  const run = async (id: string) => (await world.ask(otto, 'GET', `${AREA}/runs/${id}`)).body
  const events = async (id: string): Promise<any[]> => (await world.ask(otto, 'GET', `${AREA}/runs/${id}/events?limit=500`)).body.events.map(({ event }: any) => event)
  /** What this run asks for. */
  async function asked(id: string): Promise<any> {
    let found: any
    await until('a person is asked', async () => {
      const { state: now, error } = await run(id)
      if (['done', 'failed'].includes(now)) throw new Error(`nobody was asked: ${JSON.stringify({ now, error, last: (await events(id)).slice(-2) })}`)
      found = (await world.ask(olivia, 'GET', `${AREA}/inbox?limit=100`)).body.entries.find((one: any) => one.run === id)
      return found !== undefined
    }, 60_000)
    return (await world.ask(olivia, 'GET', `${AREA}/approvals/${found.id}`)).body
  }
  const decide = async (id: string, answer: 'yes' | 'no'): Promise<void> =>
    void expect((await world.ask(olivia, 'POST', `${AREA}/approvals/${id}/decide`, { answer, reason: answer === 'no' ? 'Not these' : null })).body.outcome).toBe('taken')
  /** What the run gives, with the name of its end and what that says. */
  async function ends(id: string): Promise<{ output: any; result: string; says: string }> {
    let now: any
    await until('it is over', async () => ['done', 'failed'].includes((now = await run(id)).state), 60_000)
    expect([now.state, now.error]).toEqual(['done', null])
    const all = await events(id)
    const { result, message } = all.findLast(({ type, output }) => type === 'step.finished' && typeof output?.result === 'string' && typeof output.message === 'string').output
    return { output: all.at(-1).output, result, says: message }
  }
  async function pageOf(output: any): Promise<string[]> {
    const answer = await otto.send(`${world.address}${AREA}/files/${output.page}/content`, {})
    expect(answer.status).toBe(200)
    return linesOfWord(new Uint8Array(await answer.arrayBuffer()))
  }
  async function takeBack(id: string, action: string): Promise<any> {
    const [found] = (await world.t.owner`select id from action_attempts where run_id = ${id} and action = ${action} and state = 'done' order by id desc limit 1`) as unknown as Array<{ id: string }>
    return (await world.ask(otto, 'POST', `${AREA}/actions/${found!.id}/undo`)).body
  }
  /** So many stories of these points, which are in the lists of Jira. */
  async function stories(word: string, points: ReadonlyArray<number | null>): Promise<string[]> {
    const keys: string[] = []
    for (const [index, size] of points.entries()) {
      const { issue } = await does('issue', { project: 'PAY', title: `${word} ${index + 1}`, kind: 'Story', person: 'eddie' })
      if (size !== null) await does('change', { issue, fields: { [JIRA_FIELDS.points]: size } })
      keys.push(issue)
    }
    await world.apps.forward(120_000)
    return keys
  }
  const only = (word: string) => ({ issues }: Planned): Plan => ({ chosen: issues.filter(({ title }) => title.startsWith(`${word} `)).map(({ issue }) => ({ issue, why: 'The goal needs it.' })), about: 'This sprint brings the payment with an invoice.' })

  test('forty issues for forty points stand in the sprint after twelve requests, the rules say what stays out, and it starts only after a yes', async () => {
    await stories('Work', [...Array<number>(41).fill(1), 13, null])
    plans = (asked) => ({ ...only('Work')(asked), chosen: only('Work')(asked).chosen.slice(0, 40) })
    const from = world.apps.log.length
    const requests = () => world.apps.log.slice(from).filter(({ way }: any) => way === 'call').map(({ what }: any) => String(what))
    const id = await plan()
    const waiting = await asked(id)
    // before the yes it is planned with everything in it, and nothing runs
    expect([sprint('Sprint 1').state, sprint('Sprint 1').issues.length]).toEqual(['future', 40])
    expect(JSON.stringify(waiting.shows)).toContain('Work 40')
    expect(JSON.stringify(waiting.shows)).toContain('Everything')
    expect(given.at(-1)).toMatchObject({ room: '40', ends: '2030-04-19' })
    expect(given.at(-1)!.issues.map(({ title }) => title)).not.toContain('Work 42')
    await decide(waiting.id, 'yes')
    const { output, result, says } = await ends(id)
    expect([result, says]).toEqual(['started', 'The sprint Sprint 1 runs, with 40 points.'])
    expect(sprint('Sprint 1')).toMatchObject({ state: 'active' })
    const filled = requests().findIndex((what) => /^POST .*\/sprint\/\d+\/issue$/.test(what)) + 1
    expect(filled).toBeGreaterThan(0)
    // an own server is asked once a day which of its fields holds the epic
    expect(filled - (jira.app === 'jira' ? 0 : 1)).toBeLessThanOrEqual(12)
    expect(requests().length).toBeLessThanOrEqual(27)
    const lines = await pageOf(output)
    expect(lines).toContain('The product owner has started it.')
    expect(lines).toContainEqual(expect.stringMatching(/^PAY-\d+ Work 1 \(1\)\. The goal needs it\. https?:\/\//))
    expect(lines).toContainEqual(expect.stringMatching(/^PAY-\d+ Work 42\. It is too large for one sprint\. Cut it into smaller ones\.$/))
    expect(lines).toContainEqual(expect.stringMatching(/^PAY-\d+ Work 43\. Nobody has said how large it is\.$/))
  }, 120_000)

  test('it ends after a yes: two issues that are open go into the next sprint, and the page says what was done and what was not', async () => {
    await does('sprint', { board: 'Everything', name: 'Sprint 2' })
    const keys: string[] = sprint('Sprint 1').issues
    for (const issue of keys.slice(2)) await does('change', { issue, state: 'Done' })
    await world.apps.forward(120_000)
    const id = await begin('end-sprint', { board: 'everything', next: 'sprint 2' })
    const waiting = await asked(id)
    // whoever decides sees what is open and where it goes, and nothing has moved yet
    expect(JSON.stringify(waiting.shows)).toContain(keys[0]!)
    expect(JSON.stringify(waiting.shows)).toContain('Sprint 2')
    expect(JSON.stringify(waiting.shows)).not.toContain(`${keys[5]!} `)
    expect(sprint('Sprint 1').state).toBe('active')
    await decide(waiting.id, 'yes')
    const { output, result, says } = await ends(id)
    expect([result, says]).toEqual(['ended', 'The sprint Sprint 1 is over. Done: 38. Still open: 2.'])
    expect([sprint('Sprint 1').state, sprint('Sprint 2').issues.toSorted()]).toEqual(['closed', keys.slice(0, 2).toSorted()])
    expect(written.at(-1)!.open).toEqual(['Work 1', 'Work 2'])
    const lines = await pageOf(output)
    expect(lines).toContain('Shops can pay now. The rest goes on in the next sprint.')
    expect(lines).toContainEqual(expect.stringMatching(/^38 issues are done\. 2 were still open and went into Sprint 2\./))
    expect(lines).toContain(`${keys[0]} Work 1 (To Do)`)
  }, 120_000)

  test('what stands in a sprint already counts; the product owner says no; it stays planned, and the team takes back what the run has put in', async () => {
    const [first, second] = await stories('More', [3, 5])
    // two points of the sprint before are in it
    plans = only('More')
    const id = await plan({ name: 'Sprint 2', points: 6 })
    const waiting = await asked(id)
    expect(given.at(-1)!.room).toBe('4')
    expect(sprint('Sprint 2').issues).toContain(first!)
    expect(sprint('Sprint 2').issues).not.toContain(second!)
    await decide(waiting.id, 'no')
    const { output, result, says } = await ends(id)
    expect([result, says]).toEqual(['planned', 'The sprint Sprint 2 is planned, with 5 points. It was not started.'])
    expect(sprint('Sprint 2').state).toBe('future')
    const lines = await pageOf(output)
    expect(lines).toContain('It is planned and does not run yet.')
    expect(lines).toContain('What goes in: 3 points')
    expect(lines).toContain('With what was in it before, the sprint has 5 points.')
    expect(lines).toContain(`${second} More 2 (5)`)
    await world.apps.forward(120_000)
    // a person agrees to that too, and whoever has asked asks once more
    const back = await takeBack(id, 'put-in-sprint')
    expect(back.outcome).toBe('waiting')
    await decide(back.action.approval.id, 'yes')
    expect((await takeBack(id, 'put-in-sprint')).outcome).toBe('done')
    expect(sprint('Sprint 2').issues).not.toContain(first!)
    expect(sprint('Sprint 2').issues).toHaveLength(2)
  }, 120_000)

  test('somebody starts another sprint while the product owner thinks: the yes starts nothing, and they are asked again and see which one runs', async () => {
    await stories('Late', [2])
    plans = only('Late')
    await does('sprint', { board: 'Everything', name: 'Quick one' })
    const id = await plan({ name: 'Sprint 3', points: 5 })
    const first = await asked(id)
    expect(JSON.stringify(first.shows)).not.toContain('Quick one')
    await does('sprint', { sprint: 'Quick one', state: 'active' })
    await decide(first.id, 'yes')
    let again: any
    await until('they are asked again', async () => (again = await asked(id)).id !== first.id, 30_000)
    expect(again.shows.facts).toContainEqual({ kind: 'runs_already', value: 'Quick one' })
    expect(sprint('Sprint 3').state).toBe('future')
    await decide(again.id, 'no')
    expect(await ends(id)).toMatchObject({ result: 'planned', says: 'The sprint Sprint 3 is planned, with 2 points. It was not started.' })
    // the next run sees it at once, and asks nobody
    await stories('Later', [1])
    plans = only('Later')
    expect(await ends(await plan({ name: 'Sprint 3', points: 5 }))).toMatchObject({ result: 'planned', says: 'The sprint Sprint 3 is planned, with 3 points. It can start when Quick one has ended.' })
  }, 120_000)

  test('the model says nothing that can be used after the end: the page comes all the same, with the numbers of the program', async () => {
    writes = null
    const id = await begin('end-sprint', { board: 'Everything' })
    await decide((await asked(id)).id, 'yes')
    const { output, says } = await ends(id)
    expect(says).toBe('The sprint Quick one is over. Done: 0. Still open: 0.')
    expect(await pageOf(output)).toContain('0 issues are done. 0 points are done.')
  }, 120_000)

  test('a board that is not there, one without sprints, a sprint that runs and a next sprint that nobody has planned: nothing is changed, and the run says why', async () => {
    const before = JSON.stringify([state().sprints, state().changes.length])
    for (const [workflow, input, says] of [
      ['plan-sprint', { board: 'Payments' }, 'Jira has 0 boards with the name Payments. Nothing was changed.'],
      ['plan-sprint', { board: 'Help desk board' }, 'The board Help desk board is a Kanban board and has no sprints. Nothing was changed.'],
      ['plan-sprint', { board: 'Payments board', name: 'Sprint 14' }, 'The sprint Sprint 14 runs already. Nothing was changed.'],
      ['end-sprint', { board: 'Payments board', next: 'Sprint 99' }, 'The board has no single planned sprint with the name Sprint 99. The sprint Sprint 14 still runs.'],
      ['end-sprint', { board: 'Everything' }, 'On the board Everything 0 sprints are running. Nothing was changed.'],
    ] as const) expect(await ends(await (workflow === 'plan-sprint' ? plan(input) : begin(workflow, input)))).toMatchObject({ result: 'open', says })
    expect(JSON.stringify([state().sprints, state().changes.length])).toBe(before)
  }, 120_000)
})
