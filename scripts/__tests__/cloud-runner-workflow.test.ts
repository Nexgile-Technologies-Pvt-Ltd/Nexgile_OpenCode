/**
 * .github/workflows/cloud-runner.yml (Cloud runner image, RUN-02) and the image steps it depends on. A main run is
 * never cancelled, so a run that builds, smokes and scans the image can finish while others push (docs/ci.md).
 * The image's Playwright installer runs on Node.js: under Bun its download failed on GitHub's runners with
 * ERR_TLS_CERT_ALTNAME_INVALID. The security job's probe image holds a bundle of the egress gateway and no
 * node_modules, where only `--no-install` keeps Bun from installing a package on the read-only root. The image
 * requires the sandbox, so each smoke starts it with RUN-09's AppArmor profile where the host has AppArmor.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import * as yaml from 'js-yaml'
import { GATEWAY_COMMAND } from '../../infra/runner/security/docker-egress.ts'

const ROOT = resolve(import.meta.dir, '../..')
const workflow = yaml.load(readFileSync(join(ROOT, '.github/workflows/cloud-runner.yml'), 'utf8')) as {
  on: { push: { branches: string[] }; pull_request?: unknown; workflow_dispatch?: unknown }
  concurrency: { group: string; 'cancel-in-progress': string | boolean }
  jobs: Record<string, { steps?: Array<{ name?: string; run?: string }> }>
}
const dockerfile = readFileSync(join(ROOT, 'infra/Dockerfile.runner'), 'utf8')

/** The Dockerfile's RUN instructions, each joined into one line with single spaces, in order */
function runInstructions(text: string): string[] {
  const joined = text.replace(/\\\n/g, ' ')
  return joined.split('\n').filter((line) => /^RUN\s/.test(line)).map((line) => line.replace(/\s+/g, ' ').trim())
}

describe('cloud-runner.yml', () => {
  test('a pull request cancels its older run; a push to main or a run by hand is never cancelled', () => {
    expect(workflow.on.push.branches).toEqual(['main'])
    expect(workflow.on).toHaveProperty('pull_request')
    expect(workflow.on).toHaveProperty('workflow_dispatch')
    expect(workflow.concurrency.group).toBe('cloud-runner-${{ github.ref }}')
    expect(workflow.concurrency['cancel-in-progress']).toBe("${{ github.event_name == 'pull_request' }}")
  })

  test('the security job builds a probe image without node_modules, so the gateway runs with --no-install', () => {
    const build = workflow.jobs.security?.steps?.find((step) => step.name === 'Build the probe image')
    expect(build?.run).toContain('FROM oven/bun:')
    expect(build?.run).not.toContain('node_modules')
    expect(GATEWAY_COMMAND[0]).toBe('run')
    expect(GATEWAY_COMMAND).toContain('--no-install')
  })
})

describe('the kill-switch job (OPS-16 AC2)', () => {
  const job = (workflow.jobs as Record<string, { env?: Record<string, string>; if?: string; steps?: Array<{ name?: string; run?: string; uses?: string; with?: Record<string, unknown> }> }>)['kill-switch']!
  const steps = job.steps ?? []
  const at = (name: string) => steps.findIndex((step) => step.name === name)

  test('runs the task kill switch case against cloud:dev with workspaces in containers of the image it builds', () => {
    expect(job.env).toEqual({ RUNNER_IMAGE: 'nexgile/cloud-runner:dev', NEXGILE_DEV_RUNNERS: 'provider' })
    expect(job.if).toContain("inputs.jobs == 'kill-switch'")
    const build = steps[at('Build the image')]!
    expect(build.with).toMatchObject({ file: 'infra/Dockerfile.runner', tags: '${{ env.RUNNER_IMAGE }}', load: true, 'cache-from': 'type=gha,scope=cloud-runner-amd64' })
    expect(steps[at('Load the AppArmor profile')]!.run).toBe('sudo infra/runner/security/load-apparmor.sh --require')
    expect(steps[at('Start the local stack (runner containers)')]!.run).toBe('bun run cloud:dev --detach')
    expect(steps[at('Task kill switch (Chromium)')]!.run).toBe('bun run test:e2e:web -- --project=chromium --grep "the task kill switch"')
    // The image exists and the profile is loaded before the stack starts; the case runs after it
    expect(at('Build the image')).toBeLessThan(at('Start the local stack (runner containers)'))
    expect(at('Load the AppArmor profile')).toBeLessThan(at('Start the local stack (runner containers)'))
    expect(at('Start the local stack (runner containers)')).toBeLessThan(at('Task kill switch (Chromium)'))
    // The grep names a describe block that exists, so the job cannot pass by running nothing
    expect(readFileSync(join(ROOT, 'apps/web/e2e/reconnect.e2e.ts'), 'utf8')).toContain("test.describe('the task kill switch', () => {")
  })

  test('the stack stops and the artifacts are scanned for secrets before they are uploaded, whatever the result', () => {
    expect(steps[at('Stop the local stack')]).toMatchObject({ if: 'always()', run: 'bun run cloud:down || true' })
    expect(steps[at('Scan the logs, traces and reports for secrets')]!.run).toContain('--env-file infra/.env.local --public-from infra/.env.example')
    expect(steps[at('Upload the report, traces and stack logs')]).toMatchObject({ if: "always() && steps.secret-scan.outcome == 'success'" })
  })
})

