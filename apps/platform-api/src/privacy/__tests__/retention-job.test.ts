/**
 * OPS-07 step 2: the retention job's decisions and bookkeeping without PostgreSQL: when an unused workspace is warned
 * (60 and 83 days, once per idle period) or deleted (90 days), the counts and metrics of a run, and the privacy clock.
 * The deletes themselves against a real database are in privacy.integration.ts.
 */
import { describe, expect, test } from 'bun:test'
import type { Db, Tx } from '@nexgile/db'
import { createLogger } from '../../observability/logger.ts'
import { MetricsRegistry } from '../../observability/metrics.ts'
import type { Notifier } from '../../notifications/notify.ts'
import { privacyClock } from '../clock.ts'
import { privacyMetricsFor } from '../metrics.ts'
import { DAY_MS } from '../requests.ts'
import { EXPORT_ABANDONED_REASON, idleDecision, RETENTION_JOB, runRetention, SHORT_RETENTION_DAYS, WAITLIST_RETENTION_DAYS, type RetentionDeps } from '../retention-job.ts'

const NOW = new Date('2026-12-08T10:00:00.000Z')
const WS = '01a2273d-97a2-7000-9e62-918f72541ca9'
const ORG = '01a2273d-97a2-7000-9e62-918f72541c93'
const OWNER = '01a2273d-97a2-7000-9e62-918f72541c11'
const daysAgo = (d: number, ms = 0) => new Date(NOW.getTime() - d * DAY_MS - ms)

describe('idleDecision', () => {
  test('nothing before 60 days', () => {
    expect(idleDecision(WS, NOW, NOW)).toEqual({ kind: 'none' })
    expect(idleDecision(WS, daysAgo(59, DAY_MS - 1), NOW)).toEqual({ kind: 'none' })
  })

  test('the 60-day warning from day 60, the 83-day warning from day 83, each naming the day it will be deleted', () => {
    const opened = daysAgo(60)
    expect(idleDecision(WS, opened, NOW)).toEqual({
      kind: 'warn',
      threshold: 60,
      deleteAfter: new Date(opened.getTime() + 90 * DAY_MS),
      dedupeKey: `workspace.retention_warning:${WS}:60:${opened.getTime()}`,
    })
    expect(idleDecision(WS, daysAgo(82, DAY_MS - 1), NOW)).toMatchObject({ kind: 'warn', threshold: 60 })
    const later = daysAgo(83)
    expect(idleDecision(WS, later, NOW)).toMatchObject({ kind: 'warn', threshold: 83, dedupeKey: `workspace.retention_warning:${WS}:83:${later.getTime()}` })
    expect(idleDecision(WS, daysAgo(89, DAY_MS - 1), NOW)).toMatchObject({ kind: 'warn', threshold: 83 })
  })

  test('deleted from day 90', () => {
    expect(idleDecision(WS, daysAgo(90), NOW)).toEqual({ kind: 'delete' })
    expect(idleDecision(WS, daysAgo(400), NOW)).toEqual({ kind: 'delete' })
  })

  test('the dedupe key names the idle period: opened again and left again is a new warning; the same period is not', () => {
    const first = idleDecision(WS, daysAgo(61), NOW)
    const sameDayLater = idleDecision(WS, daysAgo(61), new Date(NOW.getTime() + 3_600_000))
    const reopened = idleDecision(WS, daysAgo(60), new Date(NOW.getTime() + 3_600_000))
    expect(first.kind === 'warn' && sameDayLater.kind === 'warn' && first.dedupeKey === sameDayLater.dedupeKey).toBe(true)
    expect(first.kind === 'warn' && reopened.kind === 'warn' && first.dedupeKey !== reopened.dedupeKey).toBe(true)
  })
})

