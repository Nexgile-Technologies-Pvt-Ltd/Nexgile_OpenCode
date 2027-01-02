/** What package managers keep goes when the disk is full (`package-caches.ts`). */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { chmodSync, existsSync, lutimesSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { IN_USE_MS, PACKAGE_CACHES, removePackageCaches } from '../package-caches.ts'

const never = () => false
let home = ''

/** A file of a cache, as it was written `ago` minutes ago. */
function cached(file: string, ago: number): string {
  const path = join(home, file)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, 'downloaded')
  const at = new Date(Date.now() - ago * 60_000)
  for (let folder = path; folder !== home; folder = dirname(folder)) utimesSync(folder, at, at)
  return path
}

beforeEach(() => { home = mkdtempSync(join(tmpdir(), 'package-caches-')) })
afterEach(() => { rmSync(home, { recursive: true, force: true }) })

describe('the caches of package managers', () => {
  test('go, and what stands beside them stays: programs, settings, what a build made itself and what tool servers run from', async () => {
    const gone = ['.npm/_cacache/index-v5/aa/bb', '.bun/install/cache/react@19', '.cache/pip/http-v2/a', '.gradle/caches/modules-2/a'].map(file => cached(file, 300))
    const stays = ['.npm/_logs/a.log', '.bun/bin/tsc', '.cache/uv/archive-v0/a', '.m2/repository/com/acme/own/1.0/own.jar', '.gradle/gradle.properties', '.cargo/bin/rg', '.local/bin/tool'].map(file => cached(file, 300))
    expect(await removePackageCaches(home, never)).toBe(4)
    expect(gone.filter(existsSync)).toEqual([])
    expect(stays.filter(path => !existsSync(path))).toEqual([])
    expect(await removePackageCaches(home, never)).toBe(0)
  })

  test('the one that was used the longest ago goes first, and no more than is needed', async () => {
    const [npm, pip, bun] = [cached('.npm/_cacache/a', 100), cached('.cache/pip/a', 5000), cached('.bun/install/cache/a', 900)]
    let checks = 0
    expect(await removePackageCaches(home, () => ++checks > 2)).toBe(2)
    expect([npm, pip, bun].map(existsSync)).toEqual([true, false, false])
  })

  test('one that an install writes to just now stays, also where only a folder in it says so', async () => {
    cached('.npm/_cacache/content-v2/sha512/a', 300)
    const now = Date.now() / 1000
    utimesSync(join(home, '.npm/_cacache/content-v2/sha512'), now, now)
    expect(await removePackageCaches(home, never)).toBe(0)
    expect(await removePackageCaches(home, never, Date.now() + IN_USE_MS + 1000)).toBe(1)
  })

  test.skipIf(process.platform === 'win32')('the modules of Go, which nobody may write to', async () => {
    const file = cached('go/pkg/mod/github.com/acme/lib@v1.0.0/lib.go', 300)
    for (const folder of [dirname(file), dirname(dirname(file))]) chmodSync(folder, 0o555)
    expect(await removePackageCaches(home, never)).toBe(1)
    expect(existsSync(join(home, 'go/pkg/mod'))).toBe(false)
  })

  test.skipIf(process.platform === 'win32')('a folder that a command has made to lead somewhere else takes nothing with it', async () => {
    const elsewhere = mkdtempSync(join(tmpdir(), 'elsewhere-'))
    try {
      for (const name of ['_cacache', 'kept']) mkdirSync(join(elsewhere, name))
      writeFileSync(join(elsewhere, '_cacache', 'chats.json'), '{}')
      symlinkSync(elsewhere, join(home, '.npm'))
      mkdirSync(join(home, '.cache'))
      symlinkSync(join(elsewhere, 'kept'), join(home, '.cache/pip'))
      const at = new Date(0)
      lutimesSync(join(home, '.cache/pip'), at, at)
      for (const name of ['_cacache', 'kept']) utimesSync(join(elsewhere, name), at, at)
      expect(await removePackageCaches(home, never)).toBe(0)
      expect(readdirSync(elsewhere).sort()).toEqual(['_cacache', 'kept'])
    } finally {
      rmSync(elsewhere, { recursive: true, force: true })
    }
  })

  test('a home folder that is not there, and names that stay within it', async () => {
    expect(await removePackageCaches(join(home, 'nobody'), never)).toBe(0)
    for (const name of PACKAGE_CACHES) expect(name).toMatch(/^[.a-z][\w.-]*(?:\/[\w.-]+)+$/)
  })
})
