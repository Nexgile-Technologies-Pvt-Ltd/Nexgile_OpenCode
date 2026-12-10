/**
 * DSK-02: .github/workflows/windows-signing.yml signs with the self-signed test certificate on GitHub-hosted Windows
 * runners only, with no environment and no secret, and checks, installs and starts what it signed.
 */
import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import yaml from 'js-yaml'
import { checkWorkflow } from '../ci/workflow-rules'

const PATH = join(import.meta.dir, '..', '..', '.github', 'workflows', 'windows-signing.yml')
const text = readFileSync(PATH, 'utf8')
const workflow = yaml.load(text) as { on: Record<string, any>; jobs: Record<string, any> }
/** The workflow without its comments (which explain what it never does) */
const code = JSON.stringify(workflow)
const job = workflow.jobs.sign
const steps = job.steps as Array<{ name?: string; run?: string; if?: string; uses?: string; env?: Record<string, string> }>
const index = (name: RegExp) => steps.findIndex(s => name.test(String(s.name ?? '')))

describe('windows-signing.yml (DSK-02)', () => {
  it('follows the workflow rules', () => {
    expect(checkWorkflow({ path: '.github/workflows/windows-signing.yml', text })).toEqual([])
  })

  it('runs on GitHub-hosted windows-latest (x64) and windows-11-arm (arm64) only, with no environment', () => {
    expect(Object.keys(workflow.jobs)).toEqual(['sign'])
    expect(job['runs-on']).toBe('${{ matrix.os }}')
    expect(job.strategy.matrix.include).toEqual([{ os: 'windows-latest', arch: 'x64' }, { os: 'windows-11-arm', arch: 'arm64' }])
    expect(job.environment).toBeUndefined()
    expect(code).not.toContain('NEXGILE_WIN_RUNNER')
    expect(code).not.toContain('self-hosted')
  })

  it('reads no secret but the job token, and never the release signing settings', () => {
    expect([...code.matchAll(/secrets\.(\w+)/g)].map(m => m[1])).toEqual(['GITHUB_TOKEN'])
    expect(code).not.toMatch(/vars\.|WIN_CSC_LINK|AZURE_CLIENT_SECRET/)
    expect(job.env).toEqual({ NEXGILE_TEST_SIGNING: '1' })
  })

  it('makes the certificate, builds without --release, checks, installs and starts the app, then removes it', () => {
    const order = [/^Make a self-signed/, /^Build, signed/, /^Check signatures/, /^signtool verify/, /^Install \(/, /^Start the installed app/, /^Remove the test certificate/].map(index)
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
    expect(code).not.toContain('--release')
  })

  it('runs by hand, weekly, and when the signing code on main changes', () => {
    expect(Object.keys(workflow.on).sort()).toEqual(['push', 'schedule', 'workflow_dispatch'])
    expect(workflow.on.push.branches).toEqual(['main'])
    expect(workflow.on.push.paths).toContain('scripts/release/signing.ts')
    expect(workflow.on.push.paths).toContain('scripts/release/test-signing.ts')
    expect(workflow.on.push.paths).toContain('.github/workflows/windows-signing.yml')
  })
})
