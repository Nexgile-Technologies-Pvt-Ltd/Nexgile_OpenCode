/**
 * What breaks on the Monday (END-4, #2214), one thing after the other and two at once, and how long it takes until all is normal again. Nobody lends a hand:
 * what a cluster does by itself, such as a new program in the place of one that is gone, is done here, and nothing else.
 */
import { firstWordMs, type Headers, type Monday } from './monday.ts'
import { AREA } from './installation.ts'
import { BASE } from './monday-package.ts'
import { RARE } from './company.ts'

export const TROUBLES = ['program', 'stands-still', 'changeover', 'database', 'objects', 'index', 'boxes', 'model', 'model-silent', 'studio', 'clock', 'disk', 'disk-full', 'stopped', 'update', 'back', 'new-parts'] as const
export type Trouble = (typeof TROUBLES)[number]
export const SAYS: Readonly<Record<Trouble, string>> = {
  program: 'a program loses its power',
  'stands-still': 'a program stands still',
  changeover: 'the database changes over to its standby',
  database: 'the database is away',
  objects: 'the object store is away',
  index: 'the store of the handbook is away',
  boxes: 'the service of the boxes is away',
  model: 'the model refuses every call',
  'model-silent': 'the model says nothing',
  studio: 'the line to Studio is cut',
  clock: 'the clock of one machine is five minutes ahead, and that of another one five minutes behind',
  disk: 'the disk of the database is 95 percent full',
  'disk-full': 'and then it is full, until somebody makes room',
  stopped: 'an operator stops the area, and lets it go on',
  update: 'the programs are updated, one after the other',
  back: 'they go back to the version of before',
  'new-parts': 'the parts that only the new version has are turned on',
}
/** Only where the database has a disk of a size of its own (`diskMb`): nobody fills the disk of a whole machine for a test. */
export const WITH_A_SMALL_DISK: readonly Trouble[] = ['disk', 'disk-full']
/** What people do with the versions, while the work goes on. */
export const CHANGES: ReadonlyArray<readonly Trouble[]> = [['update'], ['back'], ['update'], ['new-parts']]
export const isChange = (troubles: readonly Trouble[]): boolean => troubles.some((one) => CHANGES.some(([change]) => change === one))
/** The Monday of the plan: each kind twice, and two at once. 20 in all. */
export const TWENTY: ReadonlyArray<readonly Trouble[]> = [
  ['program'], ['objects'], ['model'], ['changeover'], ['index'], ['boxes'], ['studio'], ['stands-still'],
  ['program', 'model-silent'], ['database', 'objects'],
  ['studio'], ['boxes'], ['index'], ['model'], ['model-silent'], ['objects'], ['stands-still'], ['changeover'],
  ['database', 'program'], ['changeover', 'boxes'],
]

/**
 * At the least so long a model says nothing. Where it is asked again after 8 seconds and twice at most, the last question goes out after 29 seconds, and people are told after 37: "The model
 * did not answer. Your message is kept. Try again." So whoever writes in the first 20 seconds is told, also when their conversation still waits for what broke right before.
 */
