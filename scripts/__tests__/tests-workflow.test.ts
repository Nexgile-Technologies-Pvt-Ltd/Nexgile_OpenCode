/**
 * .github/workflows/test.yml (Tests): the parts other issues depend on. A main run is never
 * cancelled, so main keeps a perf-<os> artifact for the trend report's baseline (DSK-10, docs/ci.md),
 * macOS end-to-end runs nightly and by hand only (DSK-12 step 8),
 * shard 1 measures runtime performance before the shard's tests (a shard that runs out of time still
 * has the numbers), and the Windows e2e build packs and unpacks with GNU tar (#392).
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import * as yaml from 'js-yaml'

const ROOT = resolve(import.meta.dir, '../..')
const text = readFileSync(join(ROOT, '.github/workflows/test.yml'), 'utf8')

interface Step { name?: string; id?: string; uses?: string; if?: string; run?: string; shell?: string; env?: Record<string, string>; 'continue-on-error'?: boolean; 'timeout-minutes'?: number; with?: { path?: string } }
const workflow = yaml.load(text) as {
  on: { push: { branches: string[] }; pull_request?: unknown; workflow_dispatch?: unknown; schedule?: { cron: string }[] }
  concurrency: { group: string; 'cancel-in-progress': string | boolean }
  jobs: Record<string, { if?: string; services?: Record<string, { image: string }>; steps?: Step[]; strategy?: { matrix: Record<string, unknown> }; 'continue-on-error'?: string | boolean }>
}
const step = (job: string, name: string): Step => {
  const found = workflow.jobs[job]?.steps?.find(s => s.name === name)
  if (!found) throw new Error(`test.yml: no step "${name}" in job ${job}`)
  return found
}

describe('test.yml', () => {
  test('a pull request cancels its older run; a push to main, the nightly run or a run by hand is never cancelled', () => {
    expect(workflow.on.push.branches).toEqual(['main'])
    expect(workflow.on).toHaveProperty('pull_request')
    expect(workflow.on).toHaveProperty('workflow_dispatch')
    // The nightly run waits in a group of its own: a newer push waiting on main would otherwise drop it
    expect(workflow.concurrency.group).toBe("tests-${{ github.workflow }}-${{ github.ref }}${{ github.event_name == 'schedule' && '-nightly' || '' }}")
    expect(workflow.concurrency['cancel-in-progress']).toBe("${{ github.event_name == 'pull_request' }}")
  })

  test('every job that installs gives bun install 10 minutes and a second try (a macOS e2e install hung 44 minutes)', () => {
    for (const job of ['unit', 'e2e-build', 'e2e']) {
      const first = step(job, 'Install dependencies')
      const second = step(job, 'Install dependencies (second try)')
      expect({ job, id: first.id, run: first.run, limit: first['timeout-minutes'], goesOn: first['continue-on-error'] })
        .toEqual({ job, id: 'install', run: 'bun install --frozen-lockfile', limit: 10, goesOn: true })
      expect({ job, if: second.if, run: second.run, limit: second['timeout-minutes'], goesOn: second['continue-on-error'] })
        .toEqual({ job, if: "steps.install.outcome != 'success'", run: 'bun install --frozen-lockfile', limit: 10, goesOn: undefined })
      const steps = workflow.jobs[job]!.steps!
      expect(steps.indexOf(second)).toBe(steps.indexOf(first) + 1)
    }
  })

  test('macOS end-to-end runs nightly and by hand; pushes and pull requests run it on Linux and Windows (DSK-12 step 8)', () => {
    expect(workflow.on.schedule).toEqual([{ cron: '41 3 * * *' }])
    const allThree = '["ubuntu-latest", "macos-latest", "windows-latest"]'
    const nightlyOrByHand = "(github.event_name == 'schedule' || github.event_name == 'workflow_dispatch')"
    for (const job of ['e2e-build', 'e2e', 'merge-reports', 'perf-report']) {
      expect({ job, os: workflow.jobs[job]!.strategy!.matrix.os }).toEqual({ job, os: `\${{ fromJSON(${nightlyOrByHand} && '${allThree}' || '["ubuntu-latest", "windows-latest"]') }}` })
    }
    // The unit job keeps macOS on every push and pull request
    expect(String(workflow.jobs.unit!.strategy!.matrix.os)).toContain(`'${allThree}'`)
  })

  test('a macOS unit failure fails the run like a Linux one; only Windows stays advisory (DSK-12, DSK-06)', () => {
    // By image name, so the by-hand images count with their OS: macos-15-intel fails the run, windows-11-arm does not
    expect(workflow.jobs.unit!['continue-on-error']).toBe("${{ startsWith(matrix.os, 'windows') }}")
  })

  // FND-02: `bun run typecheck:all` runs to completion on windows-latest, where `bun run` uses Bun Shell
  test('the Windows unit job type checks every package in the nightly run and by hand, after the tests, also when they failed', () => {
    const typecheck = step('unit', 'Type check every package (Windows, nightly and by hand)')
    expect(typecheck.run).toBe('bun run typecheck:all')
    expect(typecheck.if).toBe("${{ !cancelled() && runner.os == 'Windows' && matrix.part == 2 && (github.event_name == 'schedule' || github.event_name == 'workflow_dispatch') }}")
    const steps = workflow.jobs.unit!.steps!
    expect(steps.indexOf(typecheck)).toBeGreaterThan(steps.indexOf(step('unit', 'Run this part of the tests')))
  })

  // Run 52878227212 (31 Dec): the one Linux job was stopped at 60 minutes with 956 of 6,811 files done
  test('the unit tests run in parts: the job name, the list of parts and the step name the same count, on arm64 too', () => {
    const arm64 = (yaml.load(readFileSync(join(ROOT, '.github/workflows/linux-packages.yml'), 'utf8')) as { jobs: Record<string, unknown> }).jobs['unit-arm64']
    for (const [job, name, minutes, run] of [
      [workflow.jobs.unit, 'Unit tests (${{ matrix.os }}, part ${{ matrix.part }}/6)', "${{ matrix.os == 'ubuntu-latest' && 60 || 90 }}", step('unit', 'Run this part of the tests').run],
      [arm64, 'Unit tests (ubuntu-24.04-arm, part ${{ matrix.part }}/6)', 60, (arm64 as { steps: Step[] }).steps.find(s => s.name === 'Unit tests')?.run],
    ] as const) {
      const unit = job as { name: string; 'timeout-minutes': number | string; strategy: { 'fail-fast': boolean; matrix: { part: number[] } } }
      expect(unit).toMatchObject({ name, 'timeout-minutes': minutes, strategy: { 'fail-fast': false, matrix: { part: [1, 2, 3, 4, 5, 6] } } })
      // a pipe into the saved output must not hide the exit code
      expect(run).toMatch(/set -o pipefail\nbun scripts\/ci\/unit-part\.ts \$\{\{ matrix\.part \}\}\/6 "\$RUNNER_TEMP\/failing-test-files\.txt" 2>&1 \| tee /)
    }
    // Two parts of one system must not write over each other's list of what is red
    expect(workflow.jobs.unit!.steps!.find(s => s.name === 'Upload the failing test files')!.with).toMatchObject({ name: 'unit-failures-${{ matrix.os }}-${{ matrix.part }}' })
  })

  test('LNG-1: the score of the Knowledge search is measured in the nightly run and by hand, with the real model and the database of infra/compose.yaml', () => {
    const job = workflow.jobs['search-score']!
    expect(job.if).toBe("${{ (github.event_name == 'schedule' || github.event_name == 'workflow_dispatch') && (!inputs.unit-os || inputs.unit-os == 'all') }}")
    const compose = yaml.load(readFileSync(join(ROOT, 'infra/compose.yaml'), 'utf8')) as { services: Record<string, { image: string }> }
    expect(job.services!.postgres!.image).toBe(compose.services.postgres!.image)
    const ask = step('search-score', 'Ask the 60 questions')
    // a pipe into the summary must not hide the exit code
    expect(ask.run).toContain('set -o pipefail\nbun scripts/knowledge-search-eval.ts --check | tee')
    const steps = job.steps!
    expect(steps.indexOf(step('search-score', 'Get the models (their checksums are checked)'))).toBe(steps.indexOf(ask) - 1)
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

  test('shard 1 of each OS runs performance.e2e.ts first and on its own; the sharded run leaves it out', () => {
    const steps = workflow.jobs.e2e!.steps!
    const names = steps.map(s => s.name)
    const measure = step('e2e', 'Measure runtime performance')
    const runs = [step('e2e', 'Run end-to-end tests (Linux)'), step('e2e', 'Run end-to-end tests (macOS, Windows)')]
    // Before the sharded tests, after the build is unpacked
    expect(names.indexOf('Measure runtime performance')).toBeGreaterThan(names.indexOf('Unpack the build'))
    for (const run of runs) expect(names.indexOf('Measure runtime performance')).toBeLessThan(names.indexOf(run.name))
    expect(measure.if).toBe("matrix.shard == 1 && (!inputs.e2e-files || contains(inputs.e2e-files, 'performance.e2e.ts'))")
    expect(measure.run).toContain('bun run test:e2e -- performance.e2e.ts --reporter=list,github --output="$RUNNER_TEMP/performance-results"')
    expect(measure.run).toContain('xvfb-run')
    expect(measure.env).toEqual({ NEXGILE_PERF_REPORT: '${{ runner.temp }}/perf/performance.json' })
    for (const run of runs) {
      expect(run.env?.NEXGILE_E2E_SKIP_PERFORMANCE).toBe('1')
      expect(run.env).not.toHaveProperty('NEXGILE_PERF_REPORT')
      expect(run.run).toContain('--shard=${{ matrix.shard }}/10')
    }
  })

  // Run 46730050153 (1 Dec): every shard of 4 reached the 45-minute limit; docs/ci.md "Shards"
  test('the shard list, the job name and both run steps name the same shard count', () => {
    const e2e = workflow.jobs.e2e as unknown as { name: string; strategy: { matrix: { shard: number[] } } }
    const shards = e2e.strategy.matrix.shard
    expect(shards).toEqual(Array.from({ length: 10 }, (_, i) => i + 1))
    expect(e2e.name).toBe(`End-to-end (\${{ matrix.os }}, shard \${{ matrix.shard }}/${shards.length})`)
    for (const name of ['Run end-to-end tests (Linux)', 'Run end-to-end tests (macOS, Windows)']) {
      expect(step('e2e', name).run).toContain(`--shard=\${{ matrix.shard }}/${shards.length} `)
    }
  })

  // Run 46926933968 (2 Dec): the Office exports in artifacts-export.e2e.ts and artifacts-rtl-and-fit.e2e.ts failed with "spawn uv ENOENT"
  test('the e2e job installs uv before its tests, with the same pinned action as the unit job', () => {
    const steps = workflow.jobs.e2e!.steps!
    const setupUv = (job: string) => workflow.jobs[job]!.steps!.find(s => s.uses?.startsWith('astral-sh/setup-uv@'))
    expect(setupUv('e2e')?.uses).toMatch(/^astral-sh\/setup-uv@[0-9a-f]{40}$/)
    expect(setupUv('e2e')?.uses).toBe(setupUv('unit')!.uses!)
    for (const name of ['Measure runtime performance', 'Run end-to-end tests (Linux)', 'Run end-to-end tests (macOS, Windows)']) {
      expect(steps.indexOf(setupUv('e2e')!)).toBeLessThan(steps.indexOf(step('e2e', name)))
    }
  })

  // Run 46998633348 (3 Dec): hooks-json.e2e.ts:188 failed with "pnpm: command not found" on the Ubuntu runner
  test('the e2e job installs a pinned pnpm before its tests', () => {
    const steps = workflow.jobs.e2e!.steps!
    const pnpm = step('e2e', 'Install pnpm')
    expect(pnpm.run).toMatch(/^npm install -g pnpm@\d+\.\d+\.\d+$/)
    for (const name of ['Measure runtime performance', 'Run end-to-end tests (Linux)', 'Run end-to-end tests (macOS, Windows)']) {
      expect(steps.indexOf(pnpm)).toBeLessThan(steps.indexOf(step('e2e', name)))
    }
  })

  test('a failed performance run does not stop the shard, but fails the job at the end with its traces kept', () => {
    const steps = workflow.jobs.e2e!.steps!
    const measure = step('e2e', 'Measure runtime performance')
    expect(measure.id).toBe('runtime-performance')
    expect(measure['continue-on-error']).toBe(true)
    const fail = step('e2e', 'Fail when runtime performance failed')
    expect(fail.if).toBe("steps.runtime-performance.outcome == 'failure'")
    expect(fail.run).toContain('exit 1')
    expect(steps.at(-1)).toBe(fail)
    const upload = step('e2e', 'Upload test output')
    expect(upload.if).toBe("failure() || steps.runtime-performance.outcome == 'failure'")
    expect(upload.with?.path).toContain('${{ runner.temp }}/performance-results/')
    // The numbers are uploaded whatever happened
    expect(step('e2e', 'Keep the performance numbers').if).toBe('always()')
  })
})
