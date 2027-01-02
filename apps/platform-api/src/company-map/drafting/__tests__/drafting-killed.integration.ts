/**
 * DRF-1 (#2446): the service is killed while it drafts the map. It runs twice, as the real program (`main()`), with a made-up model on a port of its own. In each round somebody starts a draft, and
 * at a moment that is another one each time the program that works on it gets SIGKILL. The other one goes on. Afterwards the map is the same as after a draft that nobody disturbed: nothing is
 * missing and nothing is there twice. So it is with the numbers (DRF-2, #2447): those of two views that do not agree, which a person is asked about, and one that the model found.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { comesAbout, doorTo, numbersFrom } from '../../../../test/helpers/kills.ts'
import { spawnOnDb } from '../../../../test/helpers/platform-db.ts'
import type { PlatformProcess } from '../../../../test/helpers/process.ts'
import type { GotByModel, ModelSays } from '../../../../test/helpers/scripted-chat.ts'
import { HERE } from '../../../data-connections/__tests__/data-world.ts'
import { DRAFT_JOB } from '../env.ts'
import { DRAFT_DUE_JOB } from '../work.ts'
import { type Call, type DraftWorld, draftWorld } from './draft-world.ts'
import { askedFor } from './papers-world.ts'

/** `KILLS=30` for the long run. Several beside each other: another `KILLS_FROM` for each. */
const KILLS = Math.min(100, Math.max(1, Number(process.env.KILLS ?? 6)))
/** So long is the database of the platform away. `AWAY_MS=30000` for the long run. */
const AWAY_MS = Number(process.env.AWAY_MS ?? 3_000)
const SCRIPTED = 'direct/scripted-0000c0de'

const STEPS: Call[][] = [
  [['write_tables', { source: 'crm', tables: [{ table: 'sales.accounts', title: 'Company', meaning: 'Somebody who buys.' }, { table: 'sales.contacts', title: 'Contact', meaning: 'Somebody who works there.' }] }]],
  [['leave_out', { source: 'crm', tables: [{ table: 'sales.calls', why: 'Nobody needs the calls.' }] }], ['note', { text: 'Nobody says what a deal is worth after it is lost.' }]],
  [['ask', { question: 'Is a deal that is lost still a deal?', because: 'The stage says lost.', options: ['Yes', 'No'] }]],
  [['write_tables', { source: 'erp', tables: [{ table: 'sales.VBAK', title: 'Order', meaning: 'What a customer ordered.' }] }]],
]
/** Two views of the CRM that do not say the same about the open deals. */
const VIEWS = {
  tables: ['v_pipeline', 'v_deals'],
  fill: async ({ admin, reader }: DraftWorld['crmShop']) => {
    await admin.query("create view sales.v_pipeline as select sum(worth) as pipeline_eur, count(*) as open_deals from sales.deals where stage = 'open'; create view sales.v_deals as select sum(worth) as pipeline_eur from sales.deals where stage <> 'lost'")
    await admin.query(`grant select on sales.v_pipeline, sales.v_deals to ${reader}`)
  },
}
const CONTACTS = { name: 'contacts', is: '', title: 'Contacts', meaning: 'Everybody who works there.', also: [], over: 'contact', formula: 'count()', where: '', day: '', unit: 'contacts', rate_day: '', sentences: [], asks: null }
/** The next step is the one after those that were said already: a question that was asked twice gets the same answer. */
const says = (got: GotByModel): ModelSays => {
  const what = askedFor(got)
  if (what === 'numbers') return { text: JSON.stringify({ rates: null, numbers: [CONTACTS] }) }
  if (what === 'look') return { text: JSON.stringify({ numbers: [] }) }
  const { talk } = got
  const step = STEPS[talk.filter((one) => one.startsWith('assistant: ')).length]
  return { calls: (step ?? [['finish', {}]]) as never }
}

