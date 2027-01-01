/** The example "lamp-help" (#2177) for the browser tests of the Console, in the area where the buttons of the page "Public agents" are pressed. Nobody talks with it there: that is `visitors-bench.ts`. */
import type { SQL } from 'bun'
import type { Program } from '../program.ts'
import { addPerson, call } from './callers.ts'
import { lampsIn, openLamps } from './visitors-world.ts'

/** The settings say that `rehearsal` is there for tests: its pages and emails say so. */
export const REHEARSAL = 'rehearsal'
export const PUBLIC_AREAS = ['kiosk', REHEARSAL]
export const PUBLIC_PARTS = ['chat', 'public_agents']

export class PublicDesk {
  private readonly areas = new Map<string, Promise<unknown>>()

  connections(area: string): string {
    return PUBLIC_AREAS.includes(area) ? "      shop: { kind: http, settings: { url: 'https://shop.example', sign_in: none } }\n" : ''
  }

  /** The agent as if nobody had opened it yet, open, or closed again. */
  async openIn(program: Program, owner: SQL, { area = PUBLIC_AREAS[0]!, state }: { area?: string; state: 'none' | 'open' | 'closed' }): Promise<{ id: string | null }> {
    if (!this.areas.has(area)) this.areas.set(area, lampsIn(program, {}, area))
    await this.areas.get(area)
    await owner`delete from public_agents where area_id = ${area}`
    if (state === 'none') return { id: null }
    const administrator = await addPerson(program, 'Ada Lampe', { [area]: ['administrator'] })
    const id = await openLamps(program, administrator, {}, {}, area)
    if (state === 'closed') await call(program, administrator, 'POST', `/api/v1/areas/${area}/public-agents/${id}/close`, { reason: 'For a test' })
    return { id }
  }
}
