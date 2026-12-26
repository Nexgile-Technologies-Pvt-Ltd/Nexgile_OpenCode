/**
 * RPL-9: what the agent proposes for the list of closing an old system, without the database: the check before it is kept
 * (`agent.ts` reads the documents for it), and the list once a person accepts it. The skill harness runs the same.
 */
import { CLOSING_LIMITS, closingDetailsOf, NO_CLOSING_DETAILS, type ClosingDetails, type ClosingKind, type ClosingProposedPoint } from '@nexgile/platform-client'
import { documentPassages, quoteIndex } from '@nexgile/spec-model'
import type { PointRow } from './store.ts'

const EMPTY = { version: 1, note: null, unknown: null, details: NO_CLOSING_DETAILS, sources: [], ownerId: null, itemId: null, proofKind: null, proof: null, proofBy: null, proofAt: null, secondBy: null, secondAt: null } as const
export const newPoint = (given: Pick<PointRow, 'kind' | 'madeBy' | 'name'> & Partial<PointRow>): PointRow => ({ ...EMPTY, sources: [], id: Bun.randomUUIDv7(), ...given })

/** What the kind has of these details; the rest is dropped. */
export function detailsFor(kind: ClosingKind, given: Partial<ClosingDetails>): ClosingDetails {
  const out: ClosingDetails = { ...NO_CLOSING_DETAILS }
  for (const key of closingDetailsOf(kind)) if (given[key] !== undefined) Object.assign(out, { [key]: given[key] })
  return out
}

const sameName = (a: string, b: string) => a.normalize('NFC').trim().toLowerCase() === b.normalize('NFC').trim().toLowerCase()

/**
 * Every passage must be in its document word for word, and a point without one must say what nobody knows, so that a person
 * who accepts it sees where each point comes from, or that it is a question. What a point of the list names in its note, as
 * the point of a chain names all its jobs, is not proposed again. `list`: the points of the list; `documents`: the text of
 * those that count, by id.
 */
export function checkPoints(points: readonly ClosingProposedPoint[], list: readonly Pick<PointRow, 'id' | 'kind' | 'name' | 'note'>[], documents: ReadonlyMap<string, string>): { points: ClosingProposedPoint[]; issues: string[] } {
  const ids = new Set(list.map((p) => p.id))
  const holders = list.map((p) => ({ ...p, names: (p.note ?? '').split(/[,;\n]/), again: [] as string[] }))
  const finders = new Map([...documents].map(([id, markdown]) => [id, quoteIndex(documentPassages(markdown))]))
  const issues: string[] = []
  const named = new Set<string>()
  const checked = points.map((p, n): ClosingProposedPoint => {
    const at = `points.${n}`
    const fills = p.fills?.toLowerCase()
    if (fills && !ids.has(fills)) issues.push(`${at}.fills: is not a point of the list.`)
    if (fills && named.has(fills)) issues.push(`${at}.fills: two of your points complete the same one.`)
    if (fills) named.add(fills)
    else holders.find((h) => h.kind === p.kind && h.names.some((name) => sameName(name, p.name)))?.again.push(at)
    if (p.sources.length === 0 && !p.unknown) issues.push(`${at}: name the passage it comes from, or say in unknown what nobody knows.`)
    const wrong = (['keepYears', 'why', 'where', 'readers', 'otherSide'] as const).filter((key) => p[key] !== undefined && !closingDetailsOf(p.kind).includes(key))
    if (wrong.length > 0) issues.push(`${at}: ${wrong.join(', ')} ${wrong.length === 1 ? 'is' : 'are'} not for the kind ${p.kind}.`)
    const sources = p.sources.map((s, i) => {
      const documentId = s.documentId.toLowerCase()
      const finder = finders.get(documentId)
      const found = finder ? finder.find(s.quote) : null
      if (found === null) issues.push(`${at}.sources.${i}: the document is in neither project of the plan, or you cannot open it.`)
      else if (typeof found === 'string') issues.push(`${at}.sources.${i}: the quote is not in the document word for word (${found}).`)
      else return { documentId, quote: Array.from(found.exact).slice(0, CLOSING_LIMITS.quoteChars).join('') }
      return { ...s, documentId }
    })
    return { ...p, ...(fills ? { fills } : {}), sources }
  })
  for (const { id, again } of holders) if (again.length > 0) issues.push(`${again.join(', ')}: the point ${id} of the list has ${again.length === 1 ? 'it' : 'them'} in its note already. Leave ${again.length === 1 ? 'it' : 'them'} out, or complete that point with fills.`)
  return { points: checked, issues }
}

/** A usual point that nobody touched: it only stood for what the documents name. */
const untouched = (p: PointRow) => p.madeBy === 'template' && p.version === 1

/** The point with what the agent found where it says nothing yet. A person's words are never written over. */
function filled(p: PointRow, given: ClosingProposedPoint): PointRow {
  const details = { ...given, ...Object.fromEntries(Object.entries(p.details).filter(([, v]) => v !== null)) }
  const known = new Set(p.sources.map((s) => `${s.documentId} ${s.quote}`))
  return {
    ...p,
    name: untouched(p) ? given.name : p.name,
    note: p.note ?? given.note ?? null,
    unknown: p.unknown ?? given.unknown ?? null,
    details: detailsFor(p.kind, details),
    sources: [...p.sources, ...given.sources.filter((s) => !known.has(`${s.documentId} ${s.quote}`))].slice(0, CLOSING_LIMITS.sources),
  }
}

/** The list with the points a person took over: `changed` as they are then, `fresh` ones, and the ids of those that go. */
export function takeOver(points: readonly PointRow[], taken: readonly ClosingProposedPoint[]): { changed: PointRow[]; fresh: PointRow[]; gone: string[] } {
  const now = new Map(points.map((p) => [p.id, p]))
  const touched = new Set<string>()
  const fresh = new Map<string, PointRow>()
  for (const given of taken) {
    const id = given.fills?.toLowerCase()
    const same = (p: PointRow) => p.kind === given.kind && sameName(p.name, given.name)
    const named = id ? now.get(id) : undefined
    // a proof is about the point as it was: what is found later needs one of its own, or it would count as done without anybody having looked
    const open = named && (named.proofKind === null || sameName(named.name, given.name)) ? named : undefined
    const there = open ?? [...now.values(), ...fresh.values()].find(same)
    const next = filled(there ?? newPoint({ kind: given.kind, madeBy: 'agent', name: given.name }), given)
    if (there && now.has(there.id)) {
      now.set(there.id, next)
      touched.add(there.id)
    } else fresh.set(next.id, next)
  }
  // a usual point goes once something with a name of its own stands in its place
  const gone = points.filter((p) => untouched(p) && !touched.has(p.id) && [...fresh.values()].some((f) => f.kind === p.kind)).map((p) => p.id)
  return { changed: [...touched].map((id) => now.get(id)!), fresh: [...fresh.values()], gone }
}
