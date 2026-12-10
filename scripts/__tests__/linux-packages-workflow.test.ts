/**
 * DSK-03: .github/workflows/linux-packages.yml and its scripts.
 *
 * - The workflow rules (scripts/ci/linux-packages.ts `linuxPackagesWorkflowProblems`),
 *   each broken in a fixture YAML, and the real workflow passing them.
 * - The install matrix equals the supported distributions (SUPPORTED_LINUX_IMAGES),
 *   arm64 cells run on the native arm64 runner, and the Release workflow calls it.
 * - Build B's version, and the tamper and wrong-key checks of the `signatures` job
 *   (real gpg and rpm; skipped with the reason printed when they are not installed).
 */

import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { spawnSync } from 'child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join, resolve } from 'path'
import yaml from 'js-yaml'
import { linuxPackagesWorkflowProblems, nextTestVersion, SUPPORTED_LINUX_IMAGES, supportedLinuxCells } from '../ci/linux-packages'
import { releaseTagProblem } from '../check-version'
import { changeOneByte, runSignatureChecks } from '../ci/linux-signature-checks'
import { RPM_V4_FORMAT_DEFINE } from '../release/linux-signing'

const ROOT = resolve(import.meta.dir, '../..')
const WORKFLOW = join(ROOT, '.github/workflows/linux-packages.yml')
const workflowText = readFileSync(WORKFLOW, 'utf-8')
const workflow = yaml.load(workflowText) as Record<string, any>

/** A small workflow that follows every rule; each fixture below breaks one. */
const GOOD = `
name: Linux packages
on:
  workflow_dispatch:
  schedule:
    - cron: "23 3 * * 1"
  workflow_call:
    inputs:
      release-artifacts:
        type: boolean
permissions:
  contents: read
jobs:
  build:
    runs-on: ubuntu-latest
    timeout-minutes: 30
    steps:
      - run: bun scripts/ci/linux-packages.ts throwaway-key
  install:
    needs: build
    runs-on: ubuntu-latest
    timeout-minutes: 30
    strategy:
      fail-fast: false
      matrix:
        include:
          - { image: "ubuntu:24.04", format: deb, arch: x64 }
    steps:
      - run: echo install
`

const problems = (text: string) => linuxPackagesWorkflowProblems(yaml.load(text))

