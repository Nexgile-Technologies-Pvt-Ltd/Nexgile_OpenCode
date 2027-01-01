/** What the mark in the object store says about a database (SHP-2). */
import { describe, expect, test } from 'bun:test'
import type { ObjectStore } from '../../store/index.ts'
import { markForACopy, readMark, whatMarkSays, writeMark } from '../index.ts'
import { mayMove } from '../mark.ts'

const mark = (life: string, beat: number, known: string[] = []) => ({ life, beat, known })
const row = (life: string, beat: number, known: string[] = []) => ({ life, beat, known })

describe('what the mark says', () => {
  test.each([
    ['the beat before', row('a', 7), mark('a', 7), 'ours'],
    ['an older mark: another program was slower, or the object store was away', row('a', 9), mark('a', 3), 'ours'],
    ['a mark that is ahead by one beat: this database is an older copy', row('a', 7), mark('a', 8), 'older'],
    ['the first beat of all', row('a', 0), null, 'ours'],
    ['no mark, because the program stopped right before it wrote it', row('a', 1), null, 'ours'],
    ['a new database with a used object store', row('b', 0), mark('a', 3), 'other'],
    ['a life that replaced this one', row('a', 9), mark('b', 1, ['a']), 'other'],
    ['the one that this life replaced wrote once more', row('b', 4, ['a']), mark('a', 12), 'ours'],
    ['this life was opened, and stopped right before it wrote its first mark', row('b', 4, ['a']), mark('a', 12), 'ours'],
    ['the third life has replaced the second one', row('b', 4, ['a']), mark('c', 1, ['b', 'a']), 'other'],
  ] as const)('%s', (_, database, there, says) => {
    expect(whatMarkSays({ ...database, known: [...database.known] }, there && { ...there, known: [...there.known] })).toBe(says)
  })
})

describe('the mark in the object store', () => {
  const kept = new Map<string, Uint8Array>()
  const objects = { put: async (key: string, bytes: Uint8Array) => void kept.set(key, bytes), get: async (key: string) => kept.get(key) ?? null } as unknown as ObjectStore

  test('comes back as it was written, and holds nothing about an area or a person', async () => {
    expect(await readMark(objects)).toBeNull()
    await writeMark(objects, { ...mark('a', 3, ['b']), waits: true } as never)
    expect(await readMark(objects)).toEqual(mark('a', 3, ['b']))
    expect(kept.keys().toArray()).toEqual(['installation/mark.json'])
    expect(JSON.parse(new TextDecoder().decode(kept.get('installation/mark.json')))).toEqual({ life: 'a', known: ['b'], beat: 3 })
  })

  test('a life in which no area was opened yet counts in an object of its own', async () => {
    await writeMark(objects, mark('c', 5, ['a']), { isWaiting: true })
    await writeMark(objects, mark('d', 6, ['a']), { isWaiting: true })
    expect(await readMark(objects, 'c')).toEqual(mark('c', 5, ['a']))
    expect(await readMark(objects, 'd')).toEqual(mark('d', 6, ['a']))
    expect(await readMark(objects, 'a')).toBeNull()
    expect(await readMark(objects)).toEqual(mark('a', 3, ['b']))
  })

  test.each(['', 'null', '[]', '{', '{"life":7,"known":[],"beat":1}', '{"life":"a","beat":1}', '{"life":"a","known":[],"beat":"many"}'])('one that nobody can read is that of another one, and not a missing one: %s', async (text) => {
    kept.set('installation/mark.json', new TextEncoder().encode(text))
    const found = await readMark(objects)
    expect(found).not.toBeNull()
    expect(whatMarkSays(row('a', 7), found)).toBe('other')
  })
})

test('the mark for a copy that goes into another Runtime: that one finds itself an older one, whatever the first does', () => {
  const path = 'installation/mark.json'
  const copy = JSON.parse(new TextDecoder().decode(markForACopy(path, new TextEncoder().encode(JSON.stringify(mark('a', 7, ['z']))))!)) as ReturnType<typeof mark>
  expect<object>(copy).toEqual({ life: 'a', known: ['z'], beat: expect.any(Number), moves: true })
  // whoever was given it starts it at another address, and is not asked why
  expect([mayMove(copy), mayMove(mark('a', 7)), mayMove(null)]).toEqual([true, false, false])
  // the database was read some beats before its objects, or right after the last one
  for (const beat of [5, 7, 8, 50_000]) expect(whatMarkSays(row('a', beat, ['z']), copy)).toBe('older')
  // everything else goes along as it is
  expect(markForACopy('service/run/1/a', new TextEncoder().encode('{"life":"a","known":[],"beat":7}'))).toBeNull()
  for (const text of ['', 'null', '{"life":1}', 'no mark']) expect(markForACopy(path, new TextEncoder().encode(text))).toBeNull()
})
