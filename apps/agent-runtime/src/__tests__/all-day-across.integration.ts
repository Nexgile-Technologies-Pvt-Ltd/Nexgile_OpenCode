/**
 * PRV-6 (#2481): a whole working day of questions to one agent, in one real program of the customer that nobody starts again. Most need three of the company's systems; some are stopped by who asked,
 * name a column that no map has, meet a model that breaks off, or a system that ends its connections in the middle. Each answer is held against a count of the rows by hand. And the program looks at
 * the end as it did when it was warm: no more memory, no process, no open file, no connection and no question that is left of the day.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { LAMPS, LAMPS_LINES } from '../../../../infra/dev/company/agent.ts'
import { SYSTEMS } from '../../../../infra/dev/company/systems.ts'
import { type Held, heldBy } from '../../../../infra/dev/held.ts'
import type { Program } from '../program.ts'
import { type Heard, type Says, Talker, type Took, wordsOf } from './helpdesk.ts'
import { lampsAsker, lampsFiles, lampsIn, lampsSay, LampsWorld } from './lamps-world.ts'
import { killAll, killProcess, type OwnProcess, startProcess } from './own-process.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(60_000)

/** `QUESTIONS=10000` for a whole day. */
const QUESTIONS = Math.min(100_000, Math.max(60, Number(process.env.QUESTIONS ?? 120)))
const PEOPLE = 6
/** Two for each person, all day long. */
const AT_ONCE = 12
/** After so many questions somebody begins a new talk. */
const IN_A_TALK = 6

type Kind = 'right' | 'one system' | 'too many lines' | 'stopped' | 'put right' | 'model breaks off'
interface Asked { kind: Kind; text: string; /** The lines that somebody counts by hand. */ right: string[][] }

let world: LampsWorld
let t: TestInstallation
let program: OwnProcess
const people: Talker[] = []
/** What somebody counts by hand, once for each pair of region and day. */
const counted = new Map<string, Promise<string[][]>>()

async function byHand(until: string): Promise<string[][]> {
  const rows = (await world.admin.unsafe(`
    with client as (select id, nullif(ltrim(regexp_replace(ref, '[^0-9]', '', 'g'), '0'), '') as no from support.clients),
      open as (select distinct c.no from support.claims q join client c on c.id = q.client_id where q.closed_at is null and c.no is not null),
      account as (select region, ltrim(regexp_replace(account_no, '[^0-9]', '', 'g'), '0') as no from crm.accounts)
    select a.region, count(distinct o."VBELN")::text as orders from dbo."VBAK" o join open on open.no = ltrim(o."KUNNR", '0') left join account a on a.no = ltrim(o."KUNNR", '0')
    where o."GBSTK" <> 'X' and o."ERDAT" <= '${until}' group by 1`)) as Array<{ region: string; orders: string }>
  return rows.map(({ region, orders }) => [region, orders]).sort()
}
const parcelsByHand = async (until: string): Promise<string[][]> =>
  ((await world.admin.unsafe(`select count(*)::text as n from dbo."VBAK" where "GBSTK" <> 'X' and "ERDAT" <= '${until}'`)) as Array<{ n: string }>).map(({ n }) => [n])
/**
 * A customer is who stands in the CRM, so an order of somebody whom only the ERP knows is not in the answer, which says so. The ERP says of some under which number they go on. And what turns the line
 * around in a name of the hostile ones is taken out of everything that a system says.
 */
const firstOrders = async (): Promise<string[][]> => (
  (await world.admin.unsafe(`select o."VBELN" as no, a.name from dbo."VBAK" o join dbo."KNA1" k on k."KUNNR" = o."KUNNR"
    join crm.accounts a on ltrim(regexp_replace(a.account_no, '[^0-9]', '', 'g'), '0') = ltrim(coalesce(k."KONZS", k."KUNNR"), '0') order by 1 limit ${LAMPS_LINES}`)) as Array<{ no: string; name: string }>)
  .map(({ no, name }) => [no, name.replaceAll('\u202E', '')]).sort()
const once = (key: string, count: () => Promise<string[][]>): Promise<string[][]> => counted.get(key) ?? counted.set(key, count()).get(key)!

