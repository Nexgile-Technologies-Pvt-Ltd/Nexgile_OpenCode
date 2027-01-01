/**
 * The agent of the browser tests that reads contracts and knows the customers in them (USE-11): the example "customer-papers" (`papers-world.ts`) in areas of its own, each with its base "Contracts".
 * Its two databases are made when the first test wants such an area, because most runs of the Console's tests want none.
 */
import type { Program } from '../program.ts'
import { PAPERS_BASE, papersBase, papersIn, papersSay, PapersWorld } from './papers-world.ts'

/** The one in which nobody has switched on the questions over several sources, so no document knows a customer. */
export const PAPERS_WITHOUT = 'papers-off'
export const PAPERS_AREAS = ['papers-one', 'papers-two', PAPERS_WITHOUT]

export class PapersDesk {
  private readonly areas = new Map<string, Promise<string>>()
  readonly world = new PapersWorld()

  /** What stands in the settings about the models of such an area. */
  readonly models = "{ main: { connection: papers, model: made-up, prices: { input: '3.00', output: '15.00' } } }"
  get connection(): string {
    return `    papers: { kind: openai-compatible, address: '${this.world.desk.origin}/v1', key: none }\n`
  }
  connections(area: string): string {
    return PAPERS_AREAS.includes(area) ? this.world.connections : ''
  }

  /** Installs it in an area with the first `count` of its papers, once. `put`: papers of the test, in a base of its own when it names one. */
  async openIn(program: Program, { area, count = 12, put = [], base = PAPERS_BASE }: PapersAsked): Promise<{ base: string; questions: string[] }> {
    const { papers, questions } = this.world.papers
    this.world.desk.script = papersSay(questions)
    if (!this.areas.has(area)) {
      const isOn = program.runtime.settings.areas.find(({ id }) => id === area)!.features.includes('across')
      this.areas.set(area, this.world.install().then(async () => {
        await papersBase(program, papers.slice(0, count), { areaId: area })
        return papersIn(program, { areaId: area, activate: isOn })
      }))
    }
    await this.areas.get(area)
    if (put.length > 0) await papersBase(program, put, { areaId: area, id: base, isThere: base === PAPERS_BASE })
    return { base, questions: questions.map(({ question }) => question) }
  }
}

export interface PapersAsked {
  area: string
  count?: number
  base?: string
  put?: Array<{ key: string; title: string; text: string; readers?: string[] }>
}
