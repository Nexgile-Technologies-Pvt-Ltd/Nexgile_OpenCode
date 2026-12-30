/**
 * The workbenches of agents in memory, for the tests of the interpreter (TOL-4). Nothing runs on them: each command answers with a line. They keep what a
 * run rests on: an act with the same name is done once, whoever asks again hears the same, and on a workbench that was ended nothing is done any more.
 */
import type { Json, RunScope } from '../contracts/index.ts'
import type { WorkbenchesOfRun } from '../interpreter/workbenches.ts'
import type { BenchCallOf, DidOnBench } from '../workbenches/desk.ts'
import type { WantedOnBench } from '../workbenches/words.ts'

export interface MadeUpWorkbench {
  /** What the agent reads after an act. `nth`: how many there were before it. */
  says?(wanted: WantedOnBench, nth: number): string
  /** Why there is no workbench here. */
  whyNot?: string
}

export class MemoryWorkbenches implements WorkbenchesOfRun {
  /** What was done, in this order. */
  readonly done: WantedOnBench[] = []
  /** The workbenches that are there now. */
  readonly open = new Set<string>()
  private readonly over = new Set<string>()
  private readonly answers = new Map<string, DidOnBench>()

  constructor(private readonly made: MadeUpWorkbench = {}) {}

  whyNot(): Promise<string | null> {
    return Promise.resolve(this.made.whyNot ?? null)
  }

  begin({ runId }: RunScope, step: string): Promise<void> {
    this.open.add(`${runId}/${step}`)
    return Promise.resolve()
  }

  act({ scope: { runId }, step, key, wanted }: BenchCallOf): Promise<DidOnBench> {
    const [name, place] = [`${runId}/${key}`, `${runId}/${step}`]
    const before = this.answers.get(name)
    if (before) return Promise.resolve(before)
    if (this.over.has(place)) return Promise.resolve({ is: 'failed', code: 'no_workbench', message: 'Nobody works on this workbench any more.', ms: 0 })
    this.open.add(place)
    const said: DidOnBench = { is: 'over', text: this.made.says?.(wanted, this.done.length) ?? `Command ${this.done.length + 1} ended with code 0.`, isError: false, receipt: null, files: [], ms: 1 }
    this.done.push(wanted)
    this.answers.set(name, said)
    return Promise.resolve(said)
  }

  sent(): Promise<{ text: string }> {
    return Promise.resolve({ text: '' })
  }
  repositoriesOf(): Promise<Json> {
    return Promise.resolve([])
  }

  end({ runId }: RunScope, step: string): Promise<void> {
    this.close(`${runId}/${step}`)
    return Promise.resolve()
  }

  endAll(_areaId: string, runId: string): Promise<void> {
    for (const one of this.open) if (one.startsWith(`${runId}/`)) this.close(one)
    return Promise.resolve()
  }

  filesOf(): Promise<string[]> {
    return Promise.resolve([])
  }

  private close(place: string): void {
    if (this.open.delete(place)) this.over.add(place)
  }
}
