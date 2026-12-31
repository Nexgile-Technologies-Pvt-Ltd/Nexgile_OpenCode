/**
 * An MCP server that asks something back before it does the work (CNX-11), in the real program: the question comes to the inbox, a person
 * answers it over the route, and the run goes on. The program is also killed at places that nobody chose while 50 runs do this.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { readTool } from '@nexgile/agent-spec/mcp'
import { packageOf } from '@nexgile/agent-runtime/triggers/testing'
import { type MadeUpServers, type roomsDesk, startFakeOAuthMcp } from '../../../../infra/dev/fake-oauth-mcp.ts'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { installedRelease } from './installed-release.ts'
import { killAll, killProcess, type OwnProcess, startProcess } from './own-process.ts'
import { createInstallation, type TestInstallation, withFeatures } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(300_000)

let servers: MadeUpServers
let close: () => Promise<void>
let issuer: Bun.Server<undefined>
/** One with the part and one without it. */
let t: TestInstallation
let without: TestInstallation
let settings = ''
let program: Program
let olga: TestCaller
let paula: TestCaller
const running = new Set<OwnProcess>()

const files = async (): Promise<Map<string, Uint8Array>> => {
  const call = async (tool: string) => `{ tool: ${tool}, digest: "${(await readTool(servers.of('rooms').server.tools.find(({ name }) => name === tool)!))!.digest}" }`
  const stands = 'state: approved\nsource: { kind: tool, ref: rooms }\nowner: role:shop-lead\nvalid: { from: 2026-01-01, until: null }\n'
  const meeting = '{ type: object, properties: { meeting: { type: string, minLength: 1, maxLength: 80 } }, required: [meeting] }'
  const booking = '{ type: object, properties: { meeting: { type: string }, floor: { type: string }, people: { type: integer } }, required: [meeting, floor, people] }'
  return packageOf({
    'connections.yaml': 'connections:\n  rooms: { kind: mcp, title: Rooms, access: itself }\n',
    'ontology/objects/room.yaml': `id: room\ntitle: Room\nkey: [meeting]\nfields: { meeting: { type: string } }\n${stands}`,
    'ontology/reads/free-rooms.yaml': `id: free-rooms\ntitle: See how many rooms are free\nconnection: rooms\ncall: ${await call('free_rooms')}\ninput: { type: object, properties: {} }\noutput: { type: object, properties: { free: { type: integer } }, required: [free] }\n${stands}`,
    'ontology/reads/find-booking.yaml': `id: find-booking\ntitle: Find the room of a meeting\nconnection: rooms\ncall: ${await call('find_booking')}\ninput: ${meeting}\noutput: { type: object, properties: { found: { type: array, items: ${booking} } }, required: [found] }\n${stands}`,
    'ontology/actions/book-room.yaml': `id: book-room\ntitle: Book a room\nobject: room\nconnection: rooms\ncall: ${await call('book_room')}\ninput: ${meeting}\noutput: ${booking}\neffect: final\nundo: null\nkey: ["\${input.meeting}"]\nkey_sent_as: none\ncheck: { read: find-booking, expect: "len(\${output.found}) > 0", late: 4s }\nlimit: { count_of: actions, max: 200, per: day, for: area }\napproval: { when: never, reason: A room costs nothing. }\n${stands}`,
    'policies/rooms.cedar': 'permit (principal, action in [Action::"free-rooms", Action::"find-booking", Action::"book-room"], resource);\n',
    'workflows/meeting.yaml': `id: meeting
title: Find a room for a meeting
time_zone: Europe/Berlin
case: { key: "\${input.meeting}" }
triggers: [{ id: by-hand, kind: manual }]
input: ${meeting}
steps:
  - { id: free, title: See what is free, kind: read, read: free-rooms, with: {} }
  - { id: book, title: Book it, kind: action, action: book-room, with: { meeting: "\${input.meeting}" }, retry: { attempts: 9, wait: 1s, errors: before_effect }, on_failure: { steps: [{ id: not-booked, title: No room, kind: end, result: not-booked }], then: stop } }
  - { id: done, title: Done, kind: end, result: booked }
deadline: 20d
`,
    'tests/comes-back.yaml': 'id: comes-back\ntitle: A room\nworkflow: meeting\ninput: { meeting: "M-1" }\nmust: true\nexpect: { result: booked }\n',
  })
}

beforeAll(async () => {
  ;({ servers, close } = await startFakeOAuthMcp({ port: 0 }))
  issuer = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => Response.json({ issuer: `${issuer.url.origin}/issuer`, authorization_endpoint: `${issuer.url.origin}/issuer/authorize`, token_endpoint: `${issuer.url.origin}/issuer/token`, jwks_uri: `${issuer.url.origin}/issuer/keys` }) })
  const own = (text: string) => `${text.replace('  sales:\n', `    connections:\n      rooms: { kind: mcp, settings: { url: "${servers.of('rooms').url}", sign_in: none } }\n    forTests: true\n  sales:\n`)
    .replace('https://sign-in.example.com', `${issuer.url.origin}/issuer`)
    .replace('https://studio.example.com', 'http://127.0.0.1:1')}network: { noProxy: [127.0.0.1] }\n`
  t = await createInstallation((text) => (settings = withFeatures('mcp')(own(text))))
  without = await createInstallation(own, undefined, { off: ['mcp'] })
}, 60_000)
afterAll(async () => {
  killAll()
  await Promise.all([t?.drop(), without?.drop()])
  await Promise.all([close?.(), issuer?.stop(true)])
})

