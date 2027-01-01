/**
 * DRF-5 (#2450): the real program is killed (`kill -9`) at another moment of each round, from the moment in which somebody says that an answer is wrong until the one who said it has heard of the
 * better map. The next program goes on. What was said and answered with 200 is not lost, a change stands once at its entry, and each message goes out once.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { doorTo, numbersFrom } from '../../../../test/helpers/kills.ts'
import { spawnOnDb } from '../../../../test/helpers/platform-db.ts'
import type { PlatformProcess } from '../../../../test/helpers/process.ts'
import { acceptLegalDocuments, authHeaders } from '../../../../test/helpers/sign-in.ts'
import { BASE, type Person } from '../../../../test/helpers/two-orgs.ts'
import { HERE } from '../../../data-connections/__tests__/data-world.ts'
import { WRONG_DUE_JOB } from '../work.ts'
import { ENTRIES, LOOKS, RIGHT, withMap, type WrongWorld, wrongWorld } from './wrong-world.ts'

/** `KILLS=30` for the long run. */
const KILLS = Math.min(100, Math.max(1, Number(process.env.KILLS ?? 4)))
/** `AWAY=30` for as long as the scenario of the issue says. */
const AWAY = Math.min(60, Math.max(1, Number(process.env.AWAY ?? 4)))
const MODEL = 'direct/scripted-0a1b2c3d'
const OPEN = 'How many claims are open?'
const KEY = 'number/open-claims'

let w: WrongWorld
let model: ReturnType<typeof Bun.serve>
let spare: Promise<{ process: PlatformProcess; port: number }>
const start = async (url = w.x.w.t.url) => {
  const process = spawnOnDb(url, { PLATFORM_PUBLIC_URL: BASE, PLATFORM_RATE_LIMIT_FACTOR: '1000', PLATFORM_ALLOW_PRIVATE_DATA_HOSTS: HERE.join(','), PLATFORM_DIRECT_MODEL_FAKE_URL: `http://127.0.0.1:${model.port}/v1` })
  return { process, port: (await process.waitForListening(60_000)).publicPort }
}
/** What the program that is gone had in its hands is free again, and the clock looks. */
async function minutesLater(): Promise<void> {
  await w.sql`update company_wrong_answers set held_until = now() - interval '1 second', next_try_at = now() where state = 'looking' and held_until is not null`
  await w.sql`insert into jobs (id, kind, payload, max_attempts) select gen_random_uuid(), ${WRONG_DUE_JOB}, '{}'::jsonb, 1 where not exists (select 1 from jobs where kind = ${WRONG_DUE_JOB} and status = 'queued' and run_at <= now())`
}
async function send(port: number, who: Person, method: string, rest: string, body?: unknown): Promise<{ status: number; body: any } | null> {
  try {
    const answer = await fetch(`http://127.0.0.1:${port}/api/v1/orgs/${w.x.A}/company-map${rest}`, { method, headers: { ...authHeaders(who, BASE), 'content-type': 'application/json' }, ...(body !== undefined && { body: JSON.stringify(body) }) })
    return { status: answer.status, body: await answer.json() }
  } catch {
    return null
  }
}
interface Now { state: string; gone: boolean }
const now = async (id: string): Promise<Now | null> => ((await w.sql`select w.state, false as gone from company_wrong_said s join company_wrong_answers w on w.org_id = s.org_id and w.id = s.wrong_id where s.id = ${id}`)[0] as Now | undefined) ?? null
async function until(id: string, states: readonly string[]): Promise<Now> {
  let last: Now | null = null
  // not more often: on a busy computer it would take the look away from a program that is there, and after five times nobody looks any more
  let next = Date.now() + 6_500
  for (const end = Date.now() + 30_000; Date.now() < end; await Bun.sleep(25)) {
    last = await now(id)
    if (last && states.includes(last.state)) return last
    if (Date.now() > next) { await minutesLater(); next = Date.now() + 6_500 }
  }
  throw new Error(`It did not come to ${states.join(' or ')}: ${JSON.stringify(last)}`)
}

