/**
 * The Artifacts gallery's lists (ART-27, #260): which artifacts a tab, a search and the filters
 * keep, and in what order. Pure, so the gallery, its tests and any later surface agree.
 *
 * - **All / Yours / Shared with you**: "Yours" is what was made in this workspace, by the person or
 *   their agents (`origin: 'local'`); "Shared with you" is what was imported (`origin: 'imported'`,
 *   ART-41); "All" is both.
 * - **Search** matches the name and the description, every word, ignoring case and accents.
 * - **Filters**: type, project, where it was made (a chat, a project chat, a thread, a scheduled
 *   task or automation) and when it last changed. Every chosen filter must match; inside one
 *   filter, any chosen value does.
 * - **Sort**: last updated (default), created or name; pinned ones always first.
 *
 * Ported from Nexgile-CodingAgent's `artifactGallery.ts` / `sortArtifactListItems` (pinned first,
 * then the newest), on OpenCode's artifact records.
 */

import { ARTIFACT_TYPES, type ArtifactConfig, type ArtifactType } from '@nexgile/core/types'
import { shownCollator, shownLocale } from '@nexgile/shared/i18n/shown-locale'
import { hostNow } from '@nexgile/ui/host-clock'

export type GalleryTab = 'all' | 'yours' | 'shared'
export type GalleryMadeIn = 'chat' | 'project' | 'thread' | 'scheduled'
export type GalleryDateRange = 'any' | 'day' | 'week' | 'month' | 'year'
export type GallerySort = 'updated' | 'created' | 'name'
export type GalleryView = 'grid' | 'list'

export const GALLERY_TABS: readonly GalleryTab[] = ['all', 'yours', 'shared']
export const GALLERY_MADE_IN: readonly GalleryMadeIn[] = ['chat', 'project', 'thread', 'scheduled']
export const GALLERY_DATE_RANGES: readonly GalleryDateRange[] = ['any', 'day', 'week', 'month', 'year']
export const GALLERY_SORTS: readonly GallerySort[] = ['updated', 'created', 'name']

/** What the gallery shows: kept per window (`sessionStorage`), per workspace. */
export interface GalleryState {
  tab: GalleryTab
  query: string
  types: ArtifactType[]
  projectIds: string[]
  madeIn: GalleryMadeIn[]
  dateRange: GalleryDateRange
  sort: GallerySort
  view: GalleryView
}

export const DEFAULT_GALLERY_STATE: GalleryState = {
  tab: 'all',
  query: '',
  types: [],
  projectIds: [],
  madeIn: [],
  dateRange: 'any',
  sort: 'updated',
  view: 'grid',
}

const DAY_MS = 24 * 60 * 60 * 1000
const RANGE_MS: Record<Exclude<GalleryDateRange, 'any'>, number> = {
  day: DAY_MS,
  week: 7 * DAY_MS,
  month: 30 * DAY_MS,
  year: 365 * DAY_MS,
}

/** Where an artifact was made, as the "Made in" filter names it. */
export function madeInOf(artifact: ArtifactConfig): GalleryMadeIn {
  switch (artifact.provenance?.place) {
    case 'project-chat':
      return 'project'
    case 'thread':
      return 'thread'
    case 'scheduled':
    case 'automation':
      return 'scheduled'
    default:
      return 'chat'
  }
}

/** The project an artifact belongs to: where it was made, or whose coordinator or thread owns it. */
export function projectIdOf(artifact: ArtifactConfig): string | undefined {
  if (artifact.provenance?.projectId) return artifact.provenance.projectId
  const owner = artifact.owner
  return owner && (owner.kind === 'coordinator' || owner.kind === 'thread') ? owner.projectId : undefined
}

/** The thread that made it, when one did. */
export function threadIdOf(artifact: ArtifactConfig): string | undefined {
  if (artifact.owner?.kind === 'thread') return artifact.owner.threadId
  return artifact.provenance?.threadId
}

export function inTab(artifact: ArtifactConfig, tab: GalleryTab): boolean {
  if (tab === 'all') return true
  const imported = artifact.origin === 'imported'
  return tab === 'shared' ? imported : !imported
}

const fold = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()

/**
 * The words a person searches a type by, as well as its name: "deck" found no slide deck when the
 * search read only names and descriptions.
 */
export const TYPE_SEARCH_WORDS: Partial<Record<string, string>> = {
  doc: 'doc document',
  code: 'code',
  html: 'html page web app',
  svg: 'svg image picture',
  mermaid: 'mermaid diagram flowchart chart',
  slides: 'slides slide deck presentation',
  design: 'design mockup',
  sheet: 'sheet spreadsheet table',
  data: 'data dashboard chart',
  whiteboard: 'whiteboard',
  app: 'app react interactive tool',
}

/**
 * Every word of `query` is in the name, the description or the type (its id, its label as the app
 * shows it, and `TYPE_SEARCH_WORDS`). An empty query matches everything.
 */
export function matchesQuery(artifact: ArtifactConfig, query: string, typeLabel?: string): boolean {
  const words = fold(query).split(/\s+/).filter(Boolean)
  if (words.length === 0) return true
  const type = `${artifact.type ?? ''} ${TYPE_SEARCH_WORDS[artifact.type] ?? ''} ${typeLabel ?? ''}`
  const haystack = fold(`${artifact.name ?? ''}\n${artifact.description ?? ''}\n${type}`)
  return words.every(word => haystack.includes(word))
}

