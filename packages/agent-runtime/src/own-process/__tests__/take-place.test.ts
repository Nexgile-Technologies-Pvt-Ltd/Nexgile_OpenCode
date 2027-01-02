/** A finished file takes the place of an older one that somebody reads at this moment, also on Windows. */
import { afterAll, expect, test } from 'bun:test'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { rename } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { takePlace } from '../take-place.ts'

const folder = mkdtempSync(join(tmpdir(), 'take-place-'))
afterAll(() => rmSync(folder, { recursive: true, force: true }))
const at = (name: string) => join(folder, name)
/** Somebody has the old file open for the first `times` tries. */
const held = (times: number, code = 'EPERM') => {
  const tries: number[] = []
  const move = async (from: unknown, to: unknown) => {
    tries.push(performance.now())
    if (tries.length <= times) throw Object.assign(new Error(code), { code })
    await rename(from as string, to as string)
  }
  return { tries, move: move as typeof rename }
}

test('on Windows it waits for whoever has the old file open', async () => {
  for (const code of ['EPERM', 'EACCES', 'EBUSY']) {
    writeFileSync(at('new'), code)
    writeFileSync(at('there'), 'old')
    const { tries, move } = held(3, code)
    await takePlace(at('new'), at('there'), { platform: 'win32', move })
    expect([tries.length, readFileSync(at('there'), 'utf8')]).toEqual([4, code])
  }
})

test('but not for ever, not for another mistake, and nowhere else', async () => {
  const long = held(Infinity)
  await expect(takePlace(at('a'), at('b'), { platform: 'win32', move: long.move, mostMs: 60 })).rejects.toThrow('EPERM')
  expect(long.tries.length).toBeGreaterThan(1)
  for (const [code, platform] of [['ENOENT', 'win32'], ['ENOSPC', 'win32'], ['EPERM', 'linux'], ['EBUSY', 'darwin']] as const) {
    const { tries, move } = held(Infinity, code)
    await expect(takePlace(at('a'), at('b'), { platform, move })).rejects.toThrow(code)
    expect(tries).toHaveLength(1)
  }
})

test('50 that take the same place at once leave one whole file, and nothing beside it', async () => {
  const texts = Array.from({ length: 50 }, (_, n) => String(n).repeat(10_000))
  await Promise.all(texts.map(async (text, n) => {
    writeFileSync(at(`part-${n}`), text)
    await takePlace(at(`part-${n}`), at('one'))
  }))
  expect(texts).toContain(readFileSync(at('one'), 'utf8'))
  expect(readdirSync(folder).filter((name) => name.startsWith('part-'))).toEqual([])
})
