/**
 * An issue, a page, a task, a card or a row that somebody made or moved starts a run (CNX-7), through a whole program with eight made-up systems. Jira,
 * GitHub, Linear and ClickUp send signed events. All eight are asked, too, so that what gets lost on the way, or comes with a wrong signature, starts
 * its run a little later, and what comes twice starts one.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { packageOf, workflow } from '@nexgile/agent-runtime/triggers/testing'
import {
  asanaToken, CLICKUP_WORKSPACE, clickupToken, confluenceToken, DEV_ASANA, DEV_CONFLUENCE, DEV_JIRA, DEV_TRELLO, githubToken, jiraToken, linearKey, notionToken, trelloToken,
} from '../../../../infra/dev/fake-apps.ts'
import { AccountsWorld } from './accounts-world.ts'
import type { TestBrowser } from './browser.ts'
import { installedRelease } from './installed-release.ts'
import { until } from './test-runs.ts'

const AREA = '/api/v1/areas/finance'
const EVENTS = '/api/v1/connection-events'
const OWN = (app: string) => `the own secret of ${app} that is long enough`

/** Somebody other than the account of the connection makes something with this title, and moves something that has been there for long. */
interface Watched {
  settings?: object
  key: string
  made: [start: string, input: object, command: string, fields: (title: string) => object]
  moved: [start: string, input: object, command: string, fields: object, title: string]
}
const LATE = 'A payment over 1,000 € fails'
const COLOUR = 'Choose a colour'
const SIGNED: Readonly<Record<string, Watched>> = {
  jira: {
    settings: { fields: { cloud: DEV_JIRA.cloud, site: DEV_JIRA.site } }, key: jiraToken('mia', true),
    made: ['issue-made', { project: 'PAY' }, 'issue', (title) => ({ project: 'PAY', title, person: 'eddie' })],
    moved: ['issue-moved', { project: 'PAY', state: 'Done' }, 'change', { issue: 'PAY-2', state: 'Done', person: 'eddie' }, LATE],
  },
  github: {
    key: githubToken('mia'),
    made: ['issue-made', { repo: 'acme/shop' }, 'issue', (title) => ({ title, person: 'eddie' })],
    moved: ['issue-moved', { repo: 'acme/shop' }, 'change', { issue: 'acme/shop#2', state: 'completed', person: 'eddie' }, LATE],
  },
  linear: {
    key: linearKey('mia'),
    made: ['issue-made', { team: 'ENG' }, 'issue', (title) => ({ title, person: 'eddie' })],
    moved: ['issue-moved', { team: 'ENG', state: 'Done' }, 'change', { issue: 'ENG-2', state: 'Done', person: 'eddie' }, LATE],
  },
  clickup: {
    settings: { fields: { workspace: CLICKUP_WORKSPACE } }, key: clickupToken('eddie'),
    made: ['task-made', { list: 'Shop' }, 'task', (name) => ({ name, list: 'Shop', person: 'mia' })],
    moved: ['task-moved', { state: 'in progress' }, 'change', { task: COLOUR, status: 'in progress', person: 'mia' }, COLOUR],
  },
}
const ASKED: Readonly<Record<string, Watched>> = {
  confluence: {
    settings: { fields: { cloud: DEV_CONFLUENCE.cloud, site: DEV_CONFLUENCE.site } }, key: confluenceToken('mia', true),
    made: ['page-made', { space: 'OPS' }, 'page', (title) => ({ space: 'OPS', title, person: 'eddie' })],
    moved: ['page-changed', { space: 'SALES' }, 'change', { page: 'Discounts', text: 'No discount above 10 %.', person: 'eddie' }, 'Discounts'],
  },
  asana: {
    settings: { fields: { workspace: DEV_ASANA.workspace } }, key: asanaToken('eddie'),
    made: ['task-made', { project: 'Website' }, 'task', (name) => ({ name, project: 'Website', person: 'mia' })],
    moved: ['task-moved', { project: 'Website', section: 'Doing' }, 'change', { task: COLOUR, project: 'Website', section: 'Doing', person: 'mia' }, COLOUR],
  },
  trello: {
    settings: { fields: { api_key: DEV_TRELLO.key } }, key: trelloToken('eddie'),
    made: ['card-made', { board: 'Website' }, 'card', (name) => ({ name, board: 'Website', person: 'mia' })],
    moved: ['card-moved', { board: 'Website', list: 'Doing' }, 'change', { card: COLOUR, list: 'Doing', person: 'mia' }, COLOUR],
  },
  notion: {
    key: notionToken('connection'),
    made: ['row-made', { database: 'Tasks' }, 'page', (title) => ({ title, database: 'Tasks', person: 'mia' })],
    moved: ['row-changed', { database: 'Tasks' }, 'change', { page: COLOUR, values: { Status: 'In progress' }, person: 'mia' }, COLOUR],
  },
}
const ALL = { ...SIGNED, ...ASKED }
const [NAMES, WITH_EVENTS] = [Object.keys(ALL), Object.keys(SIGNED)]

