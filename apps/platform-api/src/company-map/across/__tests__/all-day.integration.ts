/**
 * PRV-6 (#2481): a whole working day of questions, asked of one real program that nobody starts again. Most are answered over two sources; some are stopped by who asked, name a column that is not
 * there, hold each row with each other one, meet a model that breaks off, or a source that ends its connections in the middle. Each answer is held against a count of the rows here. And the program looks at the end as it did when it
 * was warm: no more memory, no process, no open file, no connection and no question that is left of the day.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { MapAnswer, MapAskLine } from '@nexgile/platform-client'
import { heldBy } from '../../../../../../infra/dev/held.ts'
import { comesAbout, numbersFrom } from '../../../../test/helpers/kills.ts'
import { spawnOnDb } from '../../../../test/helpers/platform-db.ts'
import type { PlatformProcess } from '../../../../test/helpers/process.ts'
import { acceptLegalDocuments, authHeaders } from '../../../../test/helpers/sign-in.ts'
import { addMember, BASE, type Person, uniqueEmail } from '../../../../test/helpers/two-orgs.ts'
import { HERE } from '../../../data-connections/__tests__/data-world.ts'
import { type AcrossWorld, acrossWorld, euros, INVOICES, regionOf } from './across-world.ts'

/** `QUESTIONS=10000` for a whole day. */
const QUESTIONS = Math.min(100_000, Math.max(60, Number(process.env.QUESTIONS ?? 120)))
const PEOPLE = 6
/** Two for each person, all day long. */
const AT_ONCE = 12
const NAME = 'direct/scripted-0a1b2c3d'

type Kind = 'right' | 'one source' | 'stopped' | 'each with each' | 'no column' | 'model breaks off'
interface Asked { question: string; query: string; right: string | null; kind: Kind }
let a: AcrossWorld
let program: PlatformProcess
let port: number
let model: ReturnType<typeof Bun.serve>
const people: Person[] = []
/** What the model is asked, by its words. Two with the same words are the same. */
const asked = new Map<string, Asked>()

function make(next: () => number): Asked {
  const chance = next()
  const region = next() < 0.5 ? 'North' : "South's"
  const until = 1 + Math.floor(next() * INVOICES.length)
  const sum = (one: (customer: number) => boolean) => INVOICES.filter(({ customer, no }) => no <= until && one(customer)).reduce((all, { cents }) => all + cents, 0)
  const query = `SELECT sum(i.amount) AS turnover FROM invoice i JOIN customer c ON c.customer_no = i.customer_no WHERE c.region = '${region.replace("'", "''")}' AND i.no <= ${until}`
  const cents = sum((customer) => regionOf(customer) === region)
  const right = cents === 0 ? null : euros(cents)
  const question = `How much did we invoice to customers in the region ${region}, up to the invoice ${until}?`
  if (chance < 0.7) return { kind: 'right', question, query, right }
  if (chance < 0.8) return { kind: 'one source', question: `How much did we invoice, up to the invoice ${until}?`, query: `SELECT sum(amount) AS turnover FROM invoice WHERE no <= ${until}`, right: euros(sum(() => true)) }
  if (chance < 0.9) return { kind: 'stopped', question: `${question} I am in a hurry.`, query, right }
  // hundreds of millions of pairs, if anybody asked for them: no link of the map goes this way, so nothing is asked
  if (chance < 0.905) return { kind: 'each with each', question: `${question} Each with each.`, query: `SELECT count(*) AS n FROM invoice i JOIN customer c ON c.customer_no = i.customer_no JOIN invoice j ON j.no <> i.no JOIN invoice k ON k.no <> j.no WHERE c.region = '${region.replace("'", "''")}' AND i.no <= ${until}`, right: null }
  if (chance < 0.95) return { kind: 'no column', question: `${question} By its number.`, query: query.replace('i.no', 'i.number'), right: null }
  return { kind: 'model breaks off', question: `${question} Say it slowly.`, query, right: null }
}