const TOLD_MS = 50_000
/** Breaks one thing. The answer comes when it is there again, or at once for what the Runtime has to get over by itself. */
async function happens(monday: Monday, trouble: Trouble, awayMs: number): Promise<{ since: number }> {
  const { installation, doors, databases } = monday
  const now = () => ({ since: performance.now() })
  switch (trouble) {
    case 'program': {
      const from = now()
      await installation.kill(0)
      // a cluster notices and starts another one, which may find the database away as well
      void installation.addProgram().catch(() => {})
      return from
    }
    case 'stands-still': {
      const { pid } = installation.programs[0]!
      process.kill(pid, 'SIGSTOP')
      await Bun.sleep(awayMs)
      process.kill(pid, 'SIGCONT')
      return now()
    }
    case 'changeover': {
      const from = now()
      await databases.changeOver()
      return from
    }
    case 'database':
      await databases.away(awayMs)
      return now()
    case 'model':
    case 'model-silent':
      await installation.set({ modelAway: trouble === 'model' ? 'refuses' : 'silent' })
      await Bun.sleep(trouble === 'model' ? awayMs : Math.max(awayMs, TOLD_MS))
      await installation.set({ modelAway: 'no' })
      return now()
    case 'clock': {
      for (const minutes of [5, -5]) {
        await installation.addProgramWithWrongClock(minutes)
        await installation.leave(0)
      }
      // nobody puts it right: everything has to work with it
      return now()
    }
    case 'disk':
      // it stays so: everything has to be right with it
      await databases.fill(0.95)
      return now()
    case 'disk-full':
      await databases.fill(1)
      await Bun.sleep(awayMs)
      await databases.fill(0)
      return now()
    case 'stopped': {
      const reason = 'A look at the amounts.'
      const { status, body } = await installation.call('operator', 'POST', '/stops', { covers: 'area', form: 'pause', reason })
      if (status !== 201) throw new Error(`The stop: answer ${status}`)
      // what was at the finance system at that moment comes to its end there
      await Bun.sleep(3_000)
      const before = (await installation.bookings()).length
      await Bun.sleep(awayMs)
      monday.bookedWhileStopped += (await installation.bookings()).length - before
      const { status: lifted } = await installation.call('operator', 'DELETE', `/stops/${(body as { stop: { stopId: string } }).stop.stopId}`, { reason })
      if (lifted !== 204) throw new Error(`The end of the stop: answer ${lifted}`)
      return now()
    }
    case 'update':
    case 'back':
      await monday.changeTo(trouble)
      return now()
    case 'new-parts':
      await monday.turnOnNewParts()
      return now()
    case 'objects':
    case 'index':
      await monday[trouble === 'objects' ? 'objects' : 'base'].away(awayMs)
      return now()
    default:
      await doors[trouble].shutFor(awayMs)
      return now()
  }
}

/** One person and one program that try everything. */
export interface Trier {
  /** The person, and what their browser sends. */
  id: string
  person: Headers
  /** The orders that it gave. One whose start got no answer may be there or not. */
  given: Set<string>
}

type Check = 'programs' | 'order' | 'page' | 'talk' | 'file' | 'box' | 'search' | 'studio' | 'nothing behind'
const PAGE_MS = 2_000

