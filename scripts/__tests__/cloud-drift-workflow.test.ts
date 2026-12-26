/**
 * OPS-03 M4: .github/workflows/cloud-drift.yml and cloud-staging-cleanup.yml do what docs/cloud/deploy.md says: the
 * drift job plans each environment with read-only roles only (the drift role and ops' state reader, as named profiles),
 * without a lock, and hands drift.ts the exit code; the clean-up holds no cloud role at all; neither runs before #580 A;
 * GitHub makes no deployment for either; each reports its result for OPS-04's DriftOrCleanupFailed whatever happened.
 */
import { describe, expect, test } from 'bun:test'
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import * as yaml from 'js-yaml'
import { checkWorkflow } from '../ci/workflow-rules.ts'
import { ENVS } from '../deploy/drift.ts'

const ROOT = resolve(import.meta.dir, '../..')
const DRIFT = '.github/workflows/cloud-drift.yml'
const CLEANUP = '.github/workflows/cloud-staging-cleanup.yml'

interface Step {
  name?: string
  id?: string
  run?: string
  uses?: string
  if?: string
  env?: Record<string, string>
  with?: Record<string, unknown>
  'working-directory'?: string
}
interface Job {
  name?: string
  if?: string
  'runs-on'?: string
  'timeout-minutes'?: number
  environment?: string | { name: string; deployment?: boolean }
  permissions?: Record<string, string>
  strategy?: { 'fail-fast'?: boolean; matrix?: Record<string, unknown> }
  env?: Record<string, string>
  steps: Step[]
}
interface Workflow {
  name: string
  on: Record<string, unknown>
  permissions: Record<string, string>
  concurrency?: { group: string; 'cancel-in-progress': boolean }
  jobs: Record<string, Job>
}

const driftText = readFileSync(join(ROOT, DRIFT), 'utf8')
const cleanupText = readFileSync(join(ROOT, CLEANUP), 'utf8')
const drift = yaml.load(driftText) as Workflow
const cleanup = yaml.load(cleanupText) as Workflow
const step = (job: Job, name: string) => {
  const found = job.steps.find(s => s.name === name)
  if (!found) throw new Error(`no step "${name}"`)
  return found
}
const REPO = "github.repository == 'Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode'"
/** Every value that names a secret, by where it is. */
const secretsIn = (w: Workflow) => Object.entries(w.jobs).flatMap(([id, j]) => [
  ...Object.entries(j.env ?? {}).map(([k, v]) => [`${id}.env.${k}`, v] as const),
  ...j.steps.flatMap(s => Object.entries(s.env ?? {}).map(([k, v]) => [`${id}.${s.name}.${k}`, v] as const)),
]).filter(([, v]) => v.includes('secrets.')).map(([where]) => where)

