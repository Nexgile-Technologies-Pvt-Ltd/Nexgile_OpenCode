import { afterEach, expect, test } from 'bun:test'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const roots: string[] = []
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

function fixture(content: string) {
  const root = mkdtempSync(join(tmpdir(), 'sort-locales-test-'))
  roots.push(root)
  const scripts = join(root, 'scripts')
  const locales = join(root, 'packages', 'shared', 'src', 'i18n', 'locales')
  mkdirSync(scripts, { recursive: true })
  mkdirSync(locales, { recursive: true })
  const script = join(scripts, 'sort-locales.ts')
  copyFileSync(join(import.meta.dir, 'sort-locales.ts'), script)
  const file = join(locales, 'en.json')
  writeFileSync(file, content)
  return {
    read: () => readFileSync(file, 'utf8'),
    run: (...args: string[]) => Bun.spawnSync([process.execPath, script, ...args], { cwd: root }),
  }
}

for (const newline of ['\n', '\r\n']) {
  test(`accepts sorted locale with ${JSON.stringify(newline)} without rewriting it`, () => {
    const content = '{\n  "a": "Alpha",\n  "z": "Zulu"\n}\n'.replace(/\n/g, newline)
    const locale = fixture(content)
    expect(locale.run('--check').exitCode).toBe(0)
    expect(locale.run().exitCode).toBe(0)
    expect(locale.read()).toBe(content)
  })
}

test('still rejects unsorted CRLF keys, then sorts without changing values', () => {
  const content = '{\r\n  "z": "Zulu",\r\n  "a": "Alpha"\r\n}\r\n'
  const locale = fixture(content)
  expect(locale.run('--check').exitCode).toBe(1)
  expect(locale.read()).toBe(content)
  expect(locale.run().exitCode).toBe(0)
  expect(locale.read()).toBe('{\n  "a": "Alpha",\n  "z": "Zulu"\n}\n')
  expect(locale.run('--check').exitCode).toBe(0)
})

test('still rejects incorrect indentation and missing trailing newline', () => {
  const locale = fixture('{"a":"Alpha"}')
  expect(locale.run('--check').exitCode).toBe(1)
  expect(locale.read()).toBe('{"a":"Alpha"}')
})
