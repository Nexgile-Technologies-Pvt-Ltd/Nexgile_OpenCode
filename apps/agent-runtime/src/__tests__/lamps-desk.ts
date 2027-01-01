/**
 * The agent of the browser tests that asks several sources for one question (ACR-4): the made-up company Lumina Lamps (`lamps-world.ts`) in areas of its own. Its systems are written when the first
 * test wants such an area, because most runs of the Console's tests want none.
 */
import type { Program } from '../program.ts'
import { lampsIn, LampsWorld } from './lamps-world.ts'

/** The one in which nobody has switched the part on. */
export const LAMPS_WITHOUT = 'lamps-off'
export const LAMPS_AREAS = ['lamps-one', 'lamps-two', LAMPS_WITHOUT]

export class LampsDesk {
  private readonly areas = new Map<string, ReturnType<typeof lampsIn>>()
  readonly world = new LampsWorld()

  /** What stands in the settings about the models of such an area. */
  readonly models = "{ main: { connection: lamps, model: made-up, prices: { input: '3.00', output: '15.00' } } }"
  get connection(): string {
    return `    lamps: { kind: openai-compatible, address: '${this.world.desk.origin}/v1', key: none }\n`
  }
  connections(area: string): string {
    return LAMPS_AREAS.includes(area) ? this.world.connections() : ''
  }

  /** Installs it in an area, once. In the one without the part the release stays as it was installed. */
  async openIn(program: Program, area: string): Promise<{ releaseId: string }> {
    if (!this.areas.has(area)) this.areas.set(area, this.world.install().then(() => lampsIn(program, { areaId: area })))
    return { releaseId: (await this.areas.get(area)!).releaseId }
  }
}
