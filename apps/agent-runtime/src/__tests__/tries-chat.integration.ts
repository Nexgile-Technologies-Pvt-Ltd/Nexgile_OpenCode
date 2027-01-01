/**
 * Talking with an agent of a draft (CHT-6): a made-up Studio orders each message, the running program with its real engine answers it, and the finance
 * system and the model are made up. What the person sees while the answer is written, what the next message knows, and what a chat never reaches.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { systemClock } from '@nexgile/agent-runtime/clock'
import type { Clock } from '@nexgile/agent-runtime/contracts'
import { playedPerson } from '@nexgile/agent-runtime/people'
import { getPerson, getRun, listConversations, listInbox } from '@nexgile/agent-runtime/store'
import { MadeUpStudio } from '@nexgile/agent-runtime/studio-link/testing'
import { packPackage } from '@nexgile/agent-spec/release'
import { type StudioLinkAnswer, TRY_TOLD, type TryChat, TryProgress, TryResult, type TrySaid, type TryStep, TryToldInput } from '@nexgile/agent-spec/studio-link'
import type { Program } from '../program.ts'
import { readStudioCommand, studioCommand } from '../studio-command.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { helpdeskFiles, helpdeskIn, HelpdeskWorld, type Says, Talker } from './helpdesk.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(60_000)

const world = new HelpdeskWorld()
const DAY_MS = 86_400_000
let ahead = 0
const clock: Clock = {
  now: () => new Date(Date.now() + ahead),
  async waitUntil(time, signal) {
    while (clock.now() < time) await systemClock.waitUntil(new Date(Math.min(time.getTime() - ahead, Date.now() + 100)), signal)
  },
}
let t: TestInstallation
let program: Program
let studio: MadeUpStudio
let server: ReturnType<MadeUpStudio['serve']>
let olga: TestCaller

const draft = (...changes: Array<[path: string, from: string, to: string]>): Uint8Array => {
  const files = new Map([...helpdeskFiles()].map(([path, bytes]) => [path, new TextDecoder().decode(bytes)]))
  // a test talks with the agent, and one that nobody can talk with has none
  if (changes.some(([, from]) => from.startsWith('chat:'))) files.delete('tests/a-talk-about-a-refund.yaml')
  for (const [path, from, to] of changes) {
    // nothing stood there before: a new file
    if (from === '') files.set(path, to)
    else if (!files.get(path)!.includes(from)) throw new Error(`${path} has no ${from}`)
    else files.set(path, files.get(path)!.replace(from, () => to))
  }
  const packed = packPackage(new Map([...files].map(([path, text]) => [path, new TextEncoder().encode(text)])))
  if (!packed.ok) throw new Error(JSON.stringify(packed.problems))
  return packed.archive
}
const AGENT = 'agents/refunds.yaml'
const DRAFT = draft()

const start = () => t.start({ fetch: (url, init) => (String(url).startsWith(server.url) ? fetch(url, init) : world.fetch(url, init)), clock })
beforeAll(async () => {
  studio = new MadeUpStudio(clock)
  server = studio.serve()
  t = await createInstallation((text) => {
    const settings = world.settings(text)
      .replace('https://studio.example.com', `${server.url}\n  orders: [releases, try]`)
      .replace('sign_in: none } }', 'sign_in: none }, test: true }')
      .replace('    connections:\n', '    forTests: true\n    content: { places: { input: { email: hide, iban: refuse } } }\n    connections:\n')
    return settings.replace(/features: \[chat\]/, 'features: [chat, files, questions, organization_rules]').replace('areas:\n', `areas:
  quiet:
    name: Nobody talks here
    timeZone: Europe/Berlin
    forTests: true
    roles: { administrator: { people: [owner@acme.test] } }
`)
  }, undefined, { off: { quiet: ['chat'] } })
  program = await start()
  studio.codes.set('1111-BBBB-CCCC-DDDD', 'Acme GmbH')
  expect(await studioCommand(readStudioCommand(['pair', '--code', '1111-BBBB-CCCC-DDDD'])!, t.settings(), { out: () => {}, err: (text) => console.error(text) }, t.env)).toBe(0)
  await until('it is connected', () => studio.open === 1)
  olga = await addPerson(program, 'Olga', { finance: ['operator', 'auditor', 'employee', 'finance-lead', 'administrator'] })
})
afterAll(async () => {
  await t?.drop()
  await server?.stop()
  await world.stop()
})
beforeEach(() => {
  world.script = () => 'Good morning.'
  world.refunds.length = 0
  world.heard.length = 0
})

type Order = Parameters<MadeUpStudio['order']>[0] & { do: 'try' }
/** Sends a message, and gives the number of its order. */
const say = (text: string, chat: Partial<TryChat> = {}, more: Partial<Order> = {}, archive = DRAFT): string =>
  studio.order({ do: 'try', id: Bun.randomUUIDv7(), link: 7, area: 'finance', start: { agent: 'refunds' }, input: {}, chat: { text, as: { roles: ['employee'] }, ...chat }, ...more } as Order, archive)