describe('the image smokes and AppArmor', () => {
  const image = workflow.jobs.image?.steps ?? []
  const smokes: Array<[string, string]> = [['Smoke test', 'bash infra/runner/smoke-test.sh'], ['Browser smoke', 'bash infra/runner/browser-smoke.sh']]

  test('each smoke step loads RUN-09\'s AppArmor profile before it starts the runner (the image requires the sandbox)', () => {
    for (const [name, script] of smokes) {
      const run = image.find((step) => step.name === name)?.run ?? ''
      const load = run.indexOf('sudo infra/runner/security/load-apparmor.sh --require')
      expect(load).toBeGreaterThanOrEqual(0)
      expect(run.indexOf(script)).toBeGreaterThan(load)
    }
  })

  test('the smoke scripts read AppArmor\'s module flag, not the profile list only root may read', () => {
    for (const [, script] of smokes) {
      const text = readFileSync(join(ROOT, script.replace('bash ', '')), 'utf8')
      expect(text).toContain('/sys/module/apparmor/parameters/enabled')
      expect(text).toContain('--security-opt apparmor=nexgile-runner --entrypoint true')
      expect(text).not.toContain('/sys/kernel/security/apparmor/profiles')
    }
  })
})

describe('infra/Dockerfile.runner', () => {
  const runs = runInstructions(dockerfile)
  const nodeLayer = runs.findIndex((run) => run.includes('ln -s /opt/node/bin/node /usr/local/bin/node'))
  const playwrightLayer = runs.findIndex((run) => run.includes('playwright/cli.js install'))

  test('Playwright\'s installer and its executable lookup run on the image\'s Node.js, installed before them', () => {
    expect(nodeLayer).toBeGreaterThanOrEqual(0)
    expect(playwrightLayer).toBeGreaterThan(nodeLayer)
    const playwright = runs[playwrightLayer]!
    expect(playwright).toContain('/usr/local/bin/node node_modules/playwright/cli.js install --with-deps chromium')
    expect(playwright).toContain(`/usr/local/bin/node -e 'console.log(require("playwright-core").chromium.executablePath())'`)
    expect(playwright).not.toMatch(/\bbun (node_modules\/playwright\/cli\.js|-e)/)
  })

  test('the Node.js layer leaves out the npm, npx and corepack it ships: nothing runs them, and npm\'s own cross-spawn failed the image scan (OPS-03)', () => {
    const node = runs[nodeLayer]!
    expect(node).toMatch(/rm -rf \/opt\/node\/lib\/node_modules\/npm \/opt\/node\/lib\/node_modules\/corepack \/opt\/node\/bin\/npm \/opt\/node\/bin\/npx \/opt\/node\/bin\/corepack;/)
    // The headers stay for native add-ons that a project builds, but for OpenSSL's of other platforms
    expect(node).toContain('/opt/node/include/node/openssl/archs')
    // A later Node.js that bundles another module fails the build instead of shipping it unscanned
    expect(node).toContain('test "$(ls /opt/node/lib/node_modules | wc -l)" = 0;')
    expect(node.indexOf('/opt/node/bin/corepack;')).toBeLessThan(node.indexOf('ln -s /opt/node/bin/node /usr/local/bin/node'))
    // Only `node` is linked onto PATH
    expect(dockerfile).not.toMatch(/ln -s \/opt\/node\/bin\/(?!node )/)
    expect(dockerfile).not.toMatch(/ENV PATH=[^\n]*\/opt\/node\/bin/)
  })

  test('runInstructions joins continued lines and keeps the order', () => {
    expect(runInstructions('FROM x\nRUN a; \\\n    b\nENV Y=1\nRUN c\n')).toEqual(['RUN a; b', 'RUN c'])
  })
})
