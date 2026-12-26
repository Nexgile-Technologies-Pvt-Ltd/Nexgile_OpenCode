/**
 * .github/workflows/windows-signing.yml signs with the self-signed test certificate on GitHub-hosted Windows runners
 * only, with no environment and no secret: `sign` checks, installs and starts what it signed (DSK-02), `update` updates
 * it from a local release site through a staged rollout and refuses another publisher's update (DSK-05).
 */
import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import * as yaml from 'js-yaml'
import { checkWorkflow } from '../ci/workflow-rules'

const PATH = join(import.meta.dir, '..', '..', '.github', 'workflows', 'windows-signing.yml')
const text = readFileSync(PATH, 'utf8')
const workflow = yaml.load(text) as { on: Record<string, any>; jobs: Record<string, any> }
/** The workflow without its comments (which explain what it never does) */
const code = JSON.stringify(workflow)
type Step = { name?: string; run?: string; if?: string; uses?: string; id?: string; env?: Record<string, string> }
const job = workflow.jobs.sign
const steps = job.steps as Step[]
const index = (name: RegExp, list: Step[] = steps) => list.findIndex(s => name.test(String(s.name ?? '')))
const MATRIX = [{ os: 'windows-latest', arch: 'x64' }, { os: 'windows-11-arm', arch: 'arm64' }]