const step = (id: string, key = 'answer'): TryStep | undefined => (studio.progress.get(id) ?? []).flatMap((one) => TryProgress.parse(one).steps).findLast((one) => one.key === key)
const words = (id: string): string => step(id)?.talk?.text ?? ''
const told = (id: string): TryToldInput | null => {
  const input = step(id, TRY_TOLD)?.input
  return input && 'value' in input ? TryToldInput.parse(input.value) : null
}
const answered = async (id: string): Promise<StudioLinkAnswer> => {
  await until('the order is answered', () => studio.answers.has(id), 30_000)
  return studio.answers.get(id)![0]!
}
const resultOf = async (id: string): Promise<TryResult> => {
  const answer = await answered(id)
  if ('failed' in answer) throw new Error(JSON.stringify(answer))
  return TryResult.parse(answer.result)
}
const failure = async (id: string) => (await answered(id)) as Extract<StudioLinkAnswer, { failed: unknown }>
const refusal = async (id: string): Promise<string> => {
  const answer = await failure(id)
  expect(answer.failed).toBe('input_refused')
  return answer.message
}
const tell = async (id: string, what: TrySaid): Promise<string | null> => {
  const number = studio.say(id, what)
  const heard = () => (studio.progress.get(id) ?? []).flatMap(({ said }) => said).find((one) => one.number === number)
  await until('the Runtime has heard it', () => heard() !== undefined)
  return heard()!.problem
}
const openAsk = (id: string) => step(id)?.asks.find(({ state }) => state === 'open')
const runOf = (id: string) => program.runtime.store.inArea('finance', (tx) => getRun(tx, id))

