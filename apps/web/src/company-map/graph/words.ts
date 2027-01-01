/** How the graph says what an entry is (GRF-1), in the words of docs/cloud/company-map-words.md. */
import type { TFunction } from 'i18next'
import { Blocks, Box, Calculator, Eye, Gavel, Link2, MessageCircleQuestionMark, WholeWord, Zap, type LucideIcon } from 'lucide-react'
import type { GraphEntry, GraphKind, GraphLine, GroupBy } from '@nexgile/agent-ontology/graph'
import type { IconName } from '@nexgile/agent-picture/map'
import { written } from '@nexgile/agent-spec/signs'
import { activeLanguage, numberFormat, startSentence } from '../../format'
import type { GraphState } from './address'

/** The same signs as in Studio's map, in the page and in the picture. */
export const KIND_ICON: Readonly<Record<GraphKind, LucideIcon>> = { thing: Blocks, object: Box, link: Link2, number: Calculator, word: WholeWord, rule: Gavel, read: Eye, action: Zap, example: MessageCircleQuestionMark }
export const KIND_SIGN: Readonly<Record<Exclude<GraphKind, 'link'>, IconName>> = { thing: 'blocks', object: 'box', number: 'calculator', word: 'word', rule: 'gavel', read: 'eye', action: 'zap', example: 'question' }

export const kindWord = (t: TFunction, kind: GraphKind): string => t(`companyMap.kind.${kind}`)
/** `of`: the entry, when it is known: one that counts can be on its way out. */
export const stateWord = (t: TFunction, state: GraphState, of?: Pick<GraphEntry, 'leaving'>): string => t(`companyMap.state.${state === 'approved' && of?.leaving ? 'leaving' : state}`)
/** What people call it. A sign that nobody sees is written out, so that two names that look the same are not. */
export const nameOf = ({ title, id }: Pick<GraphEntry, 'title' | 'id'>): string => written(title.trim() || id)

/** What an entry names by an id: who is responsible (`person:<id>`), and where it stands (`source:crm`). */
export type Names = Readonly<Record<string, string>>
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
/** `finance-head` is "Finance head": a role has no other name in an entry. */
export const roleWord = (name: string): string => written(startSentence(name.replace(/[-_]+/g, ' ').trim()))
export function ownerWord(t: TFunction, owner: string | undefined, names: Names = {}): string {
  if (!owner) return t('companyMap.graph.filter.noOwner')
  const [, kind, name] = /^(role|person):(.+)$/s.exec(owner) ?? []
  if (!name) return written(owner)
  if (kind === 'person') return names[owner] ? written(names[owner]) : UUID.test(name) ? t('companyMap.card.ownerGone') : written(name)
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
