/**
 * The entries of the map as the graph has them (GRF-1, docs/cloud/company-map-graph.md): what each is, where it stands and what it names, and nothing of what it says. Pure. What comes in
 * is what the person may see (`seenEntries`); an end that is not among it is left out, so that no line leads to something that they do not have.
 */
import { type GraphEntry, graphEntryOf, graphKey, placed } from '@nexgile/agent-ontology/graph'
import type { CompanyMapGraphEntry } from '@nexgile/platform-client'
import type { SeenEntry } from '../counting.ts'
import { cut } from '../../modules/identity/store.ts'

const SHORT = 300
const MANY = 200
const short = (value: string): string => cut(value, SHORT) ?? ''
const shortOf = (values: readonly string[]): string[] => [...new Set(values.map(short).filter((value) => value !== ''))].slice(0, MANY)

export type SeenForGraph = Pick<SeenEntry, 'kind' | 'id' | 'title' | 'content' | 'state' | 'area'> & Partial<Pick<SeenEntry, 'leaving' | 'proposal' | 'proposed'>>

const ofProposal = (proposal: SeenEntry['proposal']): Pick<GraphEntry, 'share' | 'keys' | 'keeps'> =>
  proposal ? { ...(proposal.sure !== null && { share: proposal.sure }), ...(proposal.keys && { keys: proposal.keys }), ...(proposal.keeps && { keeps: proposal.keeps }) } : {}

/** `sourceOf`: the key that a source has in the list, for one of the keys that lead to it. */
export function graphEntriesOf(seen: readonly SeenForGraph[], sourceOf: (key: string) => string = (key) => key): CompanyMapGraphEntry[] {
  const entries = seen.flatMap(({ kind, id, title, content: { area: _own, ...content }, state, area, leaving, proposal, proposed }): GraphEntry[] => {
    if (state === 'removed') return []
    const entry = graphEntryOf({ kind, content: { ...content, id, title }, state })
    return entry ? [{ ...entry, ...(area !== null && { area }), ...(leaving && state === 'approved' && { leaving }), ...(proposed && state === 'approved' && { proposed }), ...ofProposal(proposal) }] : []
  })
  const there = new Set(entries.map(graphKey))
  const named = (key: string | undefined): string | undefined => (key !== undefined && there.has(key) ? key : undefined)
  const some = <T>(values: readonly T[] | undefined, as: (values: readonly T[]) => T[]): T[] | undefined => { const kept = values && as(values); return kept?.length ? kept : undefined }
  return placed(entries).map(({ kind, id, title, state, owner, area, sources, papers, also, place, fields, from, to, many, parts, about, unit, share, keys, keeps, leaving, proposed }) => {
    const said = {
      owner: owner && short(owner), area, also: some(also, shortOf), papers: some(papers, shortOf), place: place && cut(place, 500), from: named(from), to: named(to), many: many && short(many), unit: unit && short(unit), share, keys, keeps, leaving, proposed,
      fields: fields?.map(({ name, title: called, type, ...rest }) => ({ ...rest, name: short(name), title: short(called) || short(name), ...(type && { type: short(type) }) })),
      parts: some(parts, (keys) => keys.filter((key) => there.has(key)).slice(0, MANY)), about: some(about, (keys) => keys.filter((key) => there.has(key)).slice(0, MANY)),
    }
    return { kind, id, title: short(title) || id, state, sources: shortOf(sources.map(sourceOf)), ...Object.fromEntries(Object.entries(said).filter(([, value]) => value !== undefined && value !== null && value !== '')) } as CompanyMapGraphEntry
  })
}
