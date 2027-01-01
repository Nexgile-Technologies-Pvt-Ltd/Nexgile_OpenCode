import { afterAll, expect, test } from 'bun:test'
import { appendFileSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { appendLinesSync } from '../append-lines.ts'

const dir = mkdtempSync(join(tmpdir(), 'append-lines-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

test('lines follow each other, also behind one that a program did not finish', () => {
  const file = join(dir, 'chat.jsonl')
  appendLinesSync(file, '{"n":1}\n', { mode: 0o600 })
  appendLinesSync(file, '{"n":2}\n{"n":3}\n')
  expect(readFileSync(file, 'utf8')).toBe('{"n":1}\n{"n":2}\n{"n":3}\n')
  if (process.platform !== 'win32') expect(statSync(file).mode & 0o777).toBe(0o600)
  writeFileSync(file, '{"n":1}\n{"n":')
  appendLinesSync(file, '{"n":4}\n')
  expect(readFileSync(file, 'utf8')).toBe('{"n":1}\n{"n":\n{"n":4}\n')
})

test('a disk that takes half a line: whoever writes is told, and the half is gone', () => {
  const file = join(dir, 'full.jsonl')
  const full = ((to: string, text: string) => {
    appendFileSync(to, text.slice(0, 3))
    throw Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' })
  }) as typeof appendFileSync
  appendLinesSync(file, '{"n":1}\n')
  expect(() => appendLinesSync(file, '{"n":"ü"}\n', {}, full)).toThrow('ENOSPC')
  expect(readFileSync(file, 'utf8')).toBe('{"n":1}\n')
  appendLinesSync(file, '{"n":2}\n')
  expect(readFileSync(file, 'utf8')).toBe('{"n":1}\n{"n":2}\n')
  const none = join(dir, 'none.jsonl')
  expect(() => appendLinesSync(none, '{"n":1}\n', {}, full)).toThrow('ENOSPC')
  expect(readFileSync(none, 'utf8')).toBe('')
})
