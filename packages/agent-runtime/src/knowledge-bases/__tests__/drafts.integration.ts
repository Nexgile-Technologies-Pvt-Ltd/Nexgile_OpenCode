/** An answer that a model makes up before the search (KBS-4): what it is for, what it costs at the most, and that the search goes on without it whatever happens. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { ModelFailure } from '../../contracts/index.ts'
import { draftCostOf } from '../../store/index.ts'
import { type Reply, ScriptedModel } from '../../testing/index.ts'
import { askBase } from '../ask.ts'
import { OF_NO_CASE, whoseTexts } from '../../classes/index.ts'
import { type DraftWanted, Drafts, type DraftsParts, NoDraft } from '../drafts.ts'
import { type SearchQuestion, USUAL_SETTINGS } from '../../search/index.ts'
import { ADA, AREA, type BasesWorld, basesWorld, EDDIE, RULES } from './world.ts'

let w: BasesWorld
let count = 0
let base = ''
let without: string[] = []
const day = '2027-06-01'
beforeAll(async () => {
  w = await basesWorld()
})
afterAll(() => w.drop())
beforeEach(async () => {
  base = `drafted-${++count}`
  without = []
  await w.bases.make(AREA, ADA, { id: base, ...RULES })
})

const DRAFT = 'A guest gets a reimbursement within 14 days.'
const WRITTEN = { text: DRAFT, ms: expect.any(Number) as number }
const make = (model: ScriptedModel, more: Partial<DraftsParts> = {}) =>
  new Drafts({ store: w.t.store, clock: w.clock, models: model, roleOf: () => 'main', labelsOf: async () => ['eu'], allowed: async (_area, text) => text, onWithout: (_area, of, why) => void without.push(`${of} ${why}`), ...more })
const ask = (drafts: Drafts, more: Partial<DraftWanted> = {}) => drafts.of({ areaId: AREA, base, question: 'Do I get money back?', day, mostUsd: 1, ...more })
const cost = (of = base, on = day) => w.t.store.inArea(AREA, (tx) => draftCostOf(tx, of, on))

describe('A draft', () => {
  test('is asked of the model with the question alone, and the same question is asked once', async () => {
    const model = new ScriptedModel([DRAFT])
    const drafts = make(model)
    expect(await Promise.all([ask(drafts), ask(drafts)])).toEqual([WRITTEN, WRITTEN])
    expect(await ask(drafts)).toEqual(WRITTEN)
    expect(model.requests).toHaveLength(1)
    expect(model.requests[0]).toMatchObject({ areaId: AREA, role: 'main', labels: ['eu'], messages: [{ role: 'user', text: 'Do I get money back?' }], tools: [], maxOutputTokens: 400, thinks: false })
    // another question, and the same one of another base, are asked
    await ask(drafts, { question: 'And for the parking?' })
    await w.bases.make(AREA, ADA, { id: `${base}-b`, ...RULES })
    await ask(drafts, { base: `${base}-b` })
    expect(model.requests).toHaveLength(3)
  })

  test('says what it costs at the most as for a text of no case: rules for classes of information take no model away from a question about money', async () => {
    const model = new ScriptedModel([])
    const asked: unknown[] = []
    const highestCost: ScriptedModel['highestCost'] = async (...of) => (asked.push(whoseTexts()), model.highestCost(...of))
    const drafts = make(Object.assign(Object.create(model) as ScriptedModel, { highestCost }))
    expect(await drafts.mostFor({ areaId: AREA }, { instructions: 'Sort these notes.', text: 'x'.repeat(4_000), maxOutputTokens: 400 })).not.toBeInstanceOf(NoDraft)
    expect(asked).toEqual([OF_NO_CASE])
  })

  test('is asked again for the run of another release, because what may go to the model depends on the rules of its package', async () => {
    const model = new ScriptedModel([DRAFT])
    const drafts = make(model, { allowed: async (_area, text, release) => (release === 'strict' ? text.replace('money', '[own]') : text) })
    for (const forRelease of ['strict', 'open', undefined, 'strict']) expect(await ask(drafts, forRelease === undefined ? {} : { forRelease })).toMatchObject({ text: DRAFT })
    expect(model.requests.map(({ messages }) => (messages[0] as { text: string }).text)).toEqual(['Do I get [own] back?', 'Do I get money back?', 'Do I get money back?'])
  })

  test('costs what it has cost, once for each, and never more than the money of the day', async () => {
    // no answer before all ten have asked: on a slow computer each would cost less than it could, and leave room for the next one
    const model: ScriptedModel = new ScriptedModel(async () => {
      while (model.requests.length + without.length < 10) await Bun.sleep(2)
      return DRAFT
    })
    const highest = Number(((await model.highestCost({ areaId: AREA, releaseDigest: '', role: 'main', labels: [], instructions: 'x'.repeat(900), messages: [{ role: 'user', text: 'Question 10?' }], tools: [], maxOutputTokens: 400 })) as { usd: string }).usd)
    const drafts = make(model)
    // so little that not all of ten at once have room
    const mostUsd = highest * 4
    const got = await Promise.all(Array.from({ length: 10 }, (_, at) => ask(drafts, { question: `Question ${at + 10}?`, mostUsd })))
    const written = got.filter((one) => 'text' in one).length
    expect(written).toBeGreaterThan(0)
    expect(written).toBeLessThan(10)
    expect(model.requests).toHaveLength(written)
    expect(without).toEqual(Array.from({ length: 10 - written }, () => `${base} no_money`))
    const { usd, drafts: made } = await cost()
    expect(made).toBe(written)
    expect(Number(usd)).toBeGreaterThan(0)
    expect(Number(usd)).toBeLessThan(mostUsd)
    // the next day has its own money, and another base too
    expect(await ask(drafts, { question: 'Tomorrow?', day: '2027-06-02', mostUsd })).toEqual(WRITTEN)
    expect(await cost(base, '2027-06-02')).toMatchObject({ drafts: 1 })
    expect(await cost()).toEqual({ usd, drafts: made })
  })

  test('that could cost more than all the money is never asked for', async () => {
    const model = new ScriptedModel([DRAFT])
    expect(await ask(make(model), { mostUsd: 0.000_001 })).toEqual({ why: 'no_money' })
    expect([model.requests.length, await cost()]).toEqual([0, { usd: '0', drafts: 0 }])
  })

  test('is not there, and the search goes on, when the model has no role, no price, no answer or no time', async () => {
    const answers = async (script: ConstructorParameters<typeof ScriptedModel>[0], more: Partial<DraftsParts> = {}, options = {}) => {
      const got = await ask(make(new ScriptedModel(script, options), more), { question: `Question ${Bun.randomUUIDv7()}` })
      return 'why' in got ? got.why : got.text
    }
    const fails = (code: ModelFailure) => answers([{ fails: code }])
    expect(await answers([DRAFT], { roleOf: () => null })).toBe('no_model')
    expect(await answers([DRAFT], {}, { prices: null })).toBe('no_price')
    expect([await fails('server_error'), await fails('not_set_up'), await fails('not_for_agent')]).toEqual(['away', 'no_model', 'kept'])
    expect(await answers([' \n'])).toBe('away')
    expect(await answers([])).toBe('away')
    expect(await answers([DRAFT], { allowed: async () => null })).toBe('kept')
    expect(await answers([DRAFT], { allowed: async () => { throw new Error('the check is away') } })).toBe('away')
    expect(without).toHaveLength(9)
  })

  test('that comes too late is searched without, and the next one with this question has it', async () => {
    let write = (_text: string): void => {}
    const slow: Reply = async () => new Promise<string>((resolve) => (write = resolve))
    const model = new ScriptedModel(slow)
    const drafts = make(model, { withinMs: 50 })
    expect(await ask(drafts)).toEqual({ why: 'late' })
    write(DRAFT)
    await Bun.sleep(20)
    expect(await ask(drafts)).toEqual(WRITTEN)
    expect(model.requests).toHaveLength(1)
    expect((await cost()).drafts).toBe(1)
  })

  test('that failed is asked for again, and its money comes back', async () => {
    let isAway = true
    const model = new ScriptedModel(() => (isAway ? { fails: 'server_error' } : DRAFT))
    const drafts = make(model)
    expect(await ask(drafts)).toEqual({ why: 'away' })
    expect((await cost()).usd).toBe('0')
    isAway = false
    expect(await ask(drafts)).toEqual(WRITTEN)
  })

  test('is waited for no longer when whoever asked has gone', async () => {
    const over = new AbortController()
    const drafts = make(new ScriptedModel(async () => new Promise<string>(() => {})))
    const waits = ask(drafts, { signal: over.signal }).then(() => null, (err: Error) => err.message)
    over.abort(new Error('gone'))
    expect(await waits).toBe('gone')
    expect(await ask(drafts, { signal: AbortSignal.abort(new Error('gone')), question: 'Another?' }).then(() => null, (err: Error) => err.message)).toBe('gone')
  })

  test('is cut when it is long', async () => {
    const got = await ask(make(new ScriptedModel(['long '.repeat(300)])))
    expect('text' in got && got.text.length).toBeLessThanOrEqual(1_500)
  })
})

describe('For a decision', () => {
  test('nothing makes room for something else, and more is looked at than the agent gets', async () => {
    const asked: SearchQuestion[] = []
    const search = { ask: async (question: SearchQuestion) => (asked.push(question), null) }
    const settings = { ...USUAL_SETTINGS, alike: 'once' as const, limit: 4 }
    for (const isForDecision of [false, true]) await askBase({ search }, { areaId: AREA, base, version: 1, settings, reader: ['*'], question: 'How many days?', day, timeZone: 'UTC', isForDecision })
    expect(asked.map(({ how, limit }) => [how!.once, limit])).toEqual([[true, 4], [false, 50]])
  })
})

describe('A search with a draft', () => {
  const asked = (drafts: Drafts | undefined, more: Partial<Parameters<typeof askBase>[1]> = {}) =>
    askBase({ search: w.search, ...(drafts && { drafts }) }, { areaId: AREA, base, version: 1, settings: { ...USUAL_SETTINGS, draft: true }, reader: ['*'], question: 'Is there something for me?', day, timeZone: 'UTC', ...more })
  const bring = async () => {
    await w.bases.change(AREA, EDDIE, base, { put: [{ key: 'refund', text: 'Reimbursement: 14 days.' }, { key: 'towel', text: 'The pool has towels.' }] })
    await w.read()
    await w.indexer.round(AREA, new AbortController().signal)
  }

  test('finds by the meaning of the draft what the question alone does not find', async () => {
    await bring()
    const names = (got: Awaited<ReturnType<typeof asked>>) => got.answer!.parts.map(({ of }) => of.name)
    expect(names(await asked(undefined, { settings: USUAL_SETTINGS }))).not.toContain('refund')
    const got = await asked(make(new ScriptedModel([DRAFT])))
    expect(names(got)[0]).toBe('refund')
    expect(got).toMatchObject({ draft: DRAFT, notDrafted: null })
    // without a model that writes, the question alone is searched, and the answer says so
    expect(await asked(undefined)).toMatchObject({ draft: null, notDrafted: 'no_model' })
  })

  test('for a decision, or by words, asks no model', async () => {
    await bring()
    const model = new ScriptedModel([DRAFT])
    expect(await asked(make(model), { isForDecision: true })).toMatchObject({ draft: null, notDrafted: 'for_decision' })
    expect(await asked(make(model), { by: 'words' })).toMatchObject({ draft: null, notDrafted: null })
    expect(model.requests).toEqual([])
  })
})
