#!/usr/bin/env bun
/**
 * The deploy of a release manifest to staging or production, a production promotion and a rollback (OPS-03 steps 4,
 * 6 and 7), as an ordered list of steps with the exact commands each runs. cloud-deploy.yml and cloud-rollback.yml
 * run `apply`; `plan` prints the same steps and runs nothing, which is how a deploy is checked without the cloud.
 *
 *   bun scripts/deploy/deploy.ts plan|apply deploy --env staging|production --manifest <file> --runner-stable <ref@sha256:…>
 *   bun scripts/deploy/deploy.ts plan|apply promote --manifest <file> --runner-stable <ref@sha256:…>
 *   bun scripts/deploy/deploy.ts plan|apply rollback --env staging|production --manifest <earlier manifest file>
 *   bun scripts/deploy/deploy.ts plan|apply runner-promote --env staging|production --manifest <file>
 *
 * Settings of each environment are infra/deploy/environments/<env>.json (names only, no secrets); the values only the
 * cloud account knows come from the GitHub environment's variables, named in that file as `{VARIABLE}`.
 *
 * deploy (step 4, after the images are pushed and the web builds staged):
 *   1. verify each image's cosign signature (keyless, this repository's cloud-deploy.yml on main);
 *   2. migrations: a one-off Kubernetes Job of the new platform-api image from its WORKDIR apps/platform-api
 *      (`bun ../../packages/db/src/migrate.ts up`, `DATABASE_URL` from the migrator secret; migrate.ts takes the
 *      advisory lock and sets lock_timeout 5 s and statement_timeout 15 min);
 *   3. platform-api: rolling update to the new digest (new pods ready before old ones stop) and its rollout status;
 *   4. web and frames: the release's staged builds go live (web-publish.ts), then the CDN's headers are checked;
 *   5. runner image: PLT-07's `runner_image` setting starts the canary (10% of wakes on the new image), set from a pod
 *      of the new platform-api (it has the service's settings);
 *   6. smoke tests: /healthz and /readyz, the web app's index, `storage.ts check --replication`; the synthetic workspace and the
 *      fake-model task print what they wait for (OPS-04, OPS-08) until those exist;
 *   7. the GitHub deployment (github-deployments.ts).
 * promote (step 6) is promotion-check.ts, the pre-promotion checks other issues register in
 * infra/deploy/promotion-checks/ (each `bun <file> --manifest <file>`, exit 0 to allow), the staging images'
 * signatures, an `oras copy --recursive` of each image by digest from the staging registry to the production registry
 * (its signature and SBOM attestation come along as referrers), then deploy's steps against production with the
 * copied references, the copies' signatures first.
 * rollback (step 7) puts the earlier manifest's platform-api image and web entries back and pins the runners to its
 * runner image with no canary. It never runs migrations: the expand-and-contract rules keep earlier code working on
 * the newer schema.
 * runner-promote (step 4.6's scheduled job) moves every wake to the canary image after 24 hours without a runner alert:
 * OPS-04's `infra/observability/apply.ts runner-alerts` asks the metrics backend, and a fired alert (or a backend it
 * cannot ask) stops it there, changing nothing.
 *
 *   bun scripts/deploy/deploy.ts route --files <changed paths, one a line> [--github-output <file>]
 *       What a push to main deploys: a push that adds only `deploy/promotions/production/<sha>.json` promotes that
 *       release; any other push deploys itself to staging. Writes `kind=staging|promote` and `sha=` to the file.
 */