describe('cloud-drift.yml', () => {
  const job = drift.jobs.drift!

  test('passes the repository workflow rules; nightly and by hand; one run at a time, never cancelled', () => {
    expect(checkWorkflow({ path: DRIFT, text: driftText })).toEqual([])
    expect(drift.permissions).toEqual({ contents: 'read' })
    expect(drift.on.schedule).toEqual([{ cron: '11 3 * * *' }])
    expect(Object.keys(drift.on)).toEqual(['schedule', 'workflow_dispatch'])
    expect(drift.concurrency).toEqual({ group: 'cloud-drift', 'cancel-in-progress': false })
  })

  test('nothing plans until NEXGILE_CLOUD_DRIFT is on; until then a job says what it waits for', () => {
    expect(job.if).toBe(`${REPO} && vars.NEXGILE_CLOUD_DRIFT == 'on'`)
    expect(drift.jobs.waiting!.if).toBe(`${REPO} && vars.NEXGILE_CLOUD_DRIFT != 'on'`)
    // Quoted: in plain YAML " #" starts a comment, which cut the name to "Drift check (waits for"
    expect(drift.jobs.waiting!.name).toBe('Drift check (waits for #580 A)')
    expect(drift.jobs.waiting!.permissions).toBeUndefined()
    expect(drift.jobs.waiting!.steps.map(s => s.run ?? '').join('\n')).toContain('Waits for #580 A')
  })

  test('one job per environment drift.ts knows, in <env>-drift, with no GitHub deployment and only the token it needs', () => {
    expect(job.strategy?.['fail-fast']).toBe(false)
    const matrix = String(job.strategy?.matrix?.env)
    expect(matrix).toContain(`'${JSON.stringify([...ENVS])}'`)
    expect(job.environment).toEqual({ name: '${{ matrix.env }}-drift', deployment: false })
    expect(job.permissions).toEqual({ contents: 'read', 'id-token': 'write', issues: 'write' })
    // The plan refreshes the cluster's objects, through its private API: the deploy jobs' runner
    expect(job['runs-on']).toBe("${{ vars.NEXGILE_CLUSTER_RUNNER || 'ubuntu-24.04' }}")
  })

  test("installs the OpenTofu infra/tofu pins, checked against the same checksum as the conformance run's", () => {
    const pinned = readFileSync(join(ROOT, 'infra/tofu/versions.tf'), 'utf8').match(/required_version\s*=\s*"([\d.]+)"/)![1]!
    const install = step(job, `Install OpenTofu ${pinned} (infra/tofu/versions.tf)`).run!
    const conformance = readFileSync(join(ROOT, '.github/workflows/cloud-conformance.yml'), 'utf8')
    const sum = install.match(/echo "([0-9a-f]{64}) {2}\$RUNNER_TEMP\/tofu\.zip" \| sha256sum --check --strict/)![1]!
    expect(conformance).toContain(sum)
    expect(install).toContain(`releases/download/v${pinned}/tofu_${pinned}_linux_amd64.zip`)
  })

  test('takes the drift role and the state reader as two profiles, plans without a lock, and removes the credentials', () => {
    const creds = step(job, 'AWS credentials (the drift role and the state reader, read-only)')
    expect(creds.env).toEqual({ DRIFT_ROLE: '${{ vars.NEXGILE_DRIFT_ROLE_ARN }}', STATE_ROLE: '${{ vars.NEXGILE_STATE_READER_ROLE_ARN }}' })
    expect(creds.run).toContain('bun scripts/deploy/aws-oidc.ts --role "$DRIFT_ROLE" --region "$region" --profile nexgile-drift --credentials-file "$RUNNER_TEMP/aws-credentials"')
    // The state bucket's region (infra/tofu/envs/<env>/backend.tf)
    for (const env of ENVS) expect(readFileSync(join(ROOT, 'infra/tofu/envs', env, 'backend.tf'), 'utf8')).toContain('region       = "us-east-2"')
    expect(creds.run).toContain('bun scripts/deploy/aws-oidc.ts --role "$STATE_ROLE" --region us-east-2 --profile nexgile-ops-state --credentials-file "$RUNNER_TEMP/aws-credentials"')

    const plan = step(job, 'Plan against the state')
    expect(plan['working-directory']).toBe('infra/tofu/envs/${{ matrix.env }}')
    expect(plan.env?.AWS_PROFILE).toBe('nexgile-drift')
    expect(plan.run).toContain('tofu init -input=false -no-color -lockfile=readonly -backend-config=profile=nexgile-ops-state')
    expect(plan.run).toContain('tofu plan -input=false -lock=false -detailed-exitcode -no-color > "$RUNNER_TEMP/plan.txt" 2>&1')
    expect(plan.run).toContain('echo "code=$code" >> "$GITHUB_OUTPUT"')
    expect(plan.run).not.toMatch(/tofu (apply|import|state|destroy|force-unlock)/)
    expect(driftText).not.toMatch(/tofu (apply|import|state |destroy|force-unlock)/)

    const last = job.steps.at(-1)!
    expect(last).toMatchObject({ name: 'Remove the credentials and the plan', if: '${{ always() }}' })
    expect(last.run).toBe('rm -f "$RUNNER_TEMP/aws-credentials" "$RUNNER_TEMP/plan.txt"')
  })

  test("hands drift.ts the plan's exit code, and reports drift.ts's conclusion to OPS-04 whatever happened", () => {
    const report = step(job, 'Report drift')
    expect(report.if).toBe("${{ !cancelled() && steps.plan.outputs.code != '' }}")
    expect(report.env).toEqual({ GITHUB_TOKEN: '${{ github.token }}', CODE: '${{ steps.plan.outputs.code }}' })
    expect(report.run).toContain('bun scripts/deploy/drift.ts --env "$ENV_NAME" --exit-code "$CODE" --plan "$RUNNER_TEMP/plan.txt"')
    expect(report.run).toContain('--github-output "$GITHUB_OUTPUT"')
    expect(job.env).toEqual({ ENV_NAME: '${{ matrix.env }}' })

    const metric = step(job, "The job's result for OPS-04")
    expect(metric.if).toBe('${{ always() }}')
    expect(metric.env?.CONCLUSION).toBe("${{ steps.report.outputs.conclusion || (job.status == 'cancelled' && 'cancelled') || 'failure' }}")
    expect(metric.run).toBe('bun scripts/deploy/ci-job-metric.ts --job-name drift --conclusion "$CONCLUSION" --env "$ENV_NAME"')
    // The only secret is the metrics token
    expect(secretsIn(drift)).toEqual(["drift.The job's result for OPS-04.NEXGILE_OBS_CI_TOKEN"])
  })
})

