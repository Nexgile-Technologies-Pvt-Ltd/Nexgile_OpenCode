/**
 * scripts/install-terminal.sh, run by the plain shell of the system as `curl … | sh` does, against a made-up host of releases. The Windows script
 * is run by .github/workflows/terminal.yml; here it is only held against the shell script, so that both keep the same promises.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { FILE, ReleaseHost } from '../../apps/terminal/test/support/release'
import { terminalInstallCommand } from '../../packages/shared/src/nexgile-services'

const SCRIPT = readFileSync(resolve(import.meta.dir, '..', 'install-terminal.sh'), 'utf8')
const WINDOWS = readFileSync(resolve(import.meta.dir, '..', 'install-terminal.ps1'), 'utf8')

let host: ReleaseHost
let home: string
const homes: string[] = []
beforeAll(() => {
  host = new ReleaseHost()
  host.publish('1.0.0')
  host.publish('1.1.0')
})
afterAll(() => {
  host.close()
  for (const one of homes) rmSync(one, { recursive: true, force: true })
})
beforeEach(() => {
  home = realpathSync(mkdtempSync(join(tmpdir(), 'nexgile-install-')))
  homes.push(home)
  host.requests.length = 0
})

function start(args: string[] = [], { env = {}, script = SCRIPT }: { env?: Record<string, string>; script?: string } = {}) {
  return Bun.spawn(['sh', '-s', '--', ...args], {
    cwd: home,
    env: { PATH: process.env.PATH!, HOME: home, SHELL: '/bin/bash', NEXGILE_RELEASES_URL: host.url, ...env },
    stdin: new Blob([script]),
    stdout: 'pipe',
    stderr: 'pipe',
  })
}
async function install(...given: Parameters<typeof start>) {
  const run = start(...given)
  const [out, err, code] = await Promise.all([new Response(run.stdout).text(), new Response(run.stderr).text(), run.exited])
  return { code, said: err + out }
}
const root = () => join(home, '.local', 'share', 'nexgile')
const typed = (at = join(home, '.local', 'bin')) => Bun.spawnSync([join(at, 'nexgile'), '--version']).stdout.toString().trim()
const versions = (at = root()) => readdirSync(join(at, 'versions')).sort()

/** A PATH with only these programs in it. */
function only(...names: string[]): string {
  const bin = join(home, 'only')
  mkdirSync(bin)
  for (const name of names) {
    const at = Bun.which(name, { PATH: '/usr/bin:/bin:/opt/homebrew/bin:/usr/local/bin' })
    if (at) symlinkSync(at, join(bin, name))
  }
  return bin
}
const NEEDED = ['sh', 'uname', 'mkdir', 'rm', 'mv', 'sed', 'head', 'cut', 'dirname', 'cat', 'tar', 'gzip']

