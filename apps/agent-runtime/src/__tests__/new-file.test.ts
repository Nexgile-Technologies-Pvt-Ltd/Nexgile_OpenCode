import { afterAll, beforeEach, expect, test } from 'bun:test'
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { writeWhole } from '../draft-map-file.ts'
import { newFile, sayNotWritten, writeNewFile } from '../new-file.ts'

const root = mkdtempSync(join(tmpdir(), 'new-file-'))
let folder = root
beforeEach(() => {
  folder = mkdtempSync(join(root, 'one-'))
})
afterAll(() => rmSync(root, { recursive: true, force: true }))

test('it has its name only when everything is in it, and its owner alone reads it', async () => {
  const path = join(folder, 'record.jsonl')
  const file = await newFile(path)
  await file.write('{"a":1}\n')
  await file.write(new TextEncoder().encode('{"b":"ü"}\n'))
  // whoever finds it after a power failure sees what it is
  expect(readdirSync(folder)).toEqual([expect.stringMatching(/^record\.jsonl\.unfinished-[0-9a-f]{8}$/)])
  await file.finish()
  expect(readdirSync(folder)).toEqual(['record.jsonl'])
  expect(readFileSync(path, 'utf8')).toBe('{"a":1}\n{"b":"ü"}\n')
  if (process.platform !== 'win32') expect(statSync(path).mode & 0o777).toBe(0o600)
})

test('what is there stays as it is, also when it came while the new one was written', async () => {
  const path = join(folder, 'record.jsonl')
  writeFileSync(path, 'mine')
  expect(await newFile(path).catch((err: { code: string }) => err.code)).toBe('EEXIST')
  const problem = await writeNewFile(path, 'yours')
  expect(sayNotWritten(path, problem!)).toBe(`${path} is there already. Name a new file.`)
  const late = join(folder, 'late.jsonl')
  const file = await newFile(late)
  await file.write('yours')
  writeFileSync(late, 'mine')
  expect(await file.finish().catch((err: { code: string }) => err.code)).toBe('EEXIST')
  await file.undo()
  expect(readdirSync(folder).sort()).toEqual(['late.jsonl', 'record.jsonl'])
  expect([path, late].map((one) => readFileSync(one, 'utf8'))).toEqual(['mine', 'mine'])
})

test('a place that is none is told, and nothing of a file that nobody wants is left', async () => {
  const problem = await writeNewFile(join(folder, 'nowhere', 'a.yaml'), 'x')
  expect(sayNotWritten('a.yaml', problem!)).toBe('a.yaml could not be written (ENOENT)')
  const file = await newFile(join(folder, 'a.yaml'))
  await file.write('x')
  await file.undo()
  await file.undo()
  expect(readdirSync(folder)).toEqual([])
})

test.skipIf(process.platform !== 'linux')('a device stays a device: nothing is put in its place', () => {
  writeWhole('/dev/null', 'x')
  expect(statSync('/dev/null').isCharacterDevice()).toBe(true)
  expect(() => writeWhole('/dev/full', 'x')).toThrow('/dev/full cannot be written (ENOSPC).')
  writeWhole(join(folder, 'page.pdf'), 'x', { isSecret: false })
  expect(readdirSync(folder)).toEqual(['page.pdf'])
})
