/**
 * One department hands in thousands of cases at once, and the others work on (END-5, docs/agents/sizing.md#bad-days): what a person, a case of another workflow and a yes notice of it. The real program
 * on a real PostgreSQL, first with nothing else to do and then beside the flood.
 *
 *     TEST_DATABASE_URL=postgres://<administrator>@127.0.0.1:5432/postgres AGENTS_LOAD_PROCESSORS=0 bun infra/load/agents/beside-many.ts [--flood=5000] [--rate=100] [--letter=1] [--model=1000]
 *
 * `--rate` is how many come in a second, `--letter` how many thousand letters each of them has, and `--model` how many milliseconds the model takes for an answer.
 */
import { giveCases, untilQuiet } from './drive.ts'
import { type Installation, loadFiles } from './installation.ts'
import { Watch } from './measure.ts'
import { withInstallation } from './scenario.ts'

const number = (name: string, usual: number): number => {
  const given = process.argv.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3)
  const read = given === undefined ? usual : Number(given)
  if (!Number.isFinite(read) || read < 0) throw new Error(`--${name} needs a number`)
  return read
}
const [FLOOD, RATE, LETTER, MODEL_MS] = [number('flood', 5_000), number('rate', 100), number('letter', 1), number('model', 1_000)]
/** Cases of the other workflow, two in a second, and cases that wait for a yes. */
const [OTHERS, APPROVALS] = [20, 5]
const AT_MOST_MS = 30 * 60_000

const log = (line: string): void => console.log(`${new Date().toISOString().slice(11, 19)} ${line}`)
function say(name: string, all: readonly number[]): void {
  const sorted = all.toSorted((a, b) => a - b)
  const of = (part: number): string => `${Math.round(sorted[Math.max(0, Math.ceil(sorted.length * part) - 1)] ?? Number.NaN)} ms`
  log(`${name}: ${of(0.5)} in the middle, ${of(0.95)} for 95 of 100, ${of(1)} at the most, of ${sorted.length}`)
}
async function timed(work: () => Promise<unknown>): Promise<number> {
  const from = performance.now()
  await work()
  return performance.now() - from
}
async function until(done: () => Promise<boolean>, everyMs: number): Promise<void> {
  for (const end = performance.now() + AT_MOST_MS; !(await done()); ) {
    if (performance.now() > end) throw new Error('That took too long')
    await Bun.sleep(everyMs)
  }
}

/** The starts with letters of this length. */
function withLongLetters(installation: Installation): void {
  if (LETTER <= 1) return
  const call = installation.call.bind(installation)
  installation.call = (who, method, path, body, ...rest) => {
    const { input } = (body ?? {}) as { input?: { letter?: string } }
    if (input?.letter === undefined) return call(who, method, path, body, ...rest)
    const sentence = 'The goods were not what we ordered, and nobody answers. '
    return call(who, method, path, { input: { ...input, letter: `${input.letter}\n${sentence.repeat((LETTER * 1_000) / sentence.length)}` } }, ...rest)
  }
}

async function others(installation: Installation, name: string): Promise<void> {
  const { owner } = installation
  const [alive, page]: [number[], number[]] = [[], []]
  let isOver = false
  const looks = (async () => {
    while (!isOver) {
      alive.push(await timed(() => fetch(`${installation.programs[0]!.address}/health/live`).then((answer) => answer.text())))
      page.push(await timed(() => installation.call('lead', 'GET', '/runs?limit=50')))
      await Bun.sleep(300)
    }
  })()
  const mine = `inv-${name}-%`
  const { startMs } = await giveCases(installation, { ratePerSecond: 2, count: OTHERS, run: `${name}-`, twiceEvery: 0, workflow: 'refund-of-others' })
  await until(async () => (await owner`select 1 from runs r join cases c on c.area_id = r.area_id and c.id = r.case_id where c.key like ${mine} and r.ended_at is null limit 1`).length === 0, 500)
  const runs = await owner<Array<{ whole: number; first: number }>>`
    select extract(epoch from r.ended_at - r.created_at)::float8 * 1000 as whole,
      extract(epoch from (select min(e.at) from run_events e where e.run_id = r.id and e.type = 'step.finished') - r.created_at)::float8 * 1000 as first
    from runs r join cases c on c.area_id = r.area_id and c.id = r.case_id where c.key like ${mine}`

  const run = `${name}-yes-`
  await giveCases(installation, { ratePerSecond: 5, count: APPROVALS, run, twiceEvery: 0, workflow: 'waits' })
  const open = (): Promise<Array<{ id: string; run: string }>> => owner`
    select a.id, a.run_id as run from approvals a join runs r on r.area_id = a.area_id and r.id = a.run_id join cases c on c.area_id = r.area_id and c.id = r.case_id where a.state = 'open' and c.key like ${`inv-${run}%`}`
  await until(async () => (await open()).length === APPROVALS, 200)
  const [yes, over]: [number[], number[]] = [[], []]
  for (const { id, run: runId } of await open()) {
    const from = performance.now()
    await installation.call('lead', 'POST', `/approvals/${id}/decide`, { answer: 'yes' })
    yes.push(performance.now() - from)
    await until(async () => (await owner`select 1 from runs where id = ${runId} and ended_at is not null`).length > 0, 10)
    over.push(performance.now() - from)
  }
  isOver = true
  await looks
  say(`${name}: it says that it is alive`, alive)
  say(`${name}: a page of runs`, page)
  say(`${name}: a start is answered`, startMs)
  say(`${name}: the first step is done`, runs.map(({ first }) => first))
  say(`${name}: the whole case is done`, runs.map(({ whole }) => whole))
  say(`${name}: a yes is answered`, yes)
  say(`${name}: a yes, until the case is done`, over)
}

const files = loadFiles()
const refund = new TextDecoder().decode(files.get('workflows/refund.yaml'))
files.set('workflows/refund-of-others.yaml', new TextEncoder().encode(refund.replace('id: refund\n', 'id: refund-of-others\n').replace('title: A refund with eight steps', 'title: A refund of the others')))

await withInstallation(log, async ({ installation }) => {
  withLongLetters(installation)
  await others(installation, 'alone')
  const watch = new Watch(() => installation.programs.map(({ pid }) => pid), installation.databaseName).start()
  const from = performance.now()
  const flood = giveCases(installation, { ratePerSecond: RATE, count: FLOOD, run: 'flood-', twiceEvery: 0, maxInFlight: FLOOD })
  await Bun.sleep(3_000)
  await others(installation, 'beside')
  const { startMs, tally } = await flood
  say('flood: a start is answered', startMs)
  log(`flood: ${tally.notes().join('; ')}`)
  const open = await untilQuiet(installation, AT_MOST_MS)
  const ends = await installation.owner<Array<{ state: string; runs: number }>>`select state, count(*)::int as runs from runs group by state order by state`
  log(`all over after ${Math.round((performance.now() - from) / 1000)} s, ${open} still open, ${ends.map(({ state, runs }) => `${runs} ${state}`).join(', ')}; the program had at most ${Math.round(watch.stop().memoryBytes / 2 ** 20)} MiB`)
}, { files, company: { modelMs: MODEL_MS } })