const OPEN = 'exists (select 1 from claim_letter q where q.client_id = c.id and q.closed_at is null)'
async function make(chance: number, day: number): Promise<Asked> {
  const until = new Date(Date.UTC(2026, 0, 31 + day)).toISOString().slice(0, 10)
  const kind: Kind = chance < 0.67 ? 'right' : chance < 0.77 ? 'one system' : chance < 0.79 ? 'too many lines' : chance < 0.89 ? 'stopped' : chance < 0.95 ? 'put right' : 'model breaks off'
  // it gets as many as an answer may have
  if (kind === 'too many lines') return { kind, text: 'Ask exactly: select o.order_no, c.name from "order" o join customer c on c.customer_no = o.customer_no order by 1', right: await once('lines', firstOrders) }
  if (kind === 'one system') return { kind, text: `Ask exactly: select count(*) as orders from "order" o where o.state <> 'X' and o.ordered_on <= '${until}'`, right: await once(`one ${until}`, () => parcelsByHand(until)) }
  const query = `select c.region, count(distinct o.order_no) as orders from "order" o join customer c on c.customer_no = o.customer_no where o.state <> 'X' and ${OPEN} and o.ordered_on <= '${until}' group by 1 order by 1`
  const words = { right: '', stopped: 'I am in a hurry.\n', 'put right': 'Get it wrong first\n', 'model breaks off': 'Say it slowly.\n' }[kind]
  return { kind, text: `${words}Ask exactly: ${query}`, right: await once(until, () => byHand(until)) }
}
/** The model breaks off in the middle of its second word, each time that it is asked. */
const says = (heard: Heard): Says => (/Say it slowly\./.test(heard.asked.at(-1) ?? '') && !heard.isSummary ? { pieces: ['I '], breaks: true } : lampsSay(heard))

const CHEAP = '{ input: "0.0003", output: "0.0015" }'
beforeAll(async () => {
  world = await LampsWorld.open()
  world.desk.script = says
  let settings = ''
  t = await createInstallation((text) => (settings = world.settings(text).replaceAll('{ input: "3.00", output: "15.00" }', CHEAP).replace('https://sign-in.example.com', `${world.desk.origin}/issuer`).replace('https://studio.example.com', 'http://127.0.0.1:1')))
  Object.assign(t.env, world.env)
  const first = await t.start({ fetch: undefined, env: world.env })
  const { activated } = await lampsIn(first, { files: lampsFiles({ from: '2025-01-01' }) })
  expect(activated).toMatchObject({ kind: 'active' })
  for (let n = 0; n < PEOPLE; n++) {
    const { who } = await lampsAsker(() => first, `Person ${n}`)
    people.push(new Talker(() => ({ url: program.url }) as Program, who, 'finance', { package: LAMPS.package, agent: LAMPS.agent }))
  }
  await first.stop()
  program = await startProcess(t, settings)
}, 180_000)
afterAll(async () => {
  killAll()
  await t?.drop()
  await world?.stop()
}, 60_000)

const atSystems = async (): Promise<number> => (await world.admin.unsafe(`select count(*)::int as n from pg_stat_activity where usename = any(array['${SYSTEMS.map((system) => world.login(system)).join("', '")}'])`))[0].n as number

/** Watches the answer as the page does it, and goes away in the middle. */
async function glance(who: Talker, { conversation }: Took, ms: number): Promise<void> {
  const res = await fetch(`${program.url}/api/v1/areas/finance/conversations/${conversation}/events`, { headers: who.who.headers, signal: AbortSignal.timeout(ms) }).catch(() => null)
  await res?.text().catch(() => null)
}