import { spawnSync } from 'node:child_process'
import { appendFileSync, existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'
import { DIGEST_REF, digestOf, readManifest, type ReleaseManifest } from './manifest.ts'
import type { Environment } from './web-env.ts'

export const ROOT = resolve(import.meta.dir, '..', '..')
export const ENVIRONMENTS_DIR = join(ROOT, 'infra', 'deploy', 'environments')
/** Step 4.6 (Proposed): the share of wakes the new runner image gets for its first 24 hours. */
export const RUNNER_CANARY_PERCENT = 10
export const RUNNER_CANARY_HOURS = 24

export interface EnvironmentSettings {
  cluster: string
  region: string
  namespace: string
  deployment: string
  container: string
  /** At least this many platform-api pods serve at all times (2 in production). */
  minAvailable: number
  registry: string
  webBucket: string
  framesBucket: string
  appUrl: string
  framesUrl: string
  migratorSecret: { name: string; key: string }
  serviceAccount: string
}

/** Reads infra/deploy/environments/<env>.json and fills its `{VARIABLE}`s from `vars` (the GitHub environment's). */
export function readEnvironment(env: Environment, vars: Record<string, string | undefined>, dir = ENVIRONMENTS_DIR): EnvironmentSettings {
  const file = join(dir, `${env}.json`)
  if (!existsSync(file)) throw new Error(`${file} not found`)
  const raw = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>
  const missing = new Set<string>()
  const fill = (value: unknown): unknown => {
    if (typeof value === 'string') {
      return value.replace(/\{([A-Z][A-Z0-9_]*)\}/g, (_, name: string) => {
        const v = vars[name]?.trim()
        if (!v) {
          missing.add(name)
          return `{${name}}`
        }
        return v
      })
    }
    if (value && typeof value === 'object' && !Array.isArray(value)) return Object.fromEntries(Object.entries(value).filter(([k]) => k !== '$comment').map(([k, v]) => [k, fill(v)]))
    return value
  }
  const settings = fill(raw) as EnvironmentSettings
  if (missing.size) throw new Error(`${file} needs ${[...missing].sort().join(', ')} (variables of the ${env} GitHub environment, OPS-02's outputs)`)
  if (env === 'production' && settings.minAvailable < 2) throw new Error(`${file}: production keeps at least 2 platform-api instances (minAvailable ${settings.minAvailable})`)
  for (const url of [settings.appUrl, settings.framesUrl]) if (!/^https:\/\/[a-z0-9.-]+$/.test(url)) throw new Error(`${file}: ${url} must be https://<host>`)
  return settings
}

export interface Command {
  argv: string[]
  /** Written to the command's standard input (a Kubernetes object). */
  stdin?: string
  /** Extra environment for the command. */
  env?: Record<string, string>
}

export interface Step {
  name: string
  commands: Command[]
  /** Set when the step cannot run yet: it prints this and is skipped, never counted as passed. */
  waitsFor?: string
  /** A step that waits and guards what follows: the apply stops there instead of skipping it. */
  gate?: boolean
}

export interface PlanInput {
  env: Environment
  manifest: ReleaseManifest
  settings: EnvironmentSettings
  repo: string
  /** The runner image every wake gets now (the stable one), which stays for 90% of wakes during the canary. */
  runnerStable?: string
  /** The images to deploy, when they differ from the manifest's (production's copies). */
  images?: ReleaseManifest['images']
  /** The run's own id, for the Job names and the setting's audit row. */
  runId: string
  manifestFile: string
  waits?: Partial<Record<'synthetic' | 'fakeModel' | 'phase4' | 'runnerAlerts', string>>
  /** Staging: run SPC-18's journey (staging-journey.ts) instead of recording it as waiting (NEXGILE_STAGING_PHASE4=on). */
  phase4?: boolean
  /** Promotion only: the pre-promotion checks to run (default: the files of infra/deploy/promotion-checks/). */
  promotionChecks?: string[]
}

/** Run in a platform-api pod: /healthz and /readyz on its own port answer 200. */
export const HEALTH_SCRIPT = "const p = process.env.PLATFORM_PORT || '8080'; for (const path of ['/healthz', '/readyz']) { const r = await fetch('http://127.0.0.1:' + p + path); if (!r.ok) { console.error(path + ' answered ' + r.status); process.exit(1) } console.log(path + ' ' + r.status) }"

const SIGNER = (repo: string) => `^https://github\\.com/${repo.replace(/[.]/g, '\\.')}/\\.github/workflows/cloud-deploy\\.yml@refs/heads/main$`

function verifySignatures(repo: string, images: string[]): Step {
  return {
    name: 'Verify the image signatures',
    commands: images.map(ref => ({
      argv: ['cosign', 'verify', ref, '--certificate-identity-regexp', SIGNER(repo), '--certificate-oidc-issuer', 'https://token.actions.githubusercontent.com'],
    })),
  }
}

/** The one-off Kubernetes Job of the platform-api image (migrations, a setting, the storage check). */
export function oneOffJob(settings: EnvironmentSettings, name: string, image: string, command: string[], env: Array<Record<string, unknown>> = []): string {
  return JSON.stringify({
    apiVersion: 'batch/v1',
    kind: 'Job',
    metadata: { name, namespace: settings.namespace, labels: { 'app.kubernetes.io/name': settings.deployment, 'nexgile.com/one-off': 'true' } },
    spec: {
      backoffLimit: 0,
      activeDeadlineSeconds: 1800,
      ttlSecondsAfterFinished: 86400,
      template: {
        metadata: { labels: { 'app.kubernetes.io/name': settings.deployment, 'nexgile.com/one-off': 'true' } },
        spec: {
          restartPolicy: 'Never',
          serviceAccountName: settings.serviceAccount,
          securityContext: { runAsNonRoot: true, runAsUser: 1000, runAsGroup: 1000 },
          containers: [{
            name: 'task',
            image,
            // The image's WORKDIR: the bunfig.toml preload and every one-off job start from here (PLT-01)
            workingDir: '/app/apps/platform-api',
            command,
            env,
            securityContext: { allowPrivilegeEscalation: false, readOnlyRootFilesystem: true, capabilities: { drop: ['ALL'] } },
          }],
        },
      },
    },
  })
}

function jobSteps(settings: EnvironmentSettings, name: string, job: string, minutes: number): Command[] {
  const ns = ['--namespace', settings.namespace]
  return [
    { argv: ['kubectl', 'apply', ...ns, '-f', '-'], stdin: job },
    { argv: ['bun', 'scripts/deploy/deploy.ts', 'wait-job', ...ns, '--job', name, '--minutes', String(minutes)] },
  ]
}

const jobName = (what: string, runId: string) => `${what}-${runId}`.toLowerCase().replace(/[^a-z0-9-]/g, '-').slice(0, 63)

function migrateStep(input: PlanInput, apiImage: string): Step {
  const name = jobName('migrate', input.runId)
  const job = oneOffJob(input.settings, name, apiImage, ['bun', '../../packages/db/src/migrate.ts', 'up'], [
    { name: 'DATABASE_URL', valueFrom: { secretKeyRef: { name: input.settings.migratorSecret.name, key: input.settings.migratorSecret.key } } },
  ])
  return { name: `Migrations (${input.manifest.migrations.length} files in the release, as a one-off task of the new image)`, commands: jobSteps(input.settings, name, job, 20) }
}

function rolloutStep(settings: EnvironmentSettings, image: string): Step {
  const ns = ['--namespace', settings.namespace]
  const patch = JSON.stringify({ spec: { strategy: { type: 'RollingUpdate', rollingUpdate: { maxUnavailable: 0, maxSurge: 1 } }, minReadySeconds: 10 } })
  return {
    name: `platform-api: rolling update to ${digestOf(image).slice(0, 19)}…, new pods ready before old ones stop`,
    commands: [
      { argv: ['kubectl', 'patch', ...ns, `deployment/${settings.deployment}`, '--type=merge', '-p', patch] },
      { argv: ['kubectl', 'set', 'image', ...ns, `deployment/${settings.deployment}`, `${settings.container}=${image}`] },
      { argv: ['kubectl', 'rollout', 'status', ...ns, `deployment/${settings.deployment}`, '--timeout=10m'] },
      // At least minAvailable pods serve now
      { argv: ['bun', 'scripts/deploy/deploy.ts', 'check-available', '--namespace', settings.namespace, '--deployment', settings.deployment, '--min', String(settings.minAvailable)] },
    ],
  }
}

function webSteps(input: PlanInput): Step[] {
  const s = input.settings
  const live = (site: 'web' | 'frames', bucket: string): Command => ({ argv: ['bun', 'scripts/deploy/web-publish.ts', 'live', '--manifest', input.manifestFile, '--env', input.env, '--site', site, '--bucket', bucket] })
  return [
    {
      name: 'Web app and frames: the staged release goes live (assets first, the entry document last)',
      commands: [live('web', s.webBucket), ...(input.manifest.frames ? [live('frames', s.framesBucket)] : [])],
    },
    {
      name: "The CDN serves each build's _headers.json",
      commands: [
        { argv: ['bun', 'scripts/deploy/web-publish.ts', 'check-headers', '--url', s.appUrl, '--dist', `dist/web-${input.env}`] },
        ...(input.manifest.frames ? [{ argv: ['bun', 'scripts/deploy/web-publish.ts', 'check-headers', '--url', s.framesUrl, '--dist', `dist/frames-${input.env}`, '--entry', 'frame.html'] }] : []),
      ],
    },
  ]
}

/**
 * A task of the platform-api image with the service's own settings: run in one of the deployment's pods, which run
 * the new image once the rollout is done, from the image's WORKDIR apps/platform-api.
 */
function inServicePod(settings: EnvironmentSettings, command: string[]): Command {
  return { argv: ['kubectl', 'exec', '--namespace', settings.namespace, `deployment/${settings.deployment}`, '--container', settings.container, '--', ...command] }
}

/** PLT-07's runner_image setting (audit row `platform.setting_changed`, by this run). */
function settingStep(input: PlanInput, name: string, value: Record<string, unknown>): Step {
  return { name, commands: [inServicePod(input.settings, ['bun', 'scripts/settings.ts', 'set', 'runner_image', JSON.stringify(value), '--by', `cloud-deploy run ${input.runId}`])] }
}

function smokeSteps(input: PlanInput, staging: boolean): Step[] {
  const s = input.settings
  const steps: Step[] = [
    {
      name: "Smoke: health and readiness in the service's pods, the web app's index and the API through the CDN",
      commands: [
        // /healthz and /readyz are not routed through the CDN (only /api/*, /mcp and /.well-known/*): asked in a pod
        inServicePod(s, ['bun', '-e', HEALTH_SCRIPT]),
        { argv: ['bun', 'scripts/deploy/deploy.ts', 'check-index', '--url', s.appUrl, '--sha256', input.manifest.web[input.env].indexSha256] },
        { argv: ['bun', 'scripts/deploy/deploy.ts', 'check-api', '--url', `${s.appUrl}/api/v1/orgs`] },
      ],
    },
    {
      name: "Smoke: storage.ts check (PLT-17: encryption, versioning, lifecycle, CORS; OPS-06: objects' copy in the backup region)",
      commands: [inServicePod(s, ['bun', 'scripts/storage.ts', 'check', '--replication'])],
    },
    { name: 'Smoke: the synthetic workspace wakes and answers ping', commands: [], waitsFor: input.waits?.synthetic ?? 'OPS-04 (the nexgile-synthetic organisation) and the staging test accounts (#580 A)' },
  ]
  if (staging) steps.push({ name: 'Smoke: one task end to end with the fake model', commands: [], waitsFor: input.waits?.fakeModel ?? "OPS-08's staging fake model" })
  // Step 4.7: with NEXGILE_STAGING_PHASE4=on, staging-journey.ts signs the four people in and runs the journey before the
  // deployment is recorded, so a failed journey is a failed deploy; until then the record lists it as waiting, which
  // keeps promotion blocked
  if (staging) {
    const name = "SPC-18's multi-person journey (@phase4) against staging"
    steps.push(input.phase4
      ? { name, commands: [{ argv: ['bun', 'scripts/deploy/staging-journey.ts', '--base-url', s.appUrl] }] }
      : { name, commands: [], waitsFor: input.waits?.phase4 ?? "the staging test accounts (#580 A), OPS-08's staging fake model and the test GitHub organisation with the staging GitHub App (#580); then the repository variable NEXGILE_STAGING_PHASE4=on" })
  }
  return steps
}

/**
 * The GitHub deployment, with the steps the deploy skipped because they wait for other work: the promotion check
 * refuses a release whose staging deployment still had any, so promotion stays blocked until they run.
 */
function recordStep(input: PlanInput, state: 'success', before: Step[]): Step {
  const waiting = before.filter(step => step.waitsFor).map(step => `${step.name} (waits for ${step.waitsFor})`)
  return {
    name: 'Record the GitHub deployment',
    commands: [{ argv: ['bun', 'scripts/deploy/github-deployments.ts', 'record', '--manifest', input.manifestFile, '--environment', input.env, '--state', state, '--storage-check', 'passed', '--environment-url', input.settings.appUrl, '--waiting', JSON.stringify(waiting)] }],
  }
}

/** Step 4: deploy a manifest whose images are in this environment's registry. */
export function deployPlan(input: PlanInput): Step[] {
  const images = input.images ?? input.manifest.images
  for (const [name, ref] of Object.entries(images)) if (!DIGEST_REF.test(ref)) throw new Error(`${name} must be deployed by digest (got ${ref})`)
  if (!input.runnerStable || !DIGEST_REF.test(input.runnerStable)) throw new Error('--runner-stable must be the runner image every wake gets now, by digest (settings.ts get runner_image)')
  const api = images['platform-api']
  const runner = images['cloud-runner']
  const canary = digestOf(runner) !== digestOf(input.runnerStable)
  const steps: Step[] = [
    verifySignatures(input.repo, Object.values(images)),
    migrateStep(input, api),
    rolloutStep(input.settings, api),
    ...webSteps(input),
    canary
      ? settingStep(input, `Runner image: ${RUNNER_CANARY_PERCENT}% of wakes on the new image for ${RUNNER_CANARY_HOURS} h`, { image: input.runnerStable, canaryImage: runner, canaryPercent: RUNNER_CANARY_PERCENT })
      : { name: 'Runner image: unchanged, every wake already gets it', commands: [] },
    ...smokeSteps(input, input.env === 'staging'),
  ]
  return [...steps, recordStep(input, 'success', steps)]
}

/** The production reference of a staging image: the same repository name and digest in production's registry. */
export function productionRef(stagingRef: string, productionRegistry: string): string {
  const at = stagingRef.lastIndexOf('@')
  const repository = stagingRef.slice(0, at).split('/').pop()!
  return `${productionRegistry.replace(/\/+$/, '')}/${repository}@${digestOf(stagingRef)}`
}

/** Where other issues register their pre-promotion checks (step 6; OPS-12 adds its isolation run's). */
export const PROMOTION_CHECKS_DIR = join(ROOT, 'infra', 'deploy', 'promotion-checks')

/** The pre-promotion checks: each `*.ts` file of the folder (tests aside), sorted, as a path from the repository root. */
export function promotionChecks(dir = PROMOTION_CHECKS_DIR, root = ROOT): string[] {
  if (!existsSync(dir)) return []
  return readdirSync(dir)
    .filter(file => file.endsWith('.ts') && !file.endsWith('.test.ts'))
    .sort()
    .map(file => relative(root, join(dir, file)).split(sep).join('/'))
}

/** Step 6: promotion of a manifest staging ran. */
export function promotePlan(input: Omit<PlanInput, 'env' | 'images'> & { commit: string }): Step[] {
  const images = Object.fromEntries(Object.entries(input.manifest.images).map(([name, ref]) => [name, productionRef(ref, input.settings.registry)])) as ReleaseManifest['images']
  const checks = input.promotionChecks ?? promotionChecks()
  return [
    { name: 'The promotion pull request was approved and staging ran this release', commands: [{ argv: ['bun', 'scripts/deploy/promotion-check.ts', '--commit', input.commit, '--manifest', input.manifestFile] }] },
    checks.length
      ? { name: `Pre-promotion checks (${checks.length})`, commands: checks.map(file => ({ argv: ['bun', file, '--manifest', input.manifestFile] })) }
      : { name: 'Pre-promotion checks: none registered in infra/deploy/promotion-checks/', commands: [] },
    // The staging images verify before anything is copied; deploy's first step verifies the copies again
    { ...verifySignatures(input.repo, Object.values(input.manifest.images)), name: 'Verify the signatures of the staging images' },
    {
      // `oras copy -r` brings the image's referrers (cosign v3's signature and SBOM attestation bundles) along with
      // the digest; cosign v3's own `copy` is deprecated and its copies verified with neither (OPS-03 evidence)
      name: "Copy each image by digest to production's registry, with its signature and SBOM attestation",
      commands: Object.entries(input.manifest.images).map(([name, ref]) => ({ argv: ['oras', 'copy', '--recursive', ref, images[name as keyof typeof images].split('@')[0]!] })),
    },
    ...deployPlan({ ...input, env: 'production', images }),
  ]
}

/** Step 7: back to an earlier manifest, without migrations. */
export function rollbackPlan(input: Omit<PlanInput, 'runnerStable'>): Step[] {
  const images = input.images ?? input.manifest.images
  const api = images['platform-api']
  const steps: Step[] = [
    verifySignatures(input.repo, Object.values(images)),
    rolloutStep(input.settings, api),
    ...webSteps(input),
    settingStep(input, 'Runner image: every wake on the earlier image, no canary', { image: images['cloud-runner'], canaryPercent: 0 }),
    ...smokeSteps(input, false),
  ]
  return [...steps, recordStep(input, 'success', steps)]
}

/** Step 4.6's scheduled job: after 24 hours without a runner alert, every wake gets the canary image. */
export function runnerPromotePlan(input: Omit<PlanInput, 'runnerStable'>): Step[] {
  const images = input.images ?? input.manifest.images
  return [
    {
      name: `No runner alert for ${digestOf(images['cloud-runner']).slice(0, 19)}… in ${RUNNER_CANARY_HOURS} h`,
      commands: [{ argv: ['bun', 'infra/observability/apply.ts', 'runner-alerts', '--env', input.env, '--since', `${RUNNER_CANARY_HOURS}h`] }],
      ...(input.waits?.runnerAlerts ? { waitsFor: input.waits.runnerAlerts, gate: true } : {}),
    },
    settingStep(input, 'Runner image: every wake on the new image', { image: images['cloud-runner'], canaryPercent: 0 }),
  ]
}

export function renderPlan(title: string, steps: Step[]): string {
  const lines = [title]
  steps.forEach((step, i) => {
    lines.push(`${i + 1}. ${step.name}${step.waitsFor ? ` (waits for ${step.waitsFor})` : ''}`)
    for (const command of step.commands) {
      lines.push(`     $ ${command.argv.map(a => (/^[\w@%+=:,./-]+$/.test(a) ? a : `'${a.replace(/'/g, `'\\''`)}'`)).join(' ')}${command.stdin ? ' <<< <Kubernetes object>' : ''}`)
    }
  })
  return lines.join('\n')
}

