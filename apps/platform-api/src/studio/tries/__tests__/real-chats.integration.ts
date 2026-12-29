/**
 * CHT-6 with the real program of `apps/agent-runtime`: a person in Studio talks with the agent of the help desk example, with two models side by side. The Runtime
 * speaks with platform-api over a real port, and its answers go through the real engine and gateway to a made-up model and a made-up finance system.
 * Run by `bun run test:platform studio/tries/__tests__/real-chats` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import { runTests } from '@nexgile/agent-runtime/evals'
import { readPackage } from '@nexgile/agent-spec/files'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import type { TrySaid, TryStep } from '@nexgile/agent-spec/studio-link'
import { getRun } from '@nexgile/agent-runtime/store'
import { StudioRuntimeList, StudioRuntimeMade, StudioTryChat, StudioTryLook, type StudioTry, type StudioTryMessage } from '@nexgile/platform-client'
import { helpdeskFiles, HelpdeskWorld, type Says } from '../../../../../agent-runtime/src/__tests__/helpdesk.ts'
import { createInstallation, type TestInstallation } from '../../../../../agent-runtime/src/__tests__/test-program.ts'
import { until } from '../../../../../agent-runtime/src/__tests__/test-runs.ts'
import { startBenchWorld } from '../../../../../agent-runtime/src/package-tests/__tests__/bench-world.ts'
import type { ToolCall } from '../../../../../agent-runtime/src/package-tests/__tests__/scripted-model.ts'
import type { Program } from '../../../../../agent-runtime/src/program.ts'
import { readStudioCommand, studioCommand } from '../../../../../agent-runtime/src/studio-command.ts'
import { orgsWorld, twoOrgs, type OrgsWorld, type TwoOrgContext } from '../../../../test/helpers/two-orgs.ts'

setDefaultTimeout(60_000)

const FLAG = 'studio.gaps.cht'
const world = new HelpdeskWorld()
let w: OrgsWorld
let c: TwoOrgContext
let server: ReturnType<typeof Bun.serve>
let t: TestInstallation
let program: Program
let isOver = false
let runtimeId = ''
let projectId = ''

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'cht6real')
  w.clock.now = Date.now()
  await w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values (${FLAG}, ${{ enabled: true, percent: 100 }}::jsonb, now(), 'test')`
  await w.deps.flags.refresh()
  server = Bun.serve({
    port: 0, hostname: '127.0.0.1', idleTimeout: 0,
    fetch(request) {
      const { pathname, search } = new URL(request.url)
      return w.fetch(`http://api.test${pathname}${search}`, { method: request.method, headers: request.headers, signal: request.signal, ...(request.method !== 'GET' && { body: request.body }) })
    },
  })
  t = await createInstallation((text) => world.settings(text)
    .replace('https://studio.example.com', `http://127.0.0.1:${server.port}\n  orders: [releases, try]`)
    .replace('sign_in: none } }', 'sign_in: none }, test: true }')
    .replace('    connections:\n', '    forTests: true\n    connections:\n'))
  const studio = `http://127.0.0.1:${server.port}`
  program = await t.start({ fetch: (url, init) => (String(url).startsWith(studio) ? fetch(url, init) : world.fetch(url, init)) })
  const { runtime, pairing } = StudioRuntimeMade.parse((await w.call(c.members.A.admin, 'POST', `/api/v1/orgs/${c.orgA.id}/studio/runtimes`, { name: 'Nordstern' })).body)
  runtimeId = runtime.id
  expect(await studioCommand(readStudioCommand(['pair', '--code', pairing.code])!, t.settings(), { out: () => {}, err: (text) => console.error(text) }, t.env)).toBe(0)
  await until('Studio knows that one can talk there', async () => StudioRuntimeList.parse((await w.call(c.members.A.viewer, 'GET', `/api/v1/orgs/${c.orgA.id}/studio/runtimes`)).body).runtimes[0]!.areas.some(({ chat }) => chat))
  const files = [...helpdeskFiles()].map(([path, bytes]) => ({ path, content: new TextDecoder().decode(bytes) }))
  const made = await w.call(c.members.A.editor, 'POST', `/api/v1/orgs/${c.orgA.id}/studio/projects`, { title: 'Help desk', files })
  expect([made.status, made.text.slice(0, 300)]).toEqual([201, expect.any(String)])
  projectId = made.body.id
}, 120_000)
beforeEach(() => {
  w.clock.now = Math.max(w.clock.now + 61_000, Date.now())
  world.refunds.length = 0
  world.heard.length = 0
})
afterAll(async () => {
  if (!isOver) await t?.drop()
  await w?.deps.studioLink.close()
  await server?.stop(true)
  await world.stop()
  await w?.close()
}, 60_000)

const tries = (rest = '') => `/api/v1/orgs/${c.orgA.id}/studio/projects/${projectId}/tries${rest}`
const AS = { roles: ['employee'] }
async function send(chat: StudioTryMessage, { models = [null], version = 1 }: { models?: Array<string | null>; version?: number } = {}): Promise<StudioTry[]> {
  const res = await w.call(c.members.A.editor, 'POST', tries(), { runtimeId, area: 'finance', version, start: { kind: 'agent', id: 'refunds' }, models, chat })
  expect([res.status, res.status === 201 ? '' : res.text]).toEqual([201, ''])
  return res.body.tries as StudioTry[]
}
const read = async (id: string) => StudioTryChat.parse((await w.call(c.members.A.viewer, 'GET', tries(`/chats/${id}`))).body)
/** Looks as the page does, until this holds of the step that answers. */
async function sees(id: string, what: string, holds: (step: TryStep | undefined, look: StudioTryLook) => boolean): Promise<StudioTryLook> {
  let last: StudioTryLook
  await until(what, async () => {
    await Bun.sleep(100)
    last = StudioTryLook.parse((await w.call(c.members.A.viewer, 'GET', tries(`/${id}?after=0`))).body)
    return holds(last.steps.map(({ step }) => step as unknown as TryStep).find(({ key }) => key === 'answer'), last)
  }, 30_000)
  return last!
}
const over = (id: string) => sees(id, 'the answer is over', (_, look) => look.try.endedAt !== null && !look.more)
const recorded = async (id: string) => (await program.runtime.store.inArea('finance', (tx) => getRun(tx, id)))!.costUsd

