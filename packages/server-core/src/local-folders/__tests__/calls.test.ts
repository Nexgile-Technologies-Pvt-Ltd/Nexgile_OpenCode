/** The list of what chats did on this computer (CLI-7): what its person sees of it, and what is left of it after the app was ended. */
import { afterEach, beforeEach, expect, test } from 'bun:test'
import { appendFileSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import type { FileHandle } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CallList, type Noted } from '../calls'

let folder: string
let now = 1_800_000_000_000
beforeEach(() => { folder = mkdtempSync(join(tmpdir(), 'nexgile-calls-')) })
afterEach(() => rmSync(folder, { recursive: true, force: true }))

const read = (n: number, more: Partial<Noted> = {}): Noted => ({ id: `call-${n}`, at: now + n, kind: 'read', about: `file ${n}.txt`, chat: 'Numbers', workspace: 'office', of: 'x', no: { why: 'outside' }, ...more })

test('1,000 calls: the state holds the newest, the whole list has all, also after the app was ended in the middle of a line', async () => {
  const list = new CallList(join(folder, 'in', 'calls.jsonl'), () => now)
  await list.load()
  for (let n = 0; n < 1_000; n++) await list.note(read(n))
  expect(list.shown().map((one) => one.id)).toEqual(Array.from({ length: 100 }, (_, i) => `call-${999 - i}`))
  expect(list.shown(Infinity)).toHaveLength(1_000)
  expect(list.shown(Infinity).at(-1)).toMatchObject({ id: 'call-0', state: 'no', why: 'outside' })
  await list.close()
  if (process.platform !== 'win32') expect(statSync(join(folder, 'in', 'calls.jsonl')).mode & 0o777).toBe(0o600)

  appendFileSync(join(folder, 'in', 'calls.jsonl'), '{"id":"call-1000","at":18')
  const again = new CallList(join(folder, 'in', 'calls.jsonl'), () => now)
  expect(await again.load()).toEqual([])
  expect(again.shown(Infinity)).toHaveLength(1_000)
  await again.note(read(1_001))
  await again.close()
  expect(readFileSync(join(folder, 'in', 'calls.jsonl'), 'utf8').trim().split('\n')).toHaveLength(1_001)
})

test('a full disk took half a line: the next one is read at the next start', async () => {
  const path = join(folder, 'calls.jsonl')
  const list = new CallList(path, () => now)
  await list.load()
  await list.note(read(1))
  const file = Reflect.get(list, 'file') as FileHandle
  const write = file.appendFile.bind(file)
  file.appendFile = async (text) => {
    await write(String(text).slice(0, 20))
    file.appendFile = write
    throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' })
  }
  await expect(list.note(read(2, { kind: 'write' }))).rejects.toThrow('ENOSPC')
  for (const n of [3, 4]) await list.note(read(n, { kind: 'write' }))
  await list.close()
  const again = new CallList(path, () => now)
  await again.load()
  expect(again.shown(Infinity).map(({ id }) => id)).toEqual(['call-4', 'call-3', 'call-1'])
  await again.close()
})

test('the oldest go: after 5,000 entries, and after thirty days', async () => {
  const list = new CallList(join(folder, 'calls.jsonl'), () => now)
  for (let n = 0; n < 5_010; n++) await list.note(read(n))
  expect(list.shown(Infinity)).toHaveLength(5_000)
  expect(list.get('call-9')).toBeUndefined()
  expect(list.get('call-10')).toBeDefined()
  now += 30 * 86_400_000 + 5_009
  await list.note(read(5_010))
  expect(list.shown(Infinity).map((one) => one.id)).toEqual(['call-5010', 'call-5009'])
})

test('what was begun and has no end is told after the start, and the output of a command is not on the disk', async () => {
  const path = join(folder, 'calls.jsonl')
  const list = new CallList(path, () => now)
  await list.load()
  await list.note(read(1, { kind: 'run', about: 'make', no: undefined }))
  await list.note(read(2, { kind: 'run', about: 'ls', no: undefined, said: { did: 'run', exitCode: 0, output: 'secret words', isCut: false, ms: 1, isSandboxed: true, isTimedOut: false } }))
  await list.close()
  expect(readFileSync(path, 'utf8')).not.toContain('secret words')
  const again = new CallList(path, () => now)
  expect((await again.load()).map((one) => one.id)).toEqual(['call-1'])
  await again.close()
})