export type Runner = (command: Command) => { status: number; output: string }

export const spawnRunner: Runner = command => {
  const result = spawnSync(command.argv[0]!, command.argv.slice(1), { cwd: ROOT, input: command.stdin, encoding: 'utf8', env: { ...process.env, ...command.env }, stdio: ['pipe', 'inherit', 'inherit'] })
  return { status: result.status ?? 1, output: '' }
}

/** Runs the steps in order; the first failing command stops the deploy. Steps that wait are printed and skipped. */
export function applyPlan(steps: Step[], run: Runner, log: (line: string) => void): { ok: boolean; failedStep?: string; skipped: string[] } {
  const skipped: string[] = []
  for (const [i, step] of steps.entries()) {
    if (step.waitsFor && step.gate) {
      log(`${i + 1}. ${step.name}: waits for ${step.waitsFor}; the steps after it need it, so nothing more runs`)
      return { ok: false, failedStep: step.name, skipped }
    }
    if (step.waitsFor) {
      log(`${i + 1}. ${step.name}: waits for ${step.waitsFor}, skipped`)
      skipped.push(step.name)
      continue
    }
    log(`${i + 1}. ${step.name}`)
    for (const command of step.commands) {
      const { status } = run(command)
      if (status !== 0) {
        log(`   failed: ${command.argv.slice(0, 3).join(' ')} … exited ${status}`)
        return { ok: false, failedStep: step.name, skipped }
      }
    }
  }
  return { ok: true, skipped }
}

