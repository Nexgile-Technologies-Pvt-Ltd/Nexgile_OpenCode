/**
 * What was done with the memory of an area lately, and what an agent would get from it, through HTTP and beside real runs (REM-3, #2167). The rules
 * themselves: packages/agent-runtime/src/agent-memory/__tests__/calls.integration.ts and kinds.integration.ts.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { fillMemory } from '@nexgile/agent-runtime/agent-memory'
import { type ScriptAnswer, startScriptedModel } from '../package-tests/__tests__/scripted-model.ts'
import type { Program } from '../program.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { memoryLetters } from './proposing-letters.ts'
import { lettersIn } from './quality-world.ts'
import { createInstallation, quietSignInService, type TestInstallation, withFeatures } from './test-program.ts'

const AREA = '/api/v1/areas/finance'
const DAY_MS = 86_400_000
const model = startScriptedModel()
/** What the agent was given, by its letter. */
const told = new Map<string, string>()
/** `warranty`: of the people, only operators. `strategy`: the agent of the letters has none of it, and auditors do not see it either. `price`: only another agent has it. */
const KINDS = '{ warranty: { words: [warranty], roles: [operator] }, strategy: { words: [strategy], agents: [plans/planner], roles: [operator] }, price: { words: [price], agents: [plans/planner] } }'
const settings = (text: string): string =>
  `${withFeatures('memory')(text).replace(/^( {4})timeZone: Europe/m, `$1memory: { kinds: ${KINDS}, health: false }\n$1timeZone: Europe`)}models:\n  exchangeRates: { EUR: "1.10" }\n  connections:\n    own: { kind: openai-compatible, address: "${model.url}", key: none }\n  areas:\n    finance:\n      main: { connection: own, model: made-up, prices: { input: "1.00", output: "2.00" } }\n`
let t: TestInstallation
let program: Program
const who = {} as Record<'olga' | 'aldo' | 'bob' | 'grace' | 'crm', TestCaller>

beforeAll(async () => {
  model.script = (request): ScriptAnswer => {
    const [memory] = request.answers
    if (request.system.startsWith('An agent has just worked on a case.')) return { says: { facts: [] } }
    if (memory === undefined) return { tool: 'recall', input: { words: String(request.input.letter) } }
    told.set(String(request.input.letter), memory)
    return { says: { answer: 'Thank you.' } }
  }
  t = await createInstallation(settings)
  program = await t.start({ fetch: ((url, init) => (String(url).startsWith(model.url) ? fetch(url, init) : quietSignInService(url, init))) as typeof quietSignInService })
  await lettersIn(program, memoryLetters())
  who.olga = await addPerson(program, 'Olga', { finance: ['operator'] })
  who.aldo = await addPerson(program, 'Aldo', { finance: ['auditor'] })
  who.bob = await addPerson(program, 'Bob', { finance: ['administrator', 'builder', 'approver', 'employee'] })
  who.grace = await addPerson(program, 'Grace', { sales: ['operator', 'auditor'] })
  who.crm = await addKey(program, 'finance', 'memory', { memory: { read: ['customer'], write: ['customer'] }, name: 'crm' })
}, 60_000)
afterAll(async () => {
  await t?.drop()
  await model.stop()
})
beforeEach(async () => {
  await t.owner`delete from agent_memory_calls`
  await t.owner`delete from agent_memories`
})

