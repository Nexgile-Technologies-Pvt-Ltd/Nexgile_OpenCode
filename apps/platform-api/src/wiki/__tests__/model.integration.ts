/**
 * The model that writes wikis, asked as the service asks it: over HTTP, at a provider of this test, with the budgets of the organisation (docs/cloud/budgets.md)
 * around each question. Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { madeUpWiki } from '../../../../../infra/dev/made-up-wiki.ts'
import { BUDGETS_FLAG } from '../../modules/usage/budgets.ts'
import { type AskOfModel, ModelRefused, wikiModels, type WikiModel, type WikiModels } from '../model.ts'
import type { Question } from '../prompts.ts'
import { madeUpRepository } from './made-up-repository.ts'
import { wikiWorld, type WikiWorld } from './wiki-world.ts'

let x: WikiWorld
let models: WikiModels
let provider: ReturnType<typeof Bun.serve>

const TOKENS = { in: 2_000, out: 2_000 }
/** What the made-up model costs: 1 and 4 US dollars for a million tokens. */
const PRICE = (TOKENS.in * 1 + TOKENS.out * 4) / 1_000_000
const does = { answer: null as null | ((n: number) => Response | Promise<Response> | null) }
let asks = 0
let bodies: Array<{ messages: Array<{ role: string; content: unknown }>; max_tokens?: number }> = []

const line = (data: unknown) => `data: ${typeof data === 'string' ? data : JSON.stringify(data)}\n\n`
const chunk = (over: object) => ({ id: 'one', object: 'chat.completion.chunk', created: 1, model: 'nexgile-fake-wiki', ...over })
const stream = (body: string | ReadableStream) => new Response(body, { headers: { 'content-type': 'text/event-stream' } })
const said = (text: string) => line(chunk({ choices: [{ index: 0, delta: { role: 'assistant', content: text }, finish_reason: null }] }))
const usage = { prompt_tokens: TOKENS.in, completion_tokens: TOKENS.out, total_tokens: TOKENS.in + TOKENS.out }
const answer = (text: string, counted: object | null = usage) =>
  stream(said(text) + line(chunk({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] })) + (counted ? line(chunk({ choices: [], usage: counted })) : '') + line('[DONE]'))

const textOf = (content: unknown): string => (typeof content === 'string' ? content : Array.isArray(content) ? content.map((part) => part.text ?? '').join('') : '')

beforeAll(async () => {
  x = await wikiWorld()
  provider = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(req) {
      const body = (await req.json()) as (typeof bodies)[number]
      bodies.push(body)
      const special = does.answer?.(++asks)
      if (special) return special
      const [instructions, message] = [body.messages[0]!, body.messages.at(-1)!].map((one) => textOf(one.content)) as [string, string]
      return answer(madeUpWiki({ instructions, message }) ?? 'It is so.')
    },
  })
  await x.w.t.admin`
    insert into org_ai_connections (id, org_id, slug, name, provider_type, preset_id, models, default_model, model_details, key_ciphertext, key_last4)
    values (${Bun.randomUUIDv7()}, ${x.A}, 'own', 'Our key', 'pi', 'deepseek', '["deepseek-v4-flash"]'::jsonb, 'deepseek-v4-flash', '{}'::jsonb, ${Buffer.from('x')}, 'abcd')`
  await x.w.t.admin`
    insert into feature_flags (key, rules, updated_at, updated_by) values (${BUDGETS_FLAG}, '{"enabled":true,"percent":100}'::jsonb, now(), 'test')
    on conflict (key) do update set rules = excluded.rules, updated_at = now()`
  await x.w.deps.flags.refresh()
  models = modelsWith({})
})
afterAll(async () => {
  provider?.stop(true)
  await x?.close()
})
beforeEach(async () => {
  does.answer = null
  asks = 0
  bodies = []
  for (const table of ['spend_notices', 'spend_budgets', 'spend_entries', 'spend_buckets', 'spend_purses', 'spend_orgs', 'usage_events', 'usage_daily']) await x.w.t.admin.unsafe(`delete from ${table}`)
})

