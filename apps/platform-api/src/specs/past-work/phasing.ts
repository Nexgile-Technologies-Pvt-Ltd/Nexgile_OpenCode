/**
 * PAS-1: which items get a phase next, and which phases there are afterwards. Phases of an earlier reading stay as they are:
 * what lies between them goes into them, a few newer items go on with the last one, more of them may begin another, and there are
 * never more than ten. Pure.
 */
import { PAST_WORK_LIMITS } from '@nexgile/platform-client'
import { sectionsOf, type NamedPhase, type PhaseRelease, type Section } from './phases.ts'
import { cut } from './sources.ts'
import type { ItemRow, PhaseRow } from './store.ts'

export interface PhaseTask {
  /** Items whose phase is known without asking. */
  direct: Array<{ itemId: string; phaseId: string }>
  /** The time line of the others, or of those before the first phase when there are some. */
  sections: Section[]
  /** The phase that the first section may go on with. */
  before: PhaseRow | null
  /** How many phases the sections may become. */
  most: number
}

/** Fewer items than this, before the first phase or after the last one, are no phase of their own: nobody is asked about them. */
const A_PHASE = 5

const itemOf = (i: ItemRow) => ({ id: i.id, at: i.from.getTime(), title: i.title, feature: i.featureName })

export function phaseTask(items: readonly ItemRow[], phases: readonly PhaseRow[], releases: readonly PhaseRelease[]): PhaseTask {
  const room = PAST_WORK_LIMITS.phases - phases.length
  const [first, last] = [phases[0], phases.at(-1)]
  if (!first || !last) return { direct: [], sections: sectionsOf(items.map(itemOf), releases), before: null, most: PAST_WORK_LIMITS.phases }
  const older = items.filter((i) => i.from < first.from)
  const newer = items.filter((i) => i.from > last.to)
  const between = items.filter((i) => i.from >= first.from && i.from <= last.to)
  const direct = between.map((i) => ({ itemId: i.id, phaseId: phases.findLast((p) => p.from <= i.from)!.id }))
  const goOn = (few: readonly ItemRow[], into: PhaseRow) => direct.push(...few.map((i) => ({ itemId: i.id, phaseId: into.id })))
  const asked = (rows: readonly ItemRow[], before: PhaseRow | null): PhaseTask => ({ direct, sections: sectionsOf(rows.map(itemOf), releases), before, most: Math.min(room, Math.ceil(rows.length / A_PHASE)) })
  if (room > 0 && older.length >= A_PHASE) return asked(older, null)
  goOn(older, first)
  if (room > 0 && newer.length >= A_PHASE) return asked(newer, last)
  goOn(newer, last)
  return { direct, sections: [], before: null, most: 0 }
}

/** The new phases with names that no other one has, and the items that go on with the phase before them. */
export function placed(named: readonly NamedPhase[], before: PhaseRow | null, phases: readonly PhaseRow[]): { phases: PhaseRow[]; items: Array<{ itemId: string; phaseId: string }> } {
  const taken = new Set(phases.map((p) => p.name.toLowerCase()))
  const news: PhaseRow[] = []
  const items: Array<{ itemId: string; phaseId: string }> = []
  named.forEach((phase, i) => {
    let into: string
    if (i === 0 && before && phase.name.toLowerCase() === before.name.toLowerCase()) into = before.id
    else {
      const year = new Date(phase.from).getUTCFullYear()
      let name = phase.name
      for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${cut(phase.name, PAST_WORK_LIMITS.phaseNameChars - 12)} (${n === 2 ? year : `${year}, ${n - 1}`})`
      taken.add(name.toLowerCase())
      into = Bun.randomUUIDv7()
      news.push({ id: into, name, from: new Date(phase.from), to: new Date(phase.to) })
    }
    items.push(...phase.items.map((itemId) => ({ itemId, phaseId: into })))
  })
  return { phases: news, items }
}
