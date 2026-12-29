/**
 * OPS-03 M2 and M3: .github/workflows/cloud-deploy.yml and cloud-rollback.yml do what docs/cloud/deploy.md says and
 * stay wired to the scripts they run: the route step decides what a push deploys (and nothing before #580 A), the
 * promotion's approval check runs before any AWS credential, production is reached only through promote, a
 * rollback never migrates, no third-party action gets a deploy job's token, and each job that runs deploy.ts has the
 * GitHub environment's variables that infra/deploy/environments/<env>.json names.
 */
import { describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import * as yaml from 'js-yaml'
import { readImageList } from '../../infra/image-rules.ts'
import { checkWorkflow } from '../ci/workflow-rules.ts'
import { IMAGES } from '../deploy/manifest.ts'

const ROOT = resolve(import.meta.dir, '../..')
const DEPLOY = '.github/workflows/cloud-deploy.yml'
const ROLLBACK = '.github/workflows/cloud-rollback.yml'

interface Step {
  name?: string
  run?: string
  uses?: string
  if?: string
  env?: Record<string, string>
  with?: Record<string, unknown>
  id?: string
}
interface Job {
  name?: string
  needs?: string | string[]
  if?: string
  'runs-on'?: string
  'timeout-minutes'?: number
  environment?: string | { name: string; url?: string; deployment?: boolean }
  concurrency?: { group: string; 'cancel-in-progress': boolean }
  permissions?: Record<string, string>
  services?: Record<string, { image: string }>
  strategy?: { 'fail-fast'?: boolean; matrix?: { include?: Array<Record<string, string>> } }
  env?: Record<string, string>
  steps: Step[]
}
interface Workflow {
  name: string
  on: Record<string, unknown>
  permissions: Record<string, string>
  concurrency?: { group: string; 'cancel-in-progress': boolean }
  env?: Record<string, string>
  jobs: Record<string, Job>
}

const deployText = readFileSync(join(ROOT, DEPLOY), 'utf8')
const rollbackText = readFileSync(join(ROOT, ROLLBACK), 'utf8')
const deploy = yaml.load(deployText) as Workflow
const rollback = yaml.load(rollbackText) as Workflow
const ciText = readFileSync(join(ROOT, '.github/workflows/cloud-ci.yml'), 'utf8')
const ci = yaml.load(ciText) as Workflow

const stepIndex = (job: Job, name: string) => {
  const i = job.steps.findIndex(s => s.name === name)
  if (i < 0) throw new Error(`no step "${name}"`)
  return i
}
const runs = (job: Job) => job.steps.map(s => s.run ?? '').join('\n')
const environmentOf = (job: Job) => (typeof job.environment === 'string' ? job.environment : job.environment?.name)

/** The {VARIABLES} an environment file names. */
function variablesOf(env: 'staging' | 'production'): string[] {
  const text = readFileSync(join(ROOT, 'infra/deploy/environments', `${env}.json`), 'utf8')
  return [...new Set([...text.matchAll(/\{(NEXGILE_[A-Z_]+)\}/g)].map(m => m[1]!))].sort()
}

describe('cloud-deploy.yml and cloud-rollback.yml', () => {
  test('pass the repository workflow rules, start from contents: read, and give no third-party action a token', () => {
    expect(checkWorkflow({ path: DEPLOY, text: deployText })).toEqual([])
    expect(checkWorkflow({ path: ROLLBACK, text: rollbackText })).toEqual([])
    expect(deploy.permissions).toEqual({ contents: 'read' })
    expect(rollback.permissions).toEqual({ contents: 'read' })
    // GitHub's own actions, Bun's setup and Docker's build actions only: AWS credentials come from aws-oidc.ts,
    // cosign and oras from install-tools.sh
    const owners = new Set([...`${deployText}\n${rollbackText}`.matchAll(/uses: ([\w.-]+)\//g)].map(m => m[1]))
    expect([...owners].sort()).toEqual(['actions', 'docker', 'oven-sh'])
    expect(`${deployText}\n${rollbackText}`).not.toMatch(/aws-actions|sigstore\/|oras-project/)
  })

  test('cloud-deploy runs on every push to main and by hand; only its deploy jobs ask for an OIDC token', () => {
    expect(deploy.name).toBe('Cloud deploy')
    expect(deploy.on.push).toEqual({ branches: ['main'] })
    expect(Object.keys(deploy.on).sort()).toEqual(['push', 'workflow_dispatch'])
    expect(Object.keys(deploy.jobs)).toEqual(['route', 'images', 'web', 'staging', 'promote', 'runner-promote'])
    expect(deploy.jobs.route!.permissions).toBeUndefined()
    expect(deploy.jobs.web!.permissions).toBeUndefined()
    for (const name of ['images', 'staging', 'promote', 'runner-promote']) expect(deploy.jobs[name]!.permissions?.['id-token']).toBe('write')
    expect(deploy.jobs.staging!.permissions).toEqual({ contents: 'read', 'id-token': 'write', deployments: 'write' })
    expect(deploy.jobs.promote!.permissions).toEqual({ contents: 'read', 'id-token': 'write', deployments: 'write', 'pull-requests': 'read', actions: 'read' })
    // The scanner pins and the PostgreSQL image are cloud-ci.yml's
    expect(deploy.env).toEqual({ SYFT_IMAGE: ci.env!.SYFT_IMAGE, TRIVY_IMAGE: ci.env!.TRIVY_IMAGE })
    expect(deploy.jobs.staging!.services!.postgres!.image).toBe(ci.jobs.migrations!.services!.postgres!.image)
  })

  test('each job after route runs only for its kind', () => {
    const kinds: Record<string, string> = { images: 'staging', web: 'staging', staging: 'staging', promote: 'promote', 'runner-promote': 'runner-promote' }
    for (const [name, kind] of Object.entries(kinds)) {
      const job = deploy.jobs[name]!
      expect([job.needs].flat()).toContain('route')
      expect(job.if).toBe(`\${{ needs.route.outputs.kind == '${kind}' }}`)
    }
    expect(deploy.jobs.staging!.needs).toEqual(['route', 'images', 'web'])
  })

  test('route: nothing deploys until NEXGILE_CLOUD_DEPLOY is on; a hand run promotes a runner image by full SHA; a push goes through deploy.ts route', () => {
    // without it a push takes no machine at all: GitHub reads the variable itself, and a skipped `route` skips the rest
    expect(deploy.jobs.route!.if).toBe("${{ vars.NEXGILE_CLOUD_DEPLOY == 'on' }}")
    const script = deploy.jobs.route!.steps.find(s => s.id === 'route')!.run!
    const work = mkdtempSync(join(tmpdir(), 'cloud-deploy-route-'))
    try {
      const run = (env: Record<string, string>) => {
        const output = join(work, `output-${Math.random().toString(36).slice(2)}`)
        const summary = join(work, 'summary')
        const result = spawnSync('bash', ['-e', '-c', script], {
          cwd: ROOT,
          env: { PATH: process.env.PATH, HOME: process.env.HOME, RUNNER_TEMP: work, GITHUB_OUTPUT: output, GITHUB_STEP_SUMMARY: summary, GITHUB_SHA: 'f'.repeat(40), ...env },
          encoding: 'utf8',
        })
        return { status: result.status, stdout: result.stdout, stderr: result.stderr, output: existsSync(output) ? readFileSync(output, 'utf8') : '' }
      }
      const waiting = run({ ENABLED: '', GITHUB_EVENT_NAME: 'push', BEFORE: 'a'.repeat(40) })
      expect(waiting.status).toBe(0)
      expect(waiting.output).toBe('kind=waiting\n')
      expect(waiting.stdout).toContain('Waits for #580 A')

      const sha = '1'.repeat(40)
      expect(run({ ENABLED: 'on', GITHUB_EVENT_NAME: 'workflow_dispatch', RUNNER_PROMOTE: sha }).output).toBe(`kind=runner-promote\nsha=${sha}\n`)
      const bad = run({ ENABLED: 'on', GITHUB_EVENT_NAME: 'workflow_dispatch', RUNNER_PROMOTE: 'main; echo kind=promote' })
      expect(bad.status).toBe(1)
      expect(bad.output).toBe('')

      // A first push (no earlier commit) deploys itself to staging
      const first = run({ ENABLED: 'on', GITHUB_EVENT_NAME: 'push', BEFORE: '0'.repeat(40) })
      expect(first.status).toBe(0)
      expect(first.output).toBe('kind=staging\nsha=\n')
    } finally {
      rmSync(work, { recursive: true, force: true })
    }
  })

  test('staging: one deploy at a time, never cancelled; the manifest is kept before anything deploys; migrations forward before AWS', () => {
    const job = deploy.jobs.staging!
    expect(environmentOf(job)).toBe('staging')
    expect(job.concurrency).toEqual({ group: 'deploy-staging', 'cancel-in-progress': false })
    const keep = stepIndex(job, 'Keep the release')
    expect(job.steps[keep]!.with).toMatchObject({ name: 'release-${{ github.sha }}', 'retention-days': 90 })
    expect(stepIndex(job, 'Release manifest')).toBeLessThan(keep)
    expect(keep).toBeLessThan(stepIndex(job, 'AWS credentials (staging deploy role)'))
    expect(stepIndex(job, 'Migrations forward from the release staging serves')).toBeLessThan(stepIndex(job, 'AWS credentials (staging deploy role)'))
    expect(stepIndex(job, 'Stage the staging builds')).toBeLessThan(stepIndex(job, 'Deploy to staging'))
    expect(job.steps[stepIndex(job, 'Deploy to staging')]!.run).toBe('bun scripts/deploy/deploy.ts apply deploy --env staging --manifest "$MANIFEST" --runner-stable "$STABLE"')
    expect(job.steps[stepIndex(job, 'Record a failed deploy')]!.if).toContain('failure()')
  })

  test("images: every image of the release manifest (OPS-06's backup among them) with its infra/images.json Dockerfile; the manifest names each by digest and SBOM", () => {
    const matrix = deploy.jobs.images!.strategy!.matrix!.include!
    expect(matrix.map(m => m.image)).toEqual([...IMAGES])
    const dockerfiles = Object.fromEntries(readImageList().map(i => [i.name, i.dockerfile]))
    for (const m of matrix) expect(m.dockerfile).toBe(dockerfiles[m.image]!)
    const manifest = deploy.jobs.staging!.steps.find(s => s.name === 'Release manifest')!.run!
    for (const name of IMAGES) {
      expect(manifest).toContain(`--image "${name}=$(cat images/${name}.ref)"`)
      expect(manifest).toContain(`--sbom ${name}=sbom-${name}.cdx.json`)
    }
  })

  test('web: a build that would use a never-resolving domain stops the release', () => {
    const script = runs(deploy.jobs.web!)
    expect(script).toContain("grep -q '^note:'")
    expect(script).toContain('for env in staging production; do')
  })

  test('promote: the approval check before any AWS credential, in the production environment, one at a time', () => {
    const job = deploy.jobs.promote!
    expect(environmentOf(job)).toBe('production')
    expect(job.concurrency).toEqual({ group: 'deploy-production', 'cancel-in-progress': false })
    const approval = stepIndex(job, 'Promotion approval')
    expect(job.steps[approval]!.run).toBe('bun scripts/deploy/promotion-check.ts --commit "$GITHUB_SHA" --manifest "$MANIFEST"')
    for (const later of ['cosign and oras', 'AWS credentials (production deploy role)', 'Registry sign-in', 'Stage the production builds made in the staging run', 'Promote to production']) {
      expect(approval).toBeLessThan(stepIndex(job, later))
    }
    // Nothing before the approval reads a secret or a deploy role
    expect(job.steps.slice(0, approval).map(s => `${s.run ?? ''}${JSON.stringify(s.env ?? {})}`).join('\n')).not.toMatch(/aws|DEPLOY_ROLE|secrets\./)
    // The release comes from its staging run: nothing is rebuilt
    expect(job.steps[stepIndex(job, "The release's manifest and builds")]!.with).toEqual({
      name: 'release-${{ needs.route.outputs.sha }}',
      'run-id': '${{ steps.staging-run.outputs.run_id }}',
      'github-token': '${{ github.token }}',
    })
    expect(job.steps[stepIndex(job, 'Promote to production')]!.run).toBe('bun scripts/deploy/deploy.ts apply promote --manifest "$MANIFEST" --runner-stable "$STABLE" --commit "$GITHUB_SHA"')
  })

  test('production is reached only through promote, rollback and runner-promote; rollback never migrates', () => {
    const all = `${deployText}\n${rollbackText}`
    expect(all).not.toMatch(/apply deploy --env production/)
    const commands = [...Object.values(deploy.jobs), ...Object.values(rollback.jobs)].map(runs).join('\n')
    const applies = [...commands.matchAll(/deploy\.ts apply (\S+)/g)].map(m => m[1]).sort()
    expect(applies).toEqual(['deploy', 'promote', 'rollback', 'runner-promote'])
    expect(runs(rollback.jobs.rollback!)).not.toMatch(/migrat/)
  })

  test('cloud-rollback: by hand only, in the chosen environment and its deploy group, with start and end times', () => {
    expect(rollback.name).toBe('Cloud rollback')
    expect(Object.keys(rollback.on)).toEqual(['workflow_dispatch'])
    const inputs = (rollback.on.workflow_dispatch as { inputs: Record<string, { type: string; options?: string[] }> }).inputs
    expect(inputs.environment).toMatchObject({ type: 'choice', options: ['staging', 'production'] })
    expect(inputs.manifest!.type).toBe('string')
    expect(rollback.concurrency).toEqual({ group: 'deploy-${{ inputs.environment }}', 'cancel-in-progress': false })
    const job = rollback.jobs.rollback!
    expect(environmentOf(job)).toBe('${{ inputs.environment }}')
    expect(job.permissions).toEqual({ contents: 'read', 'id-token': 'write', deployments: 'write', actions: 'read' })
    expect(job.steps[0]!.name).toBe('Started')
    expect(job.steps.at(-1)).toMatchObject({ name: 'Done', if: '${{ always() }}' })
    expect(job.steps[stepIndex(job, 'Roll back')]!.run).toBe('bun scripts/deploy/deploy.ts apply rollback --env "$TARGET" --manifest "$MANIFEST"')
    expect(job['timeout-minutes']).toBeLessThanOrEqual(30)
  })

  test("each job that runs deploy.ts has the variables its environment's file names", () => {
    const staging = variablesOf('staging')
    const production = variablesOf('production')
    expect(staging).toEqual(['NEXGILE_STAGING_DOMAIN', 'NEXGILE_STAGING_FRAMES_BUCKET', 'NEXGILE_STAGING_FRAMES_DOMAIN', 'NEXGILE_STAGING_REGISTRY', 'NEXGILE_STAGING_WEB_BUCKET'])
    const has = (job: Job, names: string[]) => {
      for (const name of names) expect(job.env?.[name]).toBe(`\${{ vars.${name} }}`)
    }
    has(deploy.jobs.staging!, staging)
    has(deploy.jobs.promote!, production)
    has(deploy.jobs['runner-promote']!, [...staging, ...production])
    has(rollback.jobs.rollback!, [...staging, ...production])
  })

  test("GitHub makes no deployment for a deploy job: github-deployments.ts's records, with their manifests, are the only ones", () => {
    const jobs = [deploy.jobs.images!, deploy.jobs.staging!, deploy.jobs.promote!, deploy.jobs['runner-promote']!, rollback.jobs.rollback!]
    for (const job of jobs) expect({ job: job.name ?? environmentOf(job), environment: job.environment }).toMatchObject({ environment: { deployment: false } })
    // Every job of the two files that names an environment is among them
    const named = [...Object.values(deploy.jobs), ...Object.values(rollback.jobs)].filter(j => j.environment !== undefined)
    expect(named.length).toBe(jobs.length)
  })

  test("staging: with NEXGILE_STAGING_PHASE4 on, deploy.ts runs SPC-18's journey; the test people's passwords reach the deploy step alone", () => {
    const job = deploy.jobs.staging!
    expect(job.env?.NEXGILE_STAGING_PHASE4).toBe('${{ vars.NEXGILE_STAGING_PHASE4 }}')
    const chromium = stepIndex(job, "Chromium for SPC-18's journey")
    const deployStep = stepIndex(job, 'Deploy to staging')
    expect(chromium).toBeLessThan(deployStep)
    expect(job.steps[chromium]!.if).toBe("${{ vars.NEXGILE_STAGING_PHASE4 == 'on' }}")
    expect(job.steps[deployStep]!.env).toMatchObject({
      NEXGILE_STAGING_TEST_USERS: "${{ vars.NEXGILE_STAGING_PHASE4 == 'on' && secrets.NEXGILE_STAGING_TEST_USERS || '' }}",
      E2E_PHASE4_MODEL_URL: '${{ vars.NEXGILE_PHASE4_MODEL_URL }}',
      E2E_PHASE4_MODEL_ID: '${{ vars.NEXGILE_PHASE4_MODEL_ID }}',
    })
    const withSecret = (w: Workflow) => Object.values(w.jobs).flatMap(j => [j.env ?? {}, ...j.steps.map(s => s.env ?? {})]).filter(e => JSON.stringify(e).includes('NEXGILE_STAGING_TEST_USERS'))
    expect(withSecret(deploy)).toEqual([job.steps[deployStep]!.env!])
    expect(withSecret(rollback)).toEqual([])
    // Only the journey's report is kept: step names, times and numbers, never the browser states or traces
    const report = job.steps[stepIndex(job, "Keep the journey's report")]!
    expect(report.with).toMatchObject({ path: 'apps/web/e2e/reports/phase4-journey.json' })
  })

  test("the staging deploy and the promotion each report their result for OPS-04's DeployFailed, whatever happened", () => {
    for (const [name, env] of [['staging', 'staging'], ['promote', 'production']] as const) {
      const job = deploy.jobs[name]!
      const last = job.steps.at(-1)!
      expect({ name, step: last.name, if: last.if }).toEqual({ name, step: "The job's result for OPS-04", if: '${{ always() }}' })
      expect(last.run).toBe(`bun scripts/deploy/ci-job-metric.ts --job-name deploy-${env} --conclusion "$CONCLUSION" --env ${env}`)
      expect(last.env).toMatchObject({ NEXGILE_OBS_CI_TOKEN: '${{ secrets.NEXGILE_OBS_CI_TOKEN }}', NEXGILE_OBS_OTLP_URL: '${{ vars.NEXGILE_OBS_OTLP_URL }}', NEXGILE_OBS_OTLP_USER: '${{ vars.NEXGILE_OBS_OTLP_USER }}' })
    }
  })

  test('the jobs that talk to the private cluster API run where NEXGILE_CLUSTER_RUNNER says, GitHub\'s runner until it is set', () => {
    const expr = "${{ vars.NEXGILE_CLUSTER_RUNNER || 'ubuntu-24.04' }}"
    for (const job of [deploy.jobs.staging!, deploy.jobs.promote!, deploy.jobs['runner-promote']!, rollback.jobs.rollback!]) expect(job['runs-on']).toBe(expr)
    // The others never reach the cluster
    for (const name of ['route', 'images', 'web']) expect(deploy.jobs[name]!['runs-on']).toBe('ubuntu-24.04')
  })

  test('every script the workflows run exists', () => {
    const all = `${deployText}\n${rollbackText}`
    const scripts = [...new Set([...all.matchAll(/(?:bun|bash) (scripts\/[\w./-]+\.(?:ts|sh))/g)].map(m => m[1]!))].sort()
    expect(scripts).toEqual([
      'scripts/deploy/aws-oidc.ts',
      'scripts/deploy/ci-job-metric.ts',
      'scripts/deploy/deploy.ts',
      'scripts/deploy/github-deployments.ts',
      'scripts/deploy/install-tools.sh',
      'scripts/deploy/manifest.ts',
      'scripts/deploy/migrations-forward.ts',
      'scripts/deploy/promotion-check.ts',
      'scripts/deploy/web-env.ts',
      'scripts/deploy/web-publish.ts',
      // platform-api's own, run in its pod from apps/platform-api
      'scripts/settings.ts',
    ])
    for (const script of scripts) {
      expect(existsSync(join(ROOT, script === 'scripts/settings.ts' ? 'apps/platform-api/scripts/settings.ts' : script))).toBe(true)
    }
  })
})
