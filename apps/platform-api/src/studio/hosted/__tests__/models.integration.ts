/**
 * The models of the trials (HST-1), against a made-up maker of models: which calls pass and how, that all of them together never cost more than the limit, whatever goes wrong
 * and however many come at once, and that the maker's key is nowhere but on the way to the maker.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { watchTrials } from '../jobs.ts'
import { TRIAL_MODELS_PATH } from '../models.ts'
import { MODEL_KEY, trialsConfig, trialsWorld, type TrialsWorld } from './trials-world.ts'

let all: TrialsWorld
let id: string
/** The key of its machine. */
let mine: string
/** What the maker heard, and what it does with the next call. */
const heard: { headers: Record<string, string>; body: any }[] = []
let answer: (body: any, signal: AbortSignal) => Response | Promise<Response>
const event = (data: { type: string }) => `event: ${data.type}\ndata: ${JSON.stringify(data)}\n\n`
const said = (usage: { in?: number; out?: number } = {}, { isCut = false } = {}) =>
  new Response(
    event({ type: 'message_start', message: { usage: { input_tokens: usage.in ?? 100, output_tokens: 1 } } } as never) + event({ type: 'content_block_delta', delta: { type: 'text_delta', text: 'Grüezi' } } as never)
      + (isCut ? '' : event({ type: 'message_delta', usage: { output_tokens: usage.out ?? 50 } } as never) + event({ type: 'message_stop' })),
    { headers: { 'content-type': 'text/event-stream' } },
  )
const maker = Bun.serve({
  hostname: '127.0.0.1', port: 0, idleTimeout: 0,
  async fetch(request) {
    const body = await request.json()
    heard.push({ headers: Object.fromEntries(request.headers), body })
    return new URL(request.url).pathname === '/v1/messages' ? answer(body, request.signal) : new Response(null, { status: 404 })
  },
})

const usual = { model: 'claude-sonnet-5-6', max_tokens: 1_000, stream: true, messages: [{ role: 'user', content: 'Hello' }] }
const ask = (more: Record<string, unknown> = {}, { key = mine, path = '/v1/messages', ...init }: RequestInit & { key?: string; path?: string; ip?: string; isOff?: boolean } = {}) =>
  all.front(`http://localhost:8080${TRIAL_MODELS_PATH}${path}`, { method: 'POST', body: JSON.stringify({ ...usual, ...more }), ...init, headers: { 'x-api-key': key, 'content-type': 'application/json', ...(init.headers as Record<string, string>) } })!
const refusal = async (res: Response) => [res.status, ((await res.json()) as { error: { type: string } }).error.type]
const money = async () => {
  const [row] = await all.w.t.admin`select spent_usd::float8 as spent, (select count(*)::int from studio_trial_calls c where c.trial_id = t.id) as open from studio_trials t where id = ${id}`
  return row as { spent: number; open: number }
}
const spend = (usd: number) => all.w.t.admin`update studio_trials set spent_usd = ${usd} where id = ${id}`

beforeAll(async () => {
  all = await trialsWorld({ config: { models: { ...trialsConfig().models, address: `http://127.0.0.1:${maker.port}` } } })
  id = await all.ready()
  mine = all.keys.at(-1)!.models
}, 60_000)
afterAll(async () => {
  await all?.close()
  await maker.stop(true)
})
beforeEach(async () => {
  heard.length = 0
  answer = () => said()
  all.w.clock.now += 61_000
  await all.w.t.admin`delete from studio_trial_calls`
  await spend(0)
})

