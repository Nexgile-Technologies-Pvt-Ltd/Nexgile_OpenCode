/** The places in document systems that a knowledge base reads by itself, in words, and what somebody writes about one (KBS-8, #2001). Pure. */
import type { Answer } from '../api/client.ts'
import type { TextKey, Texts } from '../i18n/index.ts'
import type { PillTone } from '../ui/Pill.tsx'
import { visible } from '../ui/outside.ts'
import { LIMITS, stateOfSource, type SystemSource } from './sources.ts'
import { oneOf, systemCalled } from './systems.ts'

type T = Pick<Texts, 't' | 'language'>
export type Rights = SystemSource['system']['rights']
export type Places = Answer<'knowledge_bases.source_places'>
export type Place = Places['places'][number]
/** A connection to a document system, for whoever chooses a place. */
export type SystemConnection = NonNullable<Answer<'knowledge_bases.sources'>['systems']>[number]

/** `Site “IT Service”, folder Guides and all below` */
export function whatText({ t }: Pick<Texts, 't'>, { kind, system: { placeKind, names } }: SystemSource): string {
  const [top, ...below] = names.map(visible)
  const last = below.at(-1)
  const at = kind === 'sharepoint' ? 'site' : kind === 'google_drive' ? 'drive' : kind === 'notion' ? null : 'space'
  const place = placeKind === 'page' || placeKind === 'folder' || placeKind === 'library' || placeKind === 'list' || placeKind === 'database' ? placeKind : null
  // in Notion what is chosen can lie below others, and nothing above it is a place of its own
  if (at === null) return t(`bases.sources.place.whole.${place === 'database' ? 'database' : 'page'}`, { name: last ?? top ?? '' })
  if (placeKind === 'pages') return t('bases.sources.place.in.pages', { top: top ?? '' })
  if (last === undefined || place === null) return t(`bases.sources.place.whole.${at}`, { name: top ?? '' })
  return t('bases.sources.place.in', { top: t(`bases.sources.place.whole.${at}`, { name: top ?? '' }), below: t(`bases.sources.place.below.${place}`, { name: last }) })
}
/** `IT Service / Documents / Guides` */
export const pathText = (names: readonly string[]): string => names.map(visible).join(' / ')

export const whoText = ({ t }: Pick<Texts, 't'>, { kind, system: { rights } }: SystemSource): string => (rights === 'there' ? t('bases.sources.who.there', { system: systemCalled(kind).short }) : t('bases.sources.who.base'))

/** How a source stands, in one line of the list: `806 files`, `25 of 26 pages: 1 could not be read`. `isWrong`: somebody should look why. */
export function standsText(texts: T, source: SystemSource, now: number, timeZone: string): { tone: PillTone; text: string; isWrong: boolean } {
  const { t, language } = texts
  const { open, pausedAt, last, documents, kind, closed } = source
  const state = stateOfSource(texts, source, now, timeZone)
  const isFailed = !open && last?.state === 'failed'
  if (open || pausedAt || !last || isFailed) return { ...state, isWrong: isFailed }
  const number = (count: number): string => new Intl.NumberFormat(language).format(count)
  const { broken = 0, unreadable = 0, missing = 0 } = last.pages ?? {}
  const what = systemCalled(kind).isOfPages ? 'pages' : 'files'
  // a page that was not reached this time still has the document of the time before
  const unread = broken + unreadable
  const shut = closed.reduce((sum, { count }) => sum + count, 0)
  const said = [unread > 0 && t('bases.sources.stands.unread', { count: unread, number: number(unread) }), missing > 0 && t('bases.sources.count.missing', { count: missing }), shut > 0 && t('bases.sources.stands.closed', { count: shut, number: number(shut) }), last.isCut && t('bases.sources.stands.cut')].filter((one) => one !== false)
  const all = unread === 0 ? t(`bases.sources.stands.${what}`, { count: documents, number: number(documents) }) : t(`bases.sources.stands.${what}.of`, { count: documents + unread, documents: number(documents), all: number(documents + unread) })
  return { tone: said.length > 0 ? 'info' : 'good', text: said.length > 0 ? `${all}: ${new Intl.ListFormat(language, { type: 'unit' }).format(said)}` : all, isWrong: said.length > 0 }
}

/** Why nobody finds a document for now, and what helps. The codes are those of the Runtime (docs/agents/document-systems.md). */
export const CLOSED_WHYS = {
  no_answer: 'bases.sources.closed.noAnswer', no_right: 'bases.sources.closed.noRight', not_found: 'bases.sources.closed.notFound', above_unknown: 'bases.sources.closed.aboveUnknown', own_permissions: 'bases.sources.closed.ownPermissions', unknown_kind: 'bases.sources.closed.unknownKind',
  group_too_large: 'bases.sources.closed.groupTooLarge', group_levels: 'bases.sources.closed.groupLevels', only_anyone_link: 'bases.sources.closed.onlyAnyoneLink', groups_unread: 'bases.sources.closed.groupsUnread', company_unread: 'bases.sources.closed.companyUnread', nobody_named: 'bases.sources.closed.nobodyNamed',
} as const satisfies Record<string, TextKey>
export const whyClosed = ({ t }: Pick<Texts, 't'>, { why, message }: SystemSource['closed'][number]): string => (Object.hasOwn(CLOSED_WHYS, why) ? t(CLOSED_WHYS[why as keyof typeof CLOSED_WHYS]) : visible(message))

