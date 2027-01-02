/**
 * DSK-06: the end-to-end tests' browser seam in openUrl. With NEXGILE_E2E=1 and NEXGILE_E2E_BROWSER
 * the absolute path of an existing .ts or .js file, in an app that is not packaged, the URL goes to
 * `bun <script> <url>`, started without a shell and with the URL as one argument; otherwise the
 * browser opens as before (Electron's shell, else the `open` package).
 */
import { afterAll, describe, expect, it } from 'bun:test'
import { EventEmitter } from 'node:events'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawn, type SpawnOptions } from 'node:child_process'
import { e2eBrowserScript, openUrlWith, type OpenUrlDeps } from '../open-url.ts'

const HOSTILE_URL = 'https://example.com/?a=1&b="x"|calc'

const dir = mkdtempSync(join(tmpdir(), 'open-url-seam-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))
const script = join(dir, 'browser.ts')
writeFileSync(script, '// the test browser\n')

interface Calls {
  spawned: Array<{ command: string; args: string[]; options: SpawnOptions }>
  openedExternal: string[]
  openedPackage: string[]
}

function fakeDeps(env: Record<string, string | undefined>, opts: { electron?: 'unpackaged' | 'packaged' | 'none' } = {}): { deps: OpenUrlDeps; calls: Calls } {
  const calls: Calls = { spawned: [], openedExternal: [], openedPackage: [] }
  const where = opts.electron ?? 'unpackaged'
  const deps: OpenUrlDeps = {
    env,
    electron: async () => where === 'none' ? null : {
      openExternal: async url => { calls.openedExternal.push(url) },
      isPackaged: where === 'packaged',
    },
    openPackage: async url => { calls.openedPackage.push(url) },
    spawn: (command, args, options) => {
      calls.spawned.push({ command, args, options })
      const child = new EventEmitter() as EventEmitter & { unref(): void }
      child.unref = () => {}
      queueMicrotask(() => child.emit('spawn'))
      return child as never
    },
    isFile: path => existsSync(path),
    runtime: 'bun-under-test',
  }
  return { deps, calls }
}

describe('openUrl: the e2e browser seam (DSK-06)', () => {
  it('(a) NEXGILE_E2E=1 and a script, not packaged: the script gets exactly the URL as one argument, without a shell', async () => {
    const { deps, calls } = fakeDeps({ NEXGILE_E2E: '1', NEXGILE_E2E_BROWSER: script })
    await openUrlWith(HOSTILE_URL, deps)
    expect(calls.spawned).toHaveLength(1)
    expect(calls.spawned[0]!.command).toBe('bun-under-test')
    expect(calls.spawned[0]!.args).toEqual([script, HOSTILE_URL])
    expect(calls.spawned[0]!.options.shell).toBe(false)
    expect(calls.openedExternal).toEqual([])
    expect(calls.openedPackage).toEqual([])
  })

  it('(a) outside Electron (the `open` branch) the seam works the same', async () => {
    const { deps, calls } = fakeDeps({ NEXGILE_E2E: '1', NEXGILE_E2E_BROWSER: script }, { electron: 'none' })
    await openUrlWith(HOSTILE_URL, deps)
    expect(calls.spawned.map(s => s.args)).toEqual([[script, HOSTILE_URL]])
    expect(calls.openedPackage).toEqual([])
  })

  it('(b) a packaged app ignores the seam: shell.openExternal is called and nothing is spawned', async () => {
    const { deps, calls } = fakeDeps({ NEXGILE_E2E: '1', NEXGILE_E2E_BROWSER: script }, { electron: 'packaged' })
    await openUrlWith(HOSTILE_URL, deps)
    expect(calls.spawned).toEqual([])
    expect(calls.openedExternal).toEqual([HOSTILE_URL])
  })

  it('(c) without NEXGILE_E2E=1: shell.openExternal is called and nothing is spawned', async () => {
    for (const env of [{ NEXGILE_E2E_BROWSER: script }, { NEXGILE_E2E: '0', NEXGILE_E2E_BROWSER: script }, { NEXGILE_E2E: 'true', NEXGILE_E2E_BROWSER: script }]) {
      const { deps, calls } = fakeDeps(env)
      await openUrlWith(HOSTILE_URL, deps)
      expect(calls.spawned).toEqual([])
      expect(calls.openedExternal).toEqual([HOSTILE_URL])
    }
  })

  it('(c) without NEXGILE_E2E=1 outside Electron: the `open` package, nothing spawned', async () => {
    const { deps, calls } = fakeDeps({ NEXGILE_E2E_BROWSER: script }, { electron: 'none' })
    await openUrlWith(HOSTILE_URL, deps)
    expect(calls.spawned).toEqual([])
    expect(calls.openedPackage).toEqual([HOSTILE_URL])
  })

  it('(d) a relative, missing, folder or non-script path: nothing is spawned and shell.openExternal is called', async () => {
    const shell = join(dir, 'browser.sh')
    writeFileSync(shell, '#!/bin/sh\n')
    for (const path of ['browser.ts', './browser.ts', join(dir, 'missing.ts'), dir, shell, join(dir, 'browser.ts.sh'), '', '   ']) {
      const { deps, calls } = fakeDeps({ NEXGILE_E2E: '1', NEXGILE_E2E_BROWSER: path })
      await openUrlWith(HOSTILE_URL, deps)
      expect({ path, spawned: calls.spawned }).toEqual({ path, spawned: [] })
      expect(calls.openedExternal).toEqual([HOSTILE_URL])
    }
  })

  it('a script that cannot be started rejects, as a browser that cannot be opened does', async () => {
    const { deps } = fakeDeps({ NEXGILE_E2E: '1', NEXGILE_E2E_BROWSER: script })
    deps.spawn = () => {
      const child = new EventEmitter() as EventEmitter & { unref(): void }
      child.unref = () => {}
      queueMicrotask(() => child.emit('error', Object.assign(new Error('spawn bun ENOENT'), { code: 'ENOENT' })))
      return child as never
    }
    await expect(openUrlWith(HOSTILE_URL, deps)).rejects.toThrow('ENOENT')
  })

  it('shell.openExternal failing falls back to the `open` package, as before', async () => {
    const { deps, calls } = fakeDeps({})
    deps.electron = async () => ({ openExternal: async () => { throw new Error('no handler') }, isPackaged: false })
    await openUrlWith('https://example.com/', deps)
    expect(calls.openedPackage).toEqual(['https://example.com/'])
  })

  it('opens only pages of the web: a sign-in\'s address comes from the server that one signs in to', async () => {
    for (const electron of ['packaged', 'none'] as const) {
      const { deps, calls } = fakeDeps({ NEXGILE_E2E: '1', NEXGILE_E2E_BROWSER: script }, { electron })
      for (const url of ['file:///tmp/a.desktop', 'search-ms:query=a', 'obsidian://a', 'javascript:1', '/tmp/a', '-a', '']) await expect(openUrlWith(url, deps)).rejects.toThrow('Only pages of the web')
      expect(calls).toEqual({ spawned: [], openedExternal: [], openedPackage: [] })
    }
  })

  it('e2eBrowserScript accepts .js and .ts, in either case, and trims the variable', () => {
    const js = join(dir, 'browser.JS')
    writeFileSync(js, '')
    const isFile = (path: string) => existsSync(path)
    expect(e2eBrowserScript({ NEXGILE_E2E: '1', NEXGILE_E2E_BROWSER: js }, false, isFile)).toBe(js)
    expect(e2eBrowserScript({ NEXGILE_E2E: '1', NEXGILE_E2E_BROWSER: ` ${script} ` }, false, isFile)).toBe(script)
    expect(e2eBrowserScript({ NEXGILE_E2E: '1', NEXGILE_E2E_BROWSER: script }, true, isFile)).toBeNull()
    expect(e2eBrowserScript({ NEXGILE_E2E: '1' }, false, isFile)).toBeNull()
  })

  it('with the real spawn, the URL reaches a Bun script unchanged and runs no command', async () => {
    const received = join(dir, 'received.txt')
    const marker = join(dir, 'ran-a-command')
    const real = join(dir, 'real-browser.ts')
    writeFileSync(real, [
      'import { writeFileSync } from "node:fs"',
      `writeFileSync(${JSON.stringify(received)}, JSON.stringify(process.argv.slice(2)))`,
      '',
    ].join('\n'))
    // A shell would run what follows the | and the &&: here they are only characters of the URL
    const url = `https://example.com/?a=1&b="x"|node -e "require('fs').writeFileSync('${marker.replace(/\\/g, '/')}','')"&&calc`
    const deps: OpenUrlDeps = {
      env: { NEXGILE_E2E: '1', NEXGILE_E2E_BROWSER: real },
      electron: async () => null,
      openPackage: async () => { throw new Error('the browser must not open') },
      spawn: (command, args, options) => spawn(command, args, options),
      isFile: path => existsSync(path),
      runtime: process.execPath,
    }
    await openUrlWith(url, deps)
    const deadline = Date.now() + 15_000
    while (!existsSync(received) && Date.now() < deadline) await Bun.sleep(25)
    expect(JSON.parse(readFileSync(received, 'utf-8'))).toEqual([url])
    expect(existsSync(marker)).toBe(false)
  })
})
