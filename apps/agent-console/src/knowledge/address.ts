/** Where the pages of a knowledge base are, below the address of the Runtime. The record of a run and the emails to owners lead to some of them, so they stay. */
import { wordsIn } from '../files/on-paper.ts'
import { areaPath } from '../state/address.ts'

/** The parts of the page of a base, in their order. The first one has no word of its own. */
export const TABS = ['', 'sources', 'how', 'test', 'facts', 'map', 'who', 'versions'] as const
export type Tab = (typeof TABS)[number]
export const isTab = (word: string): word is Tab => (TABS as readonly string[]).includes(word)

type Asked = Readonly<Record<string, string | number | null | undefined>>
/** Only what says something: an address without its empty words is the one that people send each other. */
const withQuery = (path: string, asked: Asked): string => {
  const said = Object.entries(asked).flatMap(([name, value]) => (value === null || value === undefined || value === '' ? [] : [[name, String(value)]]))
  return said.length === 0 ? path : `${path}?${new URLSearchParams(said)}`
}

export const basesPath = (area: string, asked: Asked = {}): string => withQuery(areaPath(area, 'knowledge-bases'), asked)
export const basePath = (area: string, base: string, tab: Tab = '', asked: Asked = {}): string => withQuery(areaPath(area, 'knowledge-bases', base, ...(tab === '' ? [] : [tab])), asked)

/** Several bases that are searched as one: all with a label, or those that somebody names. */
export type AsOne = { label: string } | { bases: readonly string[] }
/** Stands where the name of a base stands. No base is called so: their names begin with a letter. */
export const AS_ONE = '_test'
const wordsOf = (group: AsOne | null): Asked => (group === null ? {} : 'label' in group ? { label: group.label } : { bases: group.bases.join(',') })
/** The page "Test a search" for several bases. */
export const asOnePath = (area: string, group: AsOne | null, asked: Asked = {}): string => withQuery(areaPath(area, 'knowledge-bases', AS_ONE), { ...wordsOf(group), ...asked })
/** One measurement of several bases, by its id. */
export const asOneMeasurementPath = (area: string, group: AsOne | null, id: string, asked: Asked = {}): string => withQuery(areaPath(area, 'knowledge-bases', AS_ONE, id), { ...wordsOf(group), ...asked })
/** Null: the address names no group. */
export function asOneIn(query: URLSearchParams): AsOne | null {
  const [label, bases] = [query.get('label') ?? '', (query.get('bases') ?? '').split(',').filter(Boolean)]
  return label !== '' ? { label } : bases.length > 0 ? { bases: [...new Set(bases)] } : null
}

/** One website that the base reads by itself, with what became of its pages. `new`: the form for another one. */
export const sourcePath = (area: string, base: string, source: string, asked: Asked = {}): string => withQuery(areaPath(area, 'knowledge-bases', base, 'sources', source), asked)

/** The questions whose answer is known. */
export const questionsPath = (area: string, base: string, asked: Asked = {}): string => withQuery(areaPath(area, 'knowledge-bases', base, 'test', 'questions'), asked)
/** One measurement. An email to the owner leads there (`packages/agent-runtime/src/people/mail/texts.ts`). */
export const measurementPath = (area: string, base: string, number: number, asked: Asked = {}): string => withQuery(areaPath(area, 'knowledge-bases', base, 'test', String(number)), asked)

/** What stands behind the facts of a base: those that wait for a person, the names that can mean the same thing, the kinds of things, the Neo4j of the company, and what was changed there. `''`: the facts themselves. */
export const FACT_PARTS = ['waiting', 'names', 'kinds', 'graph', 'changes'] as const
export type FactPart = '' | (typeof FACT_PARTS)[number]
export const factsPath = (area: string, base: string, part: FactPart = '', asked: Asked = {}): string => withQuery(areaPath(area, 'knowledge-bases', base, 'facts', ...(part === '' ? [] : [part])), asked)

export interface AskedDocument {
  name: string
  /** Null: the one that answers now. */
  version: number | null
  /** What is different to this older one. Null: the text alone. */
  from: number | null
  /** The part of its text that somebody has come for, from 1. */
  part: number | null
  /** Only these words of that part, as `wordsAsked` writes them, for the picture of its page. */
  at: string | null
}
export const documentPath = (area: string, base: string, { name, version, from, part, at }: Pick<AskedDocument, 'name'> & Partial<AskedDocument>): string => withQuery(areaPath(area, 'knowledge-bases', base, 'document'), { name, version, from, part, at })

/** A version that is none counts as none. */
export function numberIn(asked: URLSearchParams, name: string): number | null {
  const number = Number(asked.get(name))
  return Number.isSafeInteger(number) && number > 0 ? number : null
}
/** What stands behind the "?" of the address. */
export const documentOf = (asked: URLSearchParams): AskedDocument => ({ name: asked.get('name') ?? '', version: numberIn(asked, 'version'), from: numberIn(asked, 'from'), part: numberIn(asked, 'part'), at: wordsIn(asked.get('at')) })

/** Where an administrator connects an index of the company, or sees which one is used. */
export const indexPath = (area: string, base: string, store: string | null = null): string => withQuery(areaPath(area, 'knowledge-bases', base, 'index'), { store })

/** Leads to the form for a new base with this technical name, and with these people among those who search in it. */
export const newBasePath = (area: string, id: string, roles: readonly string[] = [], release = ''): string => basesPath(area, { new: id, let: roles.join(','), for: release })
/** Leads to "Who may" of a base, with its form open and these people among those who search in it. */
export const letInPath = (area: string, base: string, roles: readonly string[]): string => basePath(area, base, 'who', { let: roles.join(',') })
