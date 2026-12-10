/**
 * HND-03 step 10 and step 14's local files: the work items outbox. A fake clock, a stub sender, a file in a temporary
 * folder.
 *
 * - The newest status of an item wins; a link is kept once; at most 200 entries (the oldest go, with a log line).
 * - Backoff: 1 minute, then 2, 4, 8 and 15 minutes at most; a 429 waits at least its `Retry-After`; a refusal for good
 *   drops the entry; the cloud answering again sends everything of the workspace at once.
 * - Entries older than 7 days are dropped with a log line.
 * - The file holds keys, statuses, pull request addresses and request ids only, mode 0600, and is deleted at sign-out
 *   once it holds nothing.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { WorkItemsProblem } from '@nexgile/shared/cloud/work-items'
import {
  OUTBOX_MAX_ENTRIES,
  outboxBackoffMs,
  WorkItemsOutbox,
  type OutboxClock,
  type OutboxEntry,
  type OutboxSendResult,
} from '../outbox'

const MINUTE = 60_000
const UNREACHABLE: WorkItemsProblem = { code: 'unreachable', message: 'ECONNREFUSED' }

let dir: string
let path: string
let now: number
let timers: Array<{ at: number; fn: () => void; cleared: boolean }>
let logs: string[]
let sent: OutboxEntry[]
let answer: (entry: OutboxEntry) => OutboxSendResult

const clock: OutboxClock = {
  now: () => now,
  setTimeout: (fn, ms) => {
    const timer = { at: now + ms, fn, cleared: false }
    timers.push(timer)
    return timer
  },
  clearTimeout: handle => {
    ;(handle as { cleared: boolean }).cleared = true
  },
}

function makeOutbox(): WorkItemsOutbox {
  return new WorkItemsOutbox({
    path,
    clock,
    log: { info: m => logs.push(m), warn: m => logs.push(m) },
    send: async entry => {
      sent.push(entry)
      return answer(entry)
    },
  })
}

/** The next timer that is due (not cleared), as the real clock would fire it. */
function pendingTimer(): { at: number; fn: () => void } | undefined {
  return timers.filter(t => !t.cleared).sort((a, b) => a.at - b.at)[0]
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'hnd03-outbox-'))
  path = join(dir, 'work-items-outbox.json')
  now = Date.UTC(2026, 11, 3, 9, 0, 0)
  timers = []
  logs = []
  sent = []
  answer = () => ({ ok: true })
})

afterEach(() => rmSync(dir, { recursive: true, force: true }))

const status = (key: string, s: 'in_progress' | 'in_review' | 'blocked', requestId: string, workspaceId = 'ws') =>
  ({ kind: 'status', workspaceId, organisation: 'acme-dev', key, status: s, requestId }) as const