/** `SharePoint, Google Drive or Confluence`: the systems from which the rights come along. Null: from none. */
export function systemsWithRights({ language }: Pick<Texts, 'language'>, sources: readonly SystemSource[]): string | null {
  const names = [...new Set(sources.filter(({ system }) => system.rights === 'there').map(({ kind }) => systemCalled(kind).title))]
  return names.length === 0 ? null : oneOf(language, names)
}

// --- What somebody writes ---------------------------------------------------------------------------------------------------------------------

/** What can be looked into. All else is chosen as a whole. */
const OPENS: ReadonlySet<string> = new Set(['site', 'space', 'library', 'folder', 'drive', 'page'])
export const opens = ({ kind, access }: Place): boolean => access === 'read' && OPENS.has(kind)
/** A site is no place of its own: somebody takes one of its libraries, lists or its pages. */
export const canBeChosen = ({ kind, access }: Place): boolean => access === 'read' && kind !== 'site'

const KINDS = { site: 'bases.sources.place.kind.site', space: 'bases.sources.place.kind.space', library: 'bases.sources.place.kind.library', folder: 'bases.sources.place.kind.folder', list: 'bases.sources.place.kind.list', pages: 'bases.sources.place.kind.pages', drive: 'bases.sources.place.kind.drive', page: 'bases.sources.place.kind.page', database: 'bases.sources.place.kind.database', source: 'bases.sources.place.kind.database' } as const satisfies Record<string, TextKey>
/** `Library`, or `List, 120 rows` where the system says how much is in it. */
export function placeText({ t, language }: T, { kind, holds, access }: Place): string {
  const name = Object.hasOwn(KINDS, kind) ? t(KINDS[kind as keyof typeof KINDS]) : visible(kind)
  if (access === 'none') return t('bases.sources.place.shut', { kind: name })
  if (!holds) return name
  const count = `${new Intl.NumberFormat(language).format(holds.count)}${holds.more ? '+' : ''}`
  return t(kind === 'pages' ? 'bases.sources.place.holds.pages' : 'bases.sources.place.holds.rows', { kind: name, number: count, count: holds.count })
}

/** A place that somebody has chosen, with the names above it. */
export interface ChosenPlace {
  id: string
  names: string[]
}
export interface WrittenPlace {
  connection: string
  /** Null: none is chosen yet. */
  place: ChosenPlace | null
  rights: Rights
  title: string
  repeats: string | null
  /** Ask between two readings too. */
  atOnce: boolean
}
export type WrongPlace = Partial<Record<keyof WrittenPlace, TextKey>>

export const newPlace = ({ connection, system }: Pick<SystemConnection, 'connection' | 'system'>): WrittenPlace => {
  const { hasRights, repeats } = systemCalled(system)
  return { connection, place: null, rights: hasRights ? 'there' : 'base', title: '', repeats, atOnce: true }
}
export const writtenPlace = ({ title, repeats, atOnce, system: { connection, place, names, rights } }: SystemSource): WrittenPlace => ({ connection, place: { id: place, names }, rights, title, repeats, atOnce: atOnce !== false })

/** What the Runtime calls a source that nobody gave a name. */
export function nameOfPlace(names: readonly string[]): string {
  const letters = [...(names.length > 1 ? `${names[0]} / ${names.at(-1)}` : (names[0] ?? '-')).trim()]
  return letters.length <= LIMITS.title ? letters.join('') : `${letters.slice(0, LIMITS.title - 1).join('')}…`
}
/** Another place is chosen. A name that said only which place it was says the new one, and a name that somebody gave stays. */
export const movedTo = ({ place, title }: Pick<WrittenPlace, 'place' | 'title'>, chosen: ChosenPlace): Partial<WrittenPlace> => ({
  place: chosen, ...(place !== null && title === nameOfPlace(place.names) && { title: nameOfPlace(chosen.names) }),
})

/** `isNew`: the name of a new one can be left out. */
export function wrongPlace({ place, title, repeats }: WrittenPlace, { isNew }: { isNew: boolean }): WrongPlace {
  return {
    ...(place === null && { place: 'bases.sources.place.none' as const }),
    ...(title.trim() === '' && !isNew && { title: 'bases.sources.wrong.title' as const }),
    ...(repeats === '' && { repeats: 'bases.sources.wrong.time' as const }),
  }
}
interface ChangedPlace {
  title?: string
  repeats?: string | null
  atOnce?: boolean
  system?: { connection?: string; place?: string; rights?: Rights }
}
/** Only what is another one than before. Null: nothing. */
export function changedPlace(before: SystemSource, { connection, place, rights, title, repeats, atOnce }: WrittenPlace): ChangedPlace | null {
  const old = before.system
  const system = { ...(connection !== old.connection && { connection }), ...(place !== null && place.id !== old.place && { place: place.id }), ...(rights !== old.rights && { rights }) }
  const all = { ...(title.trim() !== before.title && { title: title.trim() }), ...(repeats !== before.repeats && { repeats }), ...(atOnce !== (before.atOnce !== false) && { atOnce }), ...(Object.keys(system).length > 0 && { system }) }
  return Object.keys(all).length > 0 ? all : null
}
