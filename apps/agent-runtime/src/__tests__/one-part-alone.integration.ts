/**
 * Each part of an area alone, and all parts but one (END-5, docs/agents/new-parts.md), in one real program with an area for each: a company turns on one part
 * and looks at it, or turns off the one that it does not want. In every area a case goes its way, each page of the area opens or is not there, and what the
 * Runtime does by itself, again and again, makes no mistake: there the clock goes three hundred times as fast, so hours are over in half a minute.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { partsOver, partsUnder } from '@nexgile/agent-spec/parts'
import { ROLES } from '@nexgile/agent-runtime/store'
import { openConnections } from '@nexgile/agent-runtime/store/testing'
import { packageOf } from '@nexgile/agent-runtime/triggers/testing'
import { AREA_FEATURES, type AreaFeature } from '../features.ts'
import { type Script, startScriptedModel } from '../package-tests/__tests__/scripted-model.ts'
import type { Program, ProgramOptions } from '../program.ts'
import { ROUTES } from '../routes/index.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { newRelease } from './installed-release.ts'
import { quickClock } from './quick-clock.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(180_000)

/** Not there in this program, whatever is on: no agent is open to everybody, and no Studio is connected. */
const NOT_SET_UP = ['help_doors.list', 'studio.page']

/** What is on in which area. */
const ALONE = AREA_FEATURES.map((part) => ({ area: `only-${part.replaceAll('_', '-')}`, on: AREA_FEATURES.filter((name) => name === part || partsUnder(part).includes(name)) }))
const WITHOUT = AREA_FEATURES.map((part) => ({ area: `not-${part.replaceAll('_', '-')}`, on: AREA_FEATURES.filter((name) => name !== part && !partsOver(part).includes(name)) }))
const AREAS: ReadonlyArray<{ area: string; on: AreaFeature[] }> = [...ALONE, ...WITHOUT]

const END = 'state: approved\nsource: { kind: service, ref: desk }\nowner: role:finance-lead\nvalid: { from: 2026-01-01, until: null }\n'
const NUMBER = 'number: { type: string, maxLength: 100 }'
const WORDS = 'words: { type: string, maxLength: 4000 }'
/** A case with the things that need no part: a system is read, an agent thinks, and something is changed. */
const FILES: Record<string, string> = {
  'workflows/notes.yaml': `id: notes
title: A note
time_zone: Europe/Berlin
case: { key: "\${input.number}" }
triggers: [{ id: by-hand, kind: manual }]
input: { type: object, properties: { ${NUMBER} }, required: [number] }
steps:
  - { id: look, title: Look, kind: read, read: get-note, with: { number: "\${input.number}" } }
  - { id: think, title: Think, kind: agent, agent: writer, with: { number: "\${input.number}", words: "\${steps.look.output.words}" } }
  - { id: send, title: Send it, kind: action, action: send-note, with: { number: "\${input.number}", words: "\${steps.think.output.words}" }, on_failure: stop }
output: { words: "\${steps.send.output.words}" }
deadline: 2d
`,
  'agents/writer.yaml': `id: writer
title: Writes a note
role: You write notes.
instructions: Write down what you have read.
model: main
mode: read
tools: [read:get-note]
input: { type: object, properties: { ${NUMBER}, ${WORDS} }, required: [number, words] }
output: { type: object, properties: { ${WORDS} }, required: [words] }
budget: { money: { amount: "0.20", currency: EUR } }
max_model_calls: 8
`,
  'models.yaml': 'models:\n  main: { description: Writes. }\n',
  'connections.yaml': 'connections:\n  desk: { kind: http, title: Desk, access: itself }\n',
  'ontology/objects/note.yaml': `id: note\ntitle: Note\ndescription: What stands there.\nkey: [number]\nfields:\n  number: { type: string, title: Number }\n  words: { type: string, title: Words }\n${END}`,
  'ontology/reads/get-note.yaml': `id: get-note\ntitle: Look at a note\nobject: note\nconnection: desk\ncall: { method: GET, path: "/notes/{number}" }\ninput: { type: object, properties: { ${NUMBER} }, required: [number] }\noutput: { type: object, properties: { ${NUMBER}, ${WORDS} }, required: [number, words] }\n${END}`,
  'ontology/actions/send-note.yaml': `id: send-note
title: Send a note
object: note
connection: desk
call: { method: POST, path: "/sent/{number}", body: { words: "\${input.words}" } }
input: { type: object, properties: { ${NUMBER}, ${WORDS} }, required: [number, words] }
output: { type: object, properties: { ${WORDS} }, required: [words] }
key: ["\${input.number}"]
key_sent_as: none
check: { read: get-note, expect: "\${output.number} == \${input.number}" }
effect: final
undo: null
limit: { max: none, reason: It moves no money. }
approval: { when: "false", by: role:finance-lead, deadline: 48h, stand_in: role:finance-head }
${END}`,
  'policies/desk.cedar': 'permit (principal is Person, action, resource);\npermit (principal is Workflow, action, resource);\npermit (principal is Agent, action, resource);\n',
  'tests/comes-back.yaml': 'id: comes-back\ntitle: A note\nworkflow: notes\ninput: { number: N-1 }\nmust: true\nexpect: { actions: [{ action: send-note, times: 1 }] }\n',
}

const model = startScriptedModel()
/** It looks once itself, and writes. */
const writes: Script = ({ answers, input }) => (answers.length === 0 ? { tool: 'get-note', input: { number: String(input.number) } } : { says: { words: `Written for ${String(input.number)}.` } })
model.script = writes
const desk = Bun.serve({
  port: 0,
  hostname: '127.0.0.1',
  fetch(request) {
    const [, kind, number] = new URL(request.url).pathname.split('/')
    return Response.json({ number: decodeURIComponent(number ?? ''), words: kind === 'sent' ? 'Booked.' : 'The customer wants to know when.' })
  },
})