test('two models read the same message: the first word is there within two seconds of pressing send, and each has its own answer, price and times', async () => {
  world.script = () => ({ pieces: ['A lamp ', 'can be ', 'returned ', 'within ', '30 days.'], everyMs: 150 })
  // a computer that does other things too can be late once
  const tookMs: number[] = []
  let last: StudioTry | undefined
  for (const text of ['Can I send a lamp back?', 'And a table?']) {
    const began = performance.now()
    const sent = await send({ text, ...(last ? { after: last.group } : { as: AS }) }, { models: ['main', 'reserve'] })
    await Promise.all(sent.map(({ id }) => sees(id, 'the first word is there', (step) => (step?.talk?.text ?? '') !== '')))
    tookMs.push(performance.now() - began)
    await Promise.all(sent.map(({ id }) => over(id)))
    last = sent[0]
  }
  expect(Math.min(...tookMs)).toBeLessThan(2_000)
  const { turns } = await read(last!.chat!.id)
  expect(turns.map(({ tries: both }) => both.length)).toEqual([2, 2])
  for (const { try: one, look } of turns.flatMap(({ tries: both }) => both)) {
    const talk = (look!.steps[0]!.step as unknown as TryStep).talk!
    expect([one.state, talk.text]).toEqual(['done', 'A lamp can be returned within 30 days.'])
    expect(talk.firstWordMs).toBeLessThan(2_000)
    expect(one.costUsd).toBe(await recorded(one.id))
  }
})

test('twenty messages: the price that Studio shows is that of the record of the Runtime, to the last digit', async () => {
  world.script = ({ answers, asked }): Says => (asked.length % 3 === 0 && answers.length === 0 ? { tool: 'get-invoice', input: { invoiceId: 'INV-1' } } : `This is answer ${asked.length}.`)
  let after: string | undefined
  const all: string[] = []
  for (let n = 1; n <= 20; n++) {
    const [one] = await send({ text: `Question ${n}`, ...(after ? { after } : { as: AS }) })
    after = one!.group
    all.push(one!.id)
    await over(one!.id)
    // one person may not start more than 30 in a minute, and the tests before this one count
    w.clock.now += 5_000
  }
  const { turns } = await read(all[0]!)
  const shown = turns.map(({ tries: [one] }) => one!.try.costUsd)
  expect(shown).toHaveLength(20)
  expect(shown).toEqual(await Promise.all(all.map(recorded)))
  expect(new Set(shown).size).toBeGreaterThan(1)
  // one conversation: the last messages as they were said
  expect(world.heard.at(-1)!.asked.at(-1)).toContain('Question 20')
  expect(world.heard.at(-1)!.asked.at(-2)).toContain('Question 19')
}, 120_000)