describe('linux-packages.yml rules', () => {
  it('the fixture that follows every rule has no problems', () => {
    expect(problems(GOOD)).toEqual([])
  })

  it('the real workflow has no problems', () => {
    expect(linuxPackagesWorkflowProblems(workflow)).toEqual([])
  })

  it('fails without top-level permissions', () => {
    expect(problems(GOOD.replace('permissions:\n  contents: read\n', ''))).toEqual(['no top-level permissions'])
  })

  it('fails when a job has no timeout-minutes', () => {
    const text = GOOD.replace('  build:\n    runs-on: ubuntu-latest\n    timeout-minutes: 30\n', '  build:\n    runs-on: ubuntu-latest\n')
    expect(problems(text)).toEqual(['job build: no timeout-minutes'])
  })

  it('fails when the matrix has fail-fast true or no fail-fast at all (GitHub defaults it to true)', () => {
    expect(problems(GOOD.replace('fail-fast: false', 'fail-fast: true'))).toEqual(['job install: strategy.fail-fast is not false'])
    expect(problems(GOOD.replace('      fail-fast: false\n', ''))).toEqual(['job install: strategy.fail-fast is not false'])
    // A string "false" is not the boolean GitHub needs
    expect(problems(GOOD.replace('fail-fast: false', 'fail-fast: "false"'))).toEqual(['job install: strategy.fail-fast is not false'])
  })

  const readsKey = (expression: string) =>
    GOOD.replace('      - run: bun scripts/ci/linux-packages.ts throwaway-key\n', `      - run: bun run scripts/build.ts\n        env:\n          NEXGILE_LINUX_GPG_PRIVATE_KEY: \${{ ${expression} }}\n`)

  it('fails when a job that schedule or workflow_dispatch can start reads the release key', () => {
    const expected = ['job build: reads the release key, but schedule or workflow_dispatch can start this workflow']
    expect(problems(readsKey('secrets.NEXGILE_LINUX_GPG_PRIVATE_KEY'))).toEqual(expected)
    expect(problems(readsKey("secrets['NEXGILE_LINUX_GPG_PRIVATE_KEY']"))).toEqual(expected)
    expect(problems(readsKey('secrets.NEXGILE_LINUX_GPG_PASSPHRASE'))).toEqual(expected)
    expect(problems(readsKey("inputs.release && secrets.NEXGILE_LINUX_GPG_PRIVATE_KEY || ''"))).toEqual(expected)
  })

  it('the update key (DSK-15) is a release key too', () => {
    const expected = ['job build: reads the release key, but schedule or workflow_dispatch can start this workflow']
    expect(problems(readsKey('secrets.NEXGILE_UPDATE_SIGNING_KEY'))).toEqual(expected)
    expect(problems(readsKey('secrets[\'NEXGILE_UPDATE_SIGNING_KEY\']'))).toEqual(expected)
    expect(problems(readsKey('env.NEXGILE_UPDATE_SIGNING_KEY'))).toEqual([])
    expect(workflowText).not.toContain('secrets.NEXGILE_UPDATE_SIGNING_KEY')
  })

  it('a schedule alone or workflow_dispatch alone is enough to forbid the key', () => {
    const scheduleOnly = readsKey('secrets.NEXGILE_LINUX_GPG_PRIVATE_KEY').replace(/on:\n[\s\S]*?permissions:/, 'on:\n  schedule:\n    - cron: "0 0 * * 1"\npermissions:')
    expect(problems(scheduleOnly)).toHaveLength(1)
    const dispatchOnly = readsKey('secrets.NEXGILE_LINUX_GPG_PRIVATE_KEY').replace(/on:\n[\s\S]*?permissions:/, 'on: workflow_dispatch\npermissions:')
    expect(problems(dispatchOnly)).toHaveLength(1)
    const listForm = readsKey('secrets.NEXGILE_LINUX_GPG_PRIVATE_KEY').replace(/on:\n[\s\S]*?permissions:/, 'on: [workflow_call, workflow_dispatch]\npermissions:')
    expect(problems(listForm)).toHaveLength(1)
  })

  it('a workflow only the Release workflow can call may read the key', () => {
    const callOnly = readsKey('secrets.NEXGILE_LINUX_GPG_PRIVATE_KEY').replace(/on:\n[\s\S]*?permissions:/, 'on:\n  workflow_call:\npermissions:')
    expect(problems(callOnly)).toEqual([])
  })

  it('fails when a job hands every secret on (secrets: inherit)', () => {
    const text = GOOD.replace('  install:\n', '  nested:\n    uses: ./.github/workflows/other.yml\n    secrets: inherit\n  install:\n')
    expect(problems(text)).toEqual(['job nested: passes every secret on (secrets: inherit)'])
  })

  it('other secrets, and the throwaway key in the environment, are fine', () => {
    const text = GOOD.replace('      - run: echo install\n', '      - run: echo install\n        env:\n          GITHUB_TOKEN: ${{ secrets.GITHUB_TOKEN }}\n          NEXGILE_LINUX_GPG_PRIVATE_KEY: ${{ env.NEXGILE_LINUX_GPG_PRIVATE_KEY }}\n')
    expect(problems(text)).toEqual([])
  })

  it('a file that is not a workflow is reported, not accepted', () => {
    expect(linuxPackagesWorkflowProblems('just text')).toEqual(['the workflow is not a YAML map'])
    expect(problems('name: x\npermissions: {}\n')).toEqual(['no jobs'])
  })
})