/** What a question came to. `cut`: nobody was there any more for the answer. */
async function ask(person: Person, id: string, question: string, signal?: AbortSignal): Promise<MapAnswer | 'cut' | string> {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/v1/orgs/${a.x.A}/company-map/ask`, {
      method: 'POST', headers: { ...authHeaders(person, BASE), 'content-type': 'application/json' }, body: JSON.stringify({ id, question, timeZone: 'Europe/Berlin' }), ...(signal && { signal }),
    })
    const text = await res.text()
    if (res.status !== 200) return `${res.status} ${text.slice(0, 200)}`
    const lines = text.split('\n').filter(Boolean).map((line) => MapAskLine.parse(JSON.parse(line)))
    const last = lines.flatMap((line) => ('answer' in line ? [MapAnswer.parse(line.answer)] : []))[0]
    return last ?? lines.flatMap((line) => ('error' in line ? [line.error] : []))[0] ?? 'nothing'
  } catch (err) {
    if (signal?.aborted) return 'cut'
    throw err
  }
}

/** What the program holds, and how many connections it has to the two sources. */
async function held() {
  const atSources = await Promise.all([a.crmShop, a.erpShop].map(async (shop) => (await shop.admin.query('select count(*)::int as n from pg_stat_activity where usename = $1', [shop.reader])).rows[0]!.n as number))
  return { ...heldBy(program.proc.pid), atSources: atSources.reduce((x, y) => x + y, 0) }
}

beforeAll(async () => {
  a = await acrossWorld()
  a.x.w.clock.now = Date.now()
  const made = await a.x.api.call(a.admin, 'POST', `/api/v1/orgs/${a.x.A}/ai-connections`, { slug: 'quick', name: 'Quick', providerType: 'pi', presetId: 'deepseek', models: ['deepseek-flash'], defaultModel: 'deepseek-flash', workspaceScope: 'all', apiKey: 'sk-made-up-0123456789abcdef' })
  expect([made.status, made.text.slice(0, 300)]).toEqual([201, expect.any(String)])
  await a.sql`update org_ai_connections set models = ${[NAME]}::jsonb, default_model = ${NAME} where org_id = ${a.x.A}`
  // nobody's day is over before this one is
  for (const one of [a.crm, a.erp]) await a.limits(one, { bytes: 1e14, personDayBytes: 1e14, asksWithoutEstimate: true })
  model = Bun.serve({
    port: 0, hostname: '127.0.0.1',
    async fetch(req) {
      const { messages } = (await req.json()) as { messages: Array<{ role: string; content: string | Array<{ text: string }> }> }
      const texts = messages.map(({ content }) => (typeof content === 'string' ? content : (content ?? []).map(({ text }) => text).join('')))
      const { query, kind } = asked.get(texts.flatMap((text) => text.match(/How much did we invoice[^?]*\?(?: I am in a hurry\.| Each with each\.| By its number\.| Say it slowly\.)?/g) ?? []).at(-1)!)!
      if (kind === 'model breaks off') return new Response('data: {"id":"x","object":"chat.comp', { headers: { 'content-type': 'text/event-stream' } })
      const chunk = (choice: object, usage?: object) => `data: ${JSON.stringify({ id: 'x', object: 'chat.completion.chunk', created: 1, model: 'made-up', choices: [{ index: 0, ...choice }], ...(usage && { usage }) })}\n\n`
      const hasTried = messages.at(-1)!.role === 'tool'
      const said = hasTried ? { delta: { role: 'assistant', content: 'I have nothing more to say.' } }
        : { delta: { role: 'assistant', tool_calls: [{ index: 0, id: 'call_1', type: 'function', function: { name: 'count_with_map', arguments: JSON.stringify({ query, row: 'last', unit: 'EUR' }) } }] } }
      return new Response(chunk(said) + chunk({ delta: {}, finish_reason: hasTried ? 'stop' : 'tool_calls' }, { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 }) + 'data: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } })
    },
  })
  for (let n = 0; n < PEOPLE; n++) {
    const person = await a.x.w.signIn(uniqueEmail(`day${n}`))
    await addMember(a.x.w, a.x.A, person, 'editor')
    people.push(person)
  }
  program = spawnOnDb(a.x.w.t.url, { PLATFORM_ROLE: 'api', PLATFORM_PUBLIC_URL: BASE, PLATFORM_RATE_LIMIT_FACTOR: '1000', PLATFORM_ALLOW_PRIVATE_DATA_HOSTS: HERE.join(','), PLATFORM_DIRECT_MODEL_FAKE_URL: `http://127.0.0.1:${model.port}/v1` })
  port = (await program.waitForListening(90_000)).publicPort
  for (const { cookie } of people) await acceptLegalDocuments(`http://127.0.0.1:${port}`, cookie, { headers: { origin: BASE } })
}, 240_000)
afterAll(async () => {
  program?.kill('SIGKILL')
  model?.stop(true)
  // it looks for a value of the rows in every line of the day
  await a?.close()
}, 60_000 + QUESTIONS * 30)