describe('windows-signing.yml (DSK-02)', () => {
  it('follows the workflow rules', () => {
    expect(checkWorkflow({ path: '.github/workflows/windows-signing.yml', text })).toEqual([])
  })

  it('runs on GitHub-hosted windows-latest (x64) and windows-11-arm (arm64) only, with no environment', () => {
    expect(Object.keys(workflow.jobs)).toEqual(['sign', 'update'])
    for (const j of Object.values(workflow.jobs)) {
      expect(j['runs-on']).toBe('${{ matrix.os }}')
      expect(j.strategy.matrix.include).toEqual(MATRIX)
      expect(j.environment).toBeUndefined()
      expect(j.env.NEXGILE_TEST_SIGNING).toBe('1')
    }
    expect(code).not.toContain('NEXGILE_WIN_RUNNER')
    expect(code).not.toContain('self-hosted')
  })

  it('reads no secret but the job token, and never the release signing settings', () => {
    expect([...new Set([...code.matchAll(/secrets\.(\w+)/g)].map(m => m[1]))]).toEqual(['GITHUB_TOKEN'])
    expect(code).not.toMatch(/vars\.|WIN_CSC_LINK|AZURE_CLIENT_SECRET/)
    expect(job.env).toEqual({ NEXGILE_TEST_SIGNING: '1' })
  })

  it('makes the certificate, builds without --release, checks, installs and starts the app, then removes it', () => {
    const order = [/^Make a self-signed/, /^Build, signed/, /^Check signatures/, /^signtool verify/, /^Install \(/, /^Start the installed app/, /^Remove the test certificate/].map(n => index(n))
    expect(order.every(i => i >= 0)).toBe(true)
    expect([...order].sort((a, b) => a - b)).toEqual(order)
    expect(steps[order[0]!]!.run).toBe('bun scripts/release/test-signing.ts cert --github-env "$GITHUB_ENV"')
    expect(steps[order[1]!]!.run).toBe('bun run scripts/build.ts --platform=win32 --arch=${{ matrix.arch }}')
    expect(steps[order[2]!]!.run).toBe('bun run scripts/release/verify-signature.ts --platform=win32 --require-signed')
    expect(steps[order[3]!]!.run).toBe('bun scripts/release/test-signing.ts check')
    expect(steps[order[4]!]!.run).toContain("'/S', '/currentuser'")
    expect(steps[order[4]!]!.run).toContain('Get-AuthenticodeSignature')
    expect(steps[order[5]!]!.run).toContain('bun run test:e2e installed-package --retries=0')
    expect(steps[order[5]!]!.env).toMatchObject({ NEXGILE_E2E_APP_EXECUTABLE: '${{ steps.install.outputs.executable }}', NEXGILE_E2E_PACKAGE_TYPE: 'nsis' })
    expect(steps[order[6]!]!.if).toBe("${{ always() && env.NEXGILE_WIN_CERT_SHA1 != '' }}")
    // Test builds only: no build in this workflow uses the release settings
    const builds = Object.values(workflow.jobs).flatMap((j: any) => (j.steps as Step[]).flatMap(st => String(st.run ?? '').split('\n')).filter(line => line.includes('scripts/build.ts')))
    expect(builds.length).toBeGreaterThan(3)
    for (const line of builds) expect(line).not.toContain('--release')
  })

  it('update: signs A and B with the test certificate, publishes them to a local release site and runs the rollout and refusal tests', () => {
    const update = workflow.jobs.update.steps as Step[]
    const order = [/^Make a self-signed/, /^Make a throwaway update key/, /^Build version B$/, /^Build version A$/, /^Start a local release site/, /^Publish A, then B/, /^Install version A/, /^Staged rollout/, /^Uninstall/, /^Build version A expecting another publisher/, /^A refuses B/, /^Stop the release site/].map(n => index(n, update))
    expect(order.every(i => i >= 0)).toBe(true)
    expect([...order].sort((a, b) => a - b)).toEqual(order)
    const step = (n: RegExp) => update[index(n, update)]!
    expect(step(/^Start a local release site/).run).toBe('bun scripts/release/local-release-site.ts start --data "$RUNNER_TEMP/release-site" --github-env "$GITHUB_ENV"')
    expect(step(/^Publish A, then B/).run).toContain('--version "$B" --channel stable --rollout 10')
    expect(step(/^Staged rollout/).run).toContain('-g "follows a staged rollout"')
    expect(step(/^Staged rollout/).env).toMatchObject({ NEXGILE_E2E_PACKAGE_TYPE: 'nsis', NEXGILE_E2E_ROLLOUT_SITE: '${{ env.NEXGILE_SITE_URL }}', NEXGILE_E2E_EXPECT_PUBLISHER_CHECK: '1' })
    expect(step(/^Build version A expecting another publisher/).run).toContain("NEXGILE_WIN_PUBLISHER_NAME='Not The Nexgile Code Publisher' bun run scripts/build.ts")
    expect(step(/^A refuses B/).env).toMatchObject({ NEXGILE_E2E_UPDATE_EXPECT: 'refused-publisher' })
    expect(step(/^Stop the release site/).if).toBe('${{ always() }}')
  })

  it("update: is DSK-16's launch rehearsal, with A and B reporting to a local capture endpoint and a rollout record", () => {
    const update = workflow.jobs.update.steps as Step[]
    const step = (n: RegExp) => update[index(n, update)]!
    const dsn = 'http://rehearsal@127.0.0.1:9700/1'
    expect(index(/^Start the capture endpoint/, update)).toBeLessThan(index(/^Build version B$/, update))
    expect(step(/^Start the capture endpoint/).run).toContain("'scripts/release/release-health.ts', 'capture', '--port', '9700'")
    expect(step(/^Build version B$/).env).toMatchObject({ NEXGILE_SENTRY_DSN: dsn })
    expect(step(/^Build version A$/).env).toMatchObject({ NEXGILE_SENTRY_DSN: dsn })
    // The refusal test's build has no capture endpoint to answer it
    expect(step(/^Build version A expecting another publisher/).env?.NEXGILE_SENTRY_DSN).toBeUndefined()
    expect(step(/^Staged rollout/).env).toMatchObject({
      NEXGILE_E2E_ROLLOUT_RECORD: '${{ runner.temp }}/rehearsal/rollout-record.md',
      NEXGILE_E2E_CAPTURE_ENVELOPES: '${{ runner.temp }}/rehearsal/envelopes.jsonl',
    })
    const record = index(/^The rehearsal's rollout record/, update)
    expect(record).toBe(index(/^Staged rollout/, update) + 1)
    expect(update[record]!.if).toBe('${{ !cancelled() }}')
    expect(update[record]!.run).toContain('GITHUB_STEP_SUMMARY')
    expect(step(/^Stop the release site/).run).toContain('taskkill //F //T //PID "$NEXGILE_CAPTURE_PID"')
  })

  it('runs by hand, weekly, and when the signing code on main changes', () => {
    expect(Object.keys(workflow.on).sort()).toEqual(['push', 'schedule', 'workflow_dispatch'])
    expect(workflow.on.push.branches).toEqual(['main'])
    expect(workflow.on.push.paths).toContain('scripts/release/signing.ts')
    expect(workflow.on.push.paths).toContain('scripts/release/test-signing.ts')
    expect(workflow.on.push.paths).toContain('.github/workflows/windows-signing.yml')
  })
})
