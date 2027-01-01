/**
 * What somebody sees of the graph stands in the address of the page: the open entry, the filters, the groups, the way between
 * two boxes, and whether it is a list. So a link shows the same to somebody else, and Back goes back. Pure.
 */
import type { GroupBy, GraphFilter, GraphKind } from '@nexgile/agent-ontology/graph'
import { FIRST_KINDS, GRAPH_KINDS } from '@nexgile/agent-ontology/graph'
import { startOf } from '@nexgile/agent-spec/cut'

export const STATES = ['draft', 'tested', 'approved', 'outdated'] as const
export type GraphState = (typeof STATES)[number]
export const GROUPS = ['source', 'area', 'owner'] as const satisfies readonly GroupBy[]

export interface Wanted {
  /** The key of the open entry or link. */
  entry: string | null
  by: GroupBy | null
  /** The names of the groups that are folded. */
  folded: readonly string[]
  kinds: readonly GraphKind[]
  states: readonly GraphState[]
  source: string | null
  area: string | null
  owner: string | null
  /** The objects of a thing stand beside it. */
  isApart: boolean
  /** Only what stands alone: nothing joins it with another one. */
  isAlone: boolean
  /** The keys of two boxes between which somebody looks for the way. */
  way: { from: string; to: string } | null
  isList: boolean
  /** What somebody looks for. In the list only what fits is left. */
  words: string
}
export const NOTHING_WANTED: Wanted = { entry: null, by: null, folded: [], kinds: FIRST_KINDS, states: STATES, source: null, area: null, owner: null, isApart: false, isAlone: false, way: null, isList: false, words: '' }

const KEY = /^[a-z]+\/[^/]+$/
const listed = <T extends string>(text: string | null, known: readonly T[], else_: readonly T[]): readonly T[] => {
  if (text === null) return else_
  const asked = text.split(',')
  return known.filter((one) => asked.includes(one))
}
const isSame = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((one) => b.includes(one))

/**
 * Whatever stands in the address: what it does not know it leaves out. `usual`: the groups of this map as long as nobody has chosen any: thousands of boxes on one ground are nothing that
 * somebody finds their way in.
 */
export function wantedOf(search: string, usual: GroupBy | null = null): Wanted {
  const given = new URLSearchParams(search)
  const entry = given.get('entry')
  const by = given.get('by')
  const [from, to] = [given.get('from'), given.get('to')]
  return {
    entry: entry && KEY.test(entry) ? entry : null,
    by: by === 'none' ? null : (GROUPS.find((one) => one === by) ?? usual),
    folded: given.getAll('fold'),
    kinds: listed(given.get('kinds'), GRAPH_KINDS, FIRST_KINDS),
    states: listed(given.get('states'), STATES, STATES),
    source: given.get('source'),
    area: given.get('area'),
    owner: given.get('owner'),
    isApart: given.get('apart') === '1',
    isAlone: given.get('alone') === '1',
    way: from && to && KEY.test(from) && KEY.test(to) ? { from, to } : null,
    isList: given.get('view') === 'list',
    words: startOf(given.get('q') ?? '', 200),
  }
}
/** The same as text, without what is as at the beginning. */
export function searchOf(wanted: Wanted, usual: GroupBy | null = null): string {
  const to = new URLSearchParams()
  const { entry, by, folded, kinds, states, source, area, owner, isApart, isAlone, way, isList, words } = wanted
  if (isList) to.set('view', 'list')
  if (by !== usual) to.set('by', by ?? 'none')
  if (by) for (const name of folded) to.append('fold', name)
  if (!isSame(kinds, FIRST_KINDS)) to.set('kinds', GRAPH_KINDS.filter((kind) => kinds.includes(kind)).join(','))
  if (!isSame(states, STATES)) to.set('states', STATES.filter((state) => states.includes(state)).join(','))
  for (const [name, value] of [['source', source], ['area', area], ['owner', owner]] as const) if (value !== null) to.set(name, value)
  if (isApart) to.set('apart', '1')
  if (isAlone) to.set('alone', '1')
  if (words) to.set('q', words)
  if (way) for (const [name, key] of [['from', way.from], ['to', way.to]] as const) to.set(name, key)
  if (entry) to.set('entry', entry)
  return to.toString()
}
export const filterOf = ({ kinds, states, source, area, owner, isApart, isAlone }: Wanted): GraphFilter => ({
  kinds, isApart, isAlone, ...(isSame(states, STATES) ? {} : { states }), ...(source === null ? {} : { source }), ...(area === null ? {} : { area }), ...(owner === null ? {} : { owner }),
})
/** Whether something is left out that stands there at the beginning. */
export const isFiltered = ({ kinds, states, source, area, owner, isAlone }: Wanted): boolean => isAlone || !FIRST_KINDS.every((kind) => kinds.includes(kind)) || !isSame(states, STATES) || source !== null || area !== null || owner !== null
