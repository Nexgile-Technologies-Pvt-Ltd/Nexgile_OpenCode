/**
 * What is released: every version's files are here and are the ones whose hashes stand in customers' pages, the newest one was
 * built from the sources as they are now, and it stays small.
 */
import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import manifest from '../../package.json'
import releases from '../../released/versions.json'
import { LANGUAGES } from '../language.ts'
import { buttonFile, integrityOf, sourceHash, type Release } from '../release.ts'

const ROOT = join(import.meta.dir, '..', '..')
const list = releases as unknown as Release[]
const newest = list[list.length - 1]!
const read = (version: string, name: string) => readFileSync(join(ROOT, 'released', version, name))
const compressed = (name: string) => gzipSync(read(newest.version, name), { level: 9 }).length

describe('the released versions', () => {
  test('each has its files, and they are what was released', () => {
    expect(readdirSync(join(ROOT, 'released')).filter((name) => name !== 'versions.json').sort()).toEqual(list.map((release) => release.version).sort())
    for (const { version, files } of list) {
      expect(readdirSync(join(ROOT, 'released', version)).sort()).toEqual(Object.keys(files).sort())
      for (const [name, integrity] of Object.entries(files)) expect(`${name} ${integrityOf(read(version, name))}`).toBe(`${name} ${integrity}`)
    }
  })
  test('the newest is the one of package.json, built from these sources: a change needs a new version (bun run release)', () => {
    expect(newest.version).toBe(manifest.version)
    expect(newest.source).toBe(sourceHash(ROOT))
  })
  test('the guide has the two lines of the newest one', () => {
    const guide = readFileSync(join(ROOT, '..', '..', 'docs', 'specs', 'feedback-button.md'), 'utf8')
    const name = buttonFile(newest.version)
    expect(guide).toContain(`/button/${name}" async crossorigin="anonymous"\n  integrity="${newest.files[name]}"></script>\n<nexgile-feedback form="nfb_..."></nexgile-feedback>`)
  })
  test('the first file knows the hash of every other one', () => {
    const first = read(newest.version, buttonFile(newest.version)).toString()
    const others = Object.entries(newest.files).filter(([name]) => name !== buttonFile(newest.version))
    expect(others.map(([name]) => name).sort()).toEqual(['window', ...LANGUAGES.filter((one) => one !== 'en').map((one) => `words-${one}`)].map((name) => `${name}-${newest.version}.js`).sort())
    for (const [, integrity] of others) expect(first).toContain(integrity)
  })
})

describe('the size, compressed', () => {
  const first = compressed(buttonFile(newest.version))
  test('what every page loads is under 6 KB', () => {
    expect(first).toBeLessThan(6_000)
  })
  test('all that a page can load, with the words of its language, is under 20 KB', () => {
    const words = Math.max(...LANGUAGES.filter((one) => one !== 'en').map((one) => compressed(`words-${one}-${newest.version}.js`)))
    expect(first + compressed(`window-${newest.version}.js`) + words).toBeLessThan(20_000)
  })
})

describe('what is in them', () => {
  const all = Object.keys(newest.files).map((name) => read(newest.version, name).toString())
  test('no cookie, no storage, no request but the message, and nothing that a strict policy refuses', () => {
    for (const file of all) {
      expect(file).not.toMatch(/\bcookie\b|localStorage|sessionStorage|indexedDB|sendBeacon|XMLHttpRequest|WebSocket/)
      expect(file).not.toMatch(/innerHTML|insertAdjacentHTML|document\.write|\beval\(|new Function|setAttribute\("style"/)
    }
  })
  test('the first file can be read by a browser of 2016: no word of a later version of the language', () => {
    const first = read(newest.version, buttonFile(newest.version)).toString()
    expect(first).not.toMatch(/\basync\b(?! crossorigin)|\bawait\b|\?\.[a-z([]|\?\?|\*\*/)
  })
})