describe.skipIf(process.platform === 'win32')('install-terminal.sh', () => {
  it('installs the newest version, checked, and says how the shell finds it', async () => {
    const { code, said } = await install()
    expect(said).toContain('nexgile 1.1.0 is installed.')
    expect(said).toContain(`echo 'export PATH="$HOME/.local/bin:$PATH"' >> ~/.bash`)
    expect(code).toBe(0)
    expect(typed()).toBe('1.1.0')
    expect(versions()).toEqual(['1.1.0'])
    expect(host.requests).toEqual(['/releases/latest/manifest.json', '/releases/1.1.0/SHA256SUMS', `/releases/1.1.0/${FILE}`])
    // Nothing in the home folder but what it said; the made-up program leaves a folder of its runtime, in Library on a Mac
    expect(readdirSync(home).filter((name) => name !== '.bun' && !(process.platform === 'darwin' && name === 'Library'))).toEqual(['.local'])
  })

  it('installs the version that is named, then the newer one beside it, and the same one once more', async () => {
    expect((await install(['v1.0.0'])).code).toBe(0)
    expect(typed()).toBe('1.0.0')
    const second = await install([], { env: { PATH: `${join(home, '.local', 'bin')}:${process.env.PATH}` } })
    expect(second.said).toContain('nexgile 1.0.0 is 1.1.0 now.')
    expect(second.said).not.toContain('export PATH')
    expect(versions()).toEqual(['1.0.0', '1.1.0'])
    expect((await install([], { env: { NEXGILE_VERSION: '1.1.0' } })).code).toBe(0)
    expect(typed()).toBe('1.1.0')
    expect(versions()).toEqual(['1.0.0', '1.1.0'])
  })

  it('goes where it is told to, also with a space in the name, and needs no home folder then', async () => {
    const [at, bin] = [join(home, 'my programs'), join(home, 'my commands')]
    const { code } = await install([], { env: { HOME: '', NEXGILE_INSTALL_DIR: at, NEXGILE_BIN_DIR: bin } })
    expect(code).toBe(0)
    expect(typed(bin)).toBe('1.1.0')
    expect(versions(at)).toEqual(['1.1.0'])
    expect((await install([], { env: { HOME: '' } })).said).toContain('NEXGILE_INSTALL_DIR')
  })

  it('refuses a file that is not the one of the list, and leaves nothing', async () => {
    const other = new ReleaseHost()
    try {
      other.publish('1.2.0', { isChanged: true })
      const { code, said } = await install([], { env: { NEXGILE_RELEASES_URL: other.url } })
      expect(code).toBe(1)
      expect(said).toContain('does not have the checksum that it should have')
      expect(versions()).toEqual([])
      expect(existsSync(join(home, '.local', 'bin'))).toBe(false)
    } finally {
      other.close()
    }
  })

  it('says what is wrong with a release, and keeps the version that is there', async () => {
    const other = new ReleaseHost()
    try {
      await install(['1.0.0'])
      other.publish('1.2.0', { isDesktopOnly: true })
      other.publish('1.3.0', { says: 'broken' })
      const from = (version: string) => install([version], { env: { NEXGILE_RELEASES_URL: other.url } })
      expect(await from('1.2.0')).toMatchObject({ code: 1, said: expect.stringContaining('has no program for the terminal') })
      expect(await from('1.3.0')).toMatchObject({ code: 1, said: expect.stringContaining('says that it is version broken') })
      expect(await from('9.9.9')).toMatchObject({ code: 1, said: expect.stringContaining('There is no version 9.9.9') })
      expect((await install([], { env: { NEXGILE_RELEASES_URL: 'http://127.0.0.1:9/releases' } })).said).toContain('gave no newest version')
      expect(typed()).toBe('1.0.0')
      expect(versions()).toEqual(['1.0.0'])
    } finally {
      other.close()
    }
  })

  it('leaves a program of somebody else alone', async () => {
    mkdirSync(join(home, '.local', 'bin'), { recursive: true })
    writeFileSync(join(home, '.local', 'bin', 'nexgile'), '#!/bin/sh\necho mine\n')
    chmodSync(join(home, '.local', 'bin', 'nexgile'), 0o755)
    const { code, said } = await install()
    expect(code).toBe(0)
    expect(said).toContain('Another program lies in')
    expect(typed()).toBe('mine')
  })

  it('runs nothing when only a part of the script arrived', async () => {
    const at = SCRIPT.indexOf('main "$@"')
    for (const part of [0.3, 0.6, 0.95]) {
      const { said } = await install([], { script: SCRIPT.slice(0, Math.floor(at * part)) })
      expect(said).not.toContain('Fetching')
      expect(existsSync(join(home, '.local'))).toBe(false)
    }
  })

  it('leaves nothing behind when it is stopped in the middle of the download', async () => {
    const other = new ReleaseHost()
    try {
      other.publish('1.2.0')
      const begun = Promise.withResolvers<void>()
      other.answers.set(`/releases/1.2.0/${FILE}`, () => { begun.resolve(); return new Response(new ReadableStream({ start(stream) { stream.enqueue(new Uint8Array(1_000)) } })) })
      const run = start([], { env: { NEXGILE_RELEASES_URL: other.url } })
      await begun.promise
      run.kill('SIGTERM')
      other.close()
      expect(await run.exited).not.toBe(0)
      expect(versions()).toEqual([])
    } finally {
      other.close()
    }
  })

  it.skipIf(!Bun.which('wget'))('works with wget where there is no curl', async () => {
    const { code, said } = await install([], { env: { PATH: only(...NEEDED, 'wget', 'sha256sum', 'shasum') } })
    expect(said).toContain('nexgile 1.1.0 is installed.')
    expect(code).toBe(0)
  })

  it('names the tool that is missing', async () => {
    expect((await install([], { env: { PATH: only(...NEEDED) } })).said).toContain('curl or wget is needed')
    expect(existsSync(join(home, '.local'))).toBe(false)
  })
})

describe('both install scripts', () => {
  it('are the ones that the app and the pages name', () => {
    expect(SCRIPT).toContain(terminalInstallCommand('linux'))
    expect(WINDOWS).toContain(terminalInstallCommand('windows'))
  })

  it('take the files of the version, check them before they are unpacked, and let the program take its place', () => {
    for (const script of [SCRIPT, WINDOWS]) {
      const at = (words: string) => { expect(script).toContain(words); return script.indexOf(words) }
      expect(at('$releases/$wanted/manifest.json')).toBeLessThan(at('$releases/$version/SHA256SUMS'))
      expect(at('$releases/$version/SHA256SUMS')).toBeLessThan(at('$releases/$version/$file'))
      expect(at('does not have the checksum that it should have')).toBeLessThan(script.search(/\ntar -xzf|\n\s+(?:tar -xzf|& \$tar -xf)/))
      expect(at('--version')).toBeLessThan(at('__install'))
      // Never the rights of somebody else
      expect(script).not.toMatch(/\bsudo\b|RunAs|ExecutionPolicy/)
    }
  })
})