let w: DraftWorld
let door: ReturnType<typeof doorTo>
let service: ReturnType<typeof Bun.serve>
let asked = 0
let programs: Promise<PlatformProcess>[] = []
const begins = async (): Promise<PlatformProcess> => {
  const program = spawnOnDb(door.url(), { PLATFORM_ALLOW_PRIVATE_DATA_HOSTS: HERE.join(','), PLATFORM_DIRECT_MODEL_FAKE_URL: `http://127.0.0.1:${service.port}/v1` })
  await program.waitForListening(60_000)
  return program
}
const runs = async () => (await w.w.t.admin`select id, state, why, tries, held_by as "heldBy" from company_draft_runs order by created_at, id`) as Array<{ id: string; state: string; why: string | null; tries: number; heldBy: string | null }>
const isTaken = async (): Promise<boolean> => (await runs()).some(({ state, heldBy }) => state === 'waiting' && heldBy !== null)
const look = () => w.w.t.admin`insert into jobs (id, kind, payload, max_attempts) values (gen_random_uuid(), ${DRAFT_DUE_JOB}, '{}'::jsonb, 1)`
/** Nobody has heard of the worker that held it, and whoever had its job is gone. */
async function minutesLater(): Promise<void> {
  await w.w.t.admin`update company_draft_runs set held_until = now() - interval '1 second' where held_until is not null`
  await w.w.t.admin`delete from jobs where kind in (${DRAFT_JOB}, ${DRAFT_DUE_JOB}) and status in ('queued', 'running', 'done')`
  await look()
}
/** Which of the programs that live has the draft at this moment. -1: none of them. */
async function whoHasIt(both: readonly PlatformProcess[]): Promise<number> {
  const [job] = (await w.w.t.admin`select locked_by as worker from jobs where kind = ${DRAFT_JOB} and status = 'running'`) as Array<{ worker: string }>
  return both.findIndex((program) => program.entries().some(({ event, worker_id: worker }) => event === 'worker_started' && worker === job?.worker))
}
/** The one that has the draft, or the older one. */
async function killsOne(): Promise<void> {
  const both = await Promise.all(programs)
  const at = Math.max(0, await whoHasIt(both))
  both[at]!.kill('SIGKILL')
  programs = programs.filter((_, one) => one !== at)
}
/** For so long the model was asked nothing and no program that lives had the draft: whoever had it is gone. On a busy computer it only takes longer, and must not be taken away from one that is there. */
async function standsStill(ms: number): Promise<void> {
  let [last, since] = [asked, performance.now()]
  while (performance.now() - since < ms) {
    await Bun.sleep(50)
    if (asked !== last || (await whoHasIt(await Promise.all(programs))) !== -1) [last, since] = [asked, performance.now()]
  }
}
/** Whatever is asked is answered at once, until the draft has ended. */
async function goesToItsEnd(id: string, ms: number): Promise<boolean> {
  return comesAbout(async () => {
    const [run] = (await runs()).filter((one) => one.id === id)
    if (run!.state !== 'waiting' && run!.state !== 'asking') return true
    const open = (await w.w.t.admin`select id from company_draft_questions where run_id = ${id} and answer is null and not is_used`) as Array<{ id: string }>
    for (const question of open) expect((await w.answer(id, question.id, '1')).status).toBe(200)
    return false
  }, ms)
}
/** Everything that a person sees of it, without times, without the day, which can change in the middle, and without numbers of questions. */
async function seen(id: string) {
  const run = await w.get(id)
  const entries = await w.entries()
  return {
    state: run.state, why: run.why, groups: run.groups, leftOut: run.leftOut, openPoints: run.openPoints, questions: run.questions.map(({ text, options, answer, answeredBy }) => ({ text, options, answer, by: answeredBy?.id })),
    steps: run.steps, numbers: run.numbers.map(({ title, state, formula, where, tried, notTried, why, places }) => ({ title, state, formula, where, tried, notTried, why, places: places.map(({ kind, name }) => `${kind} ${name}`) })), entries: entries.map(({ key, state, counts, content }) => ({ key, state, counts, content: JSON.stringify(content).replaceAll(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, 'then').replaceAll(/"from":"\d{4}-\d\d-\d\d"/g, '"from":"today"') })),
  }
}

beforeAll(async () => {
  w = await draftWorld({ models: [SCRIPTED], more: VIEWS })
  // the programs have the time of now
  w.w.clock.now = Date.now()
  w.model.reset(says)
  service = Bun.serve({ port: 0, hostname: '127.0.0.1', async fetch(request) { asked++; await Bun.sleep(60); return w.model.answer(await request.json() as never) } })
  door = doorTo(w.w.t.url)
  await door.open()
  programs.push(begins(), begins())
  await Promise.all(programs)
}, 180_000)
afterAll(async () => {
  for (const program of programs) (await program.catch(() => null))?.kill('SIGKILL')
  await door?.close()
  await service?.stop(true)
  await w?.close()
}, 60_000)

