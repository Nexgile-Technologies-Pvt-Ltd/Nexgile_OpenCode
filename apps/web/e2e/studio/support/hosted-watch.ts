/** The state of a hosted Runtime as the service would tell it (RDY-8), for what a browser test cannot wait for: months of measurements, a thousand breaks, a Runtime that is away. */
import type { Page } from '@playwright/test'
import { STUDIO_HOSTED_MOST, STUDIO_HOSTED_SIZES, type StudioHostedBreak, type StudioHostedDoor, type StudioHostedWatch } from '@nexgile/platform-client'

const DAY = 86_400_000
const NONE = { up: 0, down: 0, partly: 0, planned: 0, asked: 0, stopped: 0 }
/** The last day that the state tells. The page shows what it is told, whatever day it is. */
export const TODAY = Date.UTC(2026, 11, 30, 16)
const dayAt = (i: number): string => new Date(TODAY - (89 - i) * DAY).toISOString().slice(0, 10)

export const breakOf = (more: Partial<StudioHostedBreak> = {}): StudioHostedBreak => ({
  id: '019b7000-0000-7000-8000-000000000001', from: '2026-12-12T22:58:00.000Z', until: '2026-12-12T23:12:00.000Z', minutes: 14, what: 'health', places: ['First place', 'Second place'], cause: 'broken', why: 'The database changed over.',
  done: 'A second database now takes over by itself, in some seconds.', writtenAt: '2026-12-13T09:00:00.000Z', ...more,
})
/** The newest first: one each day. */
export const manyBreaks = (count: number): StudioHostedBreak[] =>
  Array.from({ length: count }, (_, i) => {
    const from = Date.UTC(2026, 11, 29, 3) - i * 8 * 3_600_000
    return breakOf({ id: `019b7000-0000-7000-8000-${String(i).padStart(12, '0')}`, from: new Date(from).toISOString(), until: new Date(from + 240_000).toISOString(), minutes: 4, why: i === 700 ? 'The certificate „Süd“ <b>للمبيعات</b> 🙂 was too old.' : null, done: null, writtenAt: null })
  })
export const doorOf = (more: Partial<StudioHostedDoor> = {}): StudioHostedDoor => ({
  id: '019b7100-0000-7000-8000-000000000001', person: { name: 'Sam Support', email: 'support@nexgile.test' }, reason: 'Case 1182', withTexts: false, areas: [], hours: 2, state: 'open', askedBy: { id: '019b6000-0000-7000-8000-000000000002', name: 'Olivia Owner' },
  askedAt: '2026-12-30T15:00:00.000Z', openedAt: '2026-12-30T15:05:00.000Z', until: '2026-12-30T17:05:00.000Z', endedAt: null, endedWhy: null, looks: 3, lookedAt: '2026-12-30T15:30:00.000Z', ...more,
})
export const watchOf = (hostedId: string, more: Partial<StudioHostedWatch> = {}): StudioHostedWatch => ({
  hostedId, now: 'up', since: null, measuredAt: new Date(TODAY).toISOString(), places: ['First place', 'Second place'], promise: 9_990,
  months: [
    { month: '2026-12', uptime: 9_996, ...NONE, up: 42_700, down: 14, breaks: 1, isWhole: false },
    { month: '2026-11', uptime: 9_981, ...NONE, up: 43_000, down: 80, planned: 120, breaks: 2, isWhole: true },
    { month: '2026-10', uptime: 10_000, ...NONE, up: 44_000, stopped: 40, breaks: 0, isWhole: true },
  ],
  days: Array.from({ length: 90 }, (_, i) => {
    const day = dayAt(i)
    return day === '2026-12-12' ? { day, uptime: 9_902, ...NONE, up: 1_426, down: 14 } : i < 5 ? { day, uptime: null, ...NONE } : day === '2026-11-08' ? { day, uptime: null, ...NONE, stopped: 1_440 } : { day, uptime: 10_000, ...NONE, up: 1_440 }
  }),
  lastBreak: breakOf(), planned: [], doors: [], areas: [{ id: 'service', name: 'Service' }, { id: 'claims', name: 'Claims „Süd“ <b>' }], hasSupport: true, told: { email: null, url: null, changedAt: null, last: null },
  used: { at: new Date(TODAY).toISOString(), runs: { now: 21, most: 25, peak: 25, waiting: 4 }, storage: { now: 16_400_000_000, most: 20_000_000_000 }, people: { now: 12, most: 50 }, calls: { now: 30, most: 600, refused: 0 } },
  sizes: STUDIO_HOSTED_SIZES.map((size) => ({ size, runs: STUDIO_HOSTED_MOST[size].runs, storage: STUDIO_HOSTED_MOST[size].bytes, people: STUDIO_HOSTED_MOST[size].people, calls: STUDIO_HOSTED_MOST[size].calls })),
  ...more,
})

export interface AnsweredState {
  watch: StudioHostedWatch
  breaks: StudioHostedBreak[]
  doors: StudioHostedDoor[]
}
const PAGE = 50
/** Answers what the pages ask about the state in the browser's place. Whoever calls it routes the rest before. `now` is what is true at the moment. */
export async function answerState(page: Page, orgId: string, first: AnsweredState): Promise<{ now: AnsweredState }> {
  const now = { ...first }
  const partOf = <T,>(all: readonly T[], after: string | null) => {
    const from = Number(after ?? 0)
    return { list: all.slice(from, from + PAGE), next: from + PAGE < all.length ? String(from + PAGE) : null }
  }
  await page.route(new RegExp(`/api/v1/orgs/${orgId}/studio/hosted/(?:state|help)`), (route) => {
    const url = new URL(route.request().url())
    if (route.request().method() !== 'GET') return route.fallback()
    const [what, after] = [url.pathname.split('/studio/hosted/')[1], url.searchParams.get('after')]
    if (what === 'state') return route.fulfill({ json: now.watch })
    if (what === 'state/breaks') {
      const find = (url.searchParams.get('find') ?? '').toLowerCase()
      const found = now.breaks.filter(({ from, why, done }) => `${from.slice(0, 10)} ${why ?? ''} ${done ?? ''}`.toLowerCase().includes(find))
      const { list, next } = partOf(found, after)
      return route.fulfill({ json: { breaks: list, next, total: found.length } })
    }
    if (what === 'help') {
      const { list, next } = partOf(now.doors, after)
      return route.fulfill({ json: { doors: list, next } })
    }
    return route.fallback()
  })
  return { now }
}
