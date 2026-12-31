/**
 * EAS-5: the search with a tab for each kind, without React.
 *
 * - The address holds the whole search: `q` with the words and `project:KEY` for one project, `tab`, `since` in days. So it can be sent to
 *   somebody, who finds in it what they may see. The project stands in `q`, where the pages of a project and the search of before put it.
 * - `titleOf`, `placeOf` and `dayOf` are what a line says of a result: what it is called, where the words are, and how old they are.
 */
import {
  SEARCH_TABS,
  type SearchCodePage,
  type SearchEverywhereItem,
  type SearchTab,
} from '@nexgile/platform-client'
import type { TFunction } from 'i18next'
import { BookOpen, Code, FileText, FlaskConical, FolderOpen, ListTodo, MessageSquareText, MessagesSquare, Network, Sparkles, type LucideIcon } from 'lucide-react'
import { dateTimeFormat, formatDate } from '../../../format'
import { serverNow } from '../../../server-clock'
import { nameAndTell, tellTwins } from '../../by-name'
import { SOURCE_KEYS } from '../../feedback/model'
import { searchPath } from '../../paths'
import { NAMED_KEYS, namedTells, onlyProject, queryWords, resultTells, resultTitle, searchableQuery } from '../model'

/** `all`: the best of each kind. */
export type PageTab = 'all' | SearchTab
export const PAGE_TABS: readonly PageTab[] = ['all', ...SEARCH_TABS]

/** How far back a search can look, in days. */
export const SINCE_DAYS = [7, 30, 90, 365] as const

export const TAB_KEYS: Readonly<Record<PageTab, string>> = {
  all: 'specs.search.tabs.all',
  requirements: 'specs.search.tabs.requirements',
  designs: 'specs.search.tabs.designs',
  knowledge: 'specs.search.tabs.knowledge',
  feedback: 'specs.search.tabs.feedback',
  work: 'specs.search.tabs.work',
  tests: 'specs.search.tabs.tests',
  comments: 'specs.search.tabs.comments',
  code: 'specs.search.tabs.code',
  skills: 'specs.search.tabs.skills',
}

export const TAB_ICONS: Readonly<Record<SearchTab, LucideIcon>> = {
  requirements: FileText,
  designs: Network,
  knowledge: BookOpen,
  feedback: MessagesSquare,
  work: ListTodo,
  tests: FlaskConical,
  comments: MessageSquareText,
  code: Code,
  skills: Sparkles,
}
export const iconOf = (tab: SearchTab | null): LucideIcon => (tab === null ? FolderOpen : TAB_ICONS[tab])

export interface SearchAddress {
  /** What stands in the field. */
  words: string
  /** The key of the one project that is searched. */
  project: string | null
  tab: PageTab
  /** Days. */
  since: number | null
}

