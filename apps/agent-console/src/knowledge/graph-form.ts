/**
 * The form that says where the facts of a knowledge base lie, and what agents may see of a graph that is there already (KNW-4, docs/agents/knowledge-facts.md,
 * "In a Neo4j of your own"): how what a person chooses becomes the settings of its connection, and what a test has found. Pure.
 */
import type { TextKey } from '../i18n/index.ts'
import { type Draft, ENTRA, type Form, inOrder } from '../http-services/form.ts'
import { fieldWords, type FormWords, OF_SERVICE, type Words } from '../http-services/words.ts'
import { visible } from '../ui/outside.ts'
import { idFor } from './fact-kinds.ts'
import { type AboutGraph, aboutOf, type GraphNow, type Keeps, numberIn, PREFIX, type Reads, readsText, type Says, type SeenKind, type TheirKind, type TheirLink, type There, USUAL_PREFIX } from './graph.ts'

type Settings = Readonly<Record<string, unknown>>

export function withAbout(draft: Draft, next: Partial<AboutGraph>): Draft {
  const { keeps, reads } = { ...aboutOf(draft), ...next }
  return { ...draft, more: { ...(keeps && { keeps }), ...(reads && Object.keys(reads.kinds).length > 0 && { reads }) } }
}

const filled = <T extends object>(all: T): T => Object.fromEntries(Object.entries(all).flatMap(([name, value]) => (typeof value === 'string' ? (value.trim() === '' ? [] : [[name, value.trim()]]) : Array.isArray(value) && value.length === 0 ? [] : [[name, value]]))) as T
const each = <T extends object>(all: Readonly<Record<string, T>>): Record<string, T> => Object.fromEntries(Object.entries(all).map(([id, one]) => [id, filled(one)]))
function keepsAsKept({ prefix, names = {} }: Keeps): Keeps {
  const [kinds, links] = [filled(names.kinds ?? {}), filled(names.links ?? {})]
  const chosen = { ...(Object.keys(kinds).length > 0 && { kinds }), ...(Object.keys(links).length > 0 && { links }) }
  return { prefix: prefix.trim(), ...(Object.keys(chosen).length > 0 && { names: chosen }) }
}

/** Signing in is one way only, so the form asks for the account beside the address. */
export const formOfGraph = ({ fields }: Pick<GraphNow, 'fields'>): Form => ({
  kind: 'graph', system: null, fields, account: [], signIn: [], entra: { token_url: `{tenant}/${ENTRA}`, signed: { with: 'certificate' } } as unknown as Form['entra'],
  asWritten: ({ keeps, reads, ...settings }) => ({ ...settings, store: 'neo4j', ...(keeps !== undefined && { keeps: keepsAsKept(keeps as Keeps) }), ...(reads !== undefined && { reads: { kinds: each((reads as Reads).kinds), links: each((reads as Reads).links) } }) }),
  asTyped: ({ base: _, store: __, ...settings }) => settings,
  besides: ([name = '', ...inside]) => (name === 'keeps' && inside[0] === 'prefix' ? 'keeps.prefix' : [name, ...inside.slice(0, 3)].join('.')),
})
export const beginning = (keeps: boolean): Draft => ({ way: 'none', values: {}, pairs: {}, test: false, more: keeps ? { keeps: { prefix: USUAL_PREFIX } } : {} })

const words = (label: TextKey, hint: TextKey | null = null): Words => ({ label, hint })
const FIELDS: Readonly<Record<string, Words>> = {
  host: words('bases.index.field.host', 'bases.graph.host.hint'), port: words('bases.index.field.port', 'bases.graph.port.hint'), database: words('bases.index.field.database'), user: words('bases.index.field.user'), at_once: words('bases.index.field.at_once'),
  'keeps.prefix': words('bases.graph.prefix'), keeps: words('bases.graph.lie'), reads: words('bases.graph.yours'),
}
/** `reads.kinds.machine.label` is said in a list below the button, and there the name of the kind is enough. */
export const GRAPH_WORDS: FormWords = { ...OF_SERVICE, field: (place) => FIELDS[place] ?? (place.startsWith('keeps.') ? FIELDS.keeps! : place.startsWith('reads.') ? FIELDS.reads! : fieldWords(place)), stands: () => 'more' }