const get = async (path: string, caller = who.olga) => (await call(program, caller, 'GET', `${AREA}${path}`)).body
const tryIt = async (body: object, caller = who.olga) => {
  const { status, body: said } = await call(program, caller, 'POST', `${AREA}/memory-try`, { package: 'letters', agent: 'writer', ...body })
  return status === 200 ? said : [status, said.error.fields?.map(({ field }: { field: string }) => field) ?? said.error.code]
}
async function remember(value: string, texts: readonly string[], agent = 'writer'): Promise<void> {
  const { store, clock, content, settings: of } = program.runtime
  await fillMemory({ store, clock, content, keys: of.encryptionKeys, rulesOf: () => of.areas.find(({ id }) => id === 'finance')!.memory }, 'finance', texts.map((text) => ({ package: 'letters', agent, about: { field: 'customer', value }, text, keepMs: DAY_MS })))
  // as the words of the settings say it when an agent writes them
  for (const kind of ['warranty', 'strategy', 'price']) {
    await t.owner`update agent_memory_state s set kind = ${kind}, kind_by = 'rule' from agent_memory_entries e where e.memory_id = s.memory_id and e.number = s.number and e.text ilike ${`%${kind}%`}`
  }
}
async function letter(number: string, text: string): Promise<string> {
  const { status, body } = await call(program, who.olga, 'POST', `${AREA}/workflows/letter/runs`, { input: { number, letter: text } })
  if (status !== 201) throw new Error(`${status} ${JSON.stringify(body)}`)
  for (const last = Date.now() + 20_000; ; await Bun.sleep(30)) {
    const { body: run } = await call(program, who.olga, 'GET', `${AREA}/runs/${body.runId}`)
    if (run.run?.endedAt ?? run.endedAt) return body.runId
    if (Date.now() > last) throw new Error('The run does not end.')
  }
}
const send = (entries: object[]) => call(program, who.crm, 'POST', `${AREA}/memory-entries`, { entries })
const sent = (customer: string, text: string, more: object = {}) => ({ owner: { customer }, kind: 'agreement', text, key: crypto.randomUUID(), source: 'CRM', ...more })