/** The service's own way to a model, with budgets that are on; the provider is the one above. */
function modelsWith(over: { fakeUrl?: string }): WikiModels {
  const { deps } = x.w.app({ config: { directModelFakeUrl: over.fakeUrl ?? `http://127.0.0.1:${provider.port}/v1` }, deps: { flags: x.w.deps.flags } })
  return wikiModels(deps)
}
const QUESTION: Question = { instructions: 'You check sentences.', message: 'Is it so?' }
const ask = (model: WikiModel, over: Partial<AskOfModel> = {}) => model.ask(QUESTION, { signal: new AbortController().signal, maxTokens: 1_000, ...over })
const refused = async (asked: Promise<unknown>): Promise<ModelRefused> => {
  try {
    await asked
  } catch (err) {
    if (err instanceof ModelRefused) return err
    throw err
  }
  throw new Error('the model answered')
}
const budget = async (amountUsd: number, work = 'all') => {
  const res = await x.w.app({ deps: { flags: x.w.deps.flags } }).call(x.P.admin, 'POST', `/api/v1/orgs/${x.A}/budgets`, { scope: 'organization', period: 'day', amountUsd, work })
  if (res.status !== 200) throw new Error(`the budget answered ${res.status} ${res.text}`)
  return res.body.budget as { id: string; resetsAt: string }
}
/** What was counted, one row for each question. */
const spent = async () =>
  ((await x.w.t.admin`
    select source, dimensions->>'model' as model, user_id as "userId",
      coalesce(sum(quantity) filter (where meter = 'ai.cost_estimate_microusd'), 0)::float8 / 1000000 as usd,
      coalesce(sum(quantity) filter (where meter = 'ai.tokens.input'), 0)::int as "tokensIn", coalesce(sum(quantity) filter (where meter = 'ai.tokens.output'), 0)::int as "tokensOut"
    from usage_events where org_id = ${x.A} group by 1, 2, 3, split_part(idempotency_key, ':', 2)`) as Array<Record<string, unknown>>).map((row) => ({ ...row }))
const purses = async () => ((await x.w.t.admin`select work, user_id as "userId", closed_at is not null as "isClosed" from spend_purses where org_id = ${x.A}`) as Array<{ work: string; userId: string | null; isClosed: boolean }>).map((row) => ({ ...row }))