test(`${KILLS} kills while a map is drafted: the other program goes on, and the map is the same as without them`, async () => {
  const next = numbersFrom(Number(process.env.KILLS_FROM ?? 2446))
  // how it is, and how long it takes, when nobody is killed. The first one of a program takes longer than all that come after it, and a kill that waited so long would hit nothing
  const undisturbedRun = async () => {
    await w.empty()
    asked = 0
    const begun = performance.now()
    const { id } = await w.start({ model: SCRIPTED })
    if (!(await goesToItsEnd(id, 60_000))) {
      const said = (await Promise.all(programs)).flatMap((program) => program.entries().filter(({ level }) => Number(level) >= 50 || level === 'error'))
      throw new Error(`It did not come to its end without a kill: ${JSON.stringify(await runs())} ${JSON.stringify(said.slice(-3)).slice(0, 2_000)}`)
    }
    return { id, takes: performance.now() - begun }
  }
  await undisturbedRun()
  const { id: first, takes } = await undisturbedRun()
  const rounds = asked
  const undisturbed = await seen(first)
  expect(undisturbed).toMatchObject({ state: 'done', why: null })
  expect(undisturbed.entries.map(({ key }) => key)).toContain('thing/customer')
  expect(undisturbed.numbers.map(({ title, state }) => `${title}: ${state}`).toSorted()).toEqual(['Contacts: proposed', 'Open deals: proposed', 'Pipeline: left', 'Pipeline: proposed'])
  expect(rounds).toBeGreaterThanOrEqual(STEPS.length + 1)

  let cut = 0
  let more = 0
  for (let round = 1; round <= KILLS; round++) {
    await w.empty()
    w.w.clock.now = Date.now()
    asked = 0
    const { id } = await w.start({ model: SCRIPTED })
    // on a busy machine something can be away for a moment: then it waits half a minute, and until the next minute begins
    const end = goesToItsEnd(id, 150_000)
    await comesAbout(isTaken, 60_000)
    await Bun.sleep(next() * takes * 0.8)
    // between an answer and the next step nobody has it, and a kill would hit nothing
    if (!(await isTaken())) { await Promise.race([end, comesAbout(isTaken, 60_000)]); await Bun.sleep(next() * 300) }
    await killsOne()
    programs.push(begins())
    // what the killed one had waits until nobody has heard of it for a minute
    if (!(await Promise.race([end, standsStill(takes).then(() => false)]))) { cut += 1; await minutesLater() }
    if (!(await end)) throw new Error(`It did not come to its end in round ${round}: ${JSON.stringify(await runs())} ${JSON.stringify(await w.w.t.admin`select now(), kind, status, created_at, finished_at, run_at, dedupe_key, last_error from jobs where kind like 'company_map.draft%' order by created_at`)} ${JSON.stringify(await w.w.t.admin`select asks, answer, is_used, asked_at, answered_at from company_draft_questions`)} ${JSON.stringify(await w.w.t.admin`select next_try_at, held_until, steps from company_draft_runs`)}`)
    expect(await seen(id)).toEqual(undisturbed)
    // at most the one question that was on its way is asked and paid a second time
    expect(asked).toBeLessThanOrEqual(rounds + 1)
    more += asked - rounds
    expect((await w.w.t.admin`select count(*)::int as n from company_draft_work`)[0]!.n).toBe(0)
    await Promise.all(programs)
  }
  console.info(`[drf-1] ${KILLS} kills in drafts of ${Math.round(takes)} ms: ${cut} were gone on with by the other program, ${more} questions to the model were asked a second time`)
  expect(cut).toBeGreaterThan(KILLS / 2)
}, 120_000 + KILLS * 20_000)

test('the database of the platform is away in the middle of a draft: both programs live on, and the draft ends once', async () => {
  await w.empty()
  w.w.clock.now = Date.now()
  const { id } = await w.start({ model: SCRIPTED })
  expect(await comesAbout(isTaken, 60_000)).toBe(true)
  await Bun.sleep(300)
  await door.close()
  await Bun.sleep(AWAY_MS)
  expect((await Promise.all(programs)).map(({ proc }) => proc.exitCode)).toEqual([null, null])
  await door.open()
  if (!(await goesToItsEnd(id, 10_000))) await minutesLater()
  expect(await goesToItsEnd(id, 90_000)).toBe(true)
  expect(await seen(id)).toMatchObject({ state: 'done', why: null })
  const keys = (await w.entries()).map(({ key }) => key)
  expect(new Set(keys).size).toBe(keys.length)
}, 150_000 + AWAY_MS)
