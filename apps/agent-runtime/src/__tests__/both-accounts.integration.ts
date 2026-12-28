/**
 * The same system twice in one agent (CNX-3): with the account of the area, to which an administrator agreed, and with that of the person for whom
 * the agent works. A browser goes over the real pages for each account, and the agent reads and writes with both in the same moment.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { packageOf } from '@nexgile/agent-runtime/triggers/testing'
import { DEV_TODOIST } from '../../../../infra/dev/fake-apps.ts'
import { type Asked, type ScriptedModelServer, startScriptedModel } from '../package-tests/__tests__/scripted-model.ts'
import { AccountsWorld, pageOf } from './accounts-world.ts'
import type { TestBrowser } from './browser.ts'
import { installedRelease } from './installed-release.ts'
import { until } from './test-runs.ts'

const AREA = '/api/v1/areas/finance'
const OF_THE_TEAM = 'state: approved\nsource: { kind: service, ref: todoist }\nowner: role:shop-lead\nvalid: { from: 2026-01-01, until: null }\n'
const read = (id: string, connection: string) => `id: ${id}
title: Open tasks
connection: ${connection}
object: task
call: { action: find-tasks, version: "1", values: { filter: "search: \${input.title}" }, limit: 10 }
input: { type: object, properties: { title: { type: string, maxLength: 100 } }, required: [title] }
output: { type: array, items: { type: object, properties: { task: { type: string }, title: { type: string } }, required: [task, title] } }
${OF_THE_TEAM}`
const action = (id: string, connection: string, check: string) => `id: ${id}
title: Write a task down
connection: ${connection}
object: task
call: { action: make-task, version: "1" }
input: { type: object, properties: { title: { type: string, maxLength: 100 } }, required: [title] }
output: { type: object, properties: { task: { type: string } }, required: [task] }
effect: final
undo: null
key: ["\${input.title}"]
key_sent_as: connection
check: { read: ${check}, expect: "len(\${output}) > 0" }
limit: { max: none, reason: The team counts them itself }
approval: { when: never, reason: Everybody may write one down }
${OF_THE_TEAM}`
const FILES: Record<string, string> = {
  'workflows/plan.yaml': `id: plan
title: Plan the day
time_zone: Europe/Berlin
case: { key: "\${input.day}" }
triggers: [{ id: by-hand, kind: manual }]
input: { type: object, properties: { day: { type: string, maxLength: 40 } }, required: [day] }
steps:
  - { id: plan, title: Plan it, kind: agent, agent: planner, with: { day: "\${input.day}" }, on_failure: stop }
deadline: 1d
`,
  'agents/planner.yaml': `id: planner
title: Plans the day
role: You plan the work of a shop.
instructions: Look at the tasks of the team and at those of the person. Then write down what is missing in both.
model: main
mode: act
tools: [read:tasks-of-the-team, read:my-tasks, action:add-for-the-team, action:add-for-me]
input: { type: object, properties: { day: { type: string, maxLength: 40 } }, required: [day] }
output: { type: object, properties: { did: { type: string, maxLength: 2000 } }, required: [did] }
budget: { money: { amount: "0.20", currency: EUR } }
max_model_calls: 6
`,
  'models.yaml': 'models:\n  main: { description: Plans. }\n',
  'connections.yaml': 'connections:\n  to-dos: { kind: app, app: todoist, title: Tasks of the team, access: itself }\n  own-tasks: { kind: app, app: todoist, title: My tasks, access: person }\n',
  'ontology/objects/task.yaml': `id: task\ntitle: Task\ndescription: Something to do.\nkey: [task]\nfields: { task: { type: string }, title: { type: string } }\n${OF_THE_TEAM}`,
  'ontology/reads/tasks-of-the-team.yaml': read('tasks-of-the-team', 'to-dos'),
  'ontology/reads/my-tasks.yaml': read('my-tasks', 'own-tasks'),
  'ontology/actions/add-for-the-team.yaml': action('add-for-the-team', 'to-dos', 'tasks-of-the-team'),
  'ontology/actions/add-for-me.yaml': action('add-for-me', 'own-tasks', 'my-tasks'),
  'tests/comes-back.yaml': 'id: comes-back\ntitle: A day is planned\nworkflow: plan\ninput: { day: Monday }\nmust: true\nexpect: { actions: [{ action: add-for-me, times: 1 }] }\n',
  'policies/tasks.cedar': 'permit (principal is Agent, action, resource);\npermit (principal is Workflow, action, resource);\npermit (principal is Person, action, resource);\n',
}

let world: AccountsWorld
let model: ScriptedModelServer
/** What the agent heard from its tools at its last question, by the day that it plans. */
const heard = new Map<string, string[]>()
let [olivia, otto]: TestBrowser[] = []