describe('linux-packages.yml matrix and wiring', () => {
  const jobs = workflow.jobs as Record<string, any>

  it('the install matrix is exactly the supported distributions, formats and architectures', () => {
    const key = (c: { image: string; format: string; arch: string }) => `${c.format} ${c.image} ${c.arch}`
    const inWorkflow = (jobs.install.strategy.matrix.include as { image: string; format: string; arch: string }[]).map(key)
    expect(inWorkflow).toEqual(supportedLinuxCells().map(key))
    expect(new Set(inWorkflow).size).toBe(inWorkflow.length)
  })

  it('supports what DSK-03 lists: every .deb and .rpm image on both architectures, Arch on x64 only', () => {
    expect(SUPPORTED_LINUX_IMAGES.deb.map(i => i.image)).toEqual(['ubuntu:22.04', 'ubuntu:24.04', 'ubuntu:26.04', 'debian:12', 'debian:13'])
    expect(SUPPORTED_LINUX_IMAGES.rpm.map(i => i.image)).toEqual(['fedora:44', 'fedora:45', 'registry.access.redhat.com/ubi9/ubi', 'opensuse/leap:16.0'])
    for (const { arches } of [...SUPPORTED_LINUX_IMAGES.deb, ...SUPPORTED_LINUX_IMAGES.rpm]) expect(arches).toEqual(['x64', 'arm64'])
    expect(SUPPORTED_LINUX_IMAGES.pacman).toEqual([{ image: 'archlinux:latest', arches: ['x64'] }])
    expect(supportedLinuxCells()).toHaveLength(19)
  })

  it('arm64 runs natively on ubuntu-24.04-arm in every job that has an arm64 side', () => {
    expect(jobs.install['runs-on']).toBe("${{ matrix.arch == 'arm64' && 'ubuntu-24.04-arm' || 'ubuntu-latest' }}")
    for (const name of ['build', 'appimage']) {
      const include = jobs[name].strategy.matrix.include as { arch: string; runner: string }[]
      expect(include.map(e => e.arch).sort()).toEqual(['arm64', 'x64'])
      expect(include.find(e => e.arch === 'arm64')!.runner).toBe('ubuntu-24.04-arm')
      expect(jobs[name]['runs-on']).toBe('${{ matrix.runner }}')
    }
    expect(jobs['unit-arm64']['runs-on']).toBe('ubuntu-24.04-arm')
    // The cell and the unit job print the machine type, so the log shows aarch64
    expect(JSON.stringify(jobs.install.steps)).toContain('uname -m')
    expect(JSON.stringify(jobs['unit-arm64'].steps)).toContain('uname -m')
    // Set up as test.yml's unit job: Chromium (the first CI run failed BRW-09's run_journeys test without it) and uv
    const steps = jobs['unit-arm64'].steps as Array<{ uses?: string; run?: string }>
    const unit = (yaml.load(readFileSync(join(ROOT, '.github/workflows/test.yml'), 'utf-8')) as { jobs: Record<string, { steps: Array<{ uses?: string; run?: string }> }> }).jobs.unit!
    const before = (list: Array<{ uses?: string; run?: string }>, match: (step: { uses?: string; run?: string }) => boolean) => {
      const at = list.findIndex(match)
      return at >= 0 && at < list.findIndex(step => step.run?.includes('bun run test') ?? false)
    }
    for (const list of [unit.steps, steps]) {
      expect(before(list, step => step.run === 'npx playwright install --with-deps chromium')).toBe(true)
      expect(before(list, step => step.uses?.startsWith('astral-sh/setup-uv@') ?? false)).toBe(true)
    }
  })

  it('the AppImage job uses ubuntu-24.04 with FUSE 2 (libfuse2t64)', () => {
    expect(jobs.appimage.strategy.matrix.include.find((e: { arch: string }) => e.arch === 'x64').runner).toBe('ubuntu-24.04')
    expect(JSON.stringify(jobs.appimage.steps)).toContain('libfuse2t64')
  })

  it('the AppArmor job installs build A\'s .deb on the ubuntu-24.04 host with user namespaces blocked, and runs the app with its sandbox', () => {
    const job = jobs.apparmor
    expect(job.needs).toBe('build')
    expect(job.strategy.matrix.include).toEqual([{ arch: 'x64', runner: 'ubuntu-24.04' }, { arch: 'arm64', runner: 'ubuntu-24.04-arm' }])
    const runs = (job.steps as Array<{ run?: string; env?: Record<string, string> }>).map(s => s.run ?? '').join('\n')
    expect(runs).toContain('sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=1')
    expect(runs).toContain('"$RUNNER_TEMP/pkgs/a/Nexgile-Code-${{ matrix.arch }}.deb"')
    expect(runs).not.toContain('docker run')
    const test = (job.steps as Array<{ run?: string; env?: Record<string, string> }>).find(s => s.run?.includes('test:e2e installed-package'))!
    expect(test.run).toContain('-g "AppArmor|')
    expect(test.env).toMatchObject({ NEXGILE_E2E_APPARMOR: '1', NEXGILE_E2E_CHROMIUM_SANDBOX: '1', NEXGILE_E2E_PACKAGE_TYPE: 'deb', NEXGILE_E2E_APP_EXECUTABLE: '/opt/nexgile-code/nexgile-code' })
    // Playwright starts every Electron on Linux with --no-sandbox unless it is given chromiumSandbox: the launcher must
    // pass it when NEXGILE_E2E_CHROMIUM_SANDBOX=1, or the app never runs with Chromium's sandbox here
    const launcher = readFileSync(join(ROOT, 'apps/electron/e2e/support/app.ts'), 'utf-8')
    expect(launcher).toContain("const chromiumSandbox = process.platform === 'linux' && process.env.NEXGILE_E2E_CHROMIUM_SANDBOX === '1'")
    expect(launcher).toContain('...(chromiumSandbox ? { chromiumSandbox: true } : {}),')
  })

  it('the update-refusals job (DSK-15) installs A and checks it refuses B with a changed byte and with a list copied from another release', () => {
    const job = jobs['update-refusals']
    expect(job.needs).toBe('build')
    // The Release run's A trusts only the release's update keys, so it would refuse these for the signature alone
    expect(job.if).toBe('${{ !inputs.release-artifacts }}')
    expect(job['runs-on']).toBe('ubuntu-latest')
    expect(job.strategy.matrix.include).toEqual([
      { expect: 'refused-hash', folder: 'b-changed-byte' },
      { expect: 'refused-copied-list', folder: 'b-copied-list' },
    ])
    const cell = (job.steps as Array<{ run?: string; env?: Record<string, string> }>).find(s => s.run?.includes('linux-package-cell.sh'))!
    expect(cell.run).toContain('ubuntu:24.04')
    expect(cell.run).toContain('bash scripts/ci/linux-package-cell.sh deb /pkgs/a "/pkgs/$CELL_UPDATE_FOLDER"')
    expect(cell.run).toContain('-e CELL_UPDATE_EXPECT')
    expect(cell.env).toEqual({ CELL_UPDATE_EXPECT: '${{ matrix.expect }}', CELL_UPDATE_FOLDER: '${{ matrix.folder }}' })
    // The build job makes both folders on x64 with the run's throwaway update key, never with the Release run's build
    const make = (jobs.build.steps as Array<{ name?: string; if?: string; run?: string }>).find(s => s.run?.includes('update-variants.ts'))!
    expect(make.if).toBe("${{ !inputs.release-artifacts && matrix.arch == 'x64' }}")
    for (const { expect: expected, folder } of job.strategy.matrix.include as { expect: string; folder: string }[]) {
      expect(make.run).toContain(`"$RUNNER_TEMP/variants/${folder}" `)
      // The cell and the e2e test know each expectation
      expect(readFileSync(join(ROOT, 'scripts/ci/linux-package-cell.sh'), 'utf-8')).toMatch(new RegExp(`case "\\$update_expect" in [^)]*\\|${expected}[|)]`))
      expect(readFileSync(join(ROOT, 'apps/electron/e2e/installed-package.e2e.ts'), 'utf-8')).toContain(`'${expected}': '`)
    }
    expect(make.run).toContain('changed-byte "$RUNNER_TEMP/pkgs/b" "$RUNNER_TEMP/variants/b-changed-byte" --formats deb')
    expect(make.run).toContain('copied-list "$RUNNER_TEMP/pkgs/a" "$RUNNER_TEMP/pkgs/b" "$RUNNER_TEMP/variants/b-copied-list" --formats deb')
    // It comes after B is signed, in the same job (the throwaway update key never leaves it)
    const steps = jobs.build.steps as Array<{ run?: string; uses?: string; if?: string; with?: Record<string, unknown> }>
    expect(steps.indexOf(make)).toBeGreaterThan(steps.findIndex(s => s.run?.includes('update-key.ts sign')))
    // Their own artifact, outside pkgs, so the install cells do not download them; the job takes both artifacts
    const keep = steps.find(s => s.with?.name === 'linux-update-variants-x64')!
    expect(keep.uses).toMatch(/^actions\/upload-artifact@/)
    expect(keep.if).toBe(make.if)
    expect(keep.with).toMatchObject({ path: '${{ runner.temp }}/variants', 'if-no-files-found': 'error' })
    expect(steps.find(s => s.with?.name === 'linux-packages-${{ matrix.arch }}')!.with!.path).toBe('${{ runner.temp }}/pkgs')
    const downloads = (job.steps as Array<{ uses?: string; with?: Record<string, unknown> }>).filter(s => s.uses?.startsWith('actions/download-artifact@'))
    expect(downloads.map(s => s.with)).toEqual([
      { name: 'linux-packages-x64', path: '${{ runner.temp }}/pkgs' },
      { name: 'linux-update-variants-x64', path: '${{ runner.temp }}/pkgs' },
    ])
  })

  it('runs weekly, by hand and from the Release workflow, and never cancels a run halfway', () => {
    expect(Object.keys(workflow.on).sort()).toEqual(['schedule', 'workflow_call', 'workflow_dispatch'])
    expect(workflow.on.workflow_call.inputs['release-artifacts'].type).toBe('boolean')
    expect(workflow.concurrency['cancel-in-progress']).toBe(false)
    for (const [name, job] of Object.entries(jobs)) expect([name, job['timeout-minutes']]).toEqual([name, 30])
  })

  it('every script it runs exists', () => {
    const scripts = [...workflowText.matchAll(/\b(?:bash|bun(?: run)?)\s+(scripts\/[\w./-]+\.(?:sh|ts))/g)].map(m => m[1]!)
    expect(scripts.length).toBeGreaterThan(5)
    for (const script of new Set(scripts)) expect([script, existsSync(join(ROOT, script))]).toEqual([script, true])
  })

  it('the Release workflow calls it after the builds, with its own artifacts, before publishing', () => {
    const release = yaml.load(readFileSync(join(ROOT, '.github/workflows/release.yml'), 'utf-8')) as Record<string, any>
    const caller = Object.values(release.jobs as Record<string, any>).find(job => job.uses === './.github/workflows/linux-packages.yml')
    expect(caller).toBeDefined()
    expect(caller.with).toEqual({ 'release-artifacts': true })
    expect([caller.needs].flat()).toContain('build')
    expect(caller.secrets).toBeUndefined()
    const callerName = Object.entries(release.jobs as Record<string, any>).find(([, job]) => job === caller)![0]
    expect([release.jobs.publish.needs].flat()).toContain(callerName)
    // The release key's public part, for rpm -K in the cells, comes from the Linux builds
    expect(JSON.stringify(release.jobs.build.steps)).toContain('linux-signing-key-${{ matrix.arch }}')
    expect(JSON.stringify(jobs.build.steps)).toContain('linux-signing-key-${{ matrix.arch }}')
  })

  it.skipIf(!Bun.which('bash'))('masks every line of the throwaway key before it reaches the environment', () => {
    const step = (jobs.build.steps as Array<Record<string, any>>).find(s => String(s.name).startsWith('Make a throwaway signing key'))!
    const dir = mkdtempSync(join(tmpdir(), 'nexgile-throwaway-'))
    try {
      // A stand-in with the armor's shape (no key material; the markers are built so no scanner reads a key here)
      const armor = (edge: string) => `-----${edge} PGP PRIVATE KEY BLOCK-----`
      const key = [armor('BEGIN'), '', 'not-a-key-line-one', 'not-a-key-line-two', '=CRC1', armor('END'), '']
      const env = join(dir, 'github-env')
      const result = spawnSync('bash', ['-e', '-c', `bun() { printf '%s\\n' "$FAKE_KEY"; }\n${step.run}`], {
        encoding: 'utf-8',
        env: { PATH: process.env.PATH, RUNNER_TEMP: dir, GITHUB_ENV: env, FAKE_KEY: key.slice(0, -1).join('\n') },
      })
      expect(result.status).toBe(0)
      const masked = result.stdout.split('\n').filter(line => line.startsWith('::add-mask::')).map(line => line.slice('::add-mask::'.length))
      expect(masked).toEqual(key.filter(Boolean))
      // The key still reaches the steps that sign with it
      expect(readFileSync(env, 'utf-8')).toContain(`NEXGILE_LINUX_GPG_PRIVATE_KEY<<NEXGILE_THROWAWAY_KEY\n${armor('BEGIN')}\n\nnot-a-key-line-one`)
      expect(step.run.indexOf('::add-mask::')).toBeLessThan(step.run.indexOf('$GITHUB_ENV'))
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('the cell retries an install whose dependencies a mirror failed to send, and reports it not tested after three tries', () => {
    const cell = readFileSync(join(ROOT, 'scripts/ci/linux-package-cell.sh'), 'utf-8')
    const start = cell.indexOf('MIRROR_ERRORS=')
    const end = cell.indexOf('\n}\n', cell.indexOf('install_with_retry() {')) + 3
    expect(start).toBeGreaterThan(0)
    const functions = cell.slice(start, end)
    // install_package fails with `output` for the first `failures` calls, then succeeds. It runs in a
    // command substitution, so it counts its calls in a file.
    const run = (output: string, failures: number) => spawnSync('bash', ['-c', [
      'set -euo pipefail', 'count="$(mktemp)"', 'echo 0 > "$count"', 'sleep() { :; }', 'refresh() { echo refreshed; }',
      `install_package() { local n=$(( $(cat "$count") + 1 )); echo "$n" > "$count"; if [ "$n" -le ${failures} ]; then printf '%s\\n' "$FAKE_OUTPUT"; return 100; fi; echo installed; }`,
      functions, 'rc=0; install_with_retry pkg.rpm || rc=$?; echo "rc=$rc calls=$(cat "$count")"; rm -f "$count"',
    ].join('\n')], { encoding: 'utf-8', env: { PATH: process.env.PATH, FAKE_OUTPUT: output } })
    // The line apt printed when archive.ubuntu.com failed in the Release dry run of 2026-12-01
    const apt = 'E: Failed to fetch http://archive.ubuntu.com/ubuntu/pool/main/x/xdg-utils/xdg-utils_1.1.3-4.1ubuntu3_all.deb  Unable to connect to archive.ubuntu.com:80: [IP: 91.189.91.83 80]'
    expect(run(apt, 1).stdout).toContain('rc=0 calls=2')
    expect(run(apt, 3).stdout).toContain('rc=3 calls=3')
    expect(run('Curl error (28): Timeout was reached for https://mirrors.fedoraproject.org/metalink', 3).stdout).toContain('rc=3 calls=3')
    // A package problem is not retried and stays a failure of the cell
    expect(run(' - nothing provides libnotify needed by nexgile-code-0.15.11-1.x86_64 from @commandline', 3).stdout).toContain('rc=1 calls=1')
    expect(cell).toContain('[ "$install_rc" -ne 3 ] || not_tested')
  })

  it('the cell gives an image without fonts one before the e2e test, gives UBI the RHEL packages it lacks, and checks the update kept the command', () => {
    const cell = readFileSync(join(ROOT, 'scripts/ci/linux-package-cell.sh'), 'utf-8')
    // Chromium aborts with no font at all (openSUSE Leap 16.0 in the Release dry run of 2026-12-01)
    expect(cell).toContain('[ -z "$(fc-list 2>/dev/null | head -n 1)" ]')
    expect(cell.indexOf('fc-list 2>/dev/null')).toBeLessThan(cell.indexOf('installed-package e2e test (with the update'))
    expect(cell).toMatch(/zypper\) candidates="dejavu-fonts /)
    // UBI: AlmaLinux for the same release, ranked below UBI's repositories, before the package is installed
    expect(cell).toContain('baseurl=https://repo.almalinux.org/almalinux/$rhel/$repo/\\$basearch/os/')
    expect(cell).toContain('for repo in BaseOS AppStream; do')
    expect(cell).toContain('priority=100')
    expect(cell.indexOf('/etc/yum.repos.d/almalinux.repo')).toBeLessThan(cell.indexOf('say "Install $(basename "$pkg_a")"'))
    expect(cell).toContain('fail "/usr/bin/nexgile-code is gone after the update"')
    // rpm -K saying only "digests OK" (UBI 9 x64, run 46677222642) means it sees no signature
    expect(cell).toContain('grep -q "signatures OK" <<<"$out"')
  })

  it('the shell scripts parse', () => {
    for (const script of ['scripts/ci/linux-package-cell.sh', 'scripts/ci/linux-appimage-check.sh']) {
      const result = spawnSync('bash', ['-n', join(ROOT, script)], { encoding: 'utf-8' })
      expect([script, result.status, result.stderr]).toEqual([script, 0, ''])
    }
  })
})

describe('build B version', () => {
  it('raises the patch number and adds rc.<run number>', () => {
    expect(nextTestVersion('0.15.11', 42)).toBe('0.15.12-rc.42')
    expect(nextTestVersion(' 1.0.0\n', '7')).toBe('1.0.1-rc.7')
    expect(nextTestVersion('0.16.0-beta.3', 5)).toBe('0.16.1-rc.5')
  })

  it('follows the release tag policy, which bun run release enforces (DSK-04)', () => {
    for (const a of ['0.15.11', '0.16.0-rc.2', '0.16.0-beta.3', '1.9.99']) {
      const b = nextTestVersion(a, 9)
      expect([b, releaseTagProblem(`v${b}`)]).toEqual([b, undefined])
    }
  })

  it('is always greater than A, so electron-updater offers it', () => {
    for (const a of ['0.15.11', '0.16.0-beta.3', '1.9.99', '0.0.0']) {
      expect([a, Bun.semver.order(nextTestVersion(a, 1), a)]).toEqual([a, 1])
    }
  })

  it('refuses what is not a version or a run number', () => {
    expect(() => nextTestVersion('v0.15.11', 1)).toThrow('Not a version')
    expect(() => nextTestVersion('0.15', 1)).toThrow('Not a version')
    expect(() => nextTestVersion('0.15.11', '')).toThrow('Not a run number')
    expect(() => nextTestVersion('0.15.11', '4a')).toThrow('Not a run number')
    expect(() => nextTestVersion('0.15.11', '0')).toThrow('Not a run number')
  })
})

describe('changeOneByte', () => {
  it('flips one bit of one byte near the end of a copy and leaves the original alone', () => {
    const dir = mkdtempSync(join(tmpdir(), 'nexgile-one-byte-'))
    try {
      const original = join(dir, 'a.bin')
      writeFileSync(original, Buffer.alloc(300, 7))
      changeOneByte(original, join(dir, 'b.bin'))
      const a = readFileSync(original)
      const b = readFileSync(join(dir, 'b.bin'))
      expect(b.length).toBe(300)
      const changed = [...b].flatMap((byte, i) => (byte !== a[i] ? [i] : []))
      expect(changed).toEqual([200])
      expect(b[200]).toBe(6)
      expect([...a].every(byte => byte === 7)).toBe(true)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

const has = (tool: string) => spawnSync('sh', ['-c', `command -v ${tool}`]).status === 0
const missing = ['gpg', 'rpmbuild', 'rpmsign', 'rpmkeys', 'sha256sum'].filter(tool => !has(tool))
if (process.platform !== 'linux' || missing.length) {
  console.log(`[linux-packages-workflow.test] Skipping the signature checks: ${process.platform !== 'linux' ? 'not Linux' : `${missing.join(', ')} not installed (apt install rpm gnupg)`}`)
}

describe.skipIf(process.platform !== 'linux' || missing.length > 0)('tamper and wrong-key checks (real gpg and rpm)', () => {
  let dir = ''
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'nexgile-signature-checks-test-'))
    const top = join(dir, 'rpmbuild')
    mkdirSync(join(top, 'SPECS'), { recursive: true })
    writeFileSync(join(top, 'SPECS', 'test.spec'), [
      'Name: nexgile-code', 'Version: 1.0', 'Release: 1', 'Summary: test', 'License: Apache-2.0', 'BuildArch: noarch',
      '%description', 'test', '%install', 'mkdir -p %{buildroot}/opt/t', 'head -c 4096 /dev/urandom > %{buildroot}/opt/t/data', '%files', '/opt/t/data', '',
    ].join('\n'))
    const built = spawnSync('rpmbuild', ['-bb', '--define', `_topdir ${top}`, '--define', RPM_V4_FORMAT_DEFINE, join(top, 'SPECS', 'test.spec')], { encoding: 'utf-8' })
    if (built.status !== 0) throw new Error(built.stderr)
    const release = join(dir, 'release')
    mkdirSync(release)
    writeFileSync(join(release, 'Nexgile-Code-x64.rpm'), readFileSync(join(top, 'RPMS', 'noarch', 'nexgile-code-1.0-1.noarch.rpm')))
    writeFileSync(join(release, 'Nexgile-Code-x64.deb'), Buffer.alloc(2048, 1))
    writeFileSync(join(release, 'Nexgile-Code-x64.AppImage'), Buffer.alloc(2048, 2))
    writeFileSync(join(release, 'Nexgile-Code-x64.pacman'), Buffer.alloc(2048, 3))
  })
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  it('every check behaves as expected, the control cases included', async () => {
    const results = await runSignatureChecks(join(dir, 'release'))
    expect(results.map(r => [r.name, r.ok])).toEqual([
      ['control: the .rpm signed with key 1 verifies with key 1', true],
      ['(a) one byte changed in the signed .rpm: rpm -K fails', true],
      ['(b) .rpm signed with another key, only key 1 imported: rpm -K fails', true],
      ['control: gpg --verify SHA256SUMS.asc SHA256SUMS passes', true],
      ['(c) one line of SHA256SUMS changed: gpg --verify says BAD signature', true],
      ['(d) sha256sum -c SHA256SUMS passes on the real files', true],
      ['(d) sha256sum -c SHA256SUMS fails after Nexgile-Code-x64.deb changed', true],
    ])
    // What users see: the verdict lines
    expect(results[1]!.detail).toMatch(/NOT OK/)
    expect(results[2]!.detail).toMatch(/NOKEY|NOT OK/)
    expect(results[4]!.detail).toMatch(/BAD signature/)
    // The release folder itself is untouched (the checks work on copies)
    expect(readFileSync(join(dir, 'release', 'Nexgile-Code-x64.deb')).every(byte => byte === 1)).toBe(true)
  }, 180_000)

  it('stops with a clear message when the folder has no .rpm', async () => {
    const empty = join(dir, 'empty')
    mkdirSync(empty, { recursive: true })
    await expect(runSignatureChecks(empty)).rejects.toThrow(`No Nexgile-Code-<arch>.rpm in ${empty}`)
  })
})