let t: TestInstallation
let program: Program
const options = (): ProgramOptions => ({ fetch: undefined, env: { ...process.env, ...t.env } })
let olga: TestCaller
beforeAll(async () => {
  const areas = AREAS.map(({ area, on }) => `  ${area}:
    name: ${area}
    timeZone: Europe/Berlin
    features: [${on.join(', ')}]
    connections: { desk: { kind: http, settings: { url: "${desk.url.origin}", sign_in: none } } }
    roles: { administrator: { people: [owner@acme.test] }, finance-lead: { people: [owner@acme.test] }, finance-head: { people: [owner@acme.test] } }
`).join('')
  const models = `models:
  exchangeRates: { EUR: "1.10" }
  connections: { own: { kind: openai-compatible, address: "${model.url}", key: none } }
  areas:
${AREAS.map(({ area }) => `    ${area}: { main: { connection: own, model: made-up, prices: { input: "3.00", output: "15.00" } } }\n`).join('')}network: { noProxy: [127.0.0.1] }
`
  t = await createInstallation((text) => `${text}${areas}${models}`, undefined, { off: 'as-written' })
  program = await t.start(options())
  olga = await addPerson(program, 'Olga', Object.fromEntries(AREAS.map(({ area }) => [area, [...ROLES]])))
})
afterAll(async () => {
  await t.drop()
  await Promise.all([model.stop(), desk.stop(true)])
})

/** A few at once, as people in several areas do it. */
async function inEachArea(what: (one: (typeof AREAS)[number]) => Promise<void>, atOnce = 6): Promise<void> {
  const left = [...AREAS]
  await Promise.all(Array.from({ length: atOnce }, async () => {
    for (let one = left.shift(); one; one = left.shift()) await what(one)
  }))
}
/** Nobody has set up copies of the record, and the made-up system has no description of itself. */
const KNOWN = ['no_copies_of_the_record', 'source_not_looked_at']
/** What went wrong, as the log tells it. */
const wrongLines = (): string[] => t.lines.filter(({ level, event }) => level === 'error' || (level === 'warn' && !KNOWN.includes(event))).map(({ time: _, ...line }) => JSON.stringify(line))

test('in every area a case goes its way to the end: a system is read, an agent thinks, and something is changed', async () => {
  const ends: Record<string, string> = {}
  const { releases } = program.runtime
  const actor = { kind: 'person', id: 'test' } as const
  const archive = await newRelease({ files: packageOf(FILES, 'orders') })
  await inEachArea(async ({ area }) => {
    const there = await releases.install({ areaId: area, archive, actor, from: 'test' })
    if (there.kind === 'refused') throw new Error(there.message)
    const active = await releases.activate({ areaId: area, releaseId: there.release.id, actor, reason: 'For a test' })
    if (active.kind === 'refused') throw new Error(active.message)
    await openConnections(program.runtime.store, area, (await releases.active(area, 'orders'))!)
    const result = await program.runtime.starts.start({ areaId: area, package: 'orders', workflow: 'notes', input: { number: `N-${area}` }, by: { kind: 'person', id: olga.id } })
    if (result.kind !== 'started') return void (ends[area] = JSON.stringify(result))
    await until(`the case in ${area} is over`, async () => ['done', 'failed', 'cancelled'].includes((await program.runtime.engine.status(result.runId)) ?? ''), 60_000)
    const { body } = await call(program, olga, 'GET', `/api/v1/areas/${area}/runs/${result.runId}`)
    ends[area] = body.state === 'done' ? 'done' : JSON.stringify([body.state, body.error])
  })
  expect(Object.entries(ends).filter(([, end]) => end !== 'done')).toEqual([])
  expect(Object.keys(ends)).toHaveLength(AREAS.length)
})

test('each list of an area opens where its part is on, and is not there where that is the one part that is off', async () => {
  const lists = ROUTES.filter(({ id, method, path }) => method === 'GET' && /^\/api\/v1\/areas\/:area\/[^:]+$/.test(path) && !NOT_SET_UP.includes(id))
  expect(lists.length).toBeGreaterThan(100)
  const wrong: string[] = []
  await inEachArea(async ({ area, on }) => {
    for (const { id, path, feature } of lists) {
      const { status, body } = await call(program, olga, 'GET', path.replace(':area', area))
      const parts = id.includes('channel') ? ['channels' as const] : feature === undefined ? [] : [feature].flat()
      const isThere = parts.length === 0 || parts.some((part) => on.includes(part))
      // that nothing is there without any part, every-part-on.integration.ts says
      if (!isThere && area.startsWith('only-')) continue
      // a list may want to know what it is asked for, be for programs alone, or still be worked out
      if (isThere ? ![200, 202, 400, 403].includes(status) : status !== 404) wrong.push(`${area} ${id}: ${status} ${JSON.stringify(body).slice(0, 200)}`)
    }
  })
  expect(wrong).toEqual([])
})

test('hours later the Runtime has done all that it does by itself, in every area, and its log tells of no mistake', async () => {
  // the same installation with another clock: what is due once a day is due every five minutes
  await program.stop()
  program = await t.start({ ...options(), clock: quickClock() })
  await Bun.sleep(40_000)
  expect(wrongLines()).toEqual([])
  expect((await fetch(`${program.url}/health/ready`)).status).toBe(200)
})