describe('the outbox', () => {
  it('keeps the newest status per item and a link once', () => {
    const outbox = makeOutbox()
    outbox.add(status('NEX-1', 'in_progress', 'desktop-a'), UNREACHABLE)
    outbox.add(status('NEX-2', 'in_progress', 'desktop-b'), UNREACHABLE)
    outbox.add(status('NEX-1', 'in_review', 'desktop-c'), UNREACHABLE)
    outbox.add({ kind: 'link_pr', workspaceId: 'ws', organisation: 'acme-dev', key: 'NEX-1', url: 'https://github.com/acme/web/pull/7', requestId: 'desktop-d' }, UNREACHABLE)
    outbox.add({ kind: 'link_pr', workspaceId: 'ws', organisation: 'acme-dev', key: 'nex-1', url: 'https://github.com/acme/web/pull/7', requestId: 'desktop-e' }, UNREACHABLE)
    // Another organisation's NEX-1 is another item
    outbox.add({ ...status('NEX-1', 'in_progress', 'desktop-f'), organisation: 'other' }, UNREACHABLE)

    const entries = outbox.list()
    expect(entries.map(e => [e.organisation, e.key, e.kind === 'status' ? e.status : e.url])).toEqual([
      ['acme-dev', 'NEX-2', 'in_progress'],
      ['acme-dev', 'NEX-1', 'in_review'],
      ['acme-dev', 'nex-1', 'https://github.com/acme/web/pull/7'],
      ['other', 'NEX-1', 'in_progress'],
    ])
    expect(outbox.queuedStatus({ workspaceId: 'ws', organisation: 'acme-dev', key: 'NEX-1' })).toBe('in_review')
    expect(outbox.queuedLinks({ workspaceId: 'ws', organisation: 'acme-dev', key: 'NEX-1' })).toEqual(['https://github.com/acme/web/pull/7'])

    // A new outbox reads the same file
    expect(makeOutbox().list()).toEqual(entries)
  })

  it(`holds at most ${OUTBOX_MAX_ENTRIES} entries: the oldest go with a log line`, () => {
    const outbox = makeOutbox()
    for (let i = 1; i <= OUTBOX_MAX_ENTRIES + 5; i++) {
      now += 1
      outbox.add(status(`NEX-${i}`, 'in_review', `desktop-${i}`), UNREACHABLE)
    }
    const keys = outbox.list().map(e => e.key)
    expect(keys.length).toBe(OUTBOX_MAX_ENTRIES)
    expect(keys[0]).toBe('NEX-6')
    expect(keys.at(-1)).toBe(`NEX-${OUTBOX_MAX_ENTRIES + 5}`)
    expect(logs.filter(l => l.includes('dropped: the outbox holds at most 200')).length).toBe(5)
  })

  it('tries again after 1 minute, then backs off up to 15 minutes, a 429 waiting its Retry-After', async () => {
    expect([1, 2, 3, 4, 5, 6, 9].map(n => outboxBackoffMs(n) / MINUTE)).toEqual([1, 2, 4, 8, 15, 15, 15])
    const outbox = makeOutbox()
    answer = () => ({ ok: false, problem: UNREACHABLE })
    const start = now
    outbox.add(status('NEX-1', 'in_review', 'desktop-a'), UNREACHABLE)
    expect(Date.parse(outbox.list()[0]!.nextAt) - start).toBe(MINUTE)
    expect(pendingTimer()?.at).toBe(start + MINUTE)

    // Not due yet: nothing is sent
    now = start + 30_000
    await outbox.flush()
    expect(sent.length).toBe(0)

    // Each failed try waits longer
    const waits: number[] = []
    for (let i = 0; i < 5; i++) {
      now = Date.parse(outbox.list()[0]!.nextAt)
      const before = now
      await outbox.flush()
      waits.push((Date.parse(outbox.list()[0]!.nextAt) - before) / MINUTE)
    }
    expect(waits).toEqual([2, 4, 8, 15, 15])
    expect(sent.length).toBe(5)
    expect(sent.every(e => e.requestId === 'desktop-a')).toBe(true)

    // 429 with Retry-After 30 minutes: it waits 30 minutes, not 15
    answer = () => ({ ok: false, problem: { code: 'rate_limited', retryAfterSeconds: 1800 } })
    now = Date.parse(outbox.list()[0]!.nextAt)
    const before = now
    await outbox.flush()
    expect((Date.parse(outbox.list()[0]!.nextAt) - before) / MINUTE).toBe(30)

    // The cloud answers again: everything of the workspace goes at once, whatever its time
    answer = () => ({ ok: true })
    await outbox.flush({ workspaceId: 'ws', now: true })
    expect(outbox.list()).toEqual([])
    expect(existsSync(path)).toBe(false)
    expect(logs.some(l => l.includes('NEX-1 status in_review sent'))).toBe(true)
  })

  it('keeps 503, 403 terms and 429 answers, and drops what the cloud refuses for good', async () => {
    const outbox = makeOutbox()
    const kept: WorkItemsProblem[] = [{ code: 'disabled' }, { code: 'legal_not_accepted', url: 'https://cloud.example/' }, { code: 'rate_limited', retryAfterSeconds: 30 }, { code: 'needs_sign_in' }]
    outbox.add(status('NEX-1', 'in_review', 'desktop-a'), UNREACHABLE)
    for (const problem of kept) {
      answer = () => ({ ok: false, problem })
      await outbox.flush({ now: true })
      expect(outbox.list().length).toBe(1)
    }
    answer = () => ({ ok: false, problem: { code: 'tool', toolCode: 'invalid_transition', message: 'No.' } })
    await outbox.flush({ now: true })
    expect(outbox.list()).toEqual([])
    expect(logs.some(l => l.includes('dropped: the cloud refused it (tool invalid_transition)'))).toBe(true)
  })

  it('drops entries older than 7 days with a log line', async () => {
    const outbox = makeOutbox()
    outbox.add(status('NEX-1', 'in_review', 'desktop-a'), UNREACHABLE)
    now += 3 * 24 * 60 * MINUTE
    outbox.add(status('NEX-2', 'in_review', 'desktop-b'), UNREACHABLE)
    answer = () => ({ ok: false, problem: UNREACHABLE })
    now += 4 * 24 * 60 * MINUTE + 1
    await outbox.flush()
    expect(outbox.list().map(e => e.key)).toEqual(['NEX-2'])
    expect(logs.some(l => l.includes('NEX-1 status in_review dropped: kept for more than 7 days'))).toBe(true)
    // A new start reads the file and drops the old ones too
    now += 4 * 24 * 60 * MINUTE
    expect(makeOutbox().list()).toEqual([])
  })

  it('writes only keys, statuses, links and request ids, mode 0600, and is deleted at sign-out', () => {
    const outbox = makeOutbox()
    outbox.add(status('NEX-1', 'blocked', 'desktop-a'), UNREACHABLE)
    outbox.add({ kind: 'link_pr', workspaceId: 'ws', organisation: 'acme-dev', key: 'NEX-1', url: 'https://github.com/acme/web/pull/7', requestId: 'desktop-b', runId: 'desktop-run' }, UNREACHABLE)
    outbox.add(status('WEB-3', 'in_progress', 'desktop-c', 'other-ws'), UNREACHABLE)

    const raw = readFileSync(path, 'utf-8')
    const parsed = JSON.parse(raw) as { version: number; entries: Array<Record<string, unknown>> }
    expect(parsed.version).toBe(1)
    const fields = new Set(parsed.entries.flatMap(e => Object.keys(e)))
    expect([...fields].sort()).toEqual(['attempts', 'createdAt', 'key', 'kind', 'nextAt', 'organisation', 'requestId', 'runId', 'status', 'url', 'workspaceId'])
    if (process.platform !== 'win32') expect(statSync(path).mode & 0o777).toBe(0o600)

    // Sign-out of one workspace: its entries go, the other's stay
    outbox.clear('ws')
    expect(outbox.list().map(e => e.key)).toEqual(['WEB-3'])
    expect(existsSync(path)).toBe(true)
    outbox.clear('other-ws')
    expect(existsSync(path)).toBe(false)
  })

  it('keeps mode 0600 on a file it finds, and starts empty from a broken one', () => {
    writeFileSync(path, '{"entries": [{"bad": true}]', { mode: 0o644 })
    const outbox = makeOutbox()
    expect(outbox.list()).toEqual([])
    expect(logs.some(l => l.includes('not read'))).toBe(true)
    outbox.add(status('NEX-1', 'in_review', 'desktop-a'), UNREACHABLE)
    if (process.platform !== 'win32') expect(statSync(path).mode & 0o777).toBe(0o600)
  })

  it('fires its timer when the earliest entry is due', async () => {
    const outbox = makeOutbox()
    answer = () => ({ ok: true })
    outbox.add(status('NEX-1', 'in_review', 'desktop-a'), { code: 'rate_limited', retryAfterSeconds: 120 })
    const timer = pendingTimer()!
    expect(timer.at - now).toBe(2 * MINUTE)
    now = timer.at
    timer.fn()
    await outbox.flush()
    expect(sent.map(e => e.key)).toEqual(['NEX-1'])
    expect(outbox.size).toBe(0)
    outbox.dispose()
  })
})