describe('a call of the Runtime', () => {
  test('reaches the maker with the maker\'s key, comes back piece by piece, and costs what the maker counted', async () => {
    const more = { system: [{ type: 'text', text: 'You help.', cache_control: { type: 'ephemeral' } }], tools: [{ name: 'find', input_schema: { type: 'object' } }], thinking: { type: 'adaptive' }, output_config: { effort: 'low' }, fallbacks: 'default' }
    const res = await ask(more, { headers: { 'anthropic-version': '2023-06-01', 'anthropic-beta': 'interleaved-thinking-2025-05-14, server-side-fallback-2026-07-01,message-threads-2026-08-12', authorization: 'Bearer x', cookie: 'a=b' } })
    expect([res.status, res.headers.get('content-type'), await res.text()]).toEqual([200, 'text/event-stream', await said().text()])
    const { fallbacks: _, ...without } = more
    expect(heard).toHaveLength(1)
    expect(heard[0]!.body).toEqual({ ...usual, ...without })
    expect(heard[0]!.headers).toMatchObject({ 'x-api-key': MODEL_KEY, 'anthropic-version': '2023-06-01', 'anthropic-beta': 'interleaved-thinking-2025-05-14' })
    for (const name of ['authorization', 'cookie']) expect(heard[0]!.headers[name]).toBeUndefined()
    expect(await money()).toEqual({ spent: (100 * 2 + 50 * 10) / 1e6, open: 0 })
    expect((await all.look()).trial!.spentUsd).toBe('0.0007')
  })

  test('counts as use, so a trial does not fall asleep in the middle of a run', async () => {
    const before = all.w.clock.now
    await (await ask()).text()
    expect((await all.w.t.admin`select last_used_at as at from studio_trials where id = ${id}`)[0]!.at.getTime()).toBe(before)
  })

  test('a refusal of the maker goes back in its words, and costs nothing', async () => {
    for (const status of [400, 413, 429, 529]) {
      answer = () => Response.json({ type: 'error', error: { type: 'some_error', message: `no ${status}` } }, { status, headers: { 'retry-after': '7' } })
      const res = await ask()
      expect([res.status, res.headers.get('retry-after'), await res.json()]).toEqual([status, '7', { type: 'error', error: { type: 'some_error', message: `no ${status}` } }])
    }
    expect(await money()).toEqual({ spent: 0, open: 0 })
  })

  test('when it is our account, nobody in a trial reads about it', async () => {
    for (const status of [401, 402, 403, 302]) {
      answer = () => Response.json({ error: { message: 'the balance of account 12345 is too low' } }, { status, headers: { location: 'https://elsewhere.example.com' } })
      const res = await ask()
      expect([res.status, (await res.text()).includes('12345')]).toEqual([503, false])
    }
    expect(all.w.lines.filter((line) => line.includes('studio_trial_model_refused'))).toHaveLength(4)
    expect(await money()).toEqual({ spent: 0, open: 0 })
  })
})

