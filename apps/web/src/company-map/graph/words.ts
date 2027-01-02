/** How the graph says what an entry is (GRF-1), in the words of docs/cloud/company-map-words.md. */
import type { TFunction } from 'i18next'
import { Blocks, Box, Calculator, Eye, Gavel, Link2, MessageCircleQuestionMark, WholeWord, Zap, type LucideIcon } from 'lucide-react'
import type { Graph, GraphBox, GraphEntry, GraphKind, GraphLine, GroupBy } from '@nexgile/agent-ontology/graph'
import type { IconName } from '@nexgile/agent-picture/map'
import { written } from '@nexgile/agent-spec/signs'
import { COMPANY_MAP_OWNER_GONE as GONE } from '@nexgile/platform-client'
import { unitInWords } from '@nexgile/shared/databases/answer-words'
import { activeLanguage, formatList, numberFormat, startSentence } from '../../format'
import type { GraphState } from './address'

/** The same signs as in Studio's map, in the page and in the picture. */
export const KIND_ICON: Readonly<Record<GraphKind, LucideIcon>> = { thing: Blocks, object: Box, link: Link2, number: Calculator, word: WholeWord, rule: Gavel, read: Eye, action: Zap, example: MessageCircleQuestionMark }
export const KIND_SIGN: Readonly<Record<Exclude<GraphKind, 'link'>, IconName>> = { thing: 'blocks', object: 'box', number: 'calculator', word: 'word', rule: 'gavel', read: 'eye', action: 'zap', example: 'question' }

export const kindWord = (t: TFunction, kind: GraphKind): string => t(`companyMap.kind.${kind}`)
/** `of`: the entry, when it is known: one that counts can be on its way out. */
export const stateWord = (t: TFunction, state: GraphState, of?: Pick<GraphEntry, 'leaving' | 'proposed'>): string => t(`companyMap.state.${state === 'approved' ? (of?.leaving ? 'leaving' : of?.proposed ? 'proposed' : state) : state}`)
/** What people call it. A sign that nobody sees is written out, so that two names that look the same are not. */
export const nameOf = ({ title, id }: Pick<GraphEntry, 'title' | 'id'>): string => written(title.trim() || id)
/** What a number is counted in. */
export const unitWord = (unit: string): string => written(unitInWords(unit, activeLanguage()))
const FROM_RIGHT = /[\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}]/u
/** A name in a line of several. One that is written from right to left would take the number behind it to its other side ("متجر, 2 links"), so it stands by itself. */
export const among = (name: string): string => (FROM_RIGHT.test(name) ? `\u2068${name}\u2069` : name)

/** What an entry names by an id: who is responsible (`person:<id>`), and where it stands (`source:crm`). */
export type Names = Readonly<Record<string, string>>
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
/** Those who are gone are one, because they all have the same words: an account that was deleted has no name. */
export const ownerOf = (owner: string, names: Names): string => (!names[owner] && UUID.test(owner.replace(/^person:/, '')) ? GONE : owner)
/** `finance-head` is "Finance head": a role has no other name in an entry. */
export const roleWord = (name: string): string => written(startSentence(name.replace(/[-_]+/g, ' ').trim()))
export function ownerWord(t: TFunction, owner: string | undefined, names: Names = {}): string {
  if (!owner) return t('companyMap.graph.filter.noOwner')
  const [, kind, name] = /^(role|person):(.+)$/s.exec(owner) ?? []
  if (!name) return written(owner)
  if (kind === 'person') return names[owner] ? written(names[owner]) : owner === GONE || UUID.test(name) ? t('companyMap.card.ownerGone') : written(name)
  return roleWord(name)
}
/** What people call a source. A document is called as the entry calls it. */
export const sourceWord = (source: string, names: Names = {}): string => written(names[`source:${source}`] ?? source)
export function groupWord(t: TFunction, by: GroupBy, name: string, names?: Names): string {
  if (name === '') return t(by === 'source' ? 'companyMap.graph.filter.noSource' : by === 'area' ? 'companyMap.graph.filter.noArea' : 'companyMap.graph.filter.noOwner')
  return by === 'owner' ? ownerWord(t, name, names) : by === 'source' ? sourceWord(name, names) : written(name)
}
export const shareWord = (share: number): string => numberFormat(activeLanguage(), { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(share)
/** "96.8%": what is left out is never more than what is said, so that 99.97 % are not all of them. */
export const percentWord = (share: number): string => numberFormat(activeLanguage(), { style: 'percent', maximumFractionDigits: 1 }).format(Math.floor(share * 1000 + 1e-9) / 1000)
/** What stands on a line: the word of a link, and how sure it is as long as nobody has approved it. */
export function wordOf({ word, entry, state }: Pick<GraphLine, 'word' | 'entry' | 'state'>): string | undefined {
  if (word === undefined) return undefined
  const text = written(word)
  return entry?.share === undefined || state === 'approved' ? text : `${text} ${shareWord(entry.share)}`
}
/** The word between two entries in a sentence: "Order *was placed by* Customer". */
export const betweenWord = (t: TFunction, line: GraphLine): string => wordOf(line) ?? t(line.kind === 'part' ? 'companyMap.graph.isPart' : 'companyMap.graph.about')

/** What joins a box with others: its links, how many numbers and words speak about it, and what it speaks about itself. */
export interface Joined { links: number; about: number; speaks: readonly string[] }
const NOT_JOINED: Joined = { links: 0, about: 0, speaks: [] }
export function joinedIn({ boxes, lines }: Graph): ReadonlyMap<string, Joined> {
  const all = new Map<string, { links: number; about: number; speaks: string[] }>()
  const of = (key: string) => all.get(key) ?? all.set(key, { links: 0, about: 0, speaks: [] }).get(key)!
  const titles = new Map(boxes.map(({ key, entry }) => [key, entry]))
  for (const { kind, from, to } of lines) {
    if (kind === 'link') for (const key of new Set([from, to])) of(key).links++
    else if (kind === 'about') {
      of(to).about++
      const what = titles.get(to)
      if (what) of(from).speaks.push(among(nameOf(what)))
    }
  }
  return all
}
/** How much hangs on it, in numbers. */
export const joinedWords = (t: TFunction, { links, about }: Pick<Joined, 'links' | 'about'> = NOT_JOINED): string[] => [
  ...(links > 0 ? [t('companyMap.graph.boxLinks', { count: links })] : []),
  ...(about > 0 ? [t('companyMap.graph.boxAbout', { count: about })] : []),
]
/** So many are named. Of more it is said how many there are. */
const NAMED = 3
/** A box for somebody who does not see it: "Customer, Thing in CRM, ERP and Support, 4 links, 2 others speak about it, Approved". */
export function boxWords(t: TFunction, { kind, entry, sources, state }: GraphBox, { links, about, speaks }: Joined = NOT_JOINED, names?: Names): string {
  const from = sources.length > NAMED ? t('companyMap.graph.inSources', { count: sources.length }) : formatList(sources.map((source) => among(sourceWord(source, names))))
  const what = kindWord(t, kind)
  return [
    among(nameOf(entry)), from === '' ? what : t('companyMap.graph.kindIn', { kind: what, sources: from }),
    ...(speaks.length > NAMED ? [t('companyMap.graph.speaksMany', { count: speaks.length })] : speaks.length > 0 ? [t('companyMap.graph.speaks', { titles: formatList(speaks) })] : []),
    ...(links === 0 && about === 0 && speaks.length === 0 ? [t('companyMap.graph.boxLinks', { count: 0 })] : joinedWords(t, { links, about })),
    stateWord(t, state, entry),
  ].join(', ')
}
