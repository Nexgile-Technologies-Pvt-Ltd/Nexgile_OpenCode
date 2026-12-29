/** Where the pages of a knowledge base are, below the address of the Runtime. The record of a run and the emails to owners lead to some of them, so they stay. */
import { areaPath } from '../state/address.ts'

/** The parts of the page of a base, in their order. The first one has no word of its own. */
export const TABS = ['', 'sources', 'how', 'test', 'who', 'versions'] as const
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

/** One website that the base reads by itself, with what became of its pages. `new`: the form for another one. */
export const sourcePath = (area: string, base: string, source: string, asked: Asked = {}): string => withQuery(areaPath(area, 'knowledge-bases', base, 'sources', source), asked)

/** The questions whose answer is known. */
export const questionsPath = (area: string, base: string, asked: Asked = {}): string => withQuery(areaPath(area, 'knowledge-bases', base, 'test', 'questions'), asked)
/** One measurement. An email to the owner leads there (`packages/agent-runtime/src/people/mail/texts.ts`). */
export const measurementPath = (area: string, base: string, number: number, asked: Asked = {}): string => withQuery(areaPath(area, 'knowledge-bases', base, 'test', String(number)), asked)

export interface AskedDocument {
  name: string
  /** Null: the one that answers now. */
  version: number | null
  /** What is different to this older one. Null: the text alone. */
  from: number | null
}
export const documentPath = (area: string, base: string, { name, version, from }: Pick<AskedDocument, 'name'> & Partial<AskedDocument>): string => withQuery(areaPath(area, 'knowledge-bases', base, 'document'), { name, version, from })

/** A version that is none counts as none. */
export function numberIn(asked: URLSearchParams, name: string): number | null {
  const number = Number(asked.get(name))
  return Number.isSafeInteger(number) && number > 0 ? number : null
}
/** What stands behind the "?" of the address. */
export const documentOf = (asked: URLSearchParams): AskedDocument => ({ name: asked.get('name') ?? '', version: numberIn(asked, 'version'), from: numberIn(asked, 'from') })

/** Where an administrator connects an index of the company, or sees which one is used. */
export const indexPath = (area: string, base: string, store: string | null = null): string => withQuery(areaPath(area, 'knowledge-bases', base, 'index'), { store })