let world: AccountsWorld
let otto: TestBrowser
let begun = 0
const envOf = (app: string, what: string) => `${what}_OF_${app.toUpperCase()}`
const tell = (app: string, command: string, fields: object): Promise<any> => world.apps.do(app as never, command, fields as never)

beforeAll(async () => {
  world = await AccountsWorld.open(
    (_, { url }) =>
      NAMES.map((app) => `      ${app}: ${JSON.stringify({
        kind: 'app', settings: { app, sign_in: 'key', ...ALL[app]!.settings, made_up: url }, secret: { env: envOf(app, 'KEY') }, ...(app in SIGNED && { events: { secret: { env: envOf(app, 'EVENTS') } } }), test: true,
      })}`).join('\n'),
    Object.fromEntries(NAMES.flatMap((app) => [[envOf(app, 'KEY'), ALL[app]!.key], [envOf(app, 'EVENTS'), OWN(app)]])),
  )
  otto = (await world.openAs('otto', '/sign-in')).browser
}, 30_000)
afterAll(() => world?.drop())

/** A start of a system, as the operators see it. */
interface Listed { id: string; app: { connection: string; askedAt: string | null; eventAt: string | null; problem: unknown; events: { address: string; hasSecret: boolean } | null } }
const starts = async (app: string): Promise<Listed[]> => (await world.ask(otto, 'GET', `${AREA}/starts`)).body.starts.filter((one: Listed) => one.app?.connection === app)
/**
 * The cases of a system, in the order in which their runs began. What was made in the minute in which Notion is watched for the first time counts as
 * new there, because it says no seconds.
 */
const runs = async (app: string): Promise<string[]> =>
  ((await world.t.owner`select c.key from runs r join cases c on c.area_id = r.area_id and c.id = r.case_id where r.workflow = ${app} order by r.id`) as Array<{ key: string }>).map(({ key }) => key).filter((key) => app !== 'notion' || key !== 'made before the release')
const troubles = async (): Promise<string[]> => (await world.ask(otto, 'GET', `${AREA}/troubles`)).body.troubles.map(({ code }: { code: string }) => code)
const addressOf = (app: string) => `${world.address}${EVENTS}/finance.${app}`
/** Everything of a system was asked once more. */
const askNow = async (app: string) => {
  const times = async () => Object.fromEntries((await starts(app)).map((one) => [one.id, one.app.askedAt]))
  const before = await times()
  await world.program.runtime.appAsker.hurryConnection('finance', app)
  await until(`${app} was asked`, async () => Object.entries(await times()).every(([id, at]) => at !== null && at !== before[id]))
}
const has = async (app: string, keys: readonly string[]) => { const there = await runs(app); return keys.every((key) => there.includes(key)) }
/** The search of Jira knows a change a minute later, as in the cloud. */
const started = (app: string, ...keys: string[]) => until(`runs of ${app} for ${keys.join(', ')}: ${app}`, () => has(app, keys), 90_000)
/** Asked again until it has them. The times of Notion are cut to the minute, and a change is told when its minute is over. */
const startedByAsking = async (app: string, ...keys: string[]) => {
  for (const last = performance.now() + 90_000; ; await Bun.sleep(3_000)) {
    await askNow(app)
    if (await has(app, keys) || performance.now() > last) break
  }
  await started(app, ...keys)
}
const make = (app: string, title: string) => { const [, , command, fields] = ALL[app]!.made; return tell(app, command, fields(title)) }
const move = (app: string) => { const [, , command, fields] = ALL[app]!.moved; return tell(app, command, fields) }
const movedKey = (app: string) => `moved ${ALL[app]!.moved[4]}`

const FILES = {
  ...Object.assign({}, ...NAMES.map((app) => workflow({
    id: app, key: '${input.order}',
    triggers: (['made', 'moved'] as const).map((id) => {
      const [start, given] = ALL[app]![id]
      const values = app === 'notion' ? { ...given, database: '@DATABASE@' } : given
      return `- { id: ${id}, kind: app, connection: ${app}, start: ${start}, version: "1", with: ${JSON.stringify(values)}, input: { order: "${id} \${output.title}" } }`
    }).join('\n  '),
  }))) as Record<string, string>,
  'connections.yaml': JSON.stringify({ connections: Object.fromEntries(NAMES.map((app) => [app, { kind: 'app', app, title: app, access: 'itself' }])) }),
}