function time(value: string | undefined): number {
  const t = value ? Date.parse(value) : NaN
  return Number.isFinite(t) ? t : 0
}

export function inDateRange(artifact: ArtifactConfig, range: GalleryDateRange, now: number): boolean {
  if (range === 'any') return true
  return now - time(artifact.updatedAt) <= RANGE_MS[range]
}

/** What the tab, the search and the filters keep, in the list's order. */
export function filterGallery(list: readonly ArtifactConfig[], state: GalleryState, now: number = hostNow(), typeLabelOf?: (type: string) => string): ArtifactConfig[] {
  const types = new Set(state.types)
  const projects = new Set(state.projectIds)
  const madeIn = new Set(state.madeIn)
  return list.filter(artifact => {
    if (!inTab(artifact, state.tab)) return false
    if (types.size && !types.has(artifact.type)) return false
    if (projects.size) {
      const project = projectIdOf(artifact)
      if (!project || !projects.has(project)) return false
    }
    if (madeIn.size && !madeIn.has(madeInOf(artifact))) return false
    if (!inDateRange(artifact, state.dateRange, now)) return false
    return matchesQuery(artifact, state.query, typeLabelOf?.(artifact.type))
  })
}

/** Pinned first; then by `sort` (newest change, newest made, or name A to Z); ties by name, then id. */
export function sortGallery(list: readonly ArtifactConfig[], sort: GallerySort): ArtifactConfig[] {
  const collator = shownCollator({ sensitivity: 'base', numeric: true })
  return [...list].sort((a, b) => {
    const pinned = Number(!!b.pinned) - Number(!!a.pinned)
    if (pinned) return pinned
    let order = 0
    if (sort === 'updated') order = time(b.updatedAt) - time(a.updatedAt)
    else if (sort === 'created') order = time(b.createdAt) - time(a.createdAt)
    return order || collator.compare(a.name ?? '', b.name ?? '') || a.id.localeCompare(b.id, shownLocale())
  })
}

/** The gallery's items: filtered, then sorted. */
export function galleryItems(list: readonly ArtifactConfig[], state: GalleryState, now: number = hostNow(), typeLabelOf?: (type: string) => string): ArtifactConfig[] {
  return sortGallery(filterGallery(list, state, now, typeLabelOf), state.sort)
}

/** How many each tab holds. */
export function tabCounts(list: readonly ArtifactConfig[]): Record<GalleryTab, number> {
  const shared = list.filter(a => a.origin === 'imported').length
  return { all: list.length, yours: list.length - shared, shared }
}

/** How many filters are chosen (the Filter button's count); the search and the tab are not filters. */
export function activeFilterCount(state: GalleryState): number {
  return state.types.length + state.projectIds.length + state.madeIn.length + (state.dateRange === 'any' ? 0 : 1)
}

/** Whether the search or a filter narrows the list ("No results", Clear filters). */
export function isNarrowed(state: GalleryState): boolean {
  return state.query.trim() !== '' || activeFilterCount(state) > 0
}

/** The search and every filter cleared; the tab, sort and view stay. */
export function clearFilters(state: GalleryState): GalleryState {
  return { ...state, query: '', types: [], projectIds: [], madeIn: [], dateRange: 'any' }
}

/** Adds `value` to the list, or takes it out when it is there. */
export function toggled<T>(list: readonly T[], value: T): T[] {
  return list.includes(value) ? list.filter(v => v !== value) : [...list, value]
}

const oneOf = <T extends string>(values: readonly T[], value: unknown, fallback: T): T =>
  typeof value === 'string' && (values as readonly string[]).includes(value) ? (value as T) : fallback

/** A stored state, read leniently: anything unknown falls back to the default. */
export function parseGalleryState(raw: unknown): GalleryState {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_GALLERY_STATE }
  const value = raw as Partial<Record<keyof GalleryState, unknown>>
  const strings = (list: unknown) => (Array.isArray(list) ? list.filter((v): v is string => typeof v === 'string') : [])
  return {
    tab: oneOf(GALLERY_TABS, value.tab, DEFAULT_GALLERY_STATE.tab),
    query: typeof value.query === 'string' ? value.query : '',
    types: strings(value.types).filter((t): t is ArtifactType => (ARTIFACT_TYPES as readonly string[]).includes(t)),
    projectIds: strings(value.projectIds),
    madeIn: strings(value.madeIn).filter((m): m is GalleryMadeIn => (GALLERY_MADE_IN as readonly string[]).includes(m)),
    dateRange: oneOf(GALLERY_DATE_RANGES, value.dateRange, DEFAULT_GALLERY_STATE.dateRange),
    sort: oneOf(GALLERY_SORTS, value.sort, DEFAULT_GALLERY_STATE.sort),
    view: oneOf(['grid', 'list'] as const, value.view, DEFAULT_GALLERY_STATE.view),
  }
}

/** How many cards the gallery draws at first, and adds each time the end comes into view. */
export const GALLERY_PAGE_SIZE = 24