/** Reads with both accounts at once, then writes with both at once. */
const plans = ({ input, answers }: Asked) => {
  const day = String(input.day)
  heard.set(day, answers)
  if (answers.length === 0) return { calls: ['tasks-of-the-team', 'my-tasks'].map((tool) => ({ tool, input: { title: 'buy' } })) }
  if (answers.length === 2) return { calls: [{ tool: 'add-for-the-team', input: { title: `team: open the shop on ${day}` } }, { tool: 'add-for-me', input: { title: `mine: buy flowers for ${day}` } }] }
  return { says: { did: 'Both are written down.' } }
}

beforeAll(async () => {
  model = startScriptedModel()
  model.script = plans
  const [client, secret] = [`{ client_id: ${DEV_TODOIST.clientId} }`, 'secret: { env: TODOIST_CLIENT }, test: true']
  world = await AccountsWorld.open(
    (settings) => `      to-dos: { kind: app, settings: ${settings(`{ area: ${client} }`)}, ${secret} }\n      own-tasks: { kind: app, settings: ${settings(`{ person: ${client} }`)}, ${secret} }`,
    {},
    `models:
  exchangeRates: { EUR: "1.10" }
  connections: { own: { kind: openai-compatible, address: "${model.url}", key: none } }
  areas: { finance: { main: { connection: own, model: made-up, prices: { input: "3.00", output: "15.00" } } } }
`,
  )
  const release = await installedRelease(world.program, { files: packageOf(FILES) })
  const { browser, visit } = await world.openAs('olivia', pageOf())
  olivia = browser
  otto = (await world.openAs('otto', '/sign-in')).browser
  expect((await world.ask(otto, 'POST', `${AREA}/releases/${release}/activate`, { reason: 'For a test' })).status).toBe(200)
  await world.connect(olivia, visit, 'nora')
  await world.connect(olivia, await olivia.open(`${world.address}${pageOf('own-tasks', {})}`), 'mia')
  await world.connect(otto, await otto.open(`${world.address}${pageOf('own-tasks', {})}`), 'eddie')
  const { id: sponsor } = (await world.ask(olivia, 'GET', '/api/v1/me')).body
  const day = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10)
  expect((await world.ask(olivia, 'PUT', `${AREA}/identities/agent/orders/planner`, { sponsor, until: day, connections: { 'to-dos': 'to-dos', 'own-tasks': 'own-tasks' } })).status).toBe(200)
  for (const [person, title] of [['nora', 'team: buy paper'], ['mia', 'buy a cake'], ['eddie', 'buy a bicycle']] as const) await world.apps.do('todoist', 'add_task', { person, title })
}, 60_000)
afterAll(async () => {
  await world?.drop()
  await model?.stop()
})

const start = async (browser: TestBrowser, day: string): Promise<string> => {
  const { status, body } = await world.ask(browser, 'POST', `${AREA}/workflows/plan/runs`, { input: { day }, inMyName: true })
  expect([status, body.error]).toEqual([201, undefined])
  return body.runId
}
const done = async (runId: string) => {
  let run: any
  await until('the run is over', async () => ['done', 'failed'].includes((run = (await world.ask(otto!, 'GET', `${AREA}/runs/${runId}`)).body).state), 20_000)
  return run
}
/** The titles that these tests wrote into the lists of whoever has this task over there. */
function besides(title: string): string[] {
  const tasks: Array<{ person: string; content: string }> = world.apps.state('todoist').tasks
  const { person } = tasks.find(({ content }) => content === title)!
  return tasks.filter((task) => task.person === person && /buy|shop on/.test(task.content)).map(({ content }) => content).sort()
}

test('one agent reads and writes with the account of the area and with that of its person, for two people at once, and nothing gets into the wrong list', async () => {
  const runs = await Promise.all([start(olivia!, 'Monday'), start(otto!, 'Tuesday')])
  expect((await Promise.all(runs.map(done))).map(({ state, error }) => ({ state, error }))).toEqual([{ state: 'done', error: null }, { state: 'done', error: null }])

  const [ofOlivia, ofOtto] = [heard.get('Monday')!, heard.get('Tuesday')!]
  for (const answers of [ofOlivia, ofOtto]) expect([answers.length, answers[0]!.includes('team: buy paper'), /cake|bicycle/.test(answers[0]!)]).toEqual([4, true, false])
  expect([ofOlivia[1]!.includes('buy a cake'), ofOlivia[1]!.includes('bicycle'), ofOlivia[1]!.includes('paper')]).toEqual([true, false, false])
  expect([ofOtto[1]!.includes('buy a bicycle'), ofOtto[1]!.includes('cake'), ofOtto[1]!.includes('paper')]).toEqual([true, false, false])

  expect(besides('team: buy paper')).toEqual(['team: buy paper', 'team: open the shop on Monday', 'team: open the shop on Tuesday'])
  expect(besides('buy a cake')).toEqual(['buy a cake', 'mine: buy flowers for Monday'])
  expect(besides('buy a bicycle')).toEqual(['buy a bicycle', 'mine: buy flowers for Tuesday'])
}, 60_000)
