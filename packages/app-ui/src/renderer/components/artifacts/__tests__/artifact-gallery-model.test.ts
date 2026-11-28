/**
 * ART-27 (#260): the gallery's tabs, search, filters and sort. Ported from Nexgile-CodingAgent's
 * `artifactGallery.spec.ts` (pinned first, then the newest; each artifact once) on OpenCode records.
 */
import { describe, expect, it } from 'bun:test'
import type { ArtifactConfig, ArtifactType } from '@nexgile/core/types'
import {
  DEFAULT_GALLERY_STATE,
  activeFilterCount,
  clearFilters,
  filterGallery,
  galleryItems,
  isNarrowed,
  madeInOf,
  matchesQuery,
  parseGalleryState,
  projectIdOf,
  sortGallery,
  tabCounts,
  threadIdOf,
  toggled,
  type GalleryState,
} from '../artifact-gallery-model'

const NOW = Date.parse('2026-11-19T12:00:00.000Z')
const hoursAgo = (h: number) => new Date(NOW - h * 3600_000).toISOString()

function art(id: string, extra: Partial<ArtifactConfig> & { place?: ArtifactConfig['provenance']['place']; projectId?: string; threadId?: string } = {}): ArtifactConfig {
  const { place = 'chat', projectId, threadId, ...rest } = extra
  return {
    id,
    type: 'doc',
    name: `Note ${id}`,
    description: 'A short note.',
    icon: 'file',
    currentVersion: 1,
    createdAt: hoursAgo(10),
    updatedAt: hoursAgo(1),
    provenance: { sessionId: `s-${id}`, turnId: 't', place, createdBy: 'agent', ...(projectId ? { projectId } : {}), ...(threadId ? { threadId } : {}) },
    owner: { kind: 'session', sessionId: `s-${id}` },
    origin: 'local',
    ...rest,
  } as ArtifactConfig
}

const state = (patch: Partial<GalleryState> = {}): GalleryState => ({ ...DEFAULT_GALLERY_STATE, ...patch })

/** Twelve artifacts of six types, one imported, as the e2e seeds them. */
function twelve(): ArtifactConfig[] {
  const types: ArtifactType[] = ['doc', 'slides', 'sheet', 'html', 'code', 'mermaid']
  return types.flatMap((type, i) => [
    art(`${type}-a`, { type, name: `${type} plan`, updatedAt: hoursAgo(i * 2 + 1) }),
    art(`${type}-b`, { type, name: `${type} review`, updatedAt: hoursAgo(i * 2 + 2), ...(type === 'doc' ? { origin: 'imported' as const } : {}) }),
  ])
}

describe('tabs (All / Yours / Shared with you)', () => {
  it('Yours is what was made here, Shared what was imported, All both', () => {
    const list = twelve()
    expect(filterGallery(list, state(), NOW)).toHaveLength(12)
    expect(filterGallery(list, state({ tab: 'yours' }), NOW).map(a => a.id)).not.toContain('doc-b')
    expect(filterGallery(list, state({ tab: 'yours' }), NOW)).toHaveLength(11)
    expect(filterGallery(list, state({ tab: 'shared' }), NOW).map(a => a.id)).toEqual(['doc-b'])
    expect(tabCounts(list)).toEqual({ all: 12, yours: 11, shared: 1 })
  })
})

describe('search', () => {
  it('matches the name and the description, every word, ignoring case and accents', () => {
    const launch = art('l', { name: 'Launch plan', description: 'Ship the beta.' })
    const cafe = art('c', { name: 'Café menu', description: 'Prices for the launch week.' })
    const other = art('o', { name: 'Hiring notes', description: 'Two roles.' })
    const list = [launch, cafe, other]
    expect(filterGallery(list, state({ query: 'launch' }), NOW).map(a => a.id)).toEqual(['l', 'c'])
    expect(filterGallery(list, state({ query: 'LAUNCH beta' }), NOW).map(a => a.id)).toEqual(['l'])
    expect(matchesQuery(cafe, 'cafe')).toBe(true)
    expect(matchesQuery(other, '   ')).toBe(true)
    // The type counts too: its id, the words people use for it, and its label as shown
    const deck = { ...cafe, type: 'slides', name: 'Introducing Artifacts', description: 'A team briefing.' } as typeof cafe
    expect(matchesQuery(deck, 'deck')).toBe(true)
    expect(matchesQuery(deck, 'slides artifacts')).toBe(true)
    expect(matchesQuery(deck, 'dashboard')).toBe(false)
    expect(matchesQuery({ ...deck, type: 'data' } as typeof cafe, 'dashboard')).toBe(true)
    expect(matchesQuery({ ...deck, type: 'mermaid' } as typeof cafe, 'Diagramm', 'Diagramm')).toBe(true)
    expect(filterGallery(list, state({ query: 'zebra' }), NOW)).toEqual([])
  })
})

