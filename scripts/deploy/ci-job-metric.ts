#!/usr/bin/env bun
/**
 * Reports how one of OPS-03's jobs ended to the environment's observability backend, as the counter
 * `nexgile_ci_job_runs_total{job_name, conclusion}` that OPS-04's `DeployFailed` and `DriftOrCleanupFailed` alerts read
 * (infra/observability/alerts/infrastructure.yaml). The last step of each job runs it, also when an earlier step failed:
 *
 *   bun scripts/deploy/ci-job-metric.ts --job-name deploy-staging|deploy-production|drift|staging-cleanup
 *       --conclusion success|failure|drift|cancelled --env staging|production
 *
 * Each run is its own process, so each push is a new series holding 1 (as OPS-06's restore drill does): the alerts count
 * the samples in their window instead of taking an increase.
 *
 * Settings, from the job's GitHub environment (docs/cloud/deploy.md):
 *   NEXGILE_OBS_OTLP_URL, NEXGILE_OBS_OTLP_USER   the stack's OTLP gateway and its instance id (variables)
 *   NEXGILE_OBS_CI_TOKEN                          an access policy token with metrics:write only (a secret; #580 D)
 * Without them the step prints what it waits for and exits 0: a missing setting never fails a deploy. The token is
 * never printed.
 */
import { AGGREGATION_TEMPORALITY_CUMULATIVE, encodeMetricsJson, msToNanos, signalEndpoints, type OtlpMetric } from '@nexgile/shared/telemetry/otlp'

export const JOB_NAMES = ['deploy-staging', 'deploy-production', 'drift', 'staging-cleanup'] as const
export const CONCLUSIONS = ['success', 'failure', 'drift', 'cancelled'] as const
export type JobName = (typeof JOB_NAMES)[number]
export type Conclusion = (typeof CONCLUSIONS)[number]

export const METRIC = 'nexgile_ci_job_runs_total'
export const SETTINGS = ['NEXGILE_OBS_OTLP_URL', 'NEXGILE_OBS_OTLP_USER', 'NEXGILE_OBS_CI_TOKEN'] as const
export const USAGE = 'usage: bun scripts/deploy/ci-job-metric.ts --job-name <deploy-staging|deploy-production|drift|staging-cleanup> --conclusion <success|failure|drift|cancelled> --env <staging|production>'

export interface MetricArgs {
  jobName: JobName
  conclusion: Conclusion
  env: 'staging' | 'production'
}

export function parseMetricArgs(argv: readonly string[]): MetricArgs {
  const values = new Map<string, string>()
  for (let i = 0; i < argv.length; i += 2) {
    const flag = argv[i]!
    if (!['--job-name', '--conclusion', '--env'].includes(flag)) throw new Error(`unknown option ${flag.slice(0, 40)}`)
    const value = argv[i + 1]
    if (value === undefined) throw new Error(`${flag} needs a value`)
    values.set(flag, value)
  }
  const jobName = values.get('--job-name')
  const conclusion = values.get('--conclusion')
  const env = values.get('--env')
  if (!JOB_NAMES.includes(jobName as JobName)) throw new Error(`--job-name must be one of ${JOB_NAMES.join(', ')}`)
  // GitHub's job.status is success, failure or cancelled; drift.ts writes drift
  if (!CONCLUSIONS.includes(conclusion as Conclusion)) throw new Error(`--conclusion must be one of ${CONCLUSIONS.join(', ')}`)
  if (env !== 'staging' && env !== 'production') throw new Error('--env must be staging or production')
  return { jobName: jobName as JobName, conclusion: conclusion as Conclusion, env }
}

/** The one counter point of this run: a new series holding 1, started when the push is made. */
export function jobRunMetric(args: MetricArgs, now: Date): OtlpMetric {
  const at = msToNanos(now.getTime())
  return {
    kind: 'sum',
    name: METRIC,
    description: "OPS-03's deploy, drift and staging clean-up jobs, by how they ended",
    unit: '1',
    temporality: AGGREGATION_TEMPORALITY_CUMULATIVE,
    monotonic: true,
    points: [{ attributes: { job_name: args.jobName, conclusion: args.conclusion }, value: 1, startTimeUnixNano: at, timeUnixNano: at }],
  }
}

export interface PushDeps {
  fetch: typeof fetch
  sleep(ms: number): Promise<void>
  now(): Date
  log(line: string): void
}

/** Pushes the point as OTLP/HTTP JSON with the gateway's basic auth, tried 3 times. Resolves what it did. */
export async function pushJobRun(args: MetricArgs, env: Record<string, string | undefined>, deps: PushDeps): Promise<'pushed' | 'waits'> {
  const missing = SETTINGS.filter((name) => !env[name]?.trim())
  if (missing.length) {
    deps.log(`${METRIC}{job_name="${args.jobName}",conclusion="${args.conclusion}"} not sent: waits for ${missing.join(', ')} in the ${args.env} GitHub environment (#580 D)`)
    return 'waits'
  }
  const body = encodeMetricsJson({
    resource: { attributes: { 'service.name': 'nexgile-ci', 'deployment.environment': args.env, 'deployment.environment.name': args.env, 'vcs.revision': env.GITHUB_SHA ?? '' } },
    scope: { name: 'nexgile-ci/ci-job-metric' },
    metrics: [jobRunMetric(args, deps.now())],
  })
  const auth = Buffer.from(`${env.NEXGILE_OBS_OTLP_USER!.trim()}:${env.NEXGILE_OBS_CI_TOKEN!.trim()}`).toString('base64')
  const url = signalEndpoints(env.NEXGILE_OBS_OTLP_URL!).metrics
  let last = ''
  for (const delay of [0, 1000, 4000]) {
    if (delay) await deps.sleep(delay)
    try {
      const response = await deps.fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Basic ${auth}` }, body, signal: AbortSignal.timeout(10_000) })
      if (response.ok) {
        deps.log(`${METRIC}{job_name="${args.jobName}",conclusion="${args.conclusion}"} sent to ${args.env}'s backend`)
        return 'pushed'
      }
      last = `HTTP ${response.status}`
      if (response.status < 500 && response.status !== 429) break
    } catch (err) {
      last = err instanceof Error ? err.message : String(err)
    }
  }
  throw new Error(`the OTLP gateway did not take ${METRIC}: ${last}`)
}

export async function main(argv: string[], env: Record<string, string | undefined> = process.env): Promise<number> {
  let args: MetricArgs
  try {
    args = parseMetricArgs(argv)
  } catch (err) {
    console.error(`error: ${err instanceof Error ? err.message : String(err)}\n${USAGE}`)
    return 2
  }
  try {
    await pushJobRun(args, env, { fetch, sleep: (ms) => Bun.sleep(ms), now: () => new Date(), log: (line) => console.log(line) })
    return 0
  } catch (err) {
    // The job's own result stands; only the report failed (the workflow's failure email still goes out)
    console.error(`::warning title=Job result not reported::${err instanceof Error ? err.message : String(err)}`)
    return 0
  }
}

if (import.meta.main) process.exit(await main(process.argv.slice(2)))