describe('a try', () => {
  const TEXTS = ['Wants letters on paper.', 'Pays within 30 days.', 'Has three shops in Bern.', 'The delivery goes to the back door.', 'Two years of warranty.', 'Our strategy is to sell more.', 'Pays a price of 12 EUR.']
  const QUESTIONS = ['How long may this customer take to pay?', 'Where does the delivery go?', 'What about the warranty?', 'letters', 'zebra', 'shops in Bern and the back door']

  test('gives what the agent gets in its run right after it, in the same order, and keeps nothing', async () => {
    await remember('C-1', TEXTS)
    expect((await send([sent('C-1', 'Has a credit limit of 5,000 EUR.'), sent('C-2', 'Is somebody else.')])).status).toBe(200)
    expect((await get('/memory-try')).agents).toEqual([{ package: 'letters', agent: 'writer', title: 'Answers letters', field: 'customer' }])
    const rows = async () => JSON.stringify([await t.owner`select * from agent_memory_state order by memory_id, number`, await t.owner`select * from agent_memory_calls order by id`, await t.owner`select count(*) from area_events`])
    for (const words of QUESTIONS) {
      const before = await rows()
      const tried = await tryIt({ about: 'C-1', words })
      expect(await rows()).toBe(before)
      const run = await letter('C-1', words)
      // what the agent has read, in its order
      const heard = told.get(words)!
      const texts: string[] = tried.entries.map(({ entry }: { entry: { text: string } }) => entry.text)
      const places = texts.map((text) => heard.indexOf(text))
      expect(places).not.toContain(-1)
      expect(places).toEqual(places.toSorted((one, other) => one - other))
      for (const text of [...TEXTS, 'Has a credit limit of 5,000 EUR.', 'Is somebody else.']) expect([words, text, heard.includes(text)]).toEqual([words, text, texts.includes(text)])
      expect(heard).not.toContain('strategy')
      // and the log says the same of the run
      const [{ calls: [looked] }] = [await get('/memory-calls?did=read')]
      expect(looked).toMatchObject({ by: 'agent', who: null, package: 'letters', agent: 'writer', run, did: 'read', why: '', count: texts.length })
      expect(looked.case).toBeString()
      expect(looked.entries.map(({ text }: { text: string }) => text)).toEqual(texts)
    }
    const { entries, all, without, leftOut } = await tryIt({ about: 'C-1', words: 'How long may this customer take to pay?' })
    expect([all, without, leftOut]).toEqual([6, 'no_model', [{ kind: 'price', entries: 1 }, { kind: 'strategy', entries: 1 }]])
    for (const { score, weight } of entries) {
      expect(score.score).toBeCloseTo((score.fits ?? 1) * score.worth * score.age, 6)
      expect(weight).toMatchObject({ importance: expect.any(String), fades: expect.any(String), age: score.age })
    }
    expect(entries.find(({ entry }: { entry: { text: string } }) => entry.text.includes('credit')).entry.program).toEqual({ source: 'CRM' })
    // without words, the newest come
    expect((await tryIt({ about: 'C-1' })).entries.map(({ by }: { by: string | null }) => by)).toEqual(Array(6).fill(null))
    expect(await tryIt({ about: 'C-404', words: 'anything' })).toEqual({ entries: [], all: 0, without: null, leftOut: [] })
  }, 60_000)

  test('whoever may not see entries of a kind learns only that the agent gets one', async () => {
    await remember('C-3', TEXTS)
    const seen = await tryIt({ about: 'C-3', words: 'warranty' }, who.aldo)
    expect(seen.entries[0]).toMatchObject({ entry: null, weight: null, score: { score: expect.any(Number) } })
    expect(seen.entries.slice(1).every(({ entry }: { entry: object | null }) => entry !== null)).toBe(true)
    // the name of the kind is hidden, too
    expect(seen.leftOut).toEqual([{ kind: 'price', entries: 1 }, { kind: null, entries: 1 }])
    expect(JSON.stringify(seen)).not.toMatch(/warranty|strategy/)
  })

  test('says what is wrong with a request, and who may not ask', async () => {
    expect(await tryIt({ words: 'x' })).toEqual([400, ['about']])
    expect(await tryIt({ about: '  ', words: 'x' })).toEqual([400, ['about']])
    expect(await tryIt({ about: 'C-1', words: 'x'.repeat(301) })).toEqual([400, ['words']])
    expect(await tryIt({ about: 'C-1', agent: 'nobody' })).toEqual([404, 'not_found'])
    for (const [caller, status] of [[who.bob, 403], [who.grace, 404]] as const) {
      expect((await call(program, caller, 'POST', `${AREA}/memory-try`, { package: 'letters', agent: 'writer', about: 'C-1' })).status).toBe(status)
      for (const path of ['memory-try', 'memory-calls', 'memory-activity']) expect((await call(program, caller, 'GET', `${AREA}/${path}`)).status).toBe(status)
    }
  })
})

