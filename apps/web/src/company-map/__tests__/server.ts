/** The map in memory (`example/memory.ts`) for the tests: with four people, every call written down, and any call failing when a test says so. */
import type { CompanyMapKind } from '@nexgile/platform-client'
import type { EntryContent } from '@nexgile/agent-ontology/entry'
import { EXAMPLES } from '../../studio/ontology/__tests__/made-up'
import { MapInMemory, type Person, type Row } from '../example/memory'
import { SOURCES, TABLES } from './source-answers'

export { Refused, type Input, type Person, type Row } from '../example/memory'

const person = (at: number, name: string, write: boolean, approve: boolean): Person => ({ id: `00000000-0000-4000-8000-0000000001${String(at).padStart(2, '0')}`, name, write, approve })
export const OLIVIA = person(1, 'Olivia Owner', true, true)
export const ADAM = person(2, 'Adam Admin', true, true)
export const EDDIE = person(3, 'Eddie Editor', true, false)
export const VICTOR = person(4, 'Victor Viewer', false, false)
export const PEOPLE = [OLIVIA, ADAM, EDDIE, VICTOR]

export const ORG = '00000000-0000-4000-8000-0000000000a1'
export const NOW = '2026-12-20T08:00:00.000Z'

export class CompanyServer extends MapInMemory {
  /** Every call, in its order. */
  readonly asked: { id: string; input: unknown; by: string }[] = []
  /** What the next call of this route gets instead of its answer. */
  readonly failing = new Map<string, unknown>()

  constructor(people: readonly Person[] = PEOPLE) { super({ people, now: () => NOW, peopleForFinal: 2, sources: SOURCES, tables: TABLES }) }

  override add(kind: CompanyMapKind, content: Record<string, unknown>, over: Partial<Row> = {}): Row {
    return super.add(kind, content, { ...(!content.source && { sources: ['database crm'] }), ...over })
  }

  protected override hears(id: string, input: unknown, who: Person): void {
    this.asked.push({ id, input, by: who.id })
    const fails = this.failing.get(id)
    if (fails !== undefined) { this.failing.delete(id); throw fails }
  }
}

/** A map of a made-up shop: the entries of the examples of the package format, in several areas and states. */
export function madeUpMap(people: readonly Person[] = PEOPLE): CompanyServer {
  const server = new CompanyServer(people)
  const areas = ['Sales', 'Service', 'Finance', null]
  let at = 0
  for (const { kind, content } of EXAMPLES) {
    if (kind === 'variant' || server.rows.has(`${kind}/${String(content.id)}`)) continue
    server.add(kind, content, { area: areas[at % areas.length]!, state: at % 3 === 0 ? 'draft' : 'approved', sources: [at % 2 === 0 ? 'database crm' : 'database erp'] })
    at++
  }
  return server
}