/** Whether everything works that people and programs ask for, all of it at the same moment. */
export async function tryAll(monday: Monday, { person, given }: Trier, usualFirstWordMs: number): Promise<Record<Check, boolean>> {
  const { installation, studio, options } = monday
  const over = async (path: string, input: object, atMostMs: number): Promise<boolean> => {
    const { status, body } = await installation.call('program', 'POST', `/workflows/${path}/runs`, { input })
    if (status !== 201) return false
    const { runId } = body as { runId: string }
    for (const end = performance.now() + atMostMs; performance.now() < end; await Bun.sleep(200)) {
      const run = await installation.call('operator', 'GET', `/runs/${runId}`)
      if ((run.body as { state?: string } | null)?.state === 'done') return true
    }
    return false
  }
  const quick = async (paths: string[]): Promise<boolean> => {
    const from = performance.now()
    const answers = await Promise.all(paths.map((path) => installation.call('operator', 'GET', path)))
    return answers.every(({ status }) => status === 200) && performance.now() - from < PAGE_MS
  }
  const checks: Record<Check, () => Promise<boolean>> = {
    programs: async () => {
      const ready = await Promise.all(installation.programs.map(({ address }) => fetch(`${address}/health/ready`, { signal: AbortSignal.timeout(5_000) }).then(({ ok }) => ok)))
      return ready.length >= (options.programs ?? 2) && ready.every(Boolean)
    },
    order: async () => {
      const order = `inv-try-${crypto.randomUUID()}`
      given.add(order)
      return over('order', { order }, 10_000)
    },
    page: () => quick(['/runs?limit=50&with=facts', '/runs/numbers', '/run-views']),
    talk: async () => {
      const ms = await firstWordMs(installation, person)
      return ms !== null && ms <= Math.max(3_000, 2 * usualFirstWordMs)
    },
    file: async () => {
      const bytes = crypto.getRandomValues(new Uint8Array(60_000))
      const { status, body } = await installation.call('program', 'POST', '/files?name=try.bin', bytes)
      if (status !== 201) return false
      const { id } = body as { id: string }
      const { address } = installation.programs[0]!
      const back = await fetch(`${address}/api/v1/areas/${AREA}/files/${id}/content`, { headers: installation.headersOf('program'), signal: AbortSignal.timeout(10_000) })
      return back.ok && Buffer.from(await back.arrayBuffer()).equals(Buffer.from(bytes))
    },
    box: () => over('sum', { number: `try-${crypto.randomUUID()}`, seconds: 0, rows: [{ product: 'One', amount: '1.00' }] }, 20_000),
    search: async () => {
      const from = performance.now()
      const { status, body } = await installation.call('operator', 'POST', `/knowledge-bases/${BASE}/search`, { question: `What about the ${RARE[0]}?` })
      return status === 200 && ((body as { parts?: unknown[] }).parts?.length ?? 0) > 0 && performance.now() - from < PAGE_MS
    },
    studio: async () => studio.open > 0,
    'nothing behind': async () => {
      const [{ count }] = (await installation.owner<Array<{ count: number }>>`
        select ((select count(*) from runs where workflow = 'order' and ended_at is null and created_at < now() - interval '10 seconds')
          + (select count(*) from conversation_turns t join runs r on r.area_id = t.area_id and r.id = t.run_id
            where t.answered_at is null and r.ended_at is null and t.said_at < now() - interval '30 seconds'))::int as count`) as unknown as [{ count: number }]
      return count === 0
    },
  }
  const names = Object.keys(checks) as Check[]
  const results = await Promise.all(names.map((name) => Promise.race([checks[name]().catch(() => false), Bun.sleep(30_000).then(() => false)])))
  return Object.fromEntries(names.map((name, at) => [name, results[at]!])) as Record<Check, boolean>
}

export interface Broken {
  what: string
  /** From the first moment of the trouble until all was normal, on the clock of `performance.now`. */
  from: number
  to: number
  /** From when it was there again, or from the break itself for what the Runtime has to get over, until all was normal. Null: not within ten minutes. */
  normalAfterMs: number | null
  /** When each thing worked for the first time and went on to, in the same way. */
  after: Partial<Record<Check, number>>
}

const LONGEST_MS = 10 * 60_000

/** Lets this happen, all of it at once, and waits until all is normal again. */
export async function breaks(monday: Monday, troubles: readonly Trouble[], trier: Trier, { awayMs, usualFirstWordMs }: { awayMs: number; usualFirstWordMs: number }): Promise<Broken> {
  const from = performance.now()
  const ends = await Promise.all(troubles.map((trouble) => happens(monday, trouble, awayMs)))
  const { to, normalAfterMs, after } = await untilNormal(monday, trier, usualFirstWordMs, Math.max(...ends.map((one) => one.since)))
  return { what: troubles.map((one) => SAYS[one]).join(', and '), from, to, normalAfterMs, after }
}

/** Asks for everything again and again, until all of it works at the same moment. */
export async function untilNormal(monday: Monday, trier: Trier, usualFirstWordMs: number, since: number): Promise<Pick<Broken, 'to' | 'normalAfterMs' | 'after'>> {
  const after: Broken['after'] = {}
  for (;;) {
    const at = performance.now()
    const works = await tryAll(monday, trier, usualFirstWordMs)
    const done = performance.now()
    for (const name of Object.keys(works) as Check[]) {
      if (!works[name]) delete after[name]
      else after[name] ??= Math.round(done - since)
    }
    // the moment at which the round began in which everything worked: what it asked for came then
    if (Object.values(works).every(Boolean)) return { to: done, normalAfterMs: Math.max(0, Math.round(at - since)), after }
    if (done - since > LONGEST_MS) return { to: done, normalAfterMs: null, after }
    await Bun.sleep(500)
  }
}