describe('each question', () => {
  test('is counted once, as other work that nobody asked for, and its purse is closed', async () => {
    await budget(5)
    const model = (await models.of(x.A, null))!
    expect(model.name).toBe('deepseek-v4-flash')
    const one = await ask(model)
    expect(one).toMatchObject({ text: expect.any(String), tokensIn: TOKENS.in, tokensOut: TOKENS.out, isCut: false })
    expect(one.usd).toBeCloseTo(PRICE, 8)
    expect(one.usd).toBeLessThanOrEqual(model.mostUsd({ ...QUESTION, message: 'x'.repeat(8_000) }, 2_000))
    expect(await spent()).toEqual([{ source: 'repository_wiki', model: 'deepseek-v4-flash', userId: null, usd: PRICE, tokensIn: TOKENS.in, tokensOut: TOKENS.out }])
    expect(await purses()).toEqual([{ work: 'other', userId: null, isClosed: true }])
  })

  test('is counted by its letters where the provider does not count', async () => {
    await budget(5)
    does.answer = () => answer('Tea is sold here. '.repeat(20), null)
    const one = await ask((await models.of(x.A, null))!)
    expect(one.tokensIn).toBeGreaterThan(5)
    expect(one.tokensOut).toBeGreaterThan(100)
    expect(one.usd).toBeGreaterThan(0)
    expect(await spent()).toMatchObject([{ tokensIn: one.tokensIn, tokensOut: one.tokensOut }])
  })

  test('that is refused costs nothing, says why, and holds no money', async () => {
    await budget(5)
    const model = (await models.of(x.A, null))!
    for (const [status, body, problem, isPassing] of [
      [401, 'invalid api key', 'credentials', false],
      [402, 'insufficient balance', 'balance', false],
      [404, 'no such model', 'model', false],
      [429, 'too many', 'busy', true],
      [500, 'broken', 'busy', true],
    ] as const) {
      does.answer = () => Response.json({ error: { message: body } }, { status, headers: { 'retry-after': '0' } })
      const err = await refused(ask(model))
      expect([status, err.problem, err.isPassing, err.usd]).toEqual([status, problem, isPassing, 0])
    }
    expect((await purses()).every((purse) => purse.isClosed)).toBe(true)
    expect((await spent()).reduce((sum, row) => sum + Number(row.usd), 0)).toBe(0)
  }, 60_000)

  describe('of a model that thinks until its answer is full and writes nothing', () => {
    const onlyThought = () =>
      stream(
        line(chunk({ choices: [{ index: 0, delta: { role: 'assistant', reasoning_content: 'The package, or the other one? ' }, finish_reason: null }] })) +
          line(chunk({ choices: [{ index: 0, delta: {}, finish_reason: 'length' }] })) + line(chunk({ choices: [], usage })) + line('[DONE]'),
      )

    test('is asked once more with more room, and both count', async () => {
      await budget(5)
      does.answer = (n) => (n === 1 ? onlyThought() : null)
      const one = await ask((await models.of(x.A, null))!)
      expect(one).toEqual({ text: expect.any(String), usd: expect.closeTo(2 * PRICE, 8), tokensIn: 2 * TOKENS.in, tokensOut: 2 * TOKENS.out, isCut: false })
      expect(one.text.length).toBeGreaterThan(3)
      expect(bodies.map((body) => [body.max_tokens, textOf(body.messages.at(-1)!.content).includes('Think briefly this time')])).toEqual([[1_000, false], [16_000, true]])
      expect(textOf(bodies[1]!.messages.at(-1)!.content)).toStartWith(QUESTION.message)
      expect((await spent()).map((row) => row.usd)).toEqual([PRICE, PRICE])
      expect(await purses()).toMatchObject([{ isClosed: true }, { isClosed: true }])
    })

    test('ends when more room does not help either: the same a minute later would cost the same again', async () => {
      does.answer = onlyThought
      const err = await refused(ask((await models.of(x.A, null))!))
      expect(err).toMatchObject({ problem: 'answer', isPassing: false, isOnlyThought: true, usd: expect.closeTo(2 * PRICE, 8) })
      expect(asks).toBe(2)
    })

    test('is not asked again where the caller allows no more money or no more room', async () => {
      const model = (await models.of(x.A, null))!
      does.answer = onlyThought
      const most: number[] = []
      for (const over of [{ mayCost: (usd: number) => (most.push(usd), false) }, { mayCost: async () => false }, { mostToThink: 1_000 }, { maxTokens: 16_000 }]) {
        asks = 0
        expect(await refused(ask(model, over))).toMatchObject({ problem: 'answer', isOnlyThought: true, usd: expect.closeTo(PRICE, 8) })
        expect(asks).toBe(1)
      }
      // what the first one cost and what the second one can cost
      expect(most[0]!).toBeGreaterThan(PRICE + model.mostUsd(QUESTION, 16_000))
      expect(most[0]!).toBeLessThan(PRICE + model.mostUsd({ ...QUESTION, message: 'x'.repeat(1_000) }, 16_000))
    })

    test('a second question that is refused says why, with what both cost', async () => {
      does.answer = (n) => (n === 1 ? onlyThought() : Response.json({ error: { message: 'insufficient balance' } }, { status: 402 }))
      expect(await refused(ask((await models.of(x.A, null))!))).toMatchObject({ problem: 'balance', isPassing: false, isOnlyThought: false, usd: expect.closeTo(PRICE, 8) })
    })
  })

  test('that is stopped in the middle is counted with what it had read and said', async () => {
    await budget(5)
    const stop = new AbortController()
    does.answer = () =>
      stream(
        new ReadableStream({
          start(controller) {
            controller.enqueue(new TextEncoder().encode(said('Tea is sold here. '.repeat(50))))
            setTimeout(() => stop.abort(), 100)
          },
        }),
      )
    const err = await refused(ask((await models.of(x.A, null))!, { signal: stop.signal }))
    expect([err.problem, err.isPassing]).toEqual(['busy', true])
    expect(err.usd).toBeGreaterThan(0)
    expect(await purses()).toMatchObject([{ isClosed: true }])
    const [row] = await spent()
    expect(Number(row!.usd)).toBeCloseTo(err.usd, 5)
  })
})