/** The file a promotion pull request adds, named by the release it promotes. */
export const PROMOTION_FILE = /^deploy\/promotions\/production\/([0-9a-f]{40})\.json$/

/**
 * What a push to `main` deploys, from the files it changed: a push that adds only a promotion file promotes that
 * release (promotion-check.ts then checks its pull request), every other push deploys itself to staging.
 */
export function route(files: string[]): { kind: 'staging' | 'promote'; sha?: string; note?: string } {
  const promotions = files.filter(file => PROMOTION_FILE.test(file))
  if (promotions.length === 1 && files.length === 1) return { kind: 'promote', sha: PROMOTION_FILE.exec(promotions[0]!)![1] }
  if (promotions.length) return { kind: 'staging', note: `${promotions.join(', ')} came with other changes: no promotion (a promotion pull request adds its file and nothing else)` }
  return { kind: 'staging' }
}

/** check-api: the CDN routes /api/* to platform-api, which refuses a request without a session with its own JSON 401. */
export async function checkApi(url: string, fetchImpl: typeof fetch = fetch): Promise<string | null> {
  const response = await fetchImpl(url, { cache: 'no-store', redirect: 'manual' })
  const type = response.headers.get('content-type') ?? ''
  const body = await response.text()
  if (response.status !== 401 || !type.includes('application/json')) return `${url} answered ${response.status} ${type || 'without a type'}, not platform-api's JSON 401`
  try {
    const parsed = JSON.parse(body) as { error?: unknown }
    return parsed.error ? null : `${url}: the 401 has no error object`
  } catch {
    return `${url}: the 401 is not JSON`
  }
}