describe('what does not pass', () => {
  test('anything that is not a call for one of the models, and nothing of it reaches the maker', async () => {
    const picture = { type: 'base64', media_type: 'image/png', data: 'AAAA' }
    const cases: [string, Record<string, unknown>, number][] = [
      ['another model', { model: 'claude-fable-5-2' }, 404],
      ['no stream', { stream: false }, 400],
      ['no maximum', { max_tokens: undefined }, 400],
      ['a maximum below one', { max_tokens: 0 }, 400],
      ['a tool that works at the maker', { tools: [{ type: 'web_search_20260318', name: 'web_search' }] }, 400],
      ['one added later', { messages: [{ role: 'system', content: [{ type: 'tool_addition', tool: { type: 'tool_definition', definition: { type: 'web_fetch_20260318', name: 'web_fetch' } } }] }] }, 400],
      ['a file at an address', { messages: [{ role: 'user', content: [{ type: 'image', source: { type: 'url', url: 'https://elsewhere.example.com/?secret' } }] }] }, 400],
      ['one in an answer of a tool', { messages: [{ role: 'user', content: [{ type: 'tool_result', tool_use_id: 'a', content: [{ type: 'document', source: { type: 'url', url: 'https://elsewhere.example.com' } }] }] }] }, 400],
      ['a file that the maker keeps', { messages: [{ role: 'user', content: [{ type: 'image', source: { type: 'file', file_id: 'file_1' } }] }] }, 400],
      ['a document', { messages: [{ role: 'user', content: [{ type: 'document', source: picture }] }] }, 400],
      ['servers of tools', { mcp_servers: [{ type: 'url', url: 'https://elsewhere.example.com' }] }, 400],
      ['a computer of the maker', { container: 'c' }, 400],
      ['a thread', { thread: { id: 't' } }, 400],
      ['a dearer speed', { speed: 'fast' }, 400],
      ['another class of service', { service_tier: 'priority' }, 400],
    ]
    for (const [name, more, status] of cases) expect([name, (await ask(more)).status]).toEqual([name, status])
    for (const body of ['', '{', 'null', '[]', '"x"']) expect([body, (await ask({}, { body })).status]).toEqual([body, 400])
    for (const path of ['/v1/models', '/v1/messages/batches', '/v1/files', '/']) expect([path, (await ask({}, { path })).status]).toEqual([path, 404])
    expect((await all.front(`http://localhost:8080${TRIAL_MODELS_PATH}/v1/messages`)!).status).toBe(404)
    expect(heard).toEqual([])
    expect(await money()).toEqual({ spent: 0, open: 0 })
    // and what the Runtime does send passes
    for (const content of [[{ type: 'image', source: picture }], [{ type: 'tool_result', tool_use_id: 'a', content: [{ type: 'image', source: picture }] }], [{ type: 'tool_use', id: 'a', name: 'b', input: { source: { type: 'url' } } }]]) expect((await ask({ messages: [{ role: 'user', content }] })).status).toBe(200)
    const added = [{ type: 'tool_addition', tool: { type: 'tool_definition', definition: { name: 'find', input_schema: {} } } }, { type: 'tool_removal', tool: { type: 'tool_reference', name: 'old' } }]
    expect((await ask({ messages: [{ role: 'system', content: added }] })).status).toBe(200)
  })

  test('a request that is too large', async () => {
    const res = await ask({}, { body: JSON.stringify({ ...usual, system: 'x'.repeat(33 * 1024 * 1024) }) })
    expect(await refusal(res)).toEqual([413, 'request_too_large'])
    expect(heard).toEqual([])
  })

  test('a key that is made up, of another trial, or of a trial that sleeps, is over or was switched off', async () => {
    const { w, c } = all
    const works = async (key = mine) => (await ask({}, { key })).status
    const other = await all.ready(c.members.B.owner, c.orgB.id)
    const theirs = all.keys.at(-1)!.models
    expect([await works(), await works(theirs)]).toEqual([200, 200])
    expect((await ask({}, { isOff: true })).status).toBe(401)
    const secret = (key: string) => key.split('_').slice(2).join('_')
    for (const key of ['', 'x', MODEL_KEY, mine.slice(0, -1), `${mine}x`, `ngt_${other}_${secret(mine)}`, `ngt_${crypto.randomUUID()}_${secret(mine)}`]) expect([key.length, await works(key)]).toEqual([key.length, 401])
    await w.t.admin`update studio_trials set state = 'sleeping' where id = ${id}`
    expect(await works()).toBe(401)
    await w.t.admin`update studio_trials set state = 'ready' where id = ${id}`
    // what theirs costs is not on my bill
    expect((await money()).spent).toBeCloseTo(0.0007)
    await w.call(c.members.B.owner, 'POST', `/api/v1/orgs/${c.orgB.id}/studio/trial/end`, { trialId: other })
    expect(await works(theirs)).toBe(401)
    await all.run(other, 'ended')
  }, 60_000)

  test('too many calls in a minute', async () => {
    let last = 200
    for (let n = 0; n < 650 && last === 200; n++) last = (await ask({ model: 'x' }).then((res) => (res.status === 404 ? 200 : res.status)))
    expect(last).toBe(429)
    all.w.clock.now += 61_000
    expect((await ask()).status).toBe(200)
  }, 60_000)
})

