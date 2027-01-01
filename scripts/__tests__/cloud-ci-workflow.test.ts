/**
 * OPS-03 M1: .github/workflows/cloud-ci.yml does what docs/cloud/deploy.md says, and stays wired to the files it
 * depends on: the path filter covers every workspace package the API, the runner and the web app load; the image
 * matrix is infra/images.json; the PostgreSQL service is the image infra/compose.yaml pins; the scanners are the
 * pins of cloud-runner.yml; the web-e2e job calls WEB-11's workflow; main-health watches pushes to
 * main. Also scripts/ci/stack-env.ts, which the stack job runs.
 */
import { describe, expect, spyOn, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import * as yaml from 'js-yaml'
import { workspaceFoldersLoadedBy } from '../../infra/image-rules.ts'
import { readImageList } from '../../infra/image-rules.ts'
import { WATCHED_WORKFLOWS } from '../ci/main-health.ts'
import { checkWorkflow } from '../ci/workflow-rules.ts'
import { STACK_JOB } from '../launch/gate.ts'
import { findIntegrationTests, LONG_FILES, OTHER_FILE, shardOf } from '../run-platform-integration-tests.ts'
import { main as stackEnvMain, secretsOf, testKeys } from '../ci/stack-env.ts'

const ROOT = resolve(import.meta.dir, '../..')
const FILE = '.github/workflows/cloud-ci.yml'
const text = readFileSync(join(ROOT, FILE), 'utf8')

interface Step {
  name?: string
  run?: string
  uses?: string
  if?: string
  env?: Record<string, string>
  with?: Record<string, unknown>
}
interface Job {
  name?: string
  'runs-on'?: string
  'timeout-minutes'?: number
  permissions?: Record<string, string>
  services?: Record<string, { image: string; env?: Record<string, string>; options?: string }>
  strategy?: { 'fail-fast'?: boolean; matrix?: { include?: Array<Record<string, string>>; shard?: number[] } }
  steps?: Step[]
  uses?: string
  env?: Record<string, string>
}
interface Workflow {
  name: string
  on: { pull_request: { paths: string[] }; push: { branches: string[] }; workflow_dispatch?: unknown }
  permissions: Record<string, string>
  concurrency: { group: string; 'cancel-in-progress': string | boolean }
  env: Record<string, string>
  jobs: Record<string, Job>
}
const workflow = yaml.load(text) as Workflow
const step = (job: string, name: string) => {
  const found = workflow.jobs[job]?.steps?.find((s) => s.name === name)
  if (!found) throw new Error(`${job} has no step "${name}"`)
  return found
}

/** Whether a GitHub path filter (only `dir/**` and exact files here) matches a repository path. */
function filterMatches(filter: string, path: string): boolean {
  if (filter.endsWith('/**')) return path === filter.slice(0, -3) || path.startsWith(filter.slice(0, -2))
  return filter === path
}

describe('cloud-ci.yml', () => {
  test('passes the repository workflow rules (permissions, timeouts, pinned actions)', () => {
    expect(checkWorkflow({ path: FILE, text })).toEqual([])
    expect(workflow.permissions).toEqual({ contents: 'read' })
  })

  test('runs on pull requests, every push to main and by hand; pushes to main are never cancelled', () => {
    expect(workflow.name).toBe('Cloud CI')
    expect(workflow.on.push.branches).toEqual(['main'])
    expect(workflow.on).toHaveProperty('workflow_dispatch')
    expect(workflow.concurrency['cancel-in-progress']).toBe("${{ github.event_name == 'pull_request' }}")
    // One waiting run on main, so that the queue does not grow with every push; a run by hand is never replaced
    expect(workflow.concurrency.group).toBe("cloud-ci-${{ github.event_name == 'workflow_dispatch' && github.run_id || github.ref }}")
    expect(Object.keys(workflow.jobs).sort()).toEqual(['images', 'licenses', 'migrations', 'runtime', 'stack', 'unit', 'unit-runner', 'web', 'web-e2e'])
  })

  test('the pull request filter covers the issue list and every workspace package the API, runner, web app and agent Runtime load', () => {
    const paths = workflow.on.pull_request.paths
    const loaded = new Set([
      ...workspaceFoldersLoadedBy('apps/platform-api'),
      ...workspaceFoldersLoadedBy('apps/cloud-runner'),
      ...workspaceFoldersLoadedBy('packages/pi-agent-server'),
      ...workspaceFoldersLoadedBy('apps/web'),
      ...workspaceFoldersLoadedBy('apps/agent-runtime'),
    ])
    const issueList = ['apps/agent-runtime', 'apps/agent-console', 'apps/platform-api', 'apps/cloud-runner', 'apps/web', 'packages/db', 'packages/platform-client', 'packages/browser-host', 'packages/spec-model', 'packages/app-ui', 'packages/server-core', 'packages/shared', 'infra']
    for (const folder of [...loaded, ...issueList]) {
      expect({ folder, covered: paths.some((f) => filterMatches(f, `${folder}/x.ts`)) }).toEqual({ folder, covered: true })
    }
    for (const file of ['bun.lock', 'package.json', '.dockerignore', FILE, '.github/workflows/web-e2e.yml', 'scripts/deploy/web-env.ts', 'scripts/ci/stack-env.ts', 'scripts/licenses/policy.json']) {
      expect({ file, covered: paths.some((f) => filterMatches(f, file)) }).toEqual({ file, covered: true })
    }
    // No filter names a folder that does not exist (a renamed package would silently stop running CI).
    for (const filter of paths) expect({ filter, exists: existsSync(join(ROOT, filter.replace(/\/\*\*$/, ''))) }).toEqual({ filter, exists: true })
  })

  test('unit: type checks and the unit tests of the platform packages', () => {
    expect(step('unit', 'Type check the platform packages').run).toBe('bun run typecheck:platform')
    expect(step('unit', 'Unit tests').run).toBe('bun test apps/platform-api apps/web packages/db packages/platform-client')
    expect(workflow.jobs['unit-runner']).toMatchObject({ name: 'unit-runner (${{ matrix.shard }}/4)', strategy: { 'fail-fast': false, matrix: { shard: [1, 2, 3, 4] } } })
    expect(step('unit-runner', 'Unit tests').run).toBe('bun test apps/cloud-runner --shard=${{ matrix.shard }}/4')
  })

  test('stack: a job per eighth of the integration files, named for the launch gate', () => {
    const { name, strategy } = workflow.jobs.stack!
    expect(strategy).toEqual({ 'fail-fast': false, matrix: { shard: [1, 2, 3, 4, 5, 6, 7, 8] } })
    const names = [1, 2, 3, 4, 5, 6, 7, 8].map((shard) => name!.replace('${{ matrix.shard }}', String(shard)))
    expect(names).toEqual(['stack (1/8)', 'stack (2/8)', 'stack (3/8)', 'stack (4/8)', 'stack (5/8)', 'stack (6/8)', 'stack (7/8)', 'stack (8/8)'])
    expect(names.every((n) => STACK_JOB.test(n))).toBe(true)
    // The eight upload next to each other
    expect(step('stack', "Upload the stack's logs").with?.name).toBe('cloud-stack-logs-${{ matrix.shard }}')
  })

  test('runtime: what stack leaves out, a job per twelfth, and each has the time for its files', () => {
    const { name, strategy, services } = workflow.jobs.runtime!
    // an index for vectors that several processes make together
    expect(services!.postgres!.options).toContain('--shm-size 1g')
    const shards = strategy!.matrix!.shard!
    expect(shards).toEqual(Array.from({ length: 12 }, (_, i) => i + 1))
    expect(name).toBe('runtime (${{ matrix.shard }}/12)')
    expect(step('runtime', 'Integration tests of the Runtime').run).toBe('bun run test:platform agent-runtime --shard=${{ matrix.shard }}/12')
    const files = findIntegrationTests()
    for (const [job, own, parts] of [['runtime', files.filter((file) => file.includes('agent-runtime')), 12], ['stack', files.filter((file) => !file.includes('agent-runtime')), 8]] as const) {
      const minutes = Array.from({ length: parts }, (_, i) => shardOf(own, `${i + 1}/${parts}`).reduce((sum, file) => sum + (LONG_FILES[file] ?? OTHER_FILE), 0) / 60)
      // a quarter of an hour for what comes before the tests and for the isolation suite. More files than this: one part more
      expect(Math.max(...minutes), job).toBeLessThan(workflow.jobs[job]!['timeout-minutes']! - 15)
    }
  })

  test('stack: cloud:dev --detach, the stack settings, test:platform, the isolation suite and its results, cloud:down and the logs always', () => {
    const names = workflow.jobs.stack!.steps!.map((s) => s.name)
    const order = ['Start the local stack', 'Test settings from infra/.env.local', 'Platform integration tests', 'Isolation suite', 'Upload the isolation results', 'Stop the stack', "Upload the stack's logs"]
    expect(order.map((n) => names.indexOf(n))).not.toContain(-1)
    expect(order.map((n) => names.indexOf(n))).toEqual([...order.map((n) => names.indexOf(n))].sort((a, b) => a - b))
    expect(step('stack', 'Start the local stack').run).toBe('bun run cloud:dev --detach')
    expect(step('stack', 'Platform integration tests').run).toBe('bun run test:platform --without=agent-runtime --shard=${{ matrix.shard }}/8')
    expect(step('stack', 'Isolation suite')).toMatchObject({ if: '${{ matrix.shard == 8 }}', run: 'bun run test:isolation' })
    const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { scripts: Record<string, string> }
    expect(pkg.scripts['test:isolation']).toBe('bun scripts/run-isolation-tests.ts')
    const results = step('stack', 'Upload the isolation results')
    expect(results.if).toBe('${{ always() && matrix.shard == 8 }}')
    expect(results.with).toMatchObject({ path: 'infra/tests/isolation/results/', 'retention-days': 14 })
    expect(step('stack', 'Stop the stack').if).toBe('${{ always() }}')
    const logs = step('stack', "Upload the stack's logs")
    expect(logs.if).toBe('${{ always() }}')
    expect(logs.with).toMatchObject({ path: 'infra/.data/logs/', 'retention-days': 14 })
  })

  test("web-e2e: calls WEB-11's workflow, which can be called and needs no more than this workflow grants", () => {
    expect(workflow.jobs['web-e2e']).toEqual({ uses: './.github/workflows/web-e2e.yml' })
    const calledText = readFileSync(join(ROOT, '.github/workflows/web-e2e.yml'), 'utf8')
    // once for each change: a trigger of its own beside this workflow's would run all its jobs twice
    expect(Object.keys((yaml.load(calledText) as { on: object }).on).sort()).toEqual(['workflow_call', 'workflow_dispatch'])
    expect(workflow.on.pull_request.paths).toContain('.github/workflows/web-e2e.yml')
    const called = yaml.load(calledText) as { on: Record<string, unknown>; permissions?: unknown; jobs: Record<string, Job> }
    // Only Cloud CI runs it for a pull request or a push: with triggers of its own each test ran twice for each commit
    expect(Object.keys(called.on)).toEqual(['workflow_call', 'workflow_dispatch'])
    // A called workflow can only narrow the caller's permissions, and receives no secret but GITHUB_TOKEN unless
    // the caller passes it: if WEB-11's workflow ever needs more, this job must pass it.
    expect(called.permissions).toEqual({ contents: 'read' })
    for (const job of Object.values(called.jobs)) expect(job.permissions).toBeUndefined()
    expect([...new Set([...calledText.matchAll(/\$\{\{\s*secrets\.(\w+)/g)].map((m) => m[1]))]).toEqual(['GITHUB_TOKEN'])
  })

  test("WEB-11's workflow: the stack suite runs in one job per browser and shard; the suite jobs are named for the launch gate", () => {
    type CalledJob = Job & {
      name?: string
      strategy?: { 'fail-fast'?: boolean; matrix?: { browser?: string[]; shard?: number[]; include?: { browser?: string; projects?: string }[] } }
    }
    const calledText = readFileSync(join(ROOT, '.github/workflows/web-e2e.yml'), 'utf8')
    expect(checkWorkflow({ path: '.github/workflows/web-e2e.yml', text: calledText })).toEqual([])
    const jobs = (yaml.load(calledText) as { jobs: Record<string, CalledJob> }).jobs
    expect(Object.keys(jobs)).toEqual(['dev-runner', 'stack', 'security', 'speed', 'phase4'])
    // scripts/launch/gate.ts finds WEB-11's jobs by this name; WEB-10's security job is not one of them
    expect([jobs['dev-runner']!.name, jobs.stack!.name].every((n) => /Web end-to-end/.test(n ?? ''))).toBe(true)
    expect(jobs.security!.name).not.toMatch(/Web end-to-end/)
    // a budget that is passed ends the job, and so does its time: the scan does not wait for them
    const security = jobs.security!.steps!.map((s) => s.name ?? '')
    expect(security.indexOf('Decide on the ZAP alerts')).toBeGreaterThan(-1)
    expect(security.indexOf('Performance budgets on the built app (@perf, @speed)')).toBeGreaterThan(security.indexOf('Decide on the ZAP alerts'))
    const { strategy } = jobs.stack!
    expect(strategy?.['fail-fast']).toBe(false)
    expect(strategy?.matrix?.browser).toEqual(['chromium', 'firefox', 'webkit'])
    const shards = strategy?.matrix?.shard ?? []
    expect(shards).toEqual(Array.from({ length: shards.length }, (_, i) => i + 1))
    // Both steps take the job's projects and shard, so every test runs in exactly one job. Each browser's projects
    // (WEB-12 adds the phone projects to their engine's jobs) start with the browser's own project and name no
    // other browser's.
    for (const name of ['Stack suite, @smoke', 'Stack suite']) {
      const run = jobs.stack!.steps!.find((s) => s.name === name)?.run ?? ''
      expect(run, name).toStartWith(`bun apps/web/e2e/scripts/stack-part.ts \${{ matrix.shard }}/${shards.length} \${{ matrix.projects }} `)
    }
    // Vite's server takes twice as long for each test, and then the jobs reach their time limit
    expect(jobs.stack!.steps!.find((s) => s.name === 'Start the local stack')?.run).toBe('bun run cloud:dev --detach --web=tests')
    // A budget of time is the page's alone, on the app that people get: one test at a time, and every one in exactly one job
    const speed = jobs.speed!.strategy?.matrix?.shard ?? []
    expect(speed).toEqual(Array.from({ length: speed.length }, (_, i) => i + 1))
    expect(jobs.speed!.steps!.find((s) => s.name === 'Start the local stack with the built app')?.run).toBe('bun run cloud:dev --detach --web=dist')
    expect(jobs.speed!.steps!.find((s) => s.name === 'Budgets of time (@perf, @speed)')?.run)
      .toBe(`bun run test:e2e:web -- --project=chromium --grep "@perf|@speed" --grep-invert "@nightly|@quarantine" --workers=1 --shard=\${{ matrix.shard }}/${speed.length}`)
    const include = strategy?.matrix?.include ?? []
    expect(include.map((i) => i.browser)).toEqual(strategy?.matrix?.browser ?? [])
    const projectsOf = (i: { projects?: string }) => [...(i.projects ?? '').matchAll(/--project=(\S+)/g)].map((m) => m[1]!)
    for (const entry of include) {
      const projects = projectsOf(entry)
      expect(projects[0], entry.browser).toBe(entry.browser)
      expect(entry.projects, entry.browser).toBe(projects.map((p) => `--project=${p}`).join(' '))
    }
    const all = include.flatMap(projectsOf)
    expect(new Set(all).size, 'no project runs in two browsers').toBe(all.length)
    // the trials of Studio (`studio/hosted.e2e.ts`) open the pages of a real Runtime: without them each is a 404
    const steps = jobs.stack!.steps!
    const console_ = steps.findIndex((s) => s.run === 'bun run --cwd apps/agent-console build')
    expect(console_).toBeGreaterThan(-1)
    expect(console_).toBeLessThan(steps.findIndex((s) => s.name === 'Stack suite, @smoke'))
    expect(jobs.stack!.steps!.find((s) => s.name?.startsWith('Upload'))?.with?.name).toBe('web-e2e-stack-${{ matrix.browser }}-${{ matrix.shard }}-${{ github.run_attempt }}')
    expect(jobs['dev-runner']!.steps!.map((s) => s.run ?? '')).toContain('bun run test:e2e:web:dev-runner')
  })

  test("SPC-18's phase4 job: the Phase 4 journey in Chromium on the local stack with runner containers, its step log scanned and uploaded", () => {
    type CalledJob = Job & { name?: string; env?: Record<string, string> }
    const jobs = (yaml.load(readFileSync(join(ROOT, '.github/workflows/web-e2e.yml'), 'utf8')) as { jobs: Record<string, CalledJob> }).jobs
    const job = jobs.phase4!
    // Not a suite job of the launch gate (scripts/launch/gate.ts counts the jobs named "Web end-to-end")
    expect(job.name).not.toMatch(/Web end-to-end/)
    // The journey skips without runner containers (apps/web/e2e/support/runners.ts), so the stack jobs leave it out
    expect(job.env?.NEXGILE_DEV_RUNNERS).toBe('provider')
    const steps = job.steps ?? []
    const runOf = (name: string) => steps.find((s) => s.name === name)?.run ?? ''
    expect(runOf('Load the AppArmor profile')).toBe('sudo infra/runner/security/load-apparmor.sh --require')
    expect(runOf('Start the local stack (runner containers)')).toBe('bun run cloud:dev --detach --web=tests')
    expect(runOf('Phase 4 journey (@phase4)')).toBe('bun run test:e2e:web -- --project=chromium --grep @phase4')
    expect(jobs.stack!.steps!.find((s) => s.name === 'Stack suite')?.run).toContain('@phase4" --pass-with-no-tests')
    const names = steps.map((s) => s.name ?? '')
    const build = names.indexOf('Build the runner image')
    expect(build).toBeGreaterThan(-1)
    expect(build).toBeLessThan(names.indexOf('Start the local stack (runner containers)'))
    // The step log is scanned for secrets before it is uploaded, and only uploaded when the scan passed
    expect(runOf('Scan the logs, traces and reports for secrets')).toContain('apps/web/e2e/reports')
    const upload = steps.find((s) => s.name?.startsWith('Upload'))!
    expect(upload.if).toBe("always() && steps.secret-scan.outcome == 'success'")
    expect(String(upload.with?.path)).toContain('apps/web/e2e/reports/')
  })

  test('images: one entry per image of infra/images.json, with its Dockerfile, the rules, the SBOM for 90 days and the Trivy gate', () => {
    const job = workflow.jobs.images!
    expect(job.strategy?.['fail-fast']).toBe(false)
    const matrix = job.strategy!.matrix!.include!
    expect(matrix.map((m) => [m.image, m.dockerfile])).toEqual(readImageList().map((i) => [i.name, i.dockerfile]))
    const rules = step('images', 'Release rules')
    expect(rules.run).toBe('bun test ./infra/tests/')
    expect(rules.env).toMatchObject({ NEXGILE_IMAGE_TESTS: '1', NEXGILE_IMAGE_ONLY: '${{ matrix.image }}', NEXGILE_IMAGE_REVISION: '${{ github.sha }}' })
    for (const image of readImageList()) {
      const tag = matrix.find((m) => m.image === image.name)!.tag
      expect(rules.env?.[image.imageEnv]).toBe(tag)
    }
    const build = step('images', 'Build')
    expect(build.with).toMatchObject({ load: true, push: false, file: '${{ matrix.dockerfile }}' })
    expect(String(build.with?.['build-args'])).toContain('GIT_SHA=${{ github.sha }}')
    // DRD-11: the arguments that make two images of one Dockerfile
    expect(String(build.with?.['build-args'])).toContain('${{ matrix.build_args }}')
    for (const image of readImageList()) {
      const args = Object.entries(image.buildArgs ?? {}).map(([name, value]) => `${name}=${value}`).join('\n')
      expect([image.name, (matrix.find((m) => m.image === image.name)!.build_args ?? '').trim()]).toEqual([image.name, args])
    }
    expect(step('images', 'Old Office files')).toMatchObject({ if: "${{ matrix.image == 'knowledge-extract' }}", run: 'bash infra/api/extract-smoke-test.sh' })
    expect(step('images', 'Smoke test (migrations task, healthy, /healthz)').run).toBe('bash infra/api/smoke-test.sh')
    expect(step('images', 'SBOM (CycloneDX)').run).toContain('cyclonedx-json=/out/sbom-${{ matrix.image }}.cdx.json')
    expect(step('images', 'Upload the SBOM').with).toMatchObject({ 'retention-days': 90 })
    const scan = step('images', 'Vulnerability scan').run!
    expect(scan).toContain('--severity CRITICAL --ignore-unfixed --exit-code 1')
    expect(scan).toContain('--severity HIGH --ignore-unfixed --exit-code 0')
    expect(scan).toContain('exit "$status"')
  })

  test('the scanners are the pins of cloud-runner.yml, and the PostgreSQL service is the image of infra/compose.yaml', () => {
    const runner = yaml.load(readFileSync(join(ROOT, '.github/workflows/cloud-runner.yml'), 'utf8')) as Workflow
    expect(workflow.env.SYFT_IMAGE).toBe(runner.env.SYFT_IMAGE!)
    expect(workflow.env.TRIVY_IMAGE).toBe(runner.env.TRIVY_IMAGE!)
    const compose = yaml.load(readFileSync(join(ROOT, 'infra/compose.yaml'), 'utf8')) as { services: Record<string, { image: string }> }
    expect(workflow.jobs.migrations!.services!.postgres!.image).toBe(compose.services.postgres!.image)
    // PostgreSQL 16 with pgvector 0.8 or later (LNG-1.1, ADR 0021)
    expect(compose.services.postgres!.image).toMatch(/^pgvector\/pgvector:(0\.(8|9|\d{2,})|[1-9]\d*\.\d+)\.\d+-pg16-trixie@sha256:[0-9a-f]{64}$/)
  })

  test('migrations: all files, then base plus new files, then migrate:check with the production releases (deployments: read only)', () => {
    const job = workflow.jobs.migrations!
    expect(job.permissions).toEqual({ contents: 'read', deployments: 'read' })
    expect(step('migrations', 'Checkout').with).toMatchObject({ 'fetch-depth': 0 })
    // it compares with each state of the file there was, and one without the history would find none
    expect(step('migrations', 'No program that was made with an older .proto file breaks').run).toBe('bun apps/agent-runtime/scripts/proto.ts --since')
    expect(step('migrations', 'Every migration on an empty database').run).toContain('bun packages/db/src/migrate.ts up')
    const base = step('migrations', 'The base commit').run!
    // never the base branch as it is now: it gains migrations while a run waits, and the check would call them deleted
    expect(base).toContain('pull_request) base="HEAD^1"')
    expect(base).not.toContain('origin/')
    expect(base).toContain('git worktree add --detach "$RUNNER_TEMP/base" "$base"')
    const both = step('migrations', "The base commit's migrations, then only this change's new files").run!
    expect(both.indexOf('cd "$RUNNER_TEMP/base" && DATABASE_URL="$SERVER_URL/ci_base" bun packages/db/src/migrate.ts up')).toBeLessThan(both.lastIndexOf('DATABASE_URL="$SERVER_URL/ci_base" bun packages/db/src/migrate.ts up'))
    expect(step('migrations', 'Production releases').run).toBe('bun scripts/deploy/production-releases.ts --out "$RUNNER_TEMP/production-releases.json"')
    const check = step('migrations', 'migrate:check').run!
    expect(check).toContain('--production-releases "$RUNNER_TEMP/production-releases.json"')
    expect(check).toContain('--base-dir "$BASE_DIR"')
    expect(check).toContain('bun run --cwd packages/db migrate:check "${args[@]}"')
    // Only this job may read deployments; no job asks for a write permission.
    for (const [name, other] of Object.entries(workflow.jobs)) {
      if (name !== 'migrations') expect({ name, permissions: other.permissions }).toEqual({ name, permissions: undefined })
    }
    expect(text).not.toMatch(/:\s*write\b/)
  })

  test('web: the staging values of infra/deploy/web-env/staging.json, then web:build', () => {
    const names = workflow.jobs.web!.steps!.map((s) => s.name)
    expect(names.indexOf('Staging build values')).toBeLessThan(names.indexOf('Build the web app'))
    expect(step('web', 'Staging build values').run).toBe('bun scripts/deploy/web-env.ts staging --release "$GITHUB_SHA" --github-env "$GITHUB_ENV"')
    // OPS-02's two domains of staging (the app's and the frames' separate site), repository variables
    expect(step('web', 'Staging build values').env).toEqual({
      NEXGILE_STAGING_DOMAIN: '${{ vars.NEXGILE_STAGING_DOMAIN }}',
      NEXGILE_STAGING_FRAMES_DOMAIN: '${{ vars.NEXGILE_STAGING_FRAMES_DOMAIN }}',
    })
    expect(step('web', 'Build the web app').run).toBe('bun run web:build')
    // OPS-14: the real build's notices, after the build
    expect(names.indexOf("The build's notices")).toBeGreaterThan(names.indexOf('Build the web app'))
    expect(step('web', "The build's notices")).toMatchObject({ env: { NEXGILE_WEB_BUILD_TESTS: '1' }, run: 'bun test ./apps/web/vite-plugins/ ./apps/web/build/__tests__/security-txt.test.ts' })
  })

  test('licenses: bun run licenses:check for the eight cloud entries and the kit for Python, then the collector\'s tests (OPS-14)', () => {
    expect(step('licenses', 'Install dependencies').run).toBe('bun install --frozen-lockfile --ignore-scripts')
    expect(step('licenses', 'Licence policy').run).toBe('bun run licenses:check')
    expect(step('licenses', "The collector's tests").run).toBe('bun test ./scripts/licenses/')
    const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { scripts: Record<string, string> }
    expect(pkg.scripts['licenses:check']).toBe('bun scripts/licenses/collect.ts --entry apps/web --entry apps/platform-api --entry apps/cloud-runner --entry apps/relay --entry apps/own-machine --entry apps/terminal --entry apps/agent-runtime --entry apps/agent-console --entry sdks/python --check')
    // A required check on main once the owner can require one (docs/ci.md, "Required checks")
    expect(readFileSync(join(ROOT, 'docs/ci.md'), 'utf8')).toContain('`Cloud CI / licenses`')
  })

  test('every bun install that runs install scripts has the GITHUB_TOKEN (@vscode/ripgrep downloads through the GitHub API)', () => {
    let checked = 0
    for (const [job, body] of Object.entries(workflow.jobs)) {
      for (const s of body.steps ?? []) {
        if (!s.run || !/\bbun install\b/.test(s.run) || /--ignore-scripts/.test(s.run)) continue
        checked++
        expect({ job, step: s.name, token: s.env?.GITHUB_TOKEN }).toEqual({ job, step: s.name, token: '${{ secrets.GITHUB_TOKEN }}' })
      }
    }
    expect(checked).toBeGreaterThanOrEqual(3)
  })

  test('every script the workflow runs exists, and every shell step parses', () => {
    const scripts = [...text.matchAll(/\b(?:bun|bash) ((?:scripts|infra|packages)\/[\w./-]+\.(?:ts|sh))/g)].map((m) => m[1]!)
    expect(scripts.length).toBeGreaterThan(4)
    for (const script of scripts) expect({ script, exists: existsSync(join(ROOT, script)) }).toEqual({ script, exists: true })
    const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { scripts: Record<string, string> }
    for (const name of ['typecheck:platform', 'cloud:dev', 'cloud:down', 'test:platform', 'web:build']) expect(pkg.scripts[name]).toBeDefined()
    for (const [job, body] of Object.entries(workflow.jobs)) {
      for (const s of body.steps ?? []) {
        if (!s.run) continue
        const r = spawnSync('bash', ['-n'], { input: s.run.replace(/\$\{\{[^}]*\}\}/g, 'X'), encoding: 'utf8' })
        expect({ job, step: s.name, status: r.status, stderr: r.stderr }).toEqual({ job, step: s.name, status: 0, stderr: '' })
      }
    }
    expect(spawnSync('bash', ['-n', join(ROOT, 'infra/api/smoke-test.sh')]).status).toBe(0)
  })

  test('main-health watches pushes of Cloud CI to main', () => {
    expect(WATCHED_WORKFLOWS['Cloud CI']).toEqual({ file: 'cloud-ci.yml', event: 'push' })
    const health = yaml.load(readFileSync(join(ROOT, '.github/workflows/main-health.yml'), 'utf8')) as { on: { workflow_run: { workflows: string[] } } }
    expect(health.on.workflow_run.workflows).toContain('Cloud CI')
  })
})

describe('scripts/ci/stack-env.ts', () => {
  const ENV_LOCAL = [
    'NEXGILE_DEV_PG_PORT=5442',
    'TEST_DATABASE_URL=postgres://nexgile:nexgile-dev@127.0.0.1:${NEXGILE_DEV_PG_PORT}/postgres',
    'DATABASE_URL=postgres://nexgile_app:app-pw@127.0.0.1:${NEXGILE_DEV_PG_PORT}/nexgile',
    'OBJECT_STORAGE_ENDPOINT=http://127.0.0.1:9500',
    'OBJECT_STORAGE_SECRET_ACCESS_KEY=s3-secret-value',
    'PLATFORM_MASTER_KEY=master-key-value',
    '',
  ].join('\n')

  test('hands over TEST_DATABASE_URL and OBJECT_STORAGE_*, resolved, and masks the secret ones first', () => {
    const dir = mkdtempSync(join(tmpdir(), 'nexgile-stack-env-'))
    try {
      writeFileSync(join(dir, '.env.local'), ENV_LOCAL)
      const githubEnv = join(dir, 'github-env')
      const lines: string[] = []
      expect(stackEnvMain(['--github-env', githubEnv], join(dir, '.env.local'), (l) => lines.push(l))).toBe(0)
      expect(readFileSync(githubEnv, 'utf8')).toBe(
        'OBJECT_STORAGE_ENDPOINT=http://127.0.0.1:9500\nOBJECT_STORAGE_SECRET_ACCESS_KEY=s3-secret-value\nTEST_DATABASE_URL=postgres://nexgile:nexgile-dev@127.0.0.1:5442/postgres\n',
      )
      expect(lines).toEqual(['::add-mask::s3-secret-value', '::add-mask::nexgile-dev', 'stack settings for the tests: OBJECT_STORAGE_ENDPOINT, OBJECT_STORAGE_SECRET_ACCESS_KEY, TEST_DATABASE_URL'])
      expect(lines.join('\n')).not.toContain('master-key-value')
      expect(lines.join('\n')).not.toContain('app-pw')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('no .env.local, no TEST_DATABASE_URL, or no --github-env fails', () => {
    const dir = mkdtempSync(join(tmpdir(), 'nexgile-stack-env-'))
    const error = spyOn(console, 'error').mockImplementation(() => {})
    try {
      expect(stackEnvMain(['--github-env', join(dir, 'x')], join(dir, 'missing'), () => {})).toBe(1)
      writeFileSync(join(dir, '.env.local'), 'OBJECT_STORAGE_ENDPOINT=http://x\n')
      expect(stackEnvMain(['--github-env', join(dir, 'x')], join(dir, '.env.local'), () => {})).toBe(1)
      expect(error.mock.calls.at(-1)?.[0]).toContain('has no TEST_DATABASE_URL')
      expect(stackEnvMain([], join(dir, '.env.local'), () => {})).toBe(2)
    } finally {
      error.mockRestore()
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('testKeys and secretsOf', () => {
    const env = { TEST_DATABASE_URL: 'postgres://u:p%40ss@h/postgres', OBJECT_STORAGE_ACCESS_KEY_ID: 'id', OTHER: 'x' }
    expect(testKeys(env)).toEqual(['OBJECT_STORAGE_ACCESS_KEY_ID', 'TEST_DATABASE_URL'])
    expect(secretsOf(env, testKeys(env))).toEqual(['id', 'p@ss'])
  })
})