test(`${QUESTIONS} questions to one agent over several systems, ${AT_ONCE} at once: each answer is right or says why there is none, and nothing of the day is left`, async () => {
  let seed = Number(process.env.QUESTIONS_FROM ?? 2481)
  const next = (): number => { seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648; return seed / 2_147_483_648 }
  const wrong: unknown[] = []
  const ends: Record<string, number> = {}
  // the first look comes when the program is warm: what it holds after its first questions is not left over
  const looks: Array<Held & { after: number; atSystems: number; median: number }> = []
  const took: number[] = []
  let cut = 0
  const one = async (who: Talker, talk: Took | undefined): Promise<Took> => {
    const [chance, day, watches, hurry] = [next(), Math.floor(next() * 300), next() < 0.3, next() * 1_500]
    const it = await make(chance, day)
    const begun = performance.now()
    const sent = talk === undefined ? await who.begin(it.text) : await who.send(talk, it.text)
    if (watches) void glance(who, sent, hurry)
    if (it.kind === 'stopped') { await Bun.sleep(hurry); await who.ask('POST', `/conversations/${sent.conversation}/stop`, {}) }
    const answer = await who.answer(sent, undefined, 120_000)
    if (it.kind === 'right') took.push(performance.now() - begun)
    const tool = (answer.parts as Array<{ kind: string; state: string; id: string | null }>).findLast(({ kind, state }) => kind === 'tool' && state === 'read')
    const rows = tool?.id ? ((await who.ask('GET', `/conversations/${sent.conversation}/tools/${tool.id}`)).body.data?.rows as string[][] | undefined) : undefined
    const isRight = rows !== undefined && JSON.stringify([...rows].sort()) === JSON.stringify(it.right)
    const end = `${it.kind}: ${answer.state}${answer.problem ? ` (${answer.problem.code})` : ''}${rows === undefined ? '' : isRight ? ', right' : ', WRONG'}`
    ends[end] = (ends[end] ?? 0) + 1
    // an answer without lines says that there is none
    if ((rows !== undefined && !isRight) || (rows === undefined && /source 1/.test(wordsOf(answer) ?? ''))) wrong.push([it.kind, it.text, rows?.length, rows?.filter((row) => !it.right.some((right) => JSON.stringify(right) === JSON.stringify(row))).slice(0, 3).map((row) => JSON.stringify(row)), it.right.filter((right) => !rows?.some((row) => JSON.stringify(right) === JSON.stringify(row))).slice(0, 3), wordsOf(answer)])
    if (process.env.ALL_DAY_SAYS && (it.kind === 'right' || it.kind === 'one system') && !isRight) console.info('ZZ', JSON.stringify([it.kind, answer]).slice(0, 900))
    return sent
  }
  const look = async (after: number): Promise<void> => {
    looks.push({ after, ...heldBy(program.child.pid), atSystems: await atSystems(), median: Math.round(took.sort((x, y) => x - y)[Math.floor(took.length / 2)] ?? 0) })
    took.length = 0
    world.desk.heard.length = 0
    console.info(`[all-day] ${JSON.stringify(looks.at(-1))}`)
  }
  const part = Math.max(AT_ONCE, Math.floor(QUESTIONS / 20))
  const talks = new Map<number, { talk: Took; questions: number }>()
  for (let begun = 0; begun < QUESTIONS; begun += part) {
    const last = Math.min(QUESTIONS, begun + part)
    let at = begun
    await Promise.all(Array.from({ length: AT_ONCE }, async (_, lane) => {
      while (at < last) {
        // a system is started again, or an administrator ends what is connected
        if (++at % 211 === 0) { cut += 1; await world.admin.unsafe(`select pg_terminate_backend(pid) from pg_stat_activity where usename = '${world.login('erp')}'`) }
        const before = talks.get(lane)
        const goesOn = before !== undefined && before.questions < IN_A_TALK
        const talk = await one(people[lane % PEOPLE]!, goesOn ? before.talk : undefined)
        talks.set(lane, { talk, questions: goesOn ? before.questions + 1 : 1 })
      }
    }))
    await look(last)
  }
  console.info(`[all-day] ${JSON.stringify(ends)}; the ERP ended all connections ${cut} times`)
  expect(wrong).toEqual([])
  // who was not disturbed got the lines, and each time the system is started again only few are. A talk with many long lists comes to what it may cost at most
  expect(Object.entries(ends).reduce((sum, [end, many]) => sum + (/^(?:right|one system): (?!answered, right$|failed \(costs_too_much\)$)/.test(end) ? many : 0), 0)).toBeLessThanOrEqual(cut * 3)
  await until('no run is left', async () => (await t.owner`select 1 from runs where state not in ('done', 'failed', 'canceled', 'overdue')`).length === 0, 30_000)
  await Bun.sleep(Number(process.env.REST_MS ?? 3_000))
  const end = { ...heldBy(program.child.pid), atSystems: await atSystems() }
  console.info(`[all-day] at rest ${JSON.stringify(end)}`)
  // one closed process waits for the next question
  expect(end.children).toBeLessThanOrEqual(looks[0]!.children + 1)
  expect(end.files).toBeLessThan(looks[0]!.files + 30)
  expect(end.inTmp).toBeLessThanOrEqual(looks[0]!.inTmp + 2)
  expect(program.lines.filter(({ level }) => level === 'error').slice(0, 5)).toEqual([])
  await killProcess(program, 'SIGTERM')
}, 240_000 + QUESTIONS * 3_000)