describe('the limit', () => {
  test('stands before the call: at its end nothing more goes out, and the words say what to do', async () => {
    await spend(19.99)
    const res = await ask()
    expect(res.status).toBe(403)
    expect(await res.json()).toEqual({ type: 'error', error: { type: 'permission_error', message: 'The 20 US dollars for the models of this trial are used up. Install a Runtime in your network to go on with models of your own.' } })
    expect(heard).toEqual([])
    // a smaller call still fits
    const small = await ask({ max_tokens: 100 })
    expect([small.status, await small.text()]).toEqual([200, expect.stringContaining('message_stop')])
    expect((await all.look()).trial!.spentUsd).toBe('19.9907')
  })

  test('forty calls at once, each of which would fit alone, do not go over it together', async () => {
    await spend(19.9)
    // each asks for up to 1,000 tokens out, 0.01 dollars, and uses all of them
    answer = async () => (await Bun.sleep(20), said({ in: 10, out: 1_000 }))
    const answers = await Promise.all(Array.from({ length: 40 }, async () => { const res = await ask(); await res.text(); return res.status }))
    const passed = answers.filter((status) => status === 200).length
    expect(passed).toBeGreaterThan(3)
    expect(new Set(answers)).toEqual(new Set([200, 403]))
    expect(heard).toHaveLength(passed)
    const { spent, open } = await money()
    expect(open).toBe(0)
    expect(spent).toBeCloseTo(19.9 + passed * 0.01002, 6)
    expect(spent).toBeLessThanOrEqual(20)
  })

  test('an answer that breaks off, and one that nobody waits for, count as if it had written on', async () => {
    const most = (100 * 2 + 1_000 * 10) / 1e6
    answer = () => said({}, { isCut: true })
    await (await ask()).text()
    expect(await money()).toEqual({ spent: most, open: 0 })
    // the Runtime goes away in the middle
    answer = (_, signal) => new Response(new ReadableStream({ start(out) { out.enqueue(new TextEncoder().encode(event({ type: 'message_start', message: { usage: { input_tokens: 100, output_tokens: 1 } } } as never))); signal.addEventListener('abort', () => out.close()) } }), { headers: { 'content-type': 'text/event-stream' } })
    const reader = (await ask()).body!.getReader()
    await reader.read()
    expect((await money()).open).toBe(1)
    await reader.cancel()
    expect(await money()).toEqual({ spent: 2 * most, open: 0 })
  })

  test('a maker that is away costs nothing, and the Runtime hears that it may try again', async () => {
    const { address } = all.config.models
    all.config.models.address = 'http://127.0.0.1:1'
    try {
      expect(await refusal(await ask())).toEqual([503, 'api_error'])
    } finally {
      all.config.models.address = address
    }
    expect(await money()).toEqual({ spent: 0, open: 0 })
  })

  test('a call whose program fell over is counted in full after a while', async () => {
    const { w, c } = all
    await w.t.admin`insert into studio_trial_calls (org_id, trial_id, id, usd, at) values (${c.orgA.id}, ${id}, gen_random_uuid(), 3, ${new Date(w.clock.now)})`
    expect((await all.look()).trial!.spentUsd).toBe('3')
    expect((await money()).spent).toBe(0)
    // as long as it can still answer, it waits
    for (const [minutes, then] of [[19, { spent: 0, open: 1 }], [2, { spent: 3, open: 0 }]] as const) {
      w.clock.now += minutes * 60_000
      await w.t.admin`update studio_trials set last_used_at = ${new Date(w.clock.now)} where id = ${id}`
      await watchTrials(all.env)
      expect(await money()).toEqual(then)
    }
  })
})

describe('the trial ends, and its calls are counted, in the same moment', () => {
  /** As the end of a trial does it: the trial first, and then its calls. `meanwhile` begins once the trial is held, and waits for it. */
  const ends = async (meanwhile: () => void) =>
    all.w.t.admin.begin(async (tx) => {
      await tx`update studio_trials set awake_seconds = awake_seconds where id = ${id}`
      meanwhile()
      for (let look = 0; ; look++) {
        const [row] = (await tx`select count(*)::int as n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`) as [{ n: number }]
        if (row.n > 0) break
        if (look > 500) throw new Error('Nobody waits for the trial')
        await Bun.sleep(10)
      }
      const calls = (await tx`delete from studio_trial_calls where trial_id = ${id} returning id`) as unknown[]
      return { calls: calls.length }
    })

  test('the answer of a model comes in', async () => {
    const [isAsked, mayAnswer] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()]
    answer = async () => (isAsked.resolve(), await mayAnswer.promise, said())
    const call = ask().then((res) => res.text())
    await isAsked.promise
    expect(await ends(mayAnswer.resolve)).toEqual({ calls: 1 })
    expect(await call).toContain('message_stop')
    expect(await money()).toEqual({ spent: 0, open: 0 })
  })

  test('the service looks for calls that nobody heard of any more', async () => {
    await all.w.t.admin`insert into studio_trial_calls (org_id, trial_id, id, usd, at) select org_id, id, gen_random_uuid(), 0.5, ${new Date(all.w.clock.now - 86_400_000)} from studio_trials where id = ${id}`
    let looks: Promise<unknown> | undefined
    expect(await ends(() => void (looks = watchTrials(all.env)))).toEqual({ calls: 1 })
    await looks
    expect(await money()).toEqual({ spent: 0, open: 0 })
  })
})

test('neither the maker\'s key nor a text of a call is in the database, the log or an answer', async () => {
  const words = 'a sentence that only this call has'
  const res = await ask({ messages: [{ role: 'user', content: words }] })
  const text = `${JSON.stringify([...res.headers])}${await res.text()}`
  const rows = JSON.stringify(await all.w.t.admin`select row_to_json(t)::text as t from studio_trials t`)
  for (const place of [text, rows, all.w.lines.join('\n')]) for (const secret of [MODEL_KEY, words, mine]) expect(place).not.toContain(secret)
})
