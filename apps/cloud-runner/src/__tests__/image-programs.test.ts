/**
 * The programs that Pi's own tools call are in the runner image (#1144). Pi looks for them on PATH and downloads them
 * from GitHub where they are not, which a runner behind the egress gateway cannot do: the agent's Find tool then answered
 * "fd is not available and could not be downloaded".
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { RUNNER_HEAP_GROWTH_ENV, RUNNER_HEAP_ROOM_ENV, TOOL_ENV_UNSET } from '../tool-env.ts'

const ROOT = join(import.meta.dir, '../../../..')
/** The Debian package of each program, and the name it installs it under. */
const PACKAGES = { rg: { package: 'ripgrep', command: 'rg' }, fd: { package: 'fd-find', command: 'fdfind' } } as const

const read = (path: string) => readFileSync(join(ROOT, path), 'utf8')

describe('the programs of Pi’s tools', () => {
  const manager = read('node_modules/@earendil-works/pi-coding-agent/dist/utils/tools-manager.js')
  const table = manager.slice(manager.indexOf('const TOOLS = {'), manager.indexOf('// Check if a command exists'))

  test('are the two this image is made for', () => {
    expect([...table.matchAll(/^ {4}(\w+): \{$/gm)].map(match => match[1]).sort()).toEqual(Object.keys(PACKAGES).sort())
  })

  for (const [name, { package: debian, command }] of Object.entries(PACKAGES)) {
    test(`${name} is installed under a name that Pi looks for`, () => {
      const entry = table.slice(table.indexOf(`    ${name}: {`))
      expect(entry.slice(0, entry.indexOf('\n    },'))).toContain(`"${command}"`)
      // The stage that a workspace runs from; the ones before it only build
      const dockerfile = read('infra/Dockerfile.runner')
      const install = dockerfile.slice(dockerfile.indexOf(' AS runtime\n')).match(/apt-get install -y --no-install-recommends (ca-certificates .*);/)?.[1] ?? ''
      expect(install.split(' ')).toContain(debian)
      expect(read('infra/runner/smoke-test.sh')).toContain(`"${command} --version"`)
    })
  }
})

/** What a person's own computer finds in a workspace over SSH (CLI-4). Every workspace of an image with keys would have the same ones. */
describe('the SSH server, tmux and rsync', () => {
  test('are in the image that a workspace runs from, without a key of a machine', () => {
    const dockerfile = read('infra/Dockerfile.runner')
    const runtime = dockerfile.slice(dockerfile.lastIndexOf('\nFROM '))
    const install = /apt-get install -y --no-install-recommends ([^;]*openssh-server[^;]*);([^]*?)(?=\n[A-Z])/.exec(runtime)!
    expect(install[1]!.split(' ')).toEqual(expect.arrayContaining(['openssh-server', 'tmux', 'rsync']))
    expect(install[2]).toContain('rm -f /etc/ssh/ssh_host_*')
  })
})

/**
 * Everything the runner starts (the agent's commands, dev servers, its browser) works in UTF-8 (#1113): in the C locale the
 * runner's Chromium named the download "Verspätung.csv" just "download", and Java 8 to 17 took sources for ASCII.
 */
describe("the image's locale", () => {
  test('is a UTF-8 one that Debian has without the locales package', () => {
    const dockerfile = read('infra/Dockerfile.runner')
    const runtime = dockerfile.slice(dockerfile.lastIndexOf('\nFROM '))
    expect(runtime).toMatch(/^ENV LANG=C\.UTF-8 /m)
    expect(read('infra/runner/smoke-test.sh')).toContain('locale charmap')
  })
})

/**
 * A chat's commands see the home folder and the project as two mounts, and across mounts pnpm keeps its packages in the
 * project: every worktree of the Spinnaker test downloaded 674 MB again, as untracked files that kept the worktree of a
 * merged thread on the disk (#1111).
 */
describe.skipIf(process.platform === 'win32')('the package managers of a workspace', () => {
  const run = (name: string, env: Record<string, string> = {}) => {
    const dir = mkdtempSync(join(tmpdir(), 'package-managers-'))
    try {
      copyFileSync(join(ROOT, 'infra/runner/bin/npm'), join(dir, name))
      writeFileSync(join(dir, 'bunx'), '#!/bin/sh\necho "$*|$pnpm_config_store_dir|$npm_config_store_dir"\n', { mode: 0o755 })
      const { stdout, exitCode } = Bun.spawnSync(['sh', join(dir, name), 'install'], { env: { PATH: `${dir}:/usr/bin:/bin`, HOME: '/data/home', ...env } })
      expect(exitCode).toBe(0)
      return stdout.toString().trim()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }
  const store = '/data/home/.local/share/pnpm/store'

  test('pnpm keeps its packages in the home folder, under the names that every version of it reads', () => {
    expect(run('pnpm')).toBe(`--silent --package corepack@0 pnpm install|${store}|${store}`)
    expect(run('pnpx')).toBe(`--silent --package corepack@0 pnpx install|${store}|${store}`)
  })

  test('the folder that a person names stays', () => {
    expect(run('pnpm', { pnpm_config_store_dir: '/data/a' })).toEndWith('|/data/a|/data/a')
    expect(run('pnpm', { npm_config_store_dir: '/data/b' })).toEndWith('|/data/b|/data/b')
  })

  test('npm and yarn, which do not know the setting, do not get it', () => {
    expect(run('npm')).toBe('--silent --package npm@11 npm install||')
    expect(run('yarn')).toBe('--silent --package corepack@0 yarn install||')
  })
})

/** Tests and a developer's computer have no /opt/node: on GitHub's Mac no terminal opened, since the runner starts its helper for them with the first `node` on PATH. */
describe.skipIf(process.platform === 'win32' || existsSync('/opt/node/bin/node'))('the Node.js of a runner that works from its source code', () => {
  const dir = mkdtempSync(join(tmpdir(), 'image-node-'))
  const [ours, theirs, empty] = ['ours', "it's theirs", 'empty'].map((name) => (mkdirSync(join(dir, name)), join(dir, name))) as [string, string, string]
  afterAll(() => rmSync(dir, { recursive: true, force: true }))
  copyFileSync(join(ROOT, 'infra/runner/bin/node'), join(ours, 'node'))
  writeFileSync(join(theirs, 'node'), '#!/bin/sh\necho "$@"\nexit 3\n', { mode: 0o755 })
  const run = (path: string) => {
    const { stdout, stderr, exitCode } = Bun.spawnSync([join(ours, 'node'), '-e', 'a  b'], { env: { PATH: path } })
    return [stdout.toString().trim(), stderr.toString().trim(), exitCode]
  }

  test('is the one of the computer', () => {
    expect(run(`${ours}:${empty}::${theirs}:/usr/bin:/bin`)).toEqual(['--disable-warning=UNDICI-EHPA -e a  b', '', 3])
  })

  test('is missed in words where there is none, and the helper does not start itself', () => {
    // `dirname` comes from a folder without a Node.js
    symlinkSync(Bun.which('dirname')!, join(empty, 'dirname'))
    symlinkSync('/bin/sh', join(empty, 'sh'))
    expect(run(`${ours}:${ours}/:${empty}`)).toEqual(['', 'node: there is no Node.js on this computer', 127])
  })
})

/** The long walk with a strict company (LST-3): fifty chats, and the kernel ended an app for want of memory that the runner held for nothing. */
describe('the memory of the runner itself', () => {
  const valueOf = (name: string) => new RegExp(`^ {4}${name}=([0-9.]+)(?: \\\\)?$`, 'm').exec(read('infra/Dockerfile.runner'))?.[1]
  const [factor, room] = [valueOf(RUNNER_HEAP_GROWTH_ENV), valueOf(RUNNER_HEAP_ROOM_ENV)]
  /** Bun does not start with a setting that it does not know: after a new version the runner would not either. */
  const starts = (env: Record<string, string>) => Bun.spawnSync([process.execPath, '-e', '1'], { env: { PATH: process.env.PATH ?? '', ...env } }).exitCode === 0

  test('is cleaned before it has doubled, with a setting that this Bun knows', () => {
    expect(Number(factor)).toBeGreaterThan(1)
    expect(Number(factor)).toBeLessThan(1.5)
    expect([starts({ [RUNNER_HEAP_GROWTH_ENV]: factor! }), starts({ [`${RUNNER_HEAP_GROWTH_ENV}s`]: factor! })]).toEqual([true, false])
  })

  test('is mostly cleaned of what is new, and only now and then looked at as a whole', () => {
    // After a whole cleaning `factor` times as much may be there. As long as more than the part `room` of that is free, only what is new is looked at; what stays of it makes the part smaller.
    const grownBy = (Number(factor) - 1) / Number(room) - Number(factor)
    // 0 and less: each cleaning is a whole one, which took half of the runner's time. Much more: what nobody needs any longer lies there for long
    expect(grownBy).toBeGreaterThan(0.1)
    expect(grownBy).toBeLessThan(0.4)
    expect([starts({ [RUNNER_HEAP_ROOM_ENV]: room! }), starts({ [`${RUNNER_HEAP_ROOM_ENV}s`]: room! })]).toEqual([true, false])
  })

  test('is its own matter: nothing that it starts gets the settings', () => {
    expect(TOOL_ENV_UNSET).toContain(RUNNER_HEAP_GROWTH_ENV)
    expect(TOOL_ENV_UNSET).toContain(RUNNER_HEAP_ROOM_ENV)
  })
})
