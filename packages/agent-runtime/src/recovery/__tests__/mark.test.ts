/** What the mark in the object store says about a database (SHP-2). */
import { describe, expect, test } from 'bun:test'
import type { ObjectStore } from '../../store/index.ts'
import { readMark, whatMarkSays, writeMark } from '../index.ts'

const mark = (life: string, beat: number, known: string[] = []) => ({ life, beat, known })
const row = (life: string, beat: number, known: string[] = [], isMarked = true) => ({ life, beat, known, isMarked })

describe('what the mark says', () => {
  test.each([
    ['the beat before', row('a', 7), mark('a', 7), 'ours'],
    ['an older mark: another program was slower, or the object store was away', row('a', 9), mark('a', 3), 'ours'],
    ['a mark that is ahead by one beat: this database is an older copy', row('a', 7), mark('a', 8), 'older'],
    ['the first beat of all', row('a', 0, [], false), null, 'ours'],
    ['no mark, and this life never saw its own: it stopped right before it wrote it', row('a', 1, [], false), null, 'ours'],
    ['no mark, and there was one', row('a', 7), null, 'missing'],
    ['a new database with a used object store', row('b', 0, [], false), mark('a', 3), 'other'],
    ['a life that replaced this one', row('a', 9), mark('b', 1, ['a']), 'other'],
    ['the one that this life replaced wrote once more', row('b', 4, ['a']), mark('a', 12), 'ours'],
    ['this life was opened, and stopped right before it wrote its first mark', row('b', 4, ['a'], false), mark('a', 12), 'ours'],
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

  test.each(['', 'null', '[]', '{', '{"life":7,"known":[],"beat":1}', '{"life":"a","beat":1}', '{"life":"a","known":[],"beat":"many"}'])('one that nobody can read counts as none: %s', async (text) => {
    kept.set('installation/mark.json', new TextEncoder().encode(text))
    expect(await readMark(objects)).toBeNull()
  })
})