const isProjectWord = (word: string): boolean => /^project:[^\s"]+$/i.test(word)

export const typesProject = (words: string): boolean => queryWords(words).some(isProjectWord)

/** A query as the field and the choice of the project show it. With several projects they stay in the field, as they were typed. */
export function fieldOf(q: string): Pick<SearchAddress, 'words' | 'project'> {
  const project = onlyProject(q)
  if (project === null) return { words: q, project: null }
  return { words: queryWords(q).filter((word) => !isProjectWord(word)).join(' '), project }
}

/** The query of what stands in the field: a project that is typed there is the one that counts. */
export function queryOf({ words, project }: Pick<SearchAddress, 'words' | 'project'>): string {
  const typed = searchableQuery(words)
  return project === null || typesProject(typed) ? typed : searchableQuery(`project:${project} ${typed}`)
}

/** The field without the projects that are typed in it: another one was chosen beside it. */
export const withoutProjects = (words: string): string => (typesProject(words) ? queryWords(words).filter((word) => !isProjectWord(word)).join(' ') : words)

export function addressOf(search: string): SearchAddress {
  const params = new URLSearchParams(search)
  const [tab, since] = [params.get('tab'), params.get('since') ?? '']
  return {
    ...fieldOf(params.get('q') ?? ''),
    tab: PAGE_TABS.find((one) => one === tab) ?? 'all',
    since: /^[1-9]\d{0,3}$/.test(since) && Number(since) <= 3_650 ? Number(since) : null,
  }
}

export function everywherePath(orgSlug: string, address: SearchAddress): string {
  const { tab, since } = address
  const path = searchPath(orgSlug, queryOf(address))
  const more = new URLSearchParams({ ...(tab === 'all' ? {} : { tab }), ...(since === null ? {} : { since: String(since) }) }).toString()
  return more === '' ? path : `${path}${path.includes('?') ? '&' : '?'}${more}`
}

/** One line of the list, told apart from the others of an answer. */
export function keyOf(item: SearchEverywhereItem): string {
  if (item.kind === 'passage') return `${item.hit.objectType}:${item.hit.objectId}:${item.criterion ?? ''}:${item.hit.anchor.block ?? ''}:${item.hit.anchor.part ?? ''}`
  if (item.kind === 'knowledge') return `knowledge:${item.hit.fileId}:${item.hit.passage ?? ''}`
  return item.kind === 'feedback' ? `feedback:${item.id}` : `${item.hit.kind}:${item.hit.objectId}`
}

export const urlOf = (item: SearchEverywhereItem): string => (item.kind === 'passage' || item.kind === 'named' ? item.hit.url : item.url)
export const projectOf = (item: SearchEverywhereItem): { id: string | null; key: string | null } =>
  item.kind === 'passage' || item.kind === 'named' ? { id: item.hit.projectId, key: item.hit.projectKey } : { id: item.kind === 'knowledge' ? item.hit.projectId : item.projectId, key: item.projectKey }
export const programmeOf = (item: SearchEverywhereItem): string | undefined => (item.kind === 'passage' || item.kind === 'named' ? item.hit.programme : undefined)

/** The key that people know it by: `INV-12`, `FB-7`; nothing for a page or a file. */
export const itemKeyOf = (item: SearchEverywhereItem): string | null =>
  item.kind === 'feedback' ? item.key : item.kind === 'named' ? item.hit.key : item.kind === 'passage' && item.hit.objectType !== 'document' && item.hit.objectType !== 'comment' ? (item.hit.anchor.key ?? null) : null

/** What tells two things of one name apart: of pages their spec, of files their folder, else the day. */
export function tellsOf(items: readonly SearchEverywhereItem[], t: TFunction): ReadonlyMap<SearchEverywhereItem, string> {
  const pages = resultTells(items.flatMap((item) => (item.kind === 'passage' ? [item.hit] : [])))
  const things = namedTells(items.flatMap((item) => (item.kind === 'named' ? [item.hit] : [])), t)
  const files = tellTwins(
    items.filter((item) => item.kind === 'knowledge'),
    (item) => [item.projectKey, item.hit.name].join(' '),
    [(item) => item.hit.folderPath.join(' / '), (item) => formatDate(item.changedAt)],
    (item) => item.hit.fileId,
  )
  return new Map(items.flatMap((item) => {
    const tell = item.kind === 'passage' ? pages.get(item.hit) : item.kind === 'named' ? things.get(item.hit) : item.kind === 'knowledge' ? files.get(item) : undefined
    return tell ? [[item, tell] as const] : []
  }))
}

export function titleOf(t: TFunction, item: SearchEverywhereItem, tell?: string): string {
  if (item.kind === 'feedback') return item.title
  if (item.kind === 'knowledge') return nameAndTell(item.hit.name, tell)
  if (item.kind === 'named') return nameAndTell(item.hit.title, tell)
  const title = resultTitle(t, item.hit, tell)
  return item.criterion ? t('specs.search.all.criterion', { title, criterion: item.criterion }) : title
}

/** What kind of thing it is: its tab, and of what was found by its name what it is called. */
export const kindOf = (item: SearchEverywhereItem): string => (item.kind === 'named' ? (item.hit.kind === 'knowledge' && item.hit.projectId === null ? 'specs.search.named.kind.orgKnowledge' : NAMED_KEYS[item.hit.kind]) : TAB_KEYS[item.tab])

/** The headings above the words, from the top: of a page `Requirement 2 > Rules`, of a file `Page 6`, `Deputies`. */
export function headingsOf(item: SearchEverywhereItem): string[] {
  if (item.kind === 'knowledge') return item.hit.headingPath
  if (item.kind !== 'passage' || item.criterion !== undefined || item.hit.objectType !== 'document') return []
  return (item.hit.headingPath ?? '').split(' > ').filter((heading) => heading !== '' && heading !== item.hit.title)
}

/** Where in it the words are, in the room of a line: a page or a slide with the heading below it, or the nearest heading. */
export function placeOf(item: SearchEverywhereItem): string {
  const headings = headingsOf(item)
  return headings.slice(item.kind === 'knowledge' ? -2 : -1).join(' › ')
}

/** When it was written or came. */
export const whenOf = (item: SearchEverywhereItem): string => (item.kind === 'knowledge' ? item.changedAt : item.kind === 'feedback' ? item.sentAt : item.hit.updatedAt)

const DAY = (at: number): string => dateTimeFormat('en', { year: 'numeric', month: 'numeric', day: 'numeric' }).format(at)

/** "changed today", "changed 4 Aug 2026"; of a message who sent it, too: "Your application, 4 Aug 2026". By the days of the person. */
export function dayOf(t: TFunction, item: SearchEverywhereItem, now = serverNow()): string {
  const at = Date.parse(whenOf(item))
  if (!Number.isFinite(at)) return ''
  const day = DAY(at)
  const values = { date: formatDate(at) }
  if (item.kind === 'feedback') {
    const source = t(SOURCE_KEYS[item.source])
    return day === DAY(now) ? t('specs.search.all.saidToday', { source }) : day === DAY(dayBefore(now)) ? t('specs.search.all.saidYesterday', { source }) : t('specs.search.all.said', { source, ...values })
  }
  return day === DAY(now) ? t('specs.search.all.changedToday') : day === DAY(dayBefore(now)) ? t('specs.search.all.changedYesterday') : t('specs.search.all.changed', values)
}

/** The same time of the day before, also over the days on which the clocks change. */
function dayBefore(now: number): number {
  const at = new Date(now)
  at.setDate(at.getDate() - 1)
  return at.getTime()
}

/** The results of a tab among those of the answer before, while its own are on their way: they are the first of it, in its order. */
export const ofTab = (items: readonly SearchEverywhereItem[], tab: PageTab): SearchEverywhereItem[] => (tab === 'all' ? [...items] : items.filter((item) => item.tab === tab))

/** Kinds whose first result the quick field shows. */
export const BOX_KINDS = 3
/** The best result of the first kinds, in the order of the page: the field is for what somebody looks for, the page for the rest. */
export const firstOfKinds = (items: readonly SearchEverywhereItem[], kinds = BOX_KINDS): SearchEverywhereItem[] => items.filter((item, at) => items.findIndex((other) => other.tab === item.tab) === at).slice(0, kinds)

/** `apps/shop/src/basket.ts:12` */
export const codePlace = (hit: SearchCodePage['items'][number]): string => `${hit.path}:${hit.line}`