describe('what was done lately', () => {
  test('by an agent, a program and a person, in numbers and in the log', async () => {
    await remember('C-5', ['Wants letters on paper.', 'Two years of warranty.'])
    await letter('C-5', 'Do I get letters on paper?')
    await send([sent('C-5', '30 days to pay.'), sent('C-5', 'x', { kind: 'animal' })])
    await call(program, who.crm, 'GET', `${AREA}/memory-entries?customer=C-5`)
    const memory = (await get('/memory?search=C-5&agent=writer')).memories[0].id
    const { entries } = await get(`/memory/${memory}`)
    const paper = entries.find(({ versions: [newest] }: { versions: Array<{ text: string }> }) => newest!.text.includes('paper'))
    expect((await call(program, who.olga, 'PUT', `${AREA}/memory/${memory}/entries/${paper.number}`, { version: 1, text: 'Wants mails.', reason: 'He said so.' })).status).toBeLessThan(300)
    const none = { kept: 0, read: 0, changed: 0, deleted: 0, refused: 0 }
    const { times, all, agents, timeZone } = await get('/memory-activity?period=day')
    expect([times.length, all, timeZone]).toEqual([24, { ...none, kept: 1, read: 2, changed: 1, refused: 1 }, 'Europe/Berlin'])
    expect(agents).toEqual([{ package: '', agent: '', counts: { ...none, kept: 1, read: 1, refused: 1 } }, { package: 'letters', agent: 'writer', counts: { ...none, read: 1, changed: 1 } }])
    expect((await get('/memory-activity')).times).toHaveLength(7)
    expect((await get('/memory-activity?period=month')).times).toHaveLength(30)
    const { calls, next } = await get('/memory-calls')
    expect(next).toBeNull()
    expect(calls.map(({ by, who: of, did, why, count }: Record<string, any>) => [by, of?.name ?? null, did, why, count])).toEqual([
      ['person', 'Olga', 'changed', '', 1], ['program', 'crm', 'read', '', 3], ['program', 'crm', 'refused', 'kind', 1], ['program', 'crm', 'kept', '', 1], ['agent', null, 'read', '', 3 - 1],
    ])
    expect(calls[4].entries.map(({ is, text, version }: Record<string, any>) => [is, text, version])).toEqual([['there', 'Two years of warranty.', 1], ['there', 'Wants letters on paper.', 1]])
    // an auditor does not see what the entry about the warranty says
    expect((await get('/memory-calls?did=read&by=agent', who.aldo)).calls[0].entries.map(({ is, text, memory: of }: Record<string, any>) => [is, text, of === null])).toEqual([['not_yours', null, true], ['there', 'Wants letters on paper.', false]])
    // pages of two
    const pages: string[][] = []
    for (let after = ''; ; ) {
      const page = await get(`/memory-calls?limit=2${after}`)
      pages.push(page.calls.map(({ id }: { id: string }) => id))
      if (page.next === null) break
      after = `&after=${encodeURIComponent(page.next)}`
    }
    expect(pages.map(({ length }) => length)).toEqual([2, 2, 1])
    expect(pages.flat()).toEqual(calls.map(({ id }: { id: string }) => id))
    expect((await get('/memory-calls?package=letters&agent=writer')).calls).toHaveLength(2)
    expect((await call(program, who.olga, 'GET', `${AREA}/memory-calls?after=nonsense`)).status).toBe(400)
  }, 30_000)

  test('what waits for a yes is only for those who may see its kind, also in the whole program', async () => {
    const { store, clock, content, settings: of } = program.runtime
    const { StoredAgentMemory } = await import('@nexgile/agent-runtime/agent-memory')
    const run = await letter('C-7', 'Hello there')
    const caseId = (await t.owner`select case_id from runs where id = ${run}`)[0].case_id as string
    const memory = new StoredAgentMemory({ store, clock, content, keys: of.encryptionKeys, rulesOf: () => of.areas.find(({ id }) => id === 'finance')!.memory })
    const fact = { kind: 'Habits', text: 'Two years of warranty.', sentence: 'Two years of warranty.', place: 'letter', until: null, same: null, against: null, asks: true }
    const { done } = await memory.propose({ scope: { areaId: 'finance', caseId, runId: run, releaseDigest: '' }, package: 'letters', agent: 'writer', about: { field: 'customer', value: 'C-7' } }, { facts: [fact], keepMs: DAY_MS, timeZone: 'UTC', requestKey: 'found', observationIds: [], personalReads: [] })
    expect(done).toMatchObject([{ as: 'waits' }])
    expect((await get('/memory-proposals')).proposals.map(({ text }: { text: string }) => text)).toEqual(['Two years of warranty.'])
    expect((await get('/memory-proposals', who.aldo)).proposals).toEqual([])
    const id = (await get('/memory-proposals')).proposals[0].id as string
    expect((await call(program, who.olga, 'POST', `${AREA}/memory-proposals/${id}`, { does: 'refuse' })).status).toBeLessThan(300)
    expect((await get('/memory-calls')).calls.slice(0, 2).map(({ by, did, why }: Record<string, string>) => [by, did, why])).toEqual([['person', 'refused', 'said_no'], ['agent', 'waits', '']])
  }, 30_000)
})