describe('filters', () => {
  it('type: only the chosen types', () => {
    const list = twelve()
    const slides = filterGallery(list, state({ types: ['slides'] }), NOW)
    expect(slides.map(a => a.type)).toEqual(['slides', 'slides'])
    expect(filterGallery(list, state({ types: ['slides', 'sheet'] }), NOW)).toHaveLength(4)
  })

  it('project: made in the project, or owned by its coordinator or thread', () => {
    const inChat = art('a', { place: 'chat', projectId: 'p1' })
    const coordinator = art('b', { place: 'project-chat', owner: { kind: 'coordinator', projectId: 'p1', sessionId: 's' } })
    const thread = art('c', { place: 'thread', owner: { kind: 'thread', projectId: 'p2', threadId: 'thr_x', sessionId: 's' } })
    const none = art('d')
    const list = [inChat, coordinator, thread, none]
    expect(filterGallery(list, state({ projectIds: ['p1'] }), NOW).map(a => a.id)).toEqual(['a', 'b'])
    expect(filterGallery(list, state({ projectIds: ['p1', 'p2'] }), NOW).map(a => a.id)).toEqual(['a', 'b', 'c'])
    expect(projectIdOf(thread)).toBe('p2')
    expect(threadIdOf(thread)).toBe('thr_x')
    expect(projectIdOf(none)).toBeUndefined()
  })

  it('made in: chat, project chat, thread, scheduled (automations count as scheduled)', () => {
    const list = [
      art('c', { place: 'chat' }),
      art('p', { place: 'project-chat' }),
      art('t', { place: 'thread', threadId: 'thr_1' }),
      art('s', { place: 'scheduled' }),
      art('a', { place: 'automation' }),
    ]
    expect(list.map(madeInOf)).toEqual(['chat', 'project', 'thread', 'scheduled', 'scheduled'])
    expect(filterGallery(list, state({ madeIn: ['scheduled'] }), NOW).map(a => a.id)).toEqual(['s', 'a'])
    expect(filterGallery(list, state({ madeIn: ['thread', 'project'] }), NOW).map(a => a.id)).toEqual(['p', 't'])
  })

  it('date: changed within the range', () => {
    const list = [art('h', { updatedAt: hoursAgo(2) }), art('d', { updatedAt: hoursAgo(50) }), art('m', { updatedAt: hoursAgo(24 * 20) }), art('y', { updatedAt: hoursAgo(24 * 200) })]
    expect(filterGallery(list, state({ dateRange: 'day' }), NOW).map(a => a.id)).toEqual(['h'])
    expect(filterGallery(list, state({ dateRange: 'week' }), NOW).map(a => a.id)).toEqual(['h', 'd'])
    expect(filterGallery(list, state({ dateRange: 'month' }), NOW).map(a => a.id)).toEqual(['h', 'd', 'm'])
    expect(filterGallery(list, state({ dateRange: 'year' }), NOW)).toHaveLength(4)
  })

  it('every chosen filter must match, with the tab and the search', () => {
    const list = twelve()
    expect(galleryItems(list, state({ types: ['doc'], tab: 'yours', query: 'plan' }), NOW).map(a => a.id)).toEqual(['doc-a'])
  })

  it('counts, narrowed and clear', () => {
    const s = state({ tab: 'shared', sort: 'name', view: 'list', query: 'x', types: ['doc'], projectIds: ['p'], madeIn: ['chat'], dateRange: 'week' })
    expect(activeFilterCount(s)).toBe(4)
    expect(isNarrowed(s)).toBe(true)
    const cleared = clearFilters(s)
    expect(cleared).toEqual({ ...DEFAULT_GALLERY_STATE, tab: 'shared', sort: 'name', view: 'list' })
    expect(isNarrowed(cleared)).toBe(false)
    expect(isNarrowed(state({ query: 'a' }))).toBe(true)
    expect(toggled(['a', 'b'], 'a')).toEqual(['b'])
    expect(toggled(['b'], 'a')).toEqual(['b', 'a'])
  })
})

describe('sort', () => {
  const a = art('a', { name: 'Beta plan', createdAt: hoursAgo(1), updatedAt: hoursAgo(5) })
  const b = art('b', { name: 'alpha notes', createdAt: hoursAgo(9), updatedAt: hoursAgo(1) })
  const c = art('c', { name: 'Gamma 10', createdAt: hoursAgo(5), updatedAt: hoursAgo(3) })
  const d = art('d', { name: 'Gamma 9', createdAt: hoursAgo(3), updatedAt: hoursAgo(3) })

  it('last updated (default), created, or name (A to Z, numbers in order)', () => {
    expect(sortGallery([a, b, c, d], 'updated').map(x => x.id)).toEqual(['b', 'd', 'c', 'a'])
    expect(sortGallery([a, b, c, d], 'created').map(x => x.id)).toEqual(['a', 'd', 'c', 'b'])
    expect(sortGallery([a, b, c, d], 'name').map(x => x.id)).toEqual(['b', 'a', 'd', 'c'])
  })

  it('pinned first, in the chosen order among themselves', () => {
    const pa = { ...a, pinned: true }
    const pc = { ...c, pinned: true }
    expect(sortGallery([pa, b, pc, d], 'updated').map(x => x.id)).toEqual(['c', 'a', 'b', 'd'])
    expect(sortGallery([pa, b, pc, d], 'name').map(x => x.id)).toEqual(['a', 'c', 'b', 'd'])
  })

  it('does not change the list it is given', () => {
    const list = [a, b]
    sortGallery(list, 'name')
    expect(list.map(x => x.id)).toEqual(['a', 'b'])
  })
})

describe('stored state', () => {
  it('reads what it wrote, and falls back on anything unknown', () => {
    const s = state({ tab: 'yours', query: 'q', types: ['slides'], projectIds: ['p'], madeIn: ['thread'], dateRange: 'month', sort: 'created', view: 'list' })
    expect(parseGalleryState(JSON.parse(JSON.stringify(s)))).toEqual(s)
    expect(parseGalleryState(null)).toEqual(DEFAULT_GALLERY_STATE)
    expect(parseGalleryState({ tab: 'mine', types: ['doc', 'poster', 3], madeIn: ['moon'], sort: 'size', view: 'table', dateRange: 'decade' })).toEqual({
      ...DEFAULT_GALLERY_STATE,
      types: ['doc'],
    })
  })
})