describe('budgets of the organisation', () => {
  test('at the end of one nothing is asked, and it is known when it goes on', async () => {
    const { resetsAt } = await budget(PRICE * 2)
    const model = (await models.of(x.A, null))!
    // the first fits, and the budget is at its end after the second at the latest
    let err: ModelRefused | null = null
    for (let n = 0; n < 3 && !err; n++) await ask(model, { maxTokens: 100 }).catch((cause) => (err = cause))
    expect(err).toBeInstanceOf(ModelRefused)
    expect([err!.problem, err!.isPassing, err!.usd, err!.againAt?.toISOString()]).toEqual(['budget', false, 0, resetsAt])
    const before = asks
    await refused(ask(model, { maxTokens: 100 }))
    expect(asks).toBe(before)
  })

  test('of chats alone, or of another organisation, holds nothing back', async () => {
    await budget(0, 'chat')
    expect((await ask((await models.of(x.A, null))!)).usd).toBeGreaterThan(0)
  })

  test('that others hold is waited for, and given up when the run is stopped', async () => {
    await budget(PRICE * 2)
    const model = (await models.of(x.A, null))!
    let release = () => {}
    const held = new Promise<void>((done) => (release = done))
    does.answer = () => held.then(() => answer('It is so.'))
    // it holds nearly all
    const first = ask(model, { maxTokens: 4_000 })
    while (asks === 0) await Bun.sleep(20)
    const stop = new AbortController()
    setTimeout(() => stop.abort(), 400)
    const err = await refused(ask(model, { maxTokens: 4_000, signal: stop.signal }))
    expect([err.problem, err.isPassing, err.usd]).toEqual(['busy', true, 0])
    expect(asks).toBe(1)
    const second = ask(model, { maxTokens: 2_000 })
    release()
    await Promise.all([first, second])
    expect(asks).toBe(2)
  }, 30_000)

  test('a run ends in words at the end of a budget, keeps its pages, and goes on when the next one begins', async () => {
    const { id } = await x.repository(madeUpRepository(40))
    const { resetsAt } = await budget(PRICE * 6)
    x.env().models = models
    try {
      expect((await x.api.call(x.P.admin, 'POST', `${x.at(id)}/runs`, {})).status).toBe(202)
      await x.work()
      const wiki = await x.wiki(id)
      expect(wiki.run).toMatchObject({ state: 'partly', problem: 'budget' })
      expect(wiki.pages.length).toBeGreaterThan(0)
      expect(wiki.nextAt).toBe(resetsAt)
      // the next day
      await x.w.t.admin`update spend_budgets set amount_microusd = 100000000`
      x.w.clock.now = Date.parse(resetsAt) + 1
      await x.due()
      await x.work()
      const after = await x.wiki(id)
      expect(after.run).toMatchObject({ problem: null })
      expect(after.pages.length).toBeGreaterThan(wiki.pages.length)
    } finally {
      x.env().models = x.models
    }
  }, 60_000)
})
