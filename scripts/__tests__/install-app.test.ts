/**
 * scripts/install-app.sh installs Nexgile Code from the Nexgile release feed
 * (issue #1): the newest release by default, or a given version. Runs the real
 * script against a local stand-in for https://code.nexgile.com/releases on Linux.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { createHash } from 'crypto'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join, resolve } from 'path'

const SCRIPT = resolve(import.meta.dir, '..', 'install-app.sh')
const APPIMAGE = 'Nexgile-Code-x64.AppImage'
const linuxX64 = process.platform === 'linux' && process.arch === 'x64'

const releases: Record<string, Buffer> = {
  '0.15.7': Buffer.from('#!/bin/sh\necho 0.15.7\n'),
  '0.15.8': Buffer.from('#!/bin/sh\necho 0.15.8\n'),
}
const requests: string[] = []
let server: ReturnType<typeof Bun.serve> | null = null

function feed(version: string): string {
  const file = releases[version]!
  const sha512 = createHash('sha512').update(file).digest('base64')
  return `version: ${version}\nfiles:\n  - url: ${APPIMAGE}\n    sha512: ${sha512}\n    size: ${file.length}\n    arch: x64\npath: ${APPIMAGE}\nsha512: ${sha512}\n`
}

beforeAll(() => {
  server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    fetch(req) {
      const path = new URL(req.url).pathname
      requests.push(path)
      const match = /^\/releases\/([^/]+)\/(latest-linux\.yml|Nexgile-Code-x64\.AppImage)$/.exec(path)
      const version = match?.[1] === 'latest' ? '0.15.8' : match?.[1]
      if (!match || !version || !releases[version]) return new Response('not found', { status: 404 })
      return match[2] === 'latest-linux.yml' ? new Response(feed(version)) : new Response(releases[version])
    },
  })
})

afterAll(() => { server?.stop(true) })

/** Runs the script (asynchronously: the release server lives in this process). */
async function install(args: string[], opts: { yq?: string; ldconfig?: string } = {}): Promise<{ exitCode: number; output: string; home: string }> {
  const home = mkdtempSync(join(tmpdir(), 'nexgile-install-'))
  let path = process.env.PATH ?? '/usr/bin:/bin'
  const fakes = Object.entries({ yq: opts.yq, ldconfig: opts.ldconfig }).filter((e): e is [string, string] => e[1] !== undefined)
  if (fakes.length) {
    // Stand-ins ahead of any real ones
    const bin = join(home, 'fake-bin')
    mkdirSync(bin)
    for (const [name, body] of fakes) {
      writeFileSync(join(bin, name), body)
      chmodSync(join(bin, name), 0o755)
    }
    path = `${bin}:${path}`
  }
  const run = Bun.spawn(['bash', SCRIPT, ...args], {
    env: { PATH: path, HOME: home, NEXGILE_RELEASES_URL: `http://127.0.0.1:${server!.port}/releases` },
    stdout: 'pipe',
    stderr: 'pipe',
  })
  const [stdout, stderr, exitCode] = await Promise.all([new Response(run.stdout).text(), new Response(run.stderr).text(), run.exited])
  return { exitCode, output: stdout + stderr, home }
}