/** check-index: the CDN serves the manifest's index.html. */
export async function checkIndex(url: string, sha256: string, fetchImpl: typeof fetch = fetch): Promise<string | null> {
  const response = await fetchImpl(url, { cache: 'no-store' })
  if (response.status !== 200) return `${url} answered ${response.status}`
  const body = new Uint8Array(await response.arrayBuffer())
  const got = new Bun.CryptoHasher('sha256').update(body).digest('hex')
  return got === sha256 ? null : `${url} serves an index.html with SHA-256 ${got}, the manifest names ${sha256}`
}

/** What a Job's status says: `kubectl wait --for=condition=complete` waits for the whole time when a Job has failed. */
export function jobEnd(json: string): 'complete' | 'failed' | null {
  const { status } = JSON.parse(json) as { status?: { conditions?: Array<{ type?: string; status?: string }> } }
  const is = (type: string) => status?.conditions?.some(c => c.type === type && c.status === 'True') ?? false
  return is('Complete') ? 'complete' : is('Failed') ? 'failed' : null
}

/** wait-job: waits for the end of a one-off Job and prints what it logged, also when it failed or did not end in time; null when it completed. */
export async function waitForJob(
  { namespace, job, minutes }: { namespace: string; job: string; minutes: number },
  { kubectl, out, sleep = ms => Bun.sleep(ms), everyMs = 5_000 }: { kubectl: (args: string[]) => { status: number | null; stdout: string; stderr: string }; out: (line: string) => void; sleep?: (ms: number) => Promise<void>; everyMs?: number },
): Promise<string | null> {
  const ns = ['--namespace', namespace]
  let end: ReturnType<typeof jobEnd> = null
  let unread = ''
  for (let waited = 0; ; waited += everyMs) {
    const got = kubectl(['get', ...ns, `job/${job}`, '-o', 'json'])
    unread = got.status === 0 ? '' : got.stderr.trim()
    end = got.status === 0 ? jobEnd(got.stdout) : null
    if (end || waited >= minutes * 60_000) break
    await sleep(everyMs)
  }
  const logs = kubectl(['logs', ...ns, `job/${job}`])
  const text = (logs.status === 0 ? logs.stdout : logs.stderr).trim()
  if (text) out(text)
  if (end === 'complete') return null
  return end === 'failed' ? `job/${job} failed; its log is above` : `job/${job} did not end within ${minutes} minutes${unread ? `: ${unread}` : ''}`
}