test('a release watches eight systems, and what was there before starts nothing', async () => {
  await Promise.all(NAMES.map((app) => make(app, 'before the release')))
  // most of them leave out the parts of a second
  await Bun.sleep(1_100)
  const database = (world.apps.state('notion' as never) as any).databases.find(({ title }: { title: string }) => title === 'Tasks: Tasks').id
  begun = performance.now()
  const files = Object.fromEntries(Object.entries(FILES).map(([path, text]) => [path, text.replaceAll('@DATABASE@', database)]))
  const release = await installedRelease(world.program, { files: packageOf(files) })
  expect((await world.ask(otto, 'POST', `${AREA}/releases/${release}/activate`, { reason: 'For a test' })).status).toBe(200)
  for (const app of NAMES) {
    await until(`${app} was asked for the first time`, async () => (await starts(app)).length === 2 && (await starts(app)).every((one) => one.app.askedAt !== null))
    const listed = await starts(app)
    expect([app, listed.map((one) => one.app.problem)]).toEqual([app, [null, null]])
    expect([app, listed.map((one) => one.app.events)]).toEqual([app, listed.map(() => (app in SIGNED ? expect.objectContaining({ address: addressOf(app), hasSecret: true }) : null))])
    expect([app, await runs(app)]).toEqual([app, []])
  }
  expect(await troubles()).toEqual([])
}, 90_000)

test('a signed event starts its run soon, and once, also when it comes twice', async () => {
  const wanted = (app: string) => ['made by event', 'made sent twice', movedKey(app)]
  await Promise.all(WITH_EVENTS.map(async (app) => {
    await tell(app, 'webhook', { request_url: addressOf(app), secret: OWN(app) })
    await make(app, 'by event')
    await move(app)
    world.apps.fault({ fault: 'sent_twice', service: app as never })
    await make(app, 'sent twice')
    await started(app, ...wanted(app))
    const [made] = await starts(app)
    expect([app, made!.app.eventAt]).toEqual([app, expect.stringMatching(/Z$/)])
    await askNow(app)
    await askNow(app)
    expect([app, (await runs(app)).toSorted()]).toEqual([app, wanted(app)])
  }))
  world.apps.clearFaults()
  // nobody has waited for the five minutes after which a system is asked by itself
  expect(performance.now() - begun).toBeLessThan(240_000)
}, 120_000)

// both wait for a minute to pass over there
test.concurrent('an event that is signed wrongly, or that got lost, starts its run when the system is asked', async () => {
  const eventTimes = async (app: string) => (await starts(app)).map((one) => one.app.eventAt)
  await Promise.all(WITH_EVENTS.map(async (app) => {
    const before = await eventTimes(app)
    await tell(app, 'webhook', { request_url: '' })
    await tell(app, 'webhook', { request_url: addressOf(app), secret: 'a secret that somebody else has made up' })
    await make(app, 'wrongly signed')
    await tell(app, 'webhook', { request_url: '' })
    await make(app, 'told to nobody')
    await startedByAsking(app, 'made wrongly signed', 'made told to nobody')
    expect([app, await eventTimes(app), (await runs(app)).length]).toEqual([app, before, 5])
  }))
}, 120_000)

test.concurrent('what was made and moved in a system that sends nothing starts its run when it is asked, and once', async () => {
  await Promise.all(Object.keys(ASKED).map(async (app) => {
    const wanted = ['made by asking', movedKey(app)]
    await make(app, 'by asking')
    await move(app)
    await startedByAsking(app, ...wanted)
    await askNow(app)
    expect([app, (await runs(app)).toSorted()]).toEqual([app, wanted])
  }))
}, 120_000)

test('the operators read that an event was refused, and a stranger does not hear which systems send any', async () => {
  await until('the operators read it', async () => (await troubles()).includes('event.refused'))
  const count = async () => (await Promise.all(NAMES.map(runs))).flat().length
  const before = await count()
  for (const app of NAMES) {
    const answer = await fetch(addressOf(app), { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"action":"opened"}' })
    expect([app, answer.status]).toEqual([app, 401])
  }
  expect(await count()).toBe(before)
}, 30_000)

test('each run holds the title of its own thing, and no key and no secret stands in the database', async () => {
  const kept = JSON.stringify(await world.t.owner`select to_jsonb(r) as r, to_jsonb(c) as c from runs r join cases c on c.area_id = r.area_id and c.id = r.case_id`)
  const tables = (await world.t.owner`select table_schema as s, table_name as n from information_schema.tables where table_schema not in ('pg_catalog', 'information_schema') and table_type = 'BASE TABLE'`) as Array<{ s: string; n: string }>
  expect(kept).toContain(LATE)
  const secrets = [...NAMES.map((app) => ALL[app]!.key), ...WITH_EVENTS.map(OWN)]
  for (const secret of secrets) for (const { s, n } of tables) {
    const [{ found }] = (await world.t.owner.unsafe(`select count(*)::int as found from "${s}"."${n}" x where x::text like $1`, [`%${secret}%`])) as [{ found: number }]
    expect([n, found]).toEqual([n, 0])
  }
}, 60_000)