beforeAll(async () => {
  w = await wrongWorld()
  w.x.w.clock.now = Date.now()
  await w.sql`update org_ai_connections set models = ${JSON.stringify([MODEL])}::text::jsonb, default_model = ${MODEL} where org_id = ${w.x.A}`
  model = Bun.serve({
    port: 0, hostname: '127.0.0.1',
    async fetch(req) {
      const sent = await req.text()
      await Bun.sleep(60)
      const { messages } = JSON.parse(sent) as { messages: Array<{ role: string; content: unknown }> }
      const isLook = sent.includes(LOOKS)
      // the look by a model has two steps: it tries, and it ends
      const hasTried = messages.some(({ role }) => role === 'tool')
      const [name, args] = !isLook ? withMap('SELECT open_claims FROM claim_letter')
        : !hasTried ? ['try_change', { changes: [{ kind: 'number', id: 'open-claims', set: { formula: 'count_different(claim_no)' } }] }] : ['finish', { verdict: 'change', try: 1, sentence: 'Each letter was counted.' }]
      const chunk = (choice: object, usage?: object) => `data: ${JSON.stringify({ id: 'x', object: 'chat.completion.chunk', created: 1, model: MODEL.split('/')[1], choices: [{ index: 0, ...choice }], ...(usage && { usage }) })}\n\n`
      return new Response(chunk({ delta: { role: 'assistant', tool_calls: [{ index: 0, id: `call_${messages.length}`, type: 'function', function: { name, arguments: JSON.stringify(args) } }] } }) + chunk({ delta: {}, finish_reason: 'tool_calls' }, { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 }) + 'data: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } })
    },
  })
  spare = start()
  const { port } = await spare
  for (const who of [w.editor, w.admin]) await acceptLegalDocuments(`http://127.0.0.1:${port}`, who.cookie, { headers: { origin: BASE } })
}, 180_000)
afterAll(async () => {
  ;(await spare?.catch(() => null))?.process.kill('SIGKILL')
  model?.stop(true)
  await w?.close()
}, 60_000)

/** An answer with the mistake in it, for somebody who calls it wrong. */
async function planted(): Promise<string> {
  // what stands beside the entry since the round before
  await w.sql`update company_map_entries set about = (about::jsonb - 'proposals' - 'putBy')::json where entry_id = 'open-claims'`
  await w.plant(KEY, { formula: 'count()' })
  await w.sql`delete from company_wrong_answers`
  await w.sql`delete from notifications`
  w.answers({ [OPEN]: [withMap('SELECT open_claims FROM claim_letter')] })
  w.x.w.clock.now = Date.now()
  return (await w.ask(OPEN)).id
}

test(`${KILLS} kills between "This is wrong" and the better map: nothing that was said is lost, and nothing is there or told twice`, async () => {
  const next = numbersFrom(Number(process.env.KILLS_FROM ?? 2450))
  const say = (port: number, id: string, about: string, isNumber: boolean) => send(port, w.editor, 'POST', '/wrong-answers', { id, about: { kind: 'asked', id: about }, said: isNumber ? null : 'These are letters, and no claims.', right: isNumber ? { is: RIGHT.open, row: null } : null })
  /** From "This is wrong" to the message, over one program. Each step can be cut off, and is done again by the next one. */
  async function through(port: number, id: string, about: string, isNumber: boolean): Promise<void> {
    const said = await say(port, id, about, isNumber)
    expect([200]).toContain(said!.status)
    await until(id, ['found', 'in_map', 'better'])
    const wrongId = said!.body.wrongId as string
    if ((await now(id))!.state === 'found') expect((await send(port, w.admin, 'POST', `/wrong-answers/${wrongId}/propose`, {}))!.status).toBe(200)
    expect((await w.map(w.admin, 'GET', `/entries/${KEY}`)).proposals).toHaveLength(1)
    await w.plant(KEY, ENTRIES[KEY]!)
    await minutesLater()
    await until(id, ['better'])
  }
  // without a kill first, to know how long the part takes that the program does by itself
  const takes: number[] = []
  for (const isNumber of [true, false]) {
    const [about, id, { port }] = [await planted(), Bun.randomUUIDv7(), await spare]
    const begun = performance.now()
    await say(port, id, about, isNumber)
    await until(id, ['found'])
    takes.push((performance.now() - begun) * 1.2)
    await through(port, id, about, isNumber)
  }

  let [cut, notSaid, twice] = [0, 0, 0]
  for (let round = 1; round <= KILLS; round++) {
    const isNumber = round % 2 === 0
    const about = await planted()
    const id = Bun.randomUUIDv7()
    const program = await spare
    spare = start()
    const went = (async () => {
      const said = await say(program.port, id, about, isNumber)
      if (said === null) return 'nothing'
      for (; (await now(id))?.state === 'looking'; await Bun.sleep(10));
      await send(program.port, w.admin, 'POST', `/wrong-answers/${said.body.wrongId}/propose`, {})
      return 'said'
    })()
    await Bun.sleep(next() * takes[isNumber ? 0 : 1]!)
    program.process.kill('SIGKILL')
    // what waits for the program that is gone ends with the next one
    const isThere = await now(id)
    if (isThere === null) notSaid += 1
    if (isThere === null || isThere.state === 'looking' || isThere.state === 'found') cut += 1
    const { port } = await spare
    await minutesLater()
    await through(port, id, about, isNumber)
    await went
    const [rows] = (await w.sql`select (select count(*)::int from company_wrong_answers) as wrongs, (select count(*)::int from company_wrong_said) as said`) as unknown as Array<{ wrongs: number; said: number }>
    expect([round, rows!.wrongs, rows!.said]).toEqual([round, 1, 1])
    const told = (await w.sql`select type, user_id, count(*)::int as n from notifications where type like 'company_map.wrong%' group by 1, 2`) as unknown as Array<{ type: string; n: number }>
    twice += told.filter(({ n }) => n !== 1).length
    expect([round, told.filter(({ type }) => type === 'company_map.wrong_answered').length]).toEqual([round, 1])
  }
  console.info(`[drf-5] ${KILLS} kills within ${takes.map(Math.round).join(' and ')} ms after "This is wrong": ${cut} were cut off, ${notSaid} of them before it was written; ${twice} told twice`)
  expect(twice).toBe(0)
  expect(await w.sql`select 1 from company_map_asked where measured`).toHaveLength(0)
  expect(cut).toBeGreaterThan(0)
}, 60_000 + KILLS * 60_000)

test(`PostgreSQL is away for ${AWAY} seconds while it is looked at, and then one of the two programs is stopped: the other one goes on, and nothing is there or told twice`, async () => {
  const door = doorTo(w.x.w.t.url)
  await door.open()
  const both = await Promise.all([start(door.url()), start(door.url())])
  try {
    const about = await planted()
    const id = Bun.randomUUIDv7()
    const words = { id, about: { kind: 'asked', id: about }, said: 'These are letters, and no claims.', right: null }
    const said = await send(both[0]!.port, w.editor, 'POST', '/wrong-answers', words)
    expect(said!.status).toBe(200)
    await door.close()
    await Bun.sleep(200)
    // nobody is told that it was written, and nothing of the error reaches them
    const without = await send(both[1]!.port, w.editor, 'POST', '/wrong-answers', { ...words, id: Bun.randomUUIDv7() })
    expect(without === null || without.status >= 500).toBe(true)
    expect(JSON.stringify(without?.body ?? '')).not.toMatch(/postgres|ECONN|select|company_wrong/i)
    await Bun.sleep(AWAY * 1_000)
    await door.open()
    both[0]!.process.kill('SIGTERM')
    await until(id, ['found'])
    const { port } = both[1]!
    // the same once more, since the page did not know whether it came in
    expect((await send(port, w.editor, 'POST', '/wrong-answers', words))!.body.id).toBe(id)
    expect((await send(port, w.admin, 'POST', `/wrong-answers/${said!.body.wrongId}/propose`, {}))!.status).toBe(200)
    expect((await w.map(w.admin, 'GET', `/entries/${KEY}`)).proposals).toHaveLength(1)
    await w.plant(KEY, ENTRIES[KEY]!)
    await minutesLater()
    await until(id, ['better'])
    expect(await w.sql`select 1 from company_wrong_said`).toHaveLength(1)
    expect(((await w.sql`select count(*)::int as n from notifications where type like 'company_map.wrong%' group by type, user_id`) as unknown as Array<{ n: number }>).filter(({ n }) => n !== 1)).toEqual([])
    expect(await w.sql`select 1 from company_map_asked where measured`).toHaveLength(0)
  } finally {
    for (const { process } of both) process.kill('SIGKILL')
    await door.close()
  }
}, 180_000 + AWAY * 1_000)
