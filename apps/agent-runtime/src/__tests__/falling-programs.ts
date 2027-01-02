/** Real programs as processes of their own that are killed and stopped again and again while they work, for tests that look what is lost or done twice. */
import { expect } from 'bun:test'
import { killProcess, type OwnProcess, startProcess } from './own-process.ts'
import type { TestInstallation } from './test-program.ts'

/** So long a program needs to start when the computer has nothing else to do. */
const USUAL_START_MS = 2_000

export class FallingPrograms {
  readonly running = new Set<OwnProcess>()

  /** `text`: the settings, which are ready only when the first one starts. */
  constructor(private readonly installation: () => TestInstallation, private readonly text: () => string) {}

  async start(): Promise<OwnProcess> {
    const program = await startProcess(this.installation(), this.text())
    this.running.add(program)
    return program
  }

  async end(program: OwnProcess, signal: 'SIGKILL' | 'SIGTERM'): Promise<void> {
    this.running.delete(program)
    await killProcess(program, signal)
  }

  /**
   * Two of them fall one after the other while this work goes on, and until there were at least so many falls. Answers how many there were. `lifeMs`: how long each one
   * lives on a computer with nothing else to do. Where a program needs longer to start, it lives longer too, and after so many falls each one lives a little longer than
   * the one before: otherwise none of them would ever get to its work on a slow computer.
   */
  async while(work: ReadonlyArray<Promise<unknown>>, atLeast: number, lifeMs = () => 100 + Math.random() * 900): Promise<number> {
    let falls = 0
    let working = true
    const loops = [0, 400].map(async (wait) => {
      await Bun.sleep(wait)
      for (;;) {
        const began = performance.now()
        const program = await this.start()
        await Bun.sleep(lifeMs() * Math.max(1, (performance.now() - began) / USUAL_START_MS) * (1 + Math.max(0, falls - atLeast) / 10))
        if (!working && falls >= atLeast) return
        await this.end(program, falls++ % 4 === 3 ? 'SIGTERM' : 'SIGKILL')
      }
    })
    await Promise.all(work)
    working = false
    await Promise.all(loops)
    return falls
  }

  /** Asks as a careful program does: the same again until somebody answers it. What is refused is refused. */
  async again(what: string, ask: (url: string) => Promise<{ status: number; body: unknown }>): Promise<void> {
    for (const last = Date.now() + 120_000; Date.now() < last; await Bun.sleep(50)) {
      const program = [...this.running][Math.floor(Math.random() * this.running.size)]
      const answer = program && (await ask(program.url).catch((error: Error) => { if (error.message.includes('toEqual')) throw error; return null }))
      if (!answer || answer.status >= 500) continue
      if (answer.status >= 400) throw new Error(`${what}: ${answer.status} ${JSON.stringify(answer.body)}`)
      return
    }
    throw new Error(`Nobody has answered: ${what}`)
  }
}

export async function untilSame(what: string, read: () => Promise<unknown>, wanted: unknown, withinMs = 90_000): Promise<void> {
  let is: unknown
  for (const last = Date.now() + withinMs; !Bun.deepEquals((is = await read()), wanted); await Bun.sleep(200)) if (Date.now() > last) return expect({ what, is }).toEqual({ what, is: wanted } as never)
}
export const names = (prefix: string, count: number): string[] => Array.from({ length: count }, (_, n) => `${prefix}${String(n).padStart(3, '0')}`)
/** The runs of a workflow whose cases begin with these signs, by the name of the case. One that is not done says beside its state what it stands at, so that a test which waits in vain shows it. */
export const runsOf = async (t: TestInstallation, workflowId: string, prefix: string): Promise<Array<[key: string, state: string]>> =>
  ((await t.owner`
    select c.key, case when r.state = 'done' then 'done' else concat_ws('; ', r.state,
      (select string_agg(concat(a.action, ' is ', a.state, ' after ', a.sends, ' calls and ', a.looks, ' looks', ': ' || (a.error::jsonb ->> 'message')), ', ' order by a.claimed_at)
        from action_attempts a where a.area_id = r.area_id and a.run_id = r.id),
      (select string_agg(concat('step ', s.step_key, ', try ', s.attempt, ' with ', s.failures, ' failures and ', s.away, ' pauses, since ', s.started_at, ' at ', s.worker_id, ': ' || s.error), ', ' order by s.started_at)
        from agent_engine.steps s where s.run_id = r.id::text and not s.done)) end as state
    from runs r join cases c on c.area_id = r.area_id and c.id = r.case_id where r.workflow = ${workflowId} and c.key like ${`${prefix}%`} order by c.key`) as Array<{ key: string; state: string }>).map(({ key, state }) => [key, state])
export const allDone = (titles: readonly string[]): Array<[string, string]> => titles.map((title) => [title, 'done'])
