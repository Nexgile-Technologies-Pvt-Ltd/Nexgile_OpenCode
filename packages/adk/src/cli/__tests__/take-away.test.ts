import { afterAll, expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { takeFile, takeFolder } from '../take-away.ts'
import { writeWhole } from '../whole-file.ts'

const top = mkdtempSync(join(tmpdir(), 'take away Jürgen 日本 '))
afterAll(() => rmSync(top, { recursive: true, force: true }))

test('a file and a folder are gone, and one that is not there is no mistake', async () => {
  const folder = join(top, 'ö')
  mkdirSync(join(folder, 'deep/er'), { recursive: true })
  for (const path of ['a', 'deep/b', 'deep/er/c']) writeFileSync(join(folder, path), 'x')
  takeFile(join(folder, 'a'))
  expect(readdirSync(folder)).toEqual(['deep'])
  takeFile(join(folder, 'a'))
  // a folder is no file, and nobody takes it for one
  expect(() => takeFile(join(folder, 'deep'))).toThrow()
  await takeFolder(folder)
  expect(existsSync(folder)).toBe(false)
  await takeFolder(folder)
})

test('a file that is written whole has no copy beside it, whether it took the place of another one or not', async () => {
  const path = join(top, 'mine.pem')
  await writeWhole([{ path, bytes: new TextEncoder().encode('one'), secret: true }], 'refuse', String)
  await writeWhole([{ path, bytes: new TextEncoder().encode('two'), secret: true }], 'replace', String)
  await expect(writeWhole([{ path, bytes: new TextEncoder().encode('three'), secret: true }], 'refuse', String)).rejects.toThrow()
  expect({ files: readdirSync(top), holds: readFileSync(path, 'utf8') }).toEqual({ files: ['mine.pem'], holds: 'two' })
})

test('nothing of the kit takes a file away in the way that does nothing on some versions of Node.js for Windows', () => {
  const kit = resolve(import.meta.dir, '../..')
  const files = [...new Bun.Glob('**/*.ts').scanSync(kit)].map((path) => path.replaceAll('\\', '/')).filter((path) => !path.includes('__tests__/'))
  expect(files.length).toBeGreaterThan(100)
  expect(files.filter((path) => /\brm(?:dir)?Sync\(/.test(readFileSync(join(kit, path), 'utf8')))).toEqual([])
})