const AREA = '/api/v1/areas/finance'
async function ready(installation: TestInstallation): Promise<Program> {
  const program = await installation.start({ fetch: undefined })
  const releaseId = await installedRelease(program, { files: await files() })
  expect(await program.runtime.releases.activate({ areaId: 'finance', releaseId, actor: { kind: 'person', id: 'test' }, reason: 'New' })).toMatchObject({ kind: 'active' })
  return program
}
const booked = () => (servers.of('rooms').kind.content as ReturnType<typeof roomsDesk>).booked
const bookings = () => servers.of('rooms').server.callsOf('tools/call').filter(({ params }) => params.name === 'book_room')

/** Asks until somebody answers: a program that was killed comes back. */
async function ask(who: TestCaller, method: string, path: string, body?: unknown): Promise<{ status: number; body: any }> {
  const key = crypto.randomUUID()
  for (const last = Date.now() + 90_000; Date.now() < last; await Bun.sleep(50)) {
    const program = [...running][Math.floor(Math.random() * running.size)]
    const answer = program && (await call({ url: program.url } as Program, who, method, `${AREA}${path}`, body, { 'idempotency-key': key }).catch(() => null))
    if (answer && answer.status < 500) return answer
  }
  throw new Error(`Nobody has answered ${method} ${path}`)
}
type Ask = typeof ask
const of = (program: Program): Ask => (who, method, path, body) => call(program, who, method, `${AREA}${path}`, body)
const begin = async (by: Ask, meeting: string): Promise<string> => {
  const { status, body } = await by(olga, 'POST', '/workflows/meeting/runs', { input: { meeting } })
  // 200: the program was killed before it could say that it has begun, and says it now
  expect([[200, 201].includes(status), body.error]).toEqual([true, undefined])
  return body.runId
}
/** The question that the run waits for, or null when the run is over. `after`: another one than this. */
async function questionOf(by: Ask, runId: string, after?: string): Promise<string | null> {
  for (const last = Date.now() + 240_000; ; await Bun.sleep(100)) {
    const { body: run } = await by(olga, 'GET', `/runs/${runId}`)
    if (['done', 'failed', 'stopped'].includes(run.state)) return null
    const asked = run.waitsFor.find(({ about, id }: any) => about === 'question' && id !== after)
    if (asked) return asked.id
    if (Date.now() > last) throw new Error(`The run ${runId} waits for nobody: ${JSON.stringify(run)}`)
  }
}
/** The run waits for a person: anything else is a mistake, with what became of the run. */
async function askedIn(by: Ask, runId: string, after?: string): Promise<string> {
  const question = await questionOf(by, runId, after)
  if (question === null) throw new Error(`The run ${runId} is over: ${JSON.stringify((await eventsOf(by, runId)).slice(-6))}`)
  return question
}
const say = (by: Ask, question: string, answer: unknown, who = olga) => by(who, 'POST', `/questions/${question}/answer`, { answer })
const eventsOf = async (by: Ask, runId: string): Promise<any[]> => (await by(olga, 'GET', `/runs/${runId}/events`)).body.events.map(({ event }: any) => event)

test('the questions of the server come to the inbox, their answers go back to it, and the run is done', async () => {
  program = await ready(t)
  ;[olga, paula] = [await addPerson(program, 'Olga', { finance: ['operator'] }), await addPerson(program, 'Paula', { finance: ['auditor'] })]
  const by = of(program)
  const runId = await begin(by, 'M-1')
  const first = await askedIn(by, runId)
  // it says who asks, and that this is not the Runtime
  const { body: question } = await by(olga, 'GET', `/questions/${first}`)
  expect(question).toMatchObject({ system: 'rooms', state: 'open', role: 'operator', title: 'The system "rooms" asks something back', you: { may: true }, form: { properties: { floor: { title: 'Floor', enum: ['ground', 'first'] } } } })
  expect(question.text).toEndWith('For which floor?')
  expect((await by(olga, 'GET', '/inbox')).body.entries).toContainEqual(expect.objectContaining({ kind: 'question', id: first }))
  // who is not asked cannot answer, and what does not fit is said for its field
  expect((await say(by, first, { floor: 'ground' }, paula)).body).toMatchObject({ outcome: 'refused' })
  expect((await say(by, first, { floor: 'roof' })).body).toMatchObject({ outcome: 'refused', problem: { fields: [{ field: 'floor' }] } })
  expect((await say(by, first, { floor: 'ground' })).body).toMatchObject({ outcome: 'taken', question: { state: 'answered', answer: { floor: 'ground' } } })
  const second = await askedIn(by, runId, first)
  expect(booked().size).toBe(0)
  expect((await say(by, second, { floor: 'first', people: 6 })).body).toMatchObject({ outcome: 'taken' })
  expect(await questionOf(by, runId, second)).toBeNull()
  expect((await by(olga, 'GET', `/runs/${runId}`)).body).toMatchObject({ state: 'done' })
  expect([...booked()]).toEqual([['M-1', { floor: 'first', people: 6 }]])
  expect((await eventsOf(by, runId)).filter(({ type }) => type.startsWith('question.') || type === 'action.done').map(({ type }) => type)).toEqual(['question.asked', 'question.answered', 'action.done', 'question.asked', 'question.answered', 'action.done'])
})