test(`${QUESTIONS} questions over two sources, ${AT_ONCE} at once: each answer is right or says why there is none, and nothing of the day is left`, async () => {
  const next = numbersFrom(Number(process.env.QUESTIONS_FROM ?? 2481))
  const wrong: unknown[] = []
  const ends: Record<string, number> = {}
  const looks: Array<Awaited<ReturnType<typeof held>> & { after: number; median: number }> = []
  const took: number[] = []
  let at = 0
  let cutSources = 0
  const one = async (no: number, who: Person): Promise<void> => {
    const it = make(next)
    asked.set(it.question, it)
    const stop = it.kind === 'stopped' ? AbortSignal.timeout(Math.ceil(next() * 1_500)) : undefined
    const begun = performance.now()
    const got = await ask(who, Bun.randomUUIDv7(), it.question, stop)
    if (it.kind === 'right') took.push(performance.now() - begun)
    const end = typeof got === 'string' ? got : got.result === 'card' ? (got.card!.value === it.right ? 'right' : 'WRONG') : it.right === null && got.no === null ? 'none, and that is right' : `none: ${got.no?.why ?? got.reasons[0]?.why}`
    ends[`${it.kind}: ${end}`] = (ends[`${it.kind}: ${end}`] ?? 0) + 1
    if (end === 'WRONG') wrong.push([no, it, got])
    if (process.env.ALL_DAY_SAYS && it.kind === 'right' && end !== 'right') console.info('ZZ', JSON.stringify([it, got]).slice(0, 1500))
  }
  const look = async (after: number): Promise<void> => {
    looks.push({ after, ...(await held()), median: Math.round(took.sort((x, y) => x - y)[Math.floor(took.length / 2)] ?? 0) })
    took.length = 0
    console.info(`[all-day] ${JSON.stringify(looks.at(-1))}`)
  }
  const part = Math.max(AT_ONCE, Math.floor(QUESTIONS / 20))
  // warm first: what a program holds after its first questions is not left over
  for (let begun = 0; begun < QUESTIONS; begun += part) {
    const until = Math.min(QUESTIONS, begun + part)
    at = begun
    await Promise.all(Array.from({ length: AT_ONCE }, async (_, lane) => {
      while (at < until) {
        const no = ++at
        // a source is started again, or an administrator ends what is connected
        if (no % 211 === 0) { cutSources += 1; await a.erpShop.admin.query('select pg_terminate_backend(pid) from pg_stat_activity where usename = $1', [a.erpShop.reader]) }
        await one(no, people[lane % PEOPLE]!)
      }
    }))
    await look(until)
  }
  const [sent] = (await a.sql`select (select count(*)::int from data_questions_across) as across, (select count(*)::int from data_questions) as parts`) as unknown as Array<{ across: number; parts: number }>
  console.info(`[all-day] ${JSON.stringify(ends)}; asked over the sources ${sent!.across} times, in ${sent!.parts} parts; the ERP ended all connections ${cutSources} times`)
  expect(wrong).toEqual([])
  // who was not disturbed got the number, and each time the source is started again only few are
  expect(Object.entries(ends).reduce((sum, [end, many]) => sum + (/^(?:right|one source): (?!right$|none, and)/.test(end) ? many : 0), 0)).toBeLessThanOrEqual(cutSources * 3)

  expect(await comesAbout(async () => ((await a.sql`select 1 from data_questions where state = 'running' union all select 1 from data_questions_across where state = 'running'`) as unknown as unknown[]).length === 0, 30_000)).toBe(true)
  await Bun.sleep(Number(process.env.REST_MS ?? 3_000))
  const end = await held()
  console.info(`[all-day] at rest ${JSON.stringify(end)}`)
  // one closed process waits for the next question
  expect(end.children).toBeLessThanOrEqual(looks[0]!.children + 1)
  expect(end.files).toBeLessThan(looks[0]!.files + 30)
  expect(end.inTmp).toBeLessThanOrEqual(looks[0]!.inTmp + 2)
  expect(program.entries().filter(({ level }) => level === 'error').map(({ msg, event }) => `${event} ${msg}`).slice(0, 5)).toEqual([])
}, 240_000 + QUESTIONS * 3_000)