describe('a message to the agent of a draft', () => {
  test('its words are seen while the model writes them, with what the model was told, and the price is that of the record', async () => {
    let goesOn = () => {}
    world.script = () => ({ pieces: ['The shop ', 'is open ', 'until six ', () => new Promise<void>((go) => (goesOn = go)), 'in the evening.'], everyMs: 30 })
    const began = performance.now()
    const id = say('When are you open?')
    await until('the first words are there', () => words(id) !== '')
    expect(performance.now() - began).toBeLessThan(2_000)
    await until('they go on', () => words(id).startsWith('The shop is open until'))
    expect(step(id)).toMatchObject({ kind: 'agent', state: 'running', input: null, output: null, talk: { by: 'agent', sources: [], firstWordMs: expect.any(Number) } })
    await until('it says what the model was told', () => told(id) !== null)
    expect(told(id)).toMatchObject({ role: 'main', call: 1, instructions: expect.stringContaining('Never promise a refund that is not booked.'), messages: [{ by: 'person', text: expect.stringContaining('When are you open?') }] })
    expect(told(id)!.tools.map(({ name }) => name)).toContain('get-invoice')
    goesOn()

    const result = await resultOf(id)
    expect(result).toMatchObject({ state: 'done', output: null, problem: null })
    expect(words(id)).toBe('The shop is open until six in the evening.')
    const { talk, models } = step(id)!
    expect(talk!.firstWordMs).toBeGreaterThan(0)
    expect(talk!.firstWordMs!).toBeLessThan(Date.parse(result.endedAt) - Date.parse(result.startedAt))
    expect(models).toHaveLength(1)
    const run = await runOf(id)
    expect([result.costUsd, Number(result.costUsd) > 0]).toEqual([run!.costUsd, true])
    expect(run).toMatchObject({ isTest: true, isTry: true, workflow: 'chat:refunds' })
  })

  test('the next one goes on with what was said, also with another draft: the change is there without a release', async () => {
    const first = say('My name is Kim.')
    await resultOf(first)
    world.script = ({ asked, said }) => `${said.join(' ')} ${asked.length} messages`
    const changed = draft([AGENT, 'You are friendly and exact.', 'You are a pirate.'])
    const second = say('What is my name?', { after: first }, {}, changed)
    await resultOf(second)
    expect(words(second)).toBe('Good morning. 2 messages')
    expect(told(first)!.instructions).toContain('You are friendly and exact.')
    expect(told(second)!.instructions).toContain('You are a pirate.')
    expect(told(second)!.messages.map(({ by }) => by)).toEqual(['person', 'agent', 'person'])
    const third = say('And now?', { after: second })
    await resultOf(third)
    expect(told(third)!.instructions).toContain('You are friendly and exact.')
    const runs = await Promise.all([first, second, third].map(runOf))
    expect(new Set(runs.map((run) => run!.caseId)).size).toBe(1)
  })

  test('two models answer side by side, each in a chat of its own; when one fails, the other goes on', async () => {
    world.script = ({ asked }) => (asked.at(-1)!.includes('second') ? 'Both.' : 'One.')
    const [main, reserve] = [say('The first one'), say('The first one', {}, { model: 'reserve' })]
    await Promise.all([resultOf(main), resultOf(reserve)])
    expect([told(main)!.role, told(reserve)!.role]).toEqual(['main', 'reserve'])
    expect([step(main)!.models[0]!.model, step(reserve)!.models[0]!.model]).toEqual(['made-up', 'made-up-too'])
    let calls = 0
    world.script = () => (++calls === 1 ? { status: 400 } : 'I am still here.')
    const failed = say('The second one', { after: main })
    const lost = await resultOf(failed)
    expect(lost).toMatchObject({ state: 'failed', problem: { code: expect.any(String) } })
    const goes = say('The second one', { after: reserve }, { model: 'reserve' })
    expect(await resultOf(goes)).toMatchObject({ state: 'done' })
    expect(words(goes)).toBe('I am still here.')
    // the one that failed can be asked again
    world.script = ({ said }) => said.join('|')
    const again = say('The second one', { after: failed })
    await resultOf(again)
    expect(words(again)).toBe('One.|[There was no answer to this message.]')
  })

  test('the person who tries it answers for everybody; what is booked is booked in the system for tests, and the tool says how long it took', async () => {
    world.script = ({ answers }) => ([{ tool: 'get-invoice', input: { invoiceId: 'INV-1' } }, { tool: 'book-refund', input: { invoiceId: 'INV-1', amount: '120.00' } }] satisfies Says[] as Says[])[answers.length] ?? 'It is booked.'
    const id = say('Please pay INV-1 back.')
    await until('it asks', () => openAsk(id) !== undefined)
    expect(openAsk(id)).toMatchObject({ role: 'employee', about: { kind: 'approval', action: 'book-refund', input: { value: { amount: '120.00' } } } })
    // nobody of the area is asked, whatever their roles are
    const inbox = await program.runtime.store.inArea('finance', (tx) => listInbox(tx, { personId: olga.id, who: ['operator', 'employee', 'finance-lead', 'administrator'] }))
    expect(inbox).toEqual([])
    expect(world.refunds).toEqual([])
    // the time in which the person thinks about it says nothing about the model
    await Bun.sleep(1_200)
    expect(await tell(id, { do: 'decide', ask: openAsk(id)!.id, answer: 'yes', reason: null })).toBeNull()
    expect(await resultOf(id)).toMatchObject({ state: 'done' })
    expect(world.refunds).toMatchObject([{ invoiceId: 'INV-1', amount: '120.00' }])
    expect(words(id)).toBe('It is booked.')
    const { tools, models, talk } = step(id)!
    expect(talk!.waitedMs).toBeGreaterThanOrEqual(1_000)
    expect(talk!.firstWordMs! + talk!.waitedMs).toBeLessThanOrEqual(Date.parse(step(id)!.endedAt!) - Date.parse(step(id)!.startedAt!) + 1_000)
    expect(tools[1]!.ms).toBeLessThan(1_000)
    expect(tools).toMatchObject([{ id: 'get-invoice', state: 'done', ms: expect.any(Number), output: { value: { status: 'paid' } } }, { id: 'book-refund', state: 'done', ms: expect.any(Number) }])
    expect(models).toHaveLength(3)
    expect(told(id)).toMatchObject({ call: 3, messages: [{ by: 'person' }, { by: 'agent', tools: [{ name: 'get-invoice', input: { invoiceId: 'INV-1' } }] }, { by: 'tool' }, { by: 'agent' }, { by: 'tool' }] })
  })

  test('somebody plays a person with a name and an address: the agent hears it, the action books it, and without them somebody is made up (FIN-7)', async () => {
    const archive = draft([AGENT, 'chat:\n', 'chat:\n  knows: [name]\n'], ['ontology/actions/book-refund.yaml', '  required: [invoiceId, amount]', '    askedBy: { type: string, from_person: email }\n  required: [invoiceId, amount, askedBy]'])
    world.script = ({ answers }) => ([{ tool: 'get-invoice', input: { invoiceId: 'INV-1' } }, { tool: 'book-refund', input: { invoiceId: 'INV-1', amount: '120.00' } }] satisfies Says[] as Says[])[answers.length] ?? 'It is booked.'
    for (const [as, name, email] of [[{ name: 'Mia Member', email: 'mia.member@example.test' }, 'Mia Member', 'mia.member@example.test'], [{}, 'Somebody with the role employee', 'somebody@example.test']] as const) {
      world.refunds.length = 0
      const id = say('Please pay INV-1 back.', { as: { roles: ['employee'], ...as } }, {}, archive)
      await until('it asks', () => openAsk(id) !== undefined)
      expect(openAsk(id)).toMatchObject({ about: { action: 'book-refund', input: { value: { amount: '120.00', askedBy: email } } } })
      expect(await tell(id, { do: 'decide', ask: openAsk(id)!.id, answer: 'yes', reason: null })).toBeNull()
      expect(await resultOf(id)).toMatchObject({ state: 'done' })
      expect(world.refunds).toMatchObject([{ invoiceId: 'INV-1', askedBy: email }])
      expect(told(id)!.messages[0]).toMatchObject({ by: 'person', text: expect.stringContaining(`{"name":"${name}"}`) })
      expect(JSON.stringify(told(id))).not.toContain(email)
    }
  })

  test('who alone says yes to their own request is known by their role, as the package names it: a test out of this try holds that (own.only)', async () => {
    const archive = draft(['ontology/actions/book-refund.yaml', 'answers for it. }', 'answers for it., only: true }'])
    world.script = ({ answers }) => ([{ tool: 'get-invoice', input: { invoiceId: 'INV-1' } }, { tool: 'book-refund', input: { invoiceId: 'INV-1', amount: '120.00' } }] satisfies Says[] as Says[])[answers.length] ?? 'It is booked.'
    for (const as of [{ roles: ['employee'] }, { roles: ['employee'], name: 'Mia Member', email: 'mia.member@example.test' }]) {
      const id = say('Please pay INV-1 back.', { as }, {}, archive)
      await until('it asks', () => openAsk(id) !== undefined)
      expect(openAsk(id)).toMatchObject({ role: 'employee', own: true, about: { kind: 'approval', action: 'book-refund' } })
      expect(JSON.stringify(studio.progress.get(id))).not.toContain('try:as')
      expect(await tell(id, { do: 'decide', ask: openAsk(id)!.id, answer: 'yes', reason: null })).toBeNull()
      expect(await resultOf(id)).toMatchObject({ state: 'done' })
      expect(step(id)!.asks).toMatchObject([{ role: 'employee', own: true, state: 'given' }])
    }
    expect(world.refunds).toHaveLength(2)
  })

  test('a source of the answer names the tool that has read it, and where the document stands', async () => {
    world.script = ({ answers }) => (answers.length === 0 ? { tool: 'find-rules', input: { question: 'sends something back' } } : `Within 30 days. ${/\[source \d+\]/.exec(answers[0]!)![0]}`)
    const id = say('What are the rules when a customer sends something back?')
    await resultOf(id)
    const { talk, tools } = step(id)!
    expect(talk).toMatchObject({ text: 'Within 30 days. [source 1]', sources: [{ number: 1, tool: 'read:find-rules', key: tools[0]!.key, document: { address: expect.any(String), version: expect.any(String) } }] })
    world.script = ({ said }) => said.at(-1)!
    const next = say('Say it once more.', { after: id })
    await resultOf(next)
    expect(step(next)!.talk!.sources).toMatchObject([{ number: 1, tool: 'read:find-rules', key: null }])
  })

  test('a file comes with it, and the model reads its text', async () => {
    const id = say('What does the customer write?', { files: [{ name: 'note.txt', text: 'The chair is broken.' }] })
    await resultOf(id)
    expect(JSON.stringify(told(id)!.messages)).toContain('The chair is broken.')
    // one that somebody handed in comes from Studio, and is looked at like every other
    const kept = (name: string, bytes: Uint8Array) => {
      const file = { id: crypto.randomUUID(), bytes: bytes.length, digest: new Bun.CryptoHasher('sha256').update(bytes).digest('hex') }
      studio.handedIn.set(file.id, bytes)
      return { name, kept: file }
    }
    const letter = say('And here?', { after: id, files: [kept('letter.txt', new TextEncoder().encode('The table is broken too.'))] })
    await resultOf(letter)
    expect(JSON.stringify(told(letter)!.messages)).toContain('The table is broken too.')
    expect(await refusal(say('Look at this.', { files: [kept('program.exe', new TextEncoder().encode('MZ\u0000\u0001'))] }))).toContain('"program.exe"')
  })

  test('the tables of a file that comes with it can be asked, by a read of the draft that nobody has approved yet', async () => {
    const READ = new TextDecoder().decode(new Uint8Array(readFileSync(join(import.meta.dir, '../../../../packages/agent-spec/fixtures/v1/targets/ontology/reads/ask-targets.yaml'))))
    const asks = draft(
      ['connections.yaml', 'connections:', 'connections:\n  our-files: { kind: tables, title: Tables from files, access: itself }'],
      ['ontology/reads/ask-files.yaml', '', READ.replace('id: ask-targets', 'id: ask-files').replace('question: [target, office]', 'question: []').replace('state: approved', 'state: draft').replaceAll('sales-head', 'finance-lead')],
      ['policies/helpdesk.cedar', '[Action::"get-invoice", Action::"find-rules"]', '[Action::"get-invoice", Action::"find-rules", Action::"ask-files"]'],
      ['policies/helpdesk.cedar', 'action in [Action::"get-invoice", Action::"find-rules", Action::"book-refund"', 'action in [Action::"get-invoice", Action::"find-rules", Action::"ask-files", Action::"book-refund"'],
      [AGENT, 'tools: [', 'tools: [read:ask-files, '],
    )
    const ask = (query: string): typeof world.script => ({ answers }) => (answers.length === 0 ? { tool: 'ask-files', input: { query } } : `That is it. ${/\[source \d+\]/.exec(answers[0]!)?.[0] ?? answers[0]}`)
    world.script = ask('select shop, sum(amount) from takings group by shop order by shop')
    const id = say('What did each shop take?', { files: [{ name: 'takings.csv', text: 'Shop,Amount\nKiel,10.50\nBonn,4\nKiel,0.25\n' }] }, {}, asks)
    expect(await resultOf(id)).toMatchObject({ state: 'done', problem: null })
    expect(step(id)!.tools).toMatchObject([{ id: 'ask-files', state: 'done', output: { value: { rows: [['Bonn', '4'], ['Kiel', '10.75']] } } }])
    expect(JSON.stringify(told(id)!.messages)).toContain('## takings: takings.csv')
    // it is there for the next message too, with a second file beside it
    world.script = ask('select t.shop, c.boss from takings t join bosses c on t.shop = c.shop where t.amount = 4')
    const next = say('Who leads Bonn?', { after: id, files: [{ name: 'bosses.csv', text: 'Shop,Boss\nKiel,A\nBonn,B\n' }] }, {}, asks)
    await resultOf(next)
    expect(step(next)!.tools).toMatchObject([{ state: 'done', output: { value: { rows: [['Bonn', 'B']] } } }])
  })
})

