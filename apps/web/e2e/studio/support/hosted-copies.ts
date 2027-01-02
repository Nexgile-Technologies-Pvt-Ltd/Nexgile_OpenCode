/** The copies and the versions of a hosted Runtime as the service would tell them (RDY-7), for what a browser test cannot wait for: a disk that is lost, weeks of backups, a thousand entries. The service itself: apps/platform-api/src/studio/hosted/real/copies/__tests__. */
import type { Page } from '@playwright/test'
import type { StudioHostedCopies, StudioHostedCopy, StudioHostedHistoryOf, StudioHostedRestore, StudioHostedTakeaway, StudioHostedUpdate } from '@nexgile/platform-client'

const HOUR = 3_600_000
const at = (hours: number) => new Date(Date.now() + hours * HOUR).toISOString()
const idOf = (kind: string, i: number) => `019b8${kind}-0000-7000-8000-${String(i).padStart(12, '0')}`
export const OLIVIA = { id: '019b6000-0000-7000-8000-000000000002', name: 'Olivia Owner' }
/** What somebody can really type, or be called. */
export const HARD = 'Süd <b>للمبيعات</b> 🙂 "one" & \'two\''

export const restoreOf = (more: Partial<StudioHostedRestore> = {}): StudioHostedRestore => ({
  id: idOf('100', 1), kind: 'asked', state: 'asked', moment: at(-1), askedBy: OLIVIA, askedAt: at(0), reason: `The release of today booked twice. ${HARD}`, answeredBy: null, answeredAt: null, readyAt: null, endedBy: null, endedAt: null, until: at(24),
  address: null, progress: null, problem: null, found: null, mayAnswer: false, ...more,
})
export const updateOf = (more: Partial<StudioHostedUpdate> = {}): StudioHostedUpdate => ({
  id: idOf('200', 1), state: 'announced', from: '1.8.2', to: '1.8.3', isSecurity: false, announcedAt: at(-2), beginsAt: '2027-01-17T01:00:00.000Z', askedBy: null, endedAt: null, heldMs: null, awayMs: null, work: null, problem: null, ...more,
})
export const fileOf = (more: Partial<StudioHostedTakeaway> = {}): StudioHostedTakeaway => ({
  id: idOf('300', 1), state: 'made', askedBy: OLIVIA, askedAt: at(-1), madeAt: at(-1), bytes: 812_000_000, files: 214, sha256: 'ab'.repeat(32), deletesAt: at(6 * 24), deletedAt: null, ...more,
})
/** As in the drawing. */
export const copiesOf = (hostedId: string, more: Partial<StudioHostedCopies> = {}): StudioHostedCopies => ({
  hostedId, edits: 7, hasPlace: true, copiedUntil: at(-4 / 60), problem: null, whole: null, moments: [{ from: at(-7 * 24), to: at(-4 / 60) }],
  days: Array.from({ length: 35 }, (_, i) => ({ id: idOf('400', i), at: at(-24 * i - 1) })),
  tried: restoreOf({ id: idOf('100', 2), kind: 'tried', state: 'done', askedBy: null, reason: '', moment: at(-49), askedAt: at(-48), endedAt: at(-47.9), until: null, found: { rows: 1_204_311, runs: 10_000, openRuns: 21, files: 3_120, minutes: 6, doneSince: null } }),
  restore: null, others: 2, version: '1.8.2', newest: '1.8.3', window: { day: 0, hour: 2, timeZone: 'Europe/Berlin', nextAt: '2027-01-17T01:00:00.000Z' }, update: updateOf(),
  lastUpdate: updateOf({ id: idOf('200', 2), state: 'done', from: '1.8.1', to: '1.8.2', endedAt: at(-200), heldMs: 9_000, work: { runs: 200, conversations: 20, lost: 0 } }), export: null, ...more,
})
/** The newest first: one each day. */
export const manyCopies = (count: number): StudioHostedCopy[] =>
  Array.from({ length: count }, (_, i) => {
    const day = Date.UTC(2026, 11, 30, 2) - i * 24 * HOUR
    const isGone = i >= 35
    return { id: idOf('500', i), why: i % 20 === 7 ? 'update' : 'daily', state: isGone ? 'deleted' : 'made', at: new Date(day).toISOString(), beganAt: new Date(day - 300_000).toISOString(), bytes: 4_200_000_000, rows: 1_204_311, deletedAt: isGone ? new Date(day + 35 * 24 * HOUR).toISOString() : null }
  })

export interface AnsweredCopies {
  copies: StudioHostedCopies
  copiesList: StudioHostedCopy[]
  restores: StudioHostedRestore[]
  updates: StudioHostedUpdate[]
  exports: StudioHostedTakeaway[]
  /** What is true after this action: `restores`, `answer`, `use`, `drop`, `window`, `now`, `exports`. Or what it is refused with. */
  after: Partial<Record<string, StudioHostedCopies | { status: number; code: string; reason?: string }>>
}
const PAGE = 50
/** Answers what the pages ask about the copies in the browser's place. `now` is what is true at the moment, `asked` what was sent. */
export async function answerCopies(page: Page, orgId: string, first: Partial<AnsweredCopies> & Pick<AnsweredCopies, 'copies'>): Promise<{ now: AnsweredCopies; asked: Array<{ what: string; body: unknown }> }> {
  const now: AnsweredCopies = { copiesList: [], restores: [], updates: [], exports: [], after: {}, ...first }
  const asked: Array<{ what: string; body: unknown }> = []
  await page.route(new RegExp(`/api/v1/orgs/${orgId}/studio/hosted/(?:copies|restores|window|updates|exports)`), (route) => {
    const url = new URL(route.request().url())
    const what = url.pathname.split('/studio/hosted/')[1]!
    if (route.request().method() !== 'GET') {
      asked.push({ what, body: route.request().postDataJSON() })
      const said = now.after[what.split('/').at(-1)!]
      if (said && 'status' in said) return route.fulfill({ status: said.status, json: { error: { code: said.code, message: 'x', requestId: 'req_e2e', ...(said.reason && { details: { reason: said.reason } }) } } })
      if (said) now.copies = said
      return route.fulfill({ status: what === 'restores' || what === 'exports' ? 201 : 200, json: now.copies })
    }
    if (what === 'copies') return route.fulfill({ json: now.copies })
    if (what === 'copies/history') {
      const [of, find, after] = [url.searchParams.get('of') as StudioHostedHistoryOf, (url.searchParams.get('find') ?? '').toLowerCase(), Number(url.searchParams.get('after') ?? 0)]
      const none = { copies: [], restores: [], updates: [], exports: [] }
      const all: ReadonlyArray<{ id: string }> = { copies: now.copiesList, restores: now.restores, updates: now.updates, exports: now.exports }[of]
      // the service looks for each day that a line shows, by the clock and in the words of the page: it has to be told which
      if (!url.searchParams.get('timeZone') || !url.searchParams.get('language')) return route.fulfill({ status: 400, json: { error: { code: 'validation_failed', message: 'x', requestId: 'req_e2e' } } })
      const found = all.filter((one) => JSON.stringify(one).toLowerCase().includes(find))
      return route.fulfill({ json: { ...none, [of]: found.slice(after, after + PAGE), next: after + PAGE < found.length ? String(after + PAGE) : null, total: found.length } })
    }
    return route.fallback()
  })
  return { now, asked }
}
