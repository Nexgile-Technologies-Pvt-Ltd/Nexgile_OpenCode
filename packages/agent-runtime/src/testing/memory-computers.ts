/**
 * The computers of agents in memory, for the tests of the interpreter (SBX-4). Its pages are texts. It keeps what a run rests on: an act with the
 * same name is done once, whoever asks again hears the same, and on a computer that was ended nothing is done any more.
 */
import type { Acted, ActCall } from '../computers/desk.ts'
import type { Wanted } from '../computers/words.ts'
import type { RunScope } from '../contracts/index.ts'
import type { ComputersOfRun } from '../interpreter/computers.ts'

export interface MadeUpComputer {
  /** What the agent reads after an act. `nth`: how many there were before it. */
  page?(wanted: Wanted, nth: number): string
  /** Why there is no computer here. */
  whyNot?: string
}

export class MemoryComputers implements ComputersOfRun {
  /** What was done, in this order. */
  readonly done: Wanted[] = []
  /** The computers that are open now. */
  readonly open = new Set<string>()
  private readonly answers = new Map<string, Acted>()

  constructor(private readonly made: MadeUpComputer = {}) {}

  whyNot(): Promise<string | null> {
    return Promise.resolve(this.made.whyNot ?? null)
  }

  begin({ runId }: RunScope, step: string): Promise<void> {
    this.open.add(`${runId}/${step}`)
    return Promise.resolve()
  }

  act({ scope: { runId }, step, key, round, wanted }: ActCall): Promise<Acted> {
    const name = `${runId}/${key}#${round}`
    const before = this.answers.get(name)
    if (before) return Promise.resolve(before)
    if (!this.open.has(`${runId}/${step}`)) return Promise.resolve({ is: 'failed', code: 'no_computer', message: 'Nobody works on this computer any more.', ms: 0 })
    const said: Acted = { is: 'over', text: this.made.page?.(wanted, this.done.length) ?? `Page ${this.done.length + 1}`, isError: false, files: [], ms: 1 }
    this.done.push(wanted)
    this.answers.set(name, said)
    return Promise.resolve(said)
  }

  listsOf(): Promise<string[]> {
    return Promise.resolve([])
  }

  end({ runId }: RunScope, step: string): Promise<void> {
    this.open.delete(`${runId}/${step}`)
    return Promise.resolve()
  }

  endAll(_areaId: string, runId: string): Promise<void> {
    for (const one of this.open) if (one.startsWith(`${runId}/`)) this.open.delete(one)
    return Promise.resolve()
  }

  filesOf(): Promise<string[]> {
    return Promise.resolve([])
  }
}