describe('cloud-staging-cleanup.yml', () => {
  const job = cleanup.jobs.cleanup!

  test('passes the repository workflow rules; daily and by hand (a dry run); one run at a time', () => {
    expect(checkWorkflow({ path: CLEANUP, text: cleanupText })).toEqual([])
    expect(cleanup.permissions).toEqual({ contents: 'read' })
    expect(cleanup.on.schedule).toEqual([{ cron: '41 4 * * *' }])
    expect(cleanup.on.workflow_dispatch).toEqual({ inputs: { dry_run: { description: 'Only list what would be deleted', type: 'boolean', default: false } } })
    expect(cleanup.concurrency).toEqual({ group: 'staging-cleanup', 'cancel-in-progress': false })
  })

  test('runs once staging is deployed to, in the staging environment for its secret only: no deployment, no cloud role', () => {
    expect(job.if).toBe(`${REPO} && vars.NEXGILE_CLOUD_DEPLOY == 'on'`)
    expect(job.environment).toEqual({ name: 'staging', deployment: false })
    expect(job.permissions).toEqual({ contents: 'read' })
    expect(cleanupText).not.toContain('aws-oidc.ts')
    expect(cleanupText).not.toContain('id-token')
  })

  test("staging's app only; the people's passwords reach the clean-up step alone; its result goes to OPS-04", () => {
    const clean = step(job, 'Delete the E2E organisations older than 24 h')
    expect(clean.run).toBe('bun scripts/deploy/staging-cleanup.ts --base-url "https://app.$NEXGILE_STAGING_DOMAIN" $DRY_RUN')
    expect(clean.env).toEqual({
      NEXGILE_STAGING_TEST_USERS: '${{ secrets.NEXGILE_STAGING_TEST_USERS }}',
      NEXGILE_STAGING_DOMAIN: '${{ vars.NEXGILE_STAGING_DOMAIN }}',
      DRY_RUN: "${{ inputs.dry_run && '--dry-run' || '' }}",
    })
    expect(secretsIn(cleanup).sort()).toEqual([
      'cleanup.Delete the E2E organisations older than 24 h.NEXGILE_STAGING_TEST_USERS',
      "cleanup.The job's result for OPS-04.NEXGILE_OBS_CI_TOKEN",
    ])
    const metric = job.steps.at(-1)!
    expect(metric).toMatchObject({ name: "The job's result for OPS-04", if: '${{ always() }}' })
    expect(metric.run).toBe('bun scripts/deploy/ci-job-metric.ts --job-name staging-cleanup --conclusion "$CONCLUSION" --env staging')
  })
})

test('every script the two workflows run exists', () => {
  const scripts = [...new Set([...`${driftText}\n${cleanupText}`.matchAll(/bun (scripts\/[\w./-]+\.ts)/g)].map(m => m[1]!))].sort()
  expect(scripts).toEqual(['scripts/deploy/aws-oidc.ts', 'scripts/deploy/ci-job-metric.ts', 'scripts/deploy/drift.ts', 'scripts/deploy/staging-cleanup.ts'])
  for (const script of scripts) expect(existsSync(join(ROOT, script))).toBe(true)
})
