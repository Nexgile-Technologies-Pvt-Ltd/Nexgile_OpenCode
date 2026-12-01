/**
 * The abuse detector's job (OPS-13 step 6): `abuse.detect`, a PLT-02 schedule every 5 minutes on the worker role,
 * registered by main.ts when `PLATFORM_ABUSE_SOURCE` names a source (config.ts). One attempt per run: the next run
 * comes 5 minutes later anyway, and a cycle that could not read its source is not a failed job (it is counted and
 * logged by the detector, and OPS-04's `AbuseSourceFailing` opens a ticket). Each cycle logs `abuse_detect_pass`
 * with the workspaces it looked at, the signals it wrote, the inputs that failed and its duration.
 */
import type { AuditSink } from '../../audit/sink.ts'
import type { JobRegistry } from '../../jobs/registry.ts'
import type { Blocklist } from './blocklist.ts'
import { ABUSE_DETECT_JOB, ABUSE_DETECT_SECONDS, runAbuseDetection } from './detector.ts'
import type { AbuseMetrics } from './metrics.ts'
import type { AbuseSource } from './source.ts'

export interface AbuseJobDeps {
  source: AbuseSource
  blocklist: Blocklist
  audit: AuditSink
  metrics: AbuseMetrics
}

export function registerAbuseJobs(registry: JobRegistry, deps: AbuseJobDeps, now: () => number = Date.now): void {
  deps.metrics.enabled.set(1)
  // Before the first cycle the timestamps say when the detector started: a restart opens no ticket, and a detector
  // that never finishes a cycle opens AbuseDetectorStale 15 minutes later
  const started = now() / 1000
  if (deps.metrics.lastRun.get() === 0) deps.metrics.lastRun.set(started)
  if (deps.metrics.lastSuccess.get() === 0) deps.metrics.lastSuccess.set(started)
  if (registry.has(ABUSE_DETECT_JOB)) return
  registry.register(ABUSE_DETECT_JOB, {
    samplePayload: {},
    schedule: { everySeconds: ABUSE_DETECT_SECONDS },
    maxAttempts: 1,
    async handler(_payload, ctx) {
      const r = await runAbuseDetection({ db: ctx.db, source: deps.source, blocklist: deps.blocklist, audit: deps.audit, metrics: deps.metrics, logger: ctx.log, now: () => ctx.now().getTime(), queue: ctx.queue })
      ctx.log.info('Abuse detector cycle done', { event: 'abuse_detect_pass', source: deps.source.kind, workspaces: r.workspaces, signals: r.written, failed_inputs: r.failed, duration_ms: Math.round(r.ms) })
    },
  })
}