describe('a stop', () => {
  test('ends the answer in the middle; what was written stays, and the next message knows that it was stopped', async () => {
    world.script = () => ({ pieces: ['One ', 'two ', 'three ', () => Bun.sleep(20_000), 'four'], everyMs: 30 })
    const id = say('Count to four.')
    await until('it has begun', () => words(id).startsWith('One two'))
    studio.stopOrder(id)
    await until('the run is over', async () => (await runOf(id))!.endedAt !== null)
    const { state, costUsd } = (await runOf(id))!
    expect(state).toBe('canceled')
    // what the model wrote until then is paid for: Studio hears of it after the stop
    expect(Number(costUsd)).toBeGreaterThan(0)
    await until('the last word is there', () => step(id)?.state === 'canceled')
    expect(studio.progress.get(id)!.at(-1)).toMatchObject({ costUsd, said: [] })
    expect(step(id)).toMatchObject({ costUsd, talk: { text: expect.stringMatching(/^One two/) } })
    expect(words(id)).not.toContain('four')
    expect(studio.answers.has(id)).toBe(false)
    world.script = ({ said }) => said.at(-1)!
    const next = say('How far were you?', { after: id })
    await resultOf(next)
    expect(words(next)).toMatch(/^One two[^]*\[This answer was stopped here\./)
  })

  test('the next message can come at once: it waits until the answer before it has ended', async () => {
    world.script = () => ({ pieces: ['One ', 'two ', () => Bun.sleep(20_000), 'three'], everyMs: 30 })
    const id = say('Count to three.')
    await until('it has begun', () => words(id) !== '')
    world.script = () => 'Good.'
    studio.stopOrder(id)
    const next = say('Enough.', { after: id })
    expect(await resultOf(next)).toMatchObject({ state: 'done' })
  })

  test('a message that comes while the one before is answered waits, and then knows the whole answer', async () => {
    world.script = ({ asked }) => (asked.at(-1)!.includes('Are you sure?') ? 'I am.' : { pieces: ['We are open ', () => Bun.sleep(1_500), 'until six.'], everyMs: 30 })
    const first = say('When are you open?')
    await until('it has begun', () => words(first) !== '')
    const second = say('Are you sure?', { after: first })
    await resultOf(first)
    await resultOf(second)
    expect(words(first)).toBe('We are open until six.')
    expect(told(second)!.messages.map(({ text }) => text).join('\n')).toContain('We are open until six.')
  })
})

describe('what cannot be', () => {
  test('an agent without "chat", somebody who may not talk with it, an empty message, and an area without the part: each says what to do', async () => {
    const files = helpdeskFiles()
    const text = new TextDecoder().decode(files.get(AGENT)!)
    const chat = /^chat:\n(?: .*\n)+/m.exec(text)![0]
    const silent = draft([AGENT, chat, ''])
    expect(await refusal(say('Hello', {}, {}, silent))).toBe('Nobody can talk with the agent "refunds": its file has no part "chat". Add it, and say there who may talk with it.')
    expect(await refusal(say('Hello', { as: { roles: ['auditor'] } }))).toBe('The agent "refunds" talks with "employee" only, and nobody of them writes here.')
    expect(await refusal(say(' \n '))).toBe('The message is empty.')
    expect(await refusal(say('Hello', {}, { area: 'quiet' }))).toBe('Nobody can talk with an agent in the area "quiet" yet: the settings of the Runtime do not switch on "chat" there.')
    expect(await failure(say('Hello', {}, { start: { agent: 'nobody' } }))).toEqual({ failed: 'package_refused', message: 'The draft has no agent "nobody".' })
    expect(await refusal(say('Hello', {}, { model: 'huge' }))).toBe('The settings of the Runtime name no model "huge" for the area "finance".')
  })

  test('a message behind one that is not there, that is of a try of a workflow, or that somebody else wrote', async () => {
    expect(await refusal(say('Hello', { after: Bun.randomUUIDv7() }))).toBe('The messages before this one are not kept here any more. Start a new chat.')
    const both = draft([AGENT, 'open_to: [role:employee]', 'open_to: [role:employee, role:finance-lead]'])
    const first = say('Hello', {}, {}, both)
    await resultOf(first)
    expect(await refusal(say('Hello', { after: first, as: { roles: ['finance-lead'] } }, {}, both))).toContain('somebody else wrote them')
  })

  test('the rules of the area hold: what it hides, no model reads, and what it refuses does not come in', async () => {
    const id = say('Write to kim@customer.test, please.')
    await resultOf(id)
    expect(JSON.stringify(told(id))).not.toContain('kim@customer.test')
    expect(world.heard.at(-1)!.asked.at(-1)).not.toContain('kim@customer.test')
    const heard = world.heard.length
    expect(await refusal(say('Pay to DE89 3704 0044 0532 0130 00.', { after: id }))).toContain('The rules of this area do not let this message in.')
    expect(world.heard).toHaveLength(heard)
    // the chat goes on behind the last message that came in
    expect(await resultOf(say('Then without.', { after: id }))).toMatchObject({ state: 'done' })
  })

  test('a message that is nothing for the agent is answered by the area, and the one who tries it reads why (GRD-5)', async () => {
    const head = helpdeskFiles().get('agent-package.yaml')!
    const line = new TextDecoder().decode(head).split('\n').find((one) => one.startsWith('name:'))!
    const limited = draft(['agent-package.yaml', line, `${line}\ncontent_rules:\n  only_topics: { topics: [{ name: Refunds, about: Money that goes back to a customer. }] }\n  sense: { says: What do you mean? }`])
    const id = say('asdkj qwe asdkj qwe zxmcn', {}, {}, limited)
    await resultOf(id)
    expect(step(id)).toMatchObject({ talk: { by: 'area', text: 'What do you mean?' }, fit: { became: 'held', sense: { why: 'random' }, topics: null } })
    expect(world.heard).toHaveLength(0)
    const next = say('Hello!', { after: id }, {}, limited)
    await resultOf(next)
    expect(step(next)).toMatchObject({ talk: { by: 'agent', text: 'Good morning.' }, fit: { became: 'goes_on', sense: null, topics: { is: 'talk', by: 'program', names: [] } } })
    // without rules nothing is said about it
    const free = say('Hello!')
    await resultOf(free)
    expect(step(free)!.fit).toBeUndefined()
  })

  test('the agent takes so many messages, and no more', async () => {
    const two = draft([AGENT, 'max_turns: 100', 'max_turns: 2'])
    const first = say('One', {}, {}, two)
    await resultOf(first)
    const second = say('Two', { after: first }, {}, two)
    await resultOf(second)
    expect(await refusal(say('Three', { after: second }, {}, two))).toBe('A conversation with this agent has at most 2 messages. Begin a new one.')
  })
})

describe('what is left of it', () => {
  test('it stands in no list of conversations, and nobody opens it by its number', async () => {
    const id = say('Hello')
    await resultOf(id)
    const { store } = program.runtime
    expect(await store.inArea('finance', (tx) => listConversations(tx, {}))).toEqual([])
    const conversation = (await store.inArea('finance', (tx) => listConversations(tx, { personId: 'try:as:employee' })))[0]!.id
    for (const path of [`/conversations?whose=all`, '/conversations']) expect((await call(program, olga, 'GET', `/api/v1/areas/finance${path}`)).body.conversations).toEqual([])
    expect((await call(program, olga, 'GET', `/api/v1/areas/finance/conversations/${conversation}/messages`)).status).toBe(404)
  })

  test('no try goes on with a conversation of an employee, and none says that there is one', async () => {
    await helpdeskIn(program)
    const real = new Talker(() => program, olga)
    const begun = await real.begin('Is this between us?')
    await real.answer(begun)
    expect(await refusal(say('What was said here?', { after: begun.run }))).toBe('The messages before this one are not kept here any more. Start a new chat.')
  })

  test('a program that is started again goes on with the answer', async () => {
    world.script = ({ answers }) => (answers.length === 0 ? { tool: 'book-refund', input: { invoiceId: 'INV-1', amount: '20.00' } } : 'It is booked.')
    const id = say('Please pay 20 of INV-1 back.')
    await until('it asks', () => openAsk(id) !== undefined)
    await program.stop()
    studio.progress.delete(id)
    program = await start()
    studio.endLeases()
    await until('it asks still', () => openAsk(id) !== undefined)
    expect(await tell(id, { do: 'decide', ask: openAsk(id)!.id, answer: 'yes', reason: null })).toBeNull()
    expect(await resultOf(id)).toMatchObject({ state: 'done' })
    expect([words(id), world.refunds.length]).toEqual(['It is booked.', 1])
  })

  test('after 30 days its words are gone, and nobody goes on with it', async () => {
    const id = say('Hello')
    await resultOf(id)
    const named = playedPerson(['employee'], { name: 'Kim Kept' })
    await resultOf(say('Hello', { as: { roles: ['employee'], name: 'Kim Kept' } }))
    expect(await program.runtime.store.asAdministrator((tx) => getPerson(tx, named.id))).toMatchObject({ name: 'Kim Kept' })
    ahead += 31 * DAY_MS
    try {
      await until('it is deleted', async () => {
        const row = await runOf(id)
        const [left] = await program.runtime.store.inArea('finance', (tx) => listConversations(tx, { personId: 'try:as:employee' }))
        return row === null || left === undefined
      }, 30_000)
      await until('the name that somebody typed is deleted', async () => (await program.runtime.store.asAdministrator((tx) => getPerson(tx, named.id)))?.email === null)
      expect(await program.runtime.store.asAdministrator((tx) => getPerson(tx, named.id))).toMatchObject({ name: '', email: null })
      expect(await refusal(say('Hello again', { after: id }))).toBe('The messages before this one are not kept here any more. Start a new chat.')
    } finally {
      ahead = 0
    }
  })
})
