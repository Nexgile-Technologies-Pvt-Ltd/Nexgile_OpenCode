/**
 * .github/workflows/test.yml (Tests): the parts other issues depend on. A main run is never
 * cancelled, so main keeps a perf-<os> artifact for the trend report's baseline (DSK-10, docs/ci.md),
 * and the Windows e2e build packs and unpacks with GNU tar (#392).
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import yaml from 'js-yaml'

const ROOT = resolve(import.meta.dir, '../..')
const text = readFileSync(join(ROOT, '.github/workflows/test.yml'), 'utf8')

interface Step { name?: string; run?: string; shell?: string }
const workflow = yaml.load(text) as {
  on: { push: { branches: string[] }; pull_request?: unknown; workflow_dispatch?: unknown }
  concurrency: { group: string; 'cancel-in-progress': string | boolean }
  jobs: Record<string, { steps?: Step[] }>
}
const step = (job: string, name: string): Step => {
  const found = workflow.jobs[job]?.steps?.find(s => s.name === name)
  if (!found) throw new Error(`test.yml: no step "${name}" in job ${job}`)
  return found
}

describe('test.yml', () => {
  test('a pull request cancels its older run; a push to main or a run by hand is never cancelled', () => {
    expect(workflow.on.push.branches).toEqual(['main'])
    expect(workflow.on).toHaveProperty('pull_request')
    expect(workflow.on).toHaveProperty('workflow_dispatch')
    expect(workflow.concurrency.group).toBe('tests-${{ github.workflow }}-${{ github.ref }}')
    expect(workflow.concurrency['cancel-in-progress']).toBe("${{ github.event_name == 'pull_request' }}")
  })

  test('the e2e build is packed and unpacked with --force-local on Windows only (GNU tar reads D: as a host)', () => {
    const forceLocal = 'tar $([ "$RUNNER_OS" = Windows ] && echo --force-local)'
    const pack = step('e2e-build', 'Pack the build')
    const unpack = step('e2e', 'Unpack the build')
    for (const s of [pack, unpack]) {
      expect(s.shell).toBe('bash')
      expect(s.run).toStartWith(forceLocal)
      // Never unconditionally: macOS's bsdtar has no --force-local
      expect(s.run!.replace(forceLocal, '')).not.toContain('--force-local')
    }
    expect(pack.run).toContain('-cf "$RUNNER_TEMP/e2e-build.tar"')
    expect(unpack.run).toContain('-xf "$RUNNER_TEMP/e2e-build.tar"')
  })
})
