import { afterEach, describe, expect, test } from 'bun:test'
import { isNoText, wordsOf } from '@nexgile/agent-spec/files'
import { readyCopyOf } from '@nexgile/agent-spec/skills/ready'
import { placesChanged } from '../own.ts'
import { asCopyOf, filesOfReady, findReady, needReady, newerThan, setReadyShelfForTests } from '../shelf.ts'

afterEach(() => setReadyShelfForTests(null))
const of = (files: Record<string, string>) => new Map(Object.entries(files))

describe('how many places somebody changed', () => {
  const text = 'one\ntwo\nthree\nfour\nfive\nsix\nseven\n'
  test.each<[string, Record<string, string>, number]>([
    ['nothing', { 'SKILL.md': text }, 0],
    ['one line', { 'SKILL.md': text.replace('two', 'zwei') }, 1],
    ['two lines side by side are one place', { 'SKILL.md': text.replace('two\nthree', 'zwei\ndrei') }, 1],
    ['two lines with others between them are two', { 'SKILL.md': text.replace('two', 'zwei').replace('six', 'sechs') }, 2],
    ['a line more and a line less', { 'SKILL.md': text.replace('two\n', '').replace('six\n', 'six\nsix and a half\n') }, 2],
    ['only the end of the last line', { 'SKILL.md': text.trimEnd() }, 1],
    ['another file', { 'SKILL.md': text, 'files/a.md': 'a\n' }, 1],
    ['a file that is gone, and one that is new', { 'files/a.md': 'a\n' }, 2],
  ])('%s', (_, mine, places) => {
    expect(placesChanged(of({ 'SKILL.md': text }), of(mine))).toBe(places)
  })

  test('a file that is no text, and one that is very long, count as one', () => {
    const [was, is] = [wordsOf(new Uint8Array([0, 1, 2, 255])), wordsOf(new Uint8Array([0, 1, 3, 255]))]
    expect(isNoText(was)).toBe(true)
    expect(placesChanged(of({ 'a.bin': was }), of({ 'a.bin': is }))).toBe(1)
    expect(placesChanged(of({ 'a.bin': was }), of({ 'a.bin': was }))).toBe(0)
    const lines = (count: number) => Array.from({ length: count }, (_, at) => `line ${at}`).join('\n')
    // two places, that are counted in a short one only
    const less = (text: string) => text.replace('line 9\n', '').replace('line 99\n', '')
    expect([300, 30_000].map((count) => placesChanged(of({ 'a.md': lines(count) }), of({ 'a.md': less(lines(count)) })))).toEqual([2, 1])
  })
})

describe('the shelf', () => {
  test('a newer version is offered for one that this service knows, and for no other', () => {
    expect(newerThan({ id: 'meeting-minutes', version: '1.0' })).toBe('1.1')
    for (const [id, version] of [['meeting-minutes', '1.1'], ['meeting-minutes', '0.9'], ['meeting-minutes', '7.0'], ['nothing-like-it', '1.0'], ['__proto__', '1.0']] as const) expect(newerThan({ id, version })).toBeNull()
  })

  test('one that is not there answers 404', () => {
    expect(findReady('toString')).toBeNull()
    expect(() => needReady('nothing-like-it')).toThrow('There is no such ready skill.')
  })

  test('a copy with another name keeps every line but that of its name, in both languages and both versions', async () => {
    for (const language of ['en', 'de'] as const) {
      for (const version of ['1.0', '1.1']) {
        const copy = { id: 'meeting-minutes', version, language }
        const [own, other] = [(await filesOfReady(copy, 'meeting-minutes')).get('SKILL.md')!, (await filesOfReady(copy, 'our-minutes')).get('SKILL.md')!]
        expect(readyCopyOf(other)).toEqual(copy)
        expect(other.split('\n').filter((line, at) => line !== own.split('\n')[at])).toEqual(['name: our-minutes'])
      }
    }
  })

  test('the version is said anew where a head says another one, or none', async () => {
    const newest = { id: 'meeting-minutes', version: '1.1', language: 'en' } as const
    const old = await filesOfReady({ ...newest, version: '1.0' }, 'meeting-minutes')
    expect(readyCopyOf(asCopyOf(old, newest).get('SKILL.md')!)).toEqual(newest)
    const without = new Map(old).set('SKILL.md', '---\nname: a\ndescription: b\nmetadata:\n  author: us\n---\n\nText.\n')
    const said = asCopyOf(without, newest).get('SKILL.md')!
    expect(readyCopyOf(said)).toEqual(newest)
    expect(said).toContain('author: us')
    expect(asCopyOf(new Map([['a.md', 'x']]), newest)).toEqual(new Map([['a.md', 'x']]))
    const files = await filesOfReady(newest, 'meeting-minutes')
    expect(asCopyOf(files, newest)).toEqual(files as Map<string, string>)
  })
})