test('a change in the project is in the next message, without a release', async () => {
  world.script = ({ said }) => `Answer ${said.length + 1}.`
  const [first] = await send({ text: 'Hello', as: AS })
  await over(first!.id)
  const content = new TextDecoder().decode(helpdeskFiles().get('agents/refunds.yaml'))
  const sentence = 'Never promise a refund that is not booked.'
  expect(content).toContain(sentence)
  const saved = await w.call(c.members.A.editor, 'POST', `/api/v1/orgs/${c.orgA.id}/studio/projects/${projectId}/versions`, { base: 1, files: [{ path: 'agents/refunds.yaml', content: content.replace(sentence, 'Say good night at the end.') }], deleted: [], message: '' })
  expect(saved.status).toBe(200)
  const [second] = await send({ text: 'And now?', after: first!.group }, { version: 2 })
  const told = (look: StudioTryLook) => (look.steps.map(({ step }) => step as unknown as TryStep).find(({ key }) => key === 'answer@told')!.input as { value: { instructions: string; messages: Array<{ by: string }> } }).value
  const [before, now] = [told(await over(first!.id)), told(await over(second!.id))]
  expect([before.instructions.includes(sentence), now.instructions.includes(sentence), now.instructions.includes('Say good night at the end.')]).toEqual([true, false, true])
  expect(now.messages.map(({ by }) => by)).toEqual(['person', 'agent', 'person'])
})

test('whoever tries it says yes for everybody, and only the system for tests books it', async () => {
  world.script = ({ answers }): Says => {
    if (answers.length === 0) return { tool: 'get-invoice', input: { invoiceId: 'INV-1' } }
    return answers.length === 1 ? { tool: 'book-refund', input: { invoiceId: 'INV-1', amount: '120.00' } } : 'It is booked.'
  }
  const [one] = await send({ text: 'Please pay INV-1 back.', as: AS })
  const asked = await sees(one!.id, 'it asks', (step) => step?.asks.some(({ state }) => state === 'open') ?? false)
  const ask = asked.steps.map(({ step }) => step as unknown as TryStep).flatMap(({ asks }) => asks)[0]!
  expect(ask).toMatchObject({ role: 'employee', about: { kind: 'approval', action: 'book-refund' } })
  expect(world.refunds).toEqual([])
  const what: TrySaid = { do: 'decide', ask: ask.id, answer: 'yes', reason: null }
  expect((await w.call(c.members.A.editor, 'POST', tries(`/${one!.id}/say`), { what })).status).toBe(201)
  expect((await over(one!.id)).try.state).toBe('done')
  expect(world.refunds).toMatchObject([{ invoiceId: 'INV-1', amount: '120.00' }])
})

test('a stop holds at once: what was written stays, and the next message is answered', async () => {
  let goesOn = () => {}
  world.script = () => ({ pieces: ['The first ', 'words ', 'are here ', () => new Promise<void>((go) => (goesOn = go)), 'and the rest.'] })
  const [one] = await send({ text: 'Tell me everything.', as: AS })
  await sees(one!.id, 'the first words are there', (step) => (step?.talk?.text ?? '').includes('words'))
  const at = performance.now()
  expect((await w.call(c.members.A.editor, 'POST', tries(`/${one!.id}/stop`))).body.state).toBe('stopped')
  expect(performance.now() - at).toBeLessThan(1_000)
  world.script = ({ said }) => `Before: ${said.at(-1)}`
  const [next] = await send({ text: 'Shorter, please.', after: one!.group })
  await over(next!.id)
  goesOn()
  const { turns } = await read(one!.id)
  const words = turns.map(({ tries: [only] }) => (only!.look!.steps[0]!.step as unknown as TryStep).talk!.text)
  expect(words[0]).toStartWith('The first words')
  expect(words[1]).toStartWith('Before: The first words')
  expect(turns.map(({ tries: [only] }) => only!.try.state)).toEqual(['stopped', 'done'])
  // what was written until the stop is paid for, and both sides say how much
  const costUsd = await recorded(one!.id)
  expect(Number(costUsd)).toBeGreaterThan(0)
  const told = async () => (await read(one!.id)).turns[0]!.tries[0]!
  await until('Studio has heard how it ended', async () => (await told()).try.costUsd !== '0')
  expect(await told()).toMatchObject({ try: { costUsd }, look: { steps: expect.arrayContaining([expect.objectContaining({ step: expect.objectContaining({ key: 'answer', state: 'canceled', costUsd }) })]) } })
})

test('one of two models fails: the other answers, and the one that failed can be asked again alone', async () => {
  let calls = 0
  world.script = () => (++calls === 1 ? { status: 400 } : 'I am here.')
  const sent = await send({ text: 'Is anybody there?', as: AS }, { models: ['main', 'reserve'] })
  await Promise.all(sent.map(({ id }) => over(id)))
  const states = (await read(sent[0]!.id)).turns[0]!.tries.map(({ try: { model, state }, look }) => ({ model, state, problem: look!.result?.problem }))
  expect(states.map(({ state }) => state).sort()).toEqual(['done', 'failed'])
  const lost = states.find(({ state }) => state === 'failed')!
  expect(lost.problem).toMatchObject({ code: expect.any(String), message: expect.any(String) })
  const [again] = await send({ text: 'Is anybody there?', after: sent[0]!.group }, { models: [lost.model] })
  expect((await over(again!.id)).try.state).toBe('done')
})

