import { afterEach, beforeEach, expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { filesHolding, walk } from './helpers/files-holding.ts'

let dir: string
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'files-holding-')) })
// Windows holds a folder for a moment after the program in it has ended
afterEach(() => rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }))

test('finds each file that holds one of the texts, in every folder below', () => {
  mkdirSync(join(dir, 'a', 'b'), { recursive: true })
  writeFileSync(join(dir, 'a', 'b', 'one'), 'xx-token-1-xx')
  writeFileSync(join(dir, 'two'), Buffer.concat([Buffer.from([0, 255]), Buffer.from('token-2')]))
  writeFileSync(join(dir, 'three'), 'nothing')
  expect(filesHolding(dir, ['token-1', Buffer.from('token-2')]).sort()).toEqual([join('a', 'b', 'one'), 'two'])
  expect(filesHolding(dir, ['token-3'])).toEqual([])
  expect(filesHolding(join(dir, 'no-such-folder'), ['token-1'])).toEqual([])
  expect(walk(dir)).toHaveLength(3)
})

test('a link that leads nowhere is no file that is gone: the search leaves it out and ends', () => {
  symlinkSync(join(dir, 'no-such-file'), join(dir, 'link'))
  writeFileSync(join(dir, 'one'), 'token-1')
  expect(filesHolding(dir, ['token-1'])).toEqual(['one'])
})

test('a file that another program renames again and again does not end the search, and its text is found all the same', async () => {
  const writer = Bun.spawn(['sh', '-c', 'i=0; while [ $i -lt 4000 ]; do echo token-1 > marks.tmp; mv marks.tmp marks; i=$((i+1)); done'], { cwd: dir, stderr: 'ignore' })
  while (!existsSync(join(dir, 'marks'))) await Bun.sleep(1)
  try {
    for (const end = Date.now() + 1_000; Date.now() < end;) expect(filesHolding(dir, ['token-1']).length).toBeGreaterThan(0)
  } finally {
    writer.kill()
    await writer.exited
  }
})