describe('runRetention', () => {
  /** A Db answering the run's system statements by name, and an org transaction for the warnings. */
  function world(idle: Array<{ id: string; last_opened: Date }>) {
    const counts: Record<string, number> = {
      'privacy.retention_invitations': 3,
      'privacy.retention_setup_handovers': 6,
      'privacy.retention_join_requests': 7,
      'privacy.retention_role_requests': 5,
      'privacy.retention_sign_ins': 2,
      'privacy.retention_install_attempts': 1,
      'privacy.retention_git_link_attempts': 2,
      'privacy.retention_decision_undos': 9,
      'privacy.retention_cowork_threads': 8,
      'privacy.retention_comment_commands': 11,
      'privacy.retention_webhook_payloads': 4,
      'privacy.retention_waitlist': 0,
      'privacy.retention_exports_expired': 2,
      'privacy.retention_exports_abandoned': 1,
      'privacy.retention_exports_deleted': 5,
    }
    const cutoffs: Record<string, unknown[]> = {}
    const tx = {
      orgId: ORG,
      named: (name: string) => (_s: TemplateStringsArray, ...values: unknown[]) => {
        cutoffs[name] = values
        if (name in counts) return Promise.resolve(Array.from({ length: counts[name] as number }, (_, i) => ({ id: i })))
        if (name === 'privacy.retention_idle_workspaces') return Promise.resolve(idle.map((w) => ({ id: w.id, org_id: ORG, name: 'Atlas', owner_user_id: OWNER, last_opened: w.last_opened })))
        if (name.startsWith('privacy.request_')) return Promise.resolve(name.endsWith('_count') ? [{ n: 0 }] : [])
        return Promise.reject(new Error(`unexpected statement ${name}`))
      },
    } as unknown as Tx
    const db = { system: (_t: string, fn: (t: Tx) => Promise<unknown>) => fn(tx), withOrg: (_o: string, fn: (t: Tx) => Promise<unknown>) => fn(tx) } as unknown as Db
    const notified: Array<{ type: string; recipients: string[]; payload: Record<string, unknown>; dedupeKey?: string }> = []
    const notifier = {
      notify: async (_tx: Tx, input: { type: string; recipients: string[]; payload: Record<string, unknown>; dedupeKey?: string }) => {
        notified.push(input)
        return { created: 1, queuedEmails: 1, skipped: 0 }
      },
    } as unknown as Notifier
    const metrics = privacyMetricsFor(new MetricsRegistry())
    const kicked: string[] = []
    const deps = { db, config: { env: 'test', privacyClockOffsetDays: 0 }, auditSink: {} as never, notifier, runners: { kick: async (_o: string, w: string) => void kicked.push(w) }, metrics } as unknown as RetentionDeps
    return { deps, notified, metrics, cutoffs, kicked }
  }

  test('deletes and empties what is past its period, counts it by kind, and logs one summary line', async () => {
    const w = world([])
    const lines: Array<Record<string, unknown>> = []
    const log = createLogger({ env: 'test', version: 'test', level: 'debug', format: 'json', write: (l) => lines.push(JSON.parse(l) as Record<string, unknown>) })
    const summary = await runRetention(w.deps, NOW, log)
    expect(summary).toEqual({
      invitations: 3,
      setupHandovers: 6,
      joinRequests: 7,
      roleRequests: 5,
      signInAttempts: 2,
      installAttempts: 1,
      gitLinkAttempts: 2,
      decisionUndos: 9,
      coworkThreads: 8,
      commentCommands: 11,
      webhookPayloads: 4,
      waitlist: 0,
      workspacesWarned: 0,
      workspacesDeleted: 0,
      overdueRequests: 0,
      exportsExpired: 2,
      exportsAbandoned: 1,
      exportsDeleted: 5,
    })
    expect(w.metrics.retentionDeleted.get({ data: 'exports_expired' })).toBe(2)
    expect(w.metrics.retentionDeleted.get({ data: 'exports_abandoned' })).toBe(1)
    expect(w.metrics.retentionDeleted.get({ data: 'exports' })).toBe(5)
    // Archives are expired at their own time, unfinished exports after a day, rows after 30 days.
    expect(w.cutoffs['privacy.retention_exports_expired']).toEqual([NOW])
    expect(w.cutoffs['privacy.retention_exports_abandoned']).toEqual([EXPORT_ABANDONED_REASON, NOW, daysAgo(1)])
    expect(w.cutoffs['privacy.retention_exports_deleted']).toEqual([daysAgo(30)])
    expect(w.metrics.retentionDeleted.get({ data: 'invitations' })).toBe(3)
    expect(w.metrics.retentionDeleted.get({ data: 'setup_handovers' })).toBe(6)
    expect(w.metrics.retentionDeleted.get({ data: 'join_requests' })).toBe(7)
    expect(w.metrics.retentionDeleted.get({ data: 'role_requests' })).toBe(5)
    expect(w.metrics.retentionDeleted.get({ data: 'webhook_payloads' })).toBe(4)
    expect(w.metrics.retentionDeleted.get({ data: 'git_link_attempts' })).toBe(2)
    expect(w.metrics.retentionDeleted.get({ data: 'waitlist' })).toBe(0)
    expect(w.metrics.retentionDeleted.get({ data: 'decision_undos' })).toBe(9)
    expect(w.cutoffs['privacy.retention_decision_undos']).toEqual([daysAgo(1)])
    expect(w.metrics.retentionDeleted.get({ data: 'cowork_threads' })).toBe(8)
    expect(w.cutoffs['privacy.retention_cowork_threads']).toEqual([daysAgo(180)])
    expect(w.metrics.retentionDeleted.get({ data: 'comment_commands' })).toBe(11)
    expect(w.cutoffs['privacy.retention_comment_commands']).toEqual([daysAgo(180)])
    // 7 days for invitations, sign-in state and payloads; 12 months for the waitlist.
    expect(w.cutoffs['privacy.retention_invitations']).toEqual([daysAgo(SHORT_RETENTION_DAYS), daysAgo(SHORT_RETENTION_DAYS), daysAgo(SHORT_RETENTION_DAYS)])
    expect(w.cutoffs['privacy.retention_setup_handovers']).toEqual([daysAgo(SHORT_RETENTION_DAYS), daysAgo(SHORT_RETENTION_DAYS)])
    expect(w.cutoffs['privacy.retention_join_requests']).toEqual([daysAgo(SHORT_RETENTION_DAYS), daysAgo(SHORT_RETENTION_DAYS)])
    expect(w.cutoffs['privacy.retention_role_requests']).toEqual([daysAgo(SHORT_RETENTION_DAYS), daysAgo(SHORT_RETENTION_DAYS)])
    expect(w.cutoffs['privacy.retention_waitlist']).toEqual([daysAgo(WAITLIST_RETENTION_DAYS)])
    expect(w.cutoffs['privacy.retention_idle_workspaces']).toEqual([daysAgo(60)])
    expect(lines.filter((l) => l.event === 'privacy_retention')).toEqual([expect.objectContaining({ invitations_deleted: 3, webhook_payloads_emptied: 4, workspaces_warned: 0 })])
  })

  test("warns the owner of a workspace unused for 60 days, in-app and by email, with the date it goes and the warning's dedupe key", async () => {
    const opened = daysAgo(61)
    const w = world([{ id: WS, last_opened: opened }])
    const summary = await runRetention(w.deps, NOW, createLogger({ env: 'test', version: 'test', level: 'error', format: 'json', write: () => {} }))
    expect(summary.workspacesWarned).toBe(1)
    expect(w.notified).toEqual([
      expect.objectContaining({
        type: 'workspace.retention_warning',
        recipients: [OWNER],
        payload: { workspaceId: WS, workspaceName: 'Atlas', deleteAfter: new Date(opened.getTime() + 90 * DAY_MS).toISOString(), days: 60 },
        dedupeKey: `workspace.retention_warning:${WS}:60:${opened.getTime()}`,
      }),
    ])
    expect(w.kicked).toEqual([])
  })
})

describe('the privacy clock', () => {
  test('is the real clock without an offset, and moves ahead by whole days with one (development and test only)', () => {
    const now = () => NOW.getTime()
    expect(privacyClock({ env: 'production', privacyClockOffsetDays: 0 }, now)()).toBe(NOW.getTime())
    expect(privacyClock({ env: 'development', privacyClockOffsetDays: 8 }, now)()).toBe(NOW.getTime() + 8 * DAY_MS)
    expect(privacyClock({ env: 'test', privacyClockOffsetDays: 91 }, now)()).toBe(NOW.getTime() + 91 * DAY_MS)
  })

  test('refuses an offset in staging and production', () => {
    for (const env of ['staging', 'production'] as const) expect(() => privacyClock({ env, privacyClockOffsetDays: 1 }, () => 0)).toThrow(`PLATFORM_PRIVACY_CLOCK_OFFSET_DAYS is refused in ${env}`)
  })

  test('the job kind is privacy.retention', () => {
    expect(RETENTION_JOB).toBe('privacy.retention')
  })
})
