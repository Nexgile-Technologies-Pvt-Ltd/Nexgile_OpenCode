/**
 * What the pages of the facts say about a Neo4j of the company (KNW-4, docs/agents/knowledge-facts.md, "In a Neo4j of your own"): how far the facts are over there, what agents may
 * see of the graph that was there before, and what somebody has changed. Pure. The form that connects one is in `graph-form.ts`.
 */
import type { Answer } from '../api/client.ts'
import type { TextKey, Texts } from '../i18n/index.ts'
import { visible } from '../ui/outside.ts'
import type { PillTone } from '../ui/Pill.tsx'
import { calledIn, type Kinds, linkWords } from './facts.ts'

export type GraphNow = Answer<'knowledge_facts.graph'>
export type GraphState = NonNullable<GraphNow['state']>
export type GraphTest = Answer<'knowledge_facts.test_graph'>
export type LookedAt = Answer<'knowledge_facts.look_at_graph'>
export type There = NonNullable<LookedAt['there']>
export type Difference = Answer<'knowledge_facts.differences'>['differences'][number]
export type SeenKind = NonNullable<GraphTest['read']>['kinds'][number]

/** With what our labels begin, until somebody writes something else. */
export const USUAL_PREFIX = 'Nx_'
/** As the Runtime has it: a label is a word. */
export const PREFIX = /^\p{L}[\p{L}\p{N}_]{0,19}$/u

/** As they stand in the settings. While somebody writes, a text can be empty: `graph-form.ts` leaves it out. */
export interface Keeps {
  prefix: string
  names?: { kinds?: Readonly<Record<string, string>>; links?: Readonly<Record<string, string>> }
}
export interface TheirKind {
  label: string
  name: string
  title?: string
  about?: string
  shows?: readonly string[]
  same_as?: string
}
export interface TheirLink {
  type: string
  from: string
  to: string
  title?: string
  back?: string
  about?: string
  shows?: readonly string[]
}
export interface Reads {
  kinds: Readonly<Record<string, TheirKind>>
  links: Readonly<Record<string, TheirLink>>
}
export interface AboutGraph {
  /** Null: no facts lie there. */
  keeps: Keeps | null
  /** Null: agents see nothing of the graph that is there. */
  reads: Reads | null
}

export function aboutOf({ more = {} }: { more?: Readonly<Record<string, unknown>> }): AboutGraph {
  const { keeps = null, reads = null } = more as { keeps?: Keeps; reads?: Partial<Reads> }
  return { keeps, reads: reads && { kinds: reads.kinds ?? {}, links: reads.links ?? {} } }
}
export type Says = Pick<Texts, 't' | 'language'>
export const numberIn = (language: string, value: number): string => new Intl.NumberFormat(language).format(value)

/** How the facts are over there, in a word or two. */
export function stateText({ t, language }: Says, { state, facts, wanted, problem, differences }: Pick<GraphState, 'state' | 'facts' | 'wanted' | 'problem' | 'differences'>): { tone: PillTone; text: string } {
  if (state === 'goes') return { tone: 'info', text: t('bases.graph.state.goes') }
  if (problem !== null) return { tone: 'bad', text: t('bases.graph.state.problem') }
  if (state === 'classed') return { tone: 'none', text: t('bases.graph.state.classed') }
  if (state === 'empty') return { tone: 'none', text: t('bases.graph.state.empty') }
  if (state !== 'ready') return { tone: 'info', text: t('bases.graph.state.fills', { share: new Intl.NumberFormat(language, { style: 'percent' }).format(wanted === 0 ? 0 : Math.min(facts / wanted, 0.99)) }) }
  return differences > 0 ? { tone: 'info', text: t('bases.graph.state.changed') } : { tone: 'good', text: t('bases.graph.state.ready') }
}

/** `Machine, Site · 3 relations`. Null: nothing of it is open. */
export function readsText({ t, language }: Says, reads: Reads | null): string | null {
  if (!reads) return null
  const links = Object.keys(reads.links ?? {}).length
  return `${Object.values(reads.kinds).map(({ label, title }) => visible(title?.trim() || label)).join(', ')} · ${t('bases.graph.relations', { count: links, number: numberIn(language, links) })}`
}

/** What somebody has changed over there, as a sentence. */
export function differenceText({ t, language }: Says, view: Kinds, { what, kind, thing, fact, facts, changed, held }: Difference): string {
  const called = thing ? calledIn(view, thing) : fact ? `${calledIn(view, fact.from)} ${linkWords(view, fact.link)} ${calledIn(view, fact.to)}` : visible(held?.name ?? '')
  if (kind === 'held') return t('bases.graph.changed.held', { name: called === '' ? t('bases.graph.changed.nameless') : called, count: held!.relations, by: held!.by.map(visible).join(', ') })
  if (kind === 'gone') return what === 'fact' || facts === 0 ? t(what === 'fact' ? 'bases.graph.changed.relation.gone' : 'bases.graph.changed.gone', { name: called }) : t('bases.graph.changed.gone.with', { name: called, count: facts, number: numberIn(language, facts) })
  const name = what === 'thing' ? changed.find((one) => one.name === 'name') : undefined
  if (name?.there) return t('bases.graph.changed.name', { name: called, there: visible(name.there) })
  return t('bases.graph.changed.values', { name: called, values: new Intl.ListFormat(language).format([...new Set(changed.map((one) => valueName(t, one.name)))]) })
}
/** What else is another one there: the name of a thing stands in the sentence already. */
export const valuesBeside = ({ what, changed }: Difference): Difference['changed'] => changed.filter(({ name, there }) => what !== 'thing' || name !== 'name' || !there)
const VALUES: Readonly<Record<string, TextKey>> = { name: 'bases.graph.value.name', called: 'bases.graph.value.called', words: 'bases.graph.value.words', place: 'bases.graph.value.place', document: 'bases.graph.value.document', document_name: 'bases.graph.value.file' }
/** What our node or relation says there, by the name that it has there. */
export const valueName = (t: Texts['t'], name: string): string => t(Object.hasOwn(VALUES, name) ? VALUES[name]! : 'bases.graph.value.other')