test('a person who does not answer ends the step with words that say so, and nothing was booked', async () => {
  const by = of(program)
  const runId = await begin(by, 'M-2')
  const question = await askedIn(by, runId)
  expect((await say(by, question, null)).body).toMatchObject({ outcome: 'taken', question: { state: 'answered', answer: null } })
  expect(await questionOf(by, runId, question)).toBeNull()
  const { body: run } = await by(olga, 'GET', `/runs/${runId}`)
  expect(run).toMatchObject({ state: 'failed', error: { code: 'not_answered', step: 'free' } })
  expect(booked().has('M-2')).toBe(false)
  await program.stop()
})

test('without the part nobody is asked, and the call ends as it did before', async () => {
  program = await ready(without)
  olga = await addPerson(program, 'Olga', { finance: ['operator'] })
  const by = of(program)
  const runId = await begin(by, 'M-3')
  expect(await questionOf(by, runId)).toBeNull()
  const { body: run } = await by(olga, 'GET', `/runs/${runId}`)
  expect(run).toMatchObject({ state: 'failed', error: { code: 'asks_back', step: 'free' } })
  expect((await eventsOf(by, runId)).filter(({ type }) => type.startsWith('question.'))).toEqual([])
  await program.stop()
})

test('two programs are killed at random places while 50 runs answer what they are asked: no room is lost, and none is booked twice', async () => {
  program = await t.start({ fetch: undefined })
  olga = await addPerson(program, 'Olga', { finance: ['operator'] })
  await program.stop()
  servers.reset()
  let falls = 0
  // on a slow machine fifty of them take longer than a run is waited for
  const calm = Date.now() + 60_000
  let isOver = false
  const falling = Array.from({ length: 2 }, async (_, n) => {
    await Bun.sleep(n * 700)
    for (;;) {
      const one = await startProcess(t, settings)
      running.add(one)
      await Bun.sleep(300 + Math.random() * 1_500)
      // at the end they stay: another program takes over the work of a killed one only when it has said nothing for ten seconds
      if (isOver || falls >= 50 || (Date.now() > calm && falls >= 10)) return one
      running.delete(one)
      falls++
      await killProcess(one)
    }
  })
  const meetings = Array.from({ length: 50 }, (_, n) => `K-${n}`)
  const runs = await Promise.all(meetings.map(async (meeting, n) => {
    await Bun.sleep(Math.random() * 20_000)
    const runId = await begin(ask, meeting)
    const first = await askedIn(ask, runId)
    expect(['taken', 'late']).toContain((await say(ask, first, { floor: 'ground' })).body.outcome)
    const second = await askedIn(ask, runId, first)
    expect(['taken', 'late']).toContain((await say(ask, second, { floor: n % 2 ? 'first' : 'ground', people: n % 40 + 1 })).body.outcome)
    expect(await questionOf(ask, runId, second)).toBeNull()
    return runId
  }))
  isOver = true
  await Promise.all(falling)
  expect(falls).toBeGreaterThan(9)
  for (const [n, runId] of runs.entries()) {
    expect([meetings[n], (await ask(olga, 'GET', `/runs/${runId}`)).body.state]).toEqual([meetings[n], 'done'])
    const events = await eventsOf(ask, runId)
    // each question once, each answer once, and the room once. What was only read may have been read again
    expect(events.filter(({ type }) => type.startsWith('question.')).map(({ type }) => type)).toEqual(['question.asked', 'question.answered', 'question.asked', 'question.answered'])
    expect(events.filter(({ type, requestKey }) => type === 'action.done' && requestKey === 'book')).toHaveLength(1)
  }
  expect([...booked()].toSorted(([a], [b]) => a.localeCompare(b))).toEqual(meetings.map((meeting, n) => [meeting, { floor: n % 2 ? 'first' : 'ground', people: n % 40 + 1 }] as [string, { floor: string; people: number }]).toSorted(([a], [b]) => a.localeCompare(b)))
  console.info(`${falls} kills, ${bookings().length} calls of the write for ${meetings.length} bookings`)
})