export type WrongGraph = Map<string, TextKey>
/** What is missing, by the place of its field. */
export function missingIn(draft: Draft): WrongGraph {
  const { keeps, reads } = aboutOf(draft)
  const missing: WrongGraph = new Map()
  if (!keeps && !reads) missing.set('keeps', 'bases.graph.problem.neither')
  if (keeps && !PREFIX.test(keeps.prefix.trim())) missing.set('keeps.prefix', 'bases.graph.problem.prefix')
  const same = new Set<string>()
  for (const [id, one] of Object.entries(reads?.kinds ?? {})) {
    if (one.name.trim() === '') missing.set(`reads.kinds.${id}.name`, 'bases.graph.problem.name')
    if (one.same_as && same.has(one.same_as)) missing.set(`reads.kinds.${id}.same_as`, 'bases.graph.problem.same')
    if (one.same_as) same.add(one.same_as)
  }
  return missing
}

/** Two of these are the same when the test of one says something about the other. */
export const testedAs = (settings: Settings, secret: Readonly<Record<string, string>> | null): string => inOrder([settings, secret])
/** Where somebody looks, whatever they choose of it then. */
export const placeAsked = ({ keeps: _, reads: __, ...place }: Settings, secret: Readonly<Record<string, string>> | null): string => inOrder([place, secret])

/** Why another administrator has to agree, although it leads to the same place. The Runtime decides it by the same rules (`graphAllowsMore`), and this only says so beforehand. */
export function secondFor(before: Draft, now: Draft): TextKey | null {
  const [was, is] = [aboutOf(before), aboutOf(now)]
  if (!was.keeps && is.keeps) return 'bases.graph.second.keeps'
  const opened = (reads: Reads | null): Set<string> => new Set([
    ...Object.values(reads?.kinds ?? {}).flatMap(({ label, name, shows = [] }) => [label, ...[name, ...shows].map((one) => `${label}\n${one}`)]),
    ...Object.values(reads?.links ?? {}).flatMap(({ type, from, to, shows = [] }) => { const link = [type, reads!.kinds[from]?.label, reads!.kinds[to]?.label].join('\n'); return [link, ...shows.map((one) => `${link}\n${one}`)] }),
  ])
  const known = opened(was.reads)
  return [...opened(is.reads)].some((one) => !known.has(one)) ? 'bases.graph.second.reads' : null
}

// --- What agents may see of the graph that is there ----------------------------------------------------------------------------------------------

export type Label = There['labels'][number]
export type Type = There['types'][number]

/** `RUNS_AT` is read as "runs at", until somebody writes other words. */
export const wordsOfType = (type: string): string => (type === type.toUpperCase() ? type.toLowerCase() : type).replaceAll('_', ' ').replace(/\s+/g, ' ').trim()

const NAMES = ['name', 'title', 'label', 'number', 'code', 'id']
/** The property by which people most likely call such a node: one that says so itself, or the first that can be a name. */
export function likelyName({ properties }: Pick<Label, 'properties'>): string {
  const names = properties.filter(({ isName }) => isName).map(({ name }) => name)
  return NAMES.flatMap((wanted) => names.find((name) => name.toLowerCase() === wanted) ?? [])[0] ?? names[0] ?? ''
}

/** Nobody has opened it before. `ours`: a kind of the base with the same title has the same things, most likely. */
export function withLabel(reads: Reads | null, label: Label, ours: GraphNow['kinds']): Reads {
  const { kinds, links } = reads ?? { kinds: {}, links: {} }
  const taken = new Set(Object.values(kinds).flatMap(({ same_as: same }) => same ?? []))
  const same = ours.find(({ id, title }) => title.toLocaleLowerCase() === label.label.toLocaleLowerCase() && !taken.has(id))
  return { kinds: { ...kinds, [idFor(label.label, new Set(Object.keys(kinds)))]: { label: label.label, name: likelyName(label), ...(same && { same_as: same.id }) } }, links }
}
/** The relations of a label go with it. */
export function withoutKind({ kinds, links }: Reads, id: string): Reads | null {
  const { [id]: _, ...left } = kinds
  return Object.keys(left).length === 0 ? null : { kinds: left, links: Object.fromEntries(Object.entries(links).filter(([, { from, to }]) => from !== id && to !== id)) }
}
export const withKind = (reads: Reads, id: string, next: Partial<TheirKind>): Reads => ({ ...reads, kinds: { ...reads.kinds, [id]: { ...reads.kinds[id]!, ...next } } })
export const withLink = (reads: Reads, id: string, next: Partial<TheirLink>): Reads => ({ ...reads, links: { ...reads.links, [id]: { ...reads.links[id]!, ...next } } })
export function withoutLink(reads: Reads, id: string): Reads {
  const { [id]: _, ...links } = reads.links
  return { ...reads, links }
}