/** The page makes the file (apps/web). Its own types want a browser, so what is needed of them stands here. */
const PAGE = '../../../../../web/src/studio/try/chat/chat-test.ts'
interface MakesTests {
  testedTurns(turns: readonly unknown[]): Array<{ group: string }>
  proposedFor(turn: { group: string }, model: Pick<AgentPackage, 'reads'>): unknown
  chatTestOf(pkg: { model: AgentPackage; files: ReadonlyMap<string, unknown> }, chat: { agent: string; roles: readonly string[] }, turns: readonly unknown[], wanted: ReadonlyMap<string, unknown>, title: string, kept: () => null): { path: string; text: { ok: true; text: string } | { ok: false } }
}
// the last one: a process has one engine, so the program that answered in Studio ends before the tests of the package run
test('a test that the page makes of a conversation passes at once, and fails when the sentence that matters is taken out of the instructions', async () => {
  const [RULES, REFUND] = ['A customer sends a lamp back. What are the rules?', 'Please pay INV-1 back.']
  const MATTERS = 'Say where each fact stands.'
  const says = (said: string, answers: readonly string[], isTold: boolean): string | ToolCall => {
    const of = isTold ? ` ${/\[source \d+\]/.exec(answers.join('\n'))?.[0]}` : ''
    if (said.includes(RULES)) return answers.length === 0 ? { tool: 'find-rules', input: { question: 'How long can a lamp be returned?' } } : `It can go back within 30 days.${of}`
    if (answers.length === 0) return { tool: 'get-invoice', input: { invoiceId: 'INV-1' } }
    return answers.length === 1 ? { tool: 'book-refund', input: { invoiceId: 'INV-1', amount: '120.00' } } : `120.00 EUR are on their way.${of}`
  }
  world.script = ({ asked, answers }): Says => says(asked.at(-1)!, answers, true)
  const [first] = await send({ text: RULES, as: AS })
  await over(first!.id)
  const [second] = await send({ text: REFUND, after: first!.group })
  const asked = await sees(second!.id, 'it asks', (step) => step?.asks.some(({ state }) => state === 'open') ?? false)
  const ask = asked.steps.flatMap(({ step }) => (step as unknown as TryStep).asks)[0]!
  await w.call(c.members.A.editor, 'POST', tries(`/${second!.id}/say`), { what: { do: 'decide', ask: ask.id, answer: 'yes', reason: null } satisfies TrySaid })
  await over(second!.id)

  const chat = await read(first!.id)
  const files = helpdeskFiles()
  const { testedTurns, proposedFor, chatTestOf } = (await import(PAGE)) as MakesTests
  const turns = testedTurns(chat.turns.map(({ tries: [one], ...turn }) => ({ ...turn, answer: { try: one!.try, seen: { ...one!.look, try: one!.try, steps: one!.look!.steps.map(({ step }) => step) } } })))
  const model = packageOf(files)
  const made = chatTestOf({ model, files }, { agent: chat.agent, roles: chat.as.roles }, turns, new Map(turns.map((turn) => [turn.group, proposedFor(turn, model)])), 'The rules and a refund', () => null)
  if (!made.text.ok) throw new Error(JSON.stringify(made.text))
  expect(made.text.text).toContain('has: [30 days]')

  await t.drop()
  isOver = true
  const booked = world.refunds.length
  const bench = await startBenchWorld()
  bench.model.script = ({ system, asked: said, answers }) => {
    const one = says(said.at(-1)!, answers, system.includes(MATTERS))
    return typeof one === 'string' ? { says: one } : one
  }
  const runs = bench.bench()
  try {
    const results = async (change: (text: string) => string) => {
      const changed = new Map([...files].filter(([path]) => !path.startsWith('tests/')).map(([path, bytes]) => [path, new TextEncoder().encode(change(new TextDecoder().decode(bytes)))]))
      return (await runTests(runs, packageOf(changed.set(made.path, new TextEncoder().encode(made.text.ok ? made.text.text : ''))))).results.map(({ result, problem, failures }) => ({ result, problem, failures }))
    }
    expect(await results((text) => text)).toMatchObject([{ result: 'passed' }])
    expect(await results((text) => text.replace(` ${MATTERS}`, ''))).toMatchObject([{ result: 'failed', failures: expect.any(Array) }])
    expect(world.refunds).toHaveLength(booked)
  } finally {
    await runs.close()
    await bench.stop()
  }
}, 120_000)

function packageOf(files: ReadonlyMap<string, Uint8Array>): AgentPackage {
  const pkg = readPackage(files)
  if (!pkg.ok) throw new Error(pkg.problems.map(({ file, message }) => `${file}: ${message}`).join('\n'))
  return pkg.package.model
}