export async function main(argv: string[], options: { env?: Record<string, string | undefined>; run?: Runner; out?: (line: string) => void; environmentsDir?: string } = {}): Promise<number> {
  const env = options.env ?? process.env
  const out = options.out ?? console.log
  // `plan|apply <what> --flags…`; the one-word commands (route, check-index, check-api, check-available, wait-job) take flags only
  const [mode, ...after] = argv
  const what = after[0] !== undefined && !after[0].startsWith('--') ? after[0] : undefined
  const rest = what === undefined ? after : after.slice(1)
  const flags: Record<string, string> = {}
  for (let i = 0; i < rest.length; i += 2) {
    const flag = rest[i]!
    const value = rest[i + 1]
    if (!flag.startsWith('--') || value === undefined) {
      console.error(`error: ${flag} needs a value`)
      return 2
    }
    flags[flag.slice(2)] = value
  }
  try {
    if (mode === 'check-index') {
      const problem = await checkIndex(flags.url ?? what ?? '', flags.sha256 ?? '')
      if (problem) throw new Error(problem)
      out(`${flags.url} serves the release's index.html`)
      return 0
    }
    if (mode === 'check-api') {
      const problem = await checkApi(flags.url ?? '')
      if (problem) throw new Error(problem)
      out(`${flags.url}: platform-api answers through the CDN`)
      return 0
    }
    if (mode === 'check-available') {
      const ns = flags.namespace
      const deployment = flags.deployment
      const min = Number(flags.min)
      if (!ns || !deployment || !Number.isInteger(min)) throw new Error('usage: deploy.ts check-available --namespace <ns> --deployment <name> --min <n>')
      const result = spawnSync('kubectl', ['get', '--namespace', ns, `deployment/${deployment}`, '-o', 'jsonpath={.status.availableReplicas}'], { encoding: 'utf8' })
      const available = Number(result.stdout.trim() || '0')
      if (result.status !== 0 || available < min) throw new Error(`deployment/${deployment} has ${available} available pods, fewer than ${min}`)
      out(`deployment/${deployment}: ${available} pods available (at least ${min})`)
      return 0
    }
    if (mode === 'wait-job') {
      const minutes = Number(flags.minutes)
      if (!flags.namespace || !flags.job || !(minutes > 0)) throw new Error('usage: deploy.ts wait-job --namespace <ns> --job <name> --minutes <n>')
      const problem = await waitForJob({ namespace: flags.namespace, job: flags.job, minutes }, { kubectl: args => spawnSync('kubectl', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }), out })
      if (problem) throw new Error(problem)
      return 0
    }
    if (mode === 'route') {
      // --files: the paths the push changed, one a line (the compare API's list)
      if (!flags.files) throw new Error('usage: deploy.ts route --files <file> [--github-output <file>]')
      const decided = route(readFileSync(flags.files, 'utf8').split('\n').map(line => line.trim()).filter(Boolean))
      if (decided.note) out(`note: ${decided.note}`)
      out(decided.kind === 'promote' ? `Promote ${decided.sha} to production` : 'Deploy this commit to staging')
      if (flags['github-output']) appendFileSync(flags['github-output'], `kind=${decided.kind}\nsha=${decided.sha ?? ''}\n`)
      return 0
    }
    if ((mode !== 'plan' && mode !== 'apply') || !what) throw new Error('usage: deploy.ts plan|apply deploy|promote|rollback|runner-promote …')
    const manifestFile = flags.manifest
    if (!manifestFile) throw new Error('--manifest is required')
    const manifest = readManifest(manifestFile)
    const target = (what === 'promote' ? 'production' : flags.env) as Environment
    if (target !== 'staging' && target !== 'production') throw new Error('--env must be staging or production')
    const settings = readEnvironment(target, env, options.environmentsDir)
    const repo = env.GITHUB_REPOSITORY ?? ''
    const runId = flags['run-id'] ?? env.GITHUB_RUN_ID ?? 'local'
    const base = { env: target, manifest, settings, repo, runId, manifestFile }
    // A release's images in this environment's registry: staging's, or the copies promotion made
    const imagesIn = (where: Environment) => where === 'production'
      ? Object.fromEntries(Object.entries(manifest.images).map(([n, ref]) => [n, productionRef(ref, settings.registry)])) as ReleaseManifest['images']
      : manifest.images
    let steps: Step[]
    let title: string
    switch (what) {
      case 'deploy':
        if (target === 'production') throw new Error('production is reached only through `promote`, from a promotion pull request')
        steps = deployPlan({ ...base, runnerStable: flags['runner-stable'], phase4: env.NEXGILE_STAGING_PHASE4 === 'on' })
        title = `Deploy ${manifest.sha} to ${target}`
        break
      case 'promote':
        steps = promotePlan({ ...base, runnerStable: flags['runner-stable'], commit: flags.commit ?? env.GITHUB_SHA ?? '' })
        title = `Promote ${manifest.sha} to production`
        break
      case 'rollback': {
        steps = rollbackPlan({ ...base, images: imagesIn(target) })
        title = `Roll ${target} back to ${manifest.sha}`
        break
      }
      case 'runner-promote':
        steps = runnerPromotePlan({ ...base, images: imagesIn(target) })
        title = `Every wake in ${target} on the runner image of ${manifest.sha}`
        break
      default:
        throw new Error(`unknown plan ${what}`)
    }
    if (mode === 'plan') {
      out(renderPlan(`${title} (plan: nothing runs)`, steps))
      return 0
    }
    out(title)
    const result = applyPlan(steps, options.run ?? spawnRunner, out)
    if (!result.ok) {
      out(`Stopped at "${result.failedStep}"`)
      return 1
    }
    if (result.skipped.length) out(`Done; ${result.skipped.length} step${result.skipped.length === 1 ? '' : 's'} still wait${result.skipped.length === 1 ? 's' : ''}: ${result.skipped.join('; ')}`)
    return 0
  } catch (error) {
    console.error(`error: ${(error as Error).message}`)
    return 2
  }
}

if (import.meta.main) process.exit(await main(process.argv.slice(2)))