/** One type between two labels that agents see. `id`: null while nobody has opened it. */
export interface Between {
  id: string | null
  type: string
  from: string
  to: string
  /** Null: the graph was not looked at. */
  relations: number | null
  properties: readonly string[]
}
/** The relations between the chosen labels: those that are there, and the chosen ones, also when a look did not show them. */
export function betweenChosen({ kinds, links }: Reads, there: There | null): Between[] {
  const idOf = new Map(Object.entries(kinds).map(([id, { label }]) => [label, id]))
  const all: Between[] = (there?.types ?? []).flatMap(({ type, relations, between, properties }) =>
    between.flatMap(({ from, to }) => (idOf.has(from) && idOf.has(to) ? [{ id: null, type, from: idOf.get(from)!, to: idOf.get(to)!, relations: between.length === 1 ? relations : null, properties }] : [])))
  for (const [id, { type, from, to, shows = [] }] of Object.entries(links)) {
    const known = all.find((one) => one.type === type && one.from === from && one.to === to)
    if (known) known.id = id
    else all.push({ id, type, from, to, relations: null, properties: shows })
  }
  return all
}
export const withBetween = (reads: Reads, { type, from, to }: Between): Reads => ({ ...reads, links: { ...reads.links, [idFor(type, new Set(Object.keys(reads.links)))]: { type, from, to, title: wordsOfType(type) } } })

// --- What the page says ----------------------------------------------------------------------------------------------------------------------------

const WHY: Readonly<Record<string, TextKey>> = {
  away: 'bases.index.why.away', system_away: 'bases.index.why.away', connection_lost: 'bases.index.why.away', bad_connection: 'bases.index.why.away', not_reachable: 'bases.index.why.away', no_answer: 'bases.index.why.away', busy: 'bases.index.why.busy', timeout: 'bases.index.why.slow', too_slow: 'bases.index.why.slow', not_trusted: 'bases.index.why.not_trusted',
  sign_in_needed: 'bases.index.why.sign_in', no_login: 'bases.index.why.sign_in', no_secret: 'bases.index.why.sign_in', bad_secret: 'bases.index.why.sign_in', no_right: 'bases.index.why.no_right', not_allowed: 'bases.index.why.no_right', read_only: 'bases.graph.why.readOnly', no_index: 'bases.graph.why.noDatabase', no_field: 'bases.graph.why.notThere', stopped: 'bases.index.why.stopped',
}
export const whyText = (code: string | null): TextKey => (code !== null && Object.hasOwn(WHY, code) ? WHY[code]! : 'bases.graph.why.other')

/** `1,204 nodes, such as M-7 and M-8`: what agents would see of a label. */
export function seenText({ t, language }: Says, { nodes, named, names }: SeenKind): string {
  const size = t('bases.graph.nodes', { count: nodes, number: numberIn(language, nodes) })
  const such = names.length === 0 ? size : t('bases.graph.nodes.such', { nodes: size, names: new Intl.ListFormat(language).format(names.map(visible)) })
  return named < nodes ? `${such}. ${t('bases.graph.nodes.noName', { count: nodes - named, number: numberIn(language, nodes - named) })}` : such
}

/** The settings line by line for whoever only looks at them. Which base it is stands beside them already. */
export function shownOf(says: Says, { base: _, store: __, keeps, reads, ...others }: Settings): Settings {
  return { ...others, ...(keeps !== undefined && { keeps: says.t('bases.graph.lie.shown', { prefix: (keeps as Keeps).prefix }) }), ...(reads !== undefined && { reads: readsText(says, reads as Reads) }) }
}