describe.skipIf(!linuxX64)('install-app.sh', () => {
  it('installs the newest release from the Nexgile feed and verifies its checksum', async () => {
    requests.length = 0
    const { exitCode, output, home } = await install([])
    try {
      expect(output).toContain('Checksum verified')
      expect(exitCode).toBe(0)
      expect(requests).toEqual(['/releases/latest/latest-linux.yml', `/releases/latest/${APPIMAGE}`])
      expect(readFileSync(join(home, '.nexgile-opencode', 'app', APPIMAGE), 'utf-8')).toContain('0.15.8')
      const launcher = readFileSync(join(home, '.local', 'bin', 'nexgile-code'), 'utf-8')
      // The app folder moved with the config folder to ~/.nexgile-opencode (6533d119)
      expect(launcher).toContain(`.nexgile-opencode/app/${APPIMAGE}`)
      expect(launcher).toContain('https://code.nexgile.com/install-app.sh')
    } finally {
      rmSync(home, { recursive: true, force: true })
    }
  }, 30_000)

  it('installs a given earlier version', async () => {
    requests.length = 0
    const { exitCode, output, home } = await install(['v0.15.7'])
    try {
      expect(exitCode).toBe(0)
      expect(output).toContain('Version: 0.15.7')
      expect(requests).toEqual(['/releases/0.15.7/latest-linux.yml', `/releases/0.15.7/${APPIMAGE}`])
      expect(readFileSync(join(home, '.nexgile-opencode', 'app', APPIMAGE), 'utf-8')).toContain('0.15.7')
    } finally {
      rmSync(home, { recursive: true, force: true })
    }
  }, 30_000)

  // GitHub's runners (and Homebrew and snap) have mikefarah's yq, which refused `.version // empty` with
  // "lexer: invalid input text" and stopped the script (DSK-13). Whatever a yq does, the plain parser reads the feed.
  for (const [kind, yq] of [
    ['a yq that cannot read the expression', '#!/bin/sh\necho \'Error: 1:13: lexer: invalid input text "empty"\' >&2\nexit 1\n'],
    ['a yq that answers null', '#!/bin/sh\ncat >/dev/null\necho null\n'],
    ['a yq that answers nothing', '#!/bin/sh\ncat >/dev/null\n'],
  ] as const) {
    it(`installs and verifies the checksum with ${kind} on PATH`, async () => {
      const { exitCode, output, home } = await install(['v0.15.7'], { yq })
      try {
        expect(output).toContain('Checksum verified')
        expect(output).toContain('0.15.7')
        expect(exitCode).toBe(0)
        expect(readFileSync(join(home, '.nexgile-opencode', 'app', APPIMAGE), 'utf-8')).toBe(releases['0.15.7']!.toString())
      } finally {
        rmSync(home, { recursive: true, force: true })
      }
    }, 30_000)
  }

  // The AppImage needs FUSE 2's library (installing.md "Linux"). The script used to look for `fusermount` and to
  // suggest `sudo apt install fuse libfuse2`: Ubuntu 22.04 and later have fuse3's fusermount3 only, and there the
  // `fuse` package replaces fuse3, which the desktop depends on (found by DSK-09's walk of the guide).
  it('without libfuse.so.2 names the guide\'s FUSE 2 packages and --appimage-extract-and-run, never the fuse package', async () => {
    const { exitCode, output, home } = await install(['v0.15.7'], { ldconfig: '#!/bin/sh\necho "3 libs found in cache"\n' })
    try {
      expect(exitCode).toBe(0)
      expect(output).toContain('FUSE 2 (libfuse.so.2) not found')
      for (const pkg of ['sudo apt install libfuse2t64', 'sudo apt install libfuse2', 'sudo dnf install fuse-libs', 'sudo pacman -S fuse2']) expect(output).toContain(pkg)
      expect(output).toContain(`${join(home, '.nexgile-opencode', 'app', APPIMAGE)} --appimage-extract-and-run`)
      expect(output).not.toMatch(/install fuse |install fuse$/m)
    } finally {
      rmSync(home, { recursive: true, force: true })
    }
  }, 30_000)

  it('with libfuse.so.2 installed says nothing about FUSE, whatever fusermount there is', async () => {
    const ldconfig = '#!/bin/sh\necho "\tlibfuse.so.2 (libc6,x86-64) => /lib/x86_64-linux-gnu/libfuse.so.2"\n'
    const { exitCode, output, home } = await install(['v0.15.7'], { ldconfig })
    try {
      expect(exitCode).toBe(0)
      expect(output).not.toContain('FUSE')
    } finally {
      rmSync(home, { recursive: true, force: true })
    }
  }, 30_000)

  it('stops on an unknown version without installing anything', async () => {
    const { exitCode, output, home } = await install(['9.9.9'])
    try {
      expect(exitCode).not.toBe(0)
      expect(output).toContain('/releases/9.9.9/latest-linux.yml')
      expect(existsSync(join(home, '.nexgile-opencode', 'app', APPIMAGE))).toBe(false)
    } finally {
      rmSync(home, { recursive: true, force: true })
    }
  }, 30_000)
})
