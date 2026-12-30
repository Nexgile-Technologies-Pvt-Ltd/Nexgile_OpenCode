/** The files of a value on their way between Studio and a Runtime (FIL-1). */
import { describe, expect, test } from 'bun:test'
import type { Json, ObjectData } from '../../schema/index.ts'
import { putFilesIn, takeFilesOut } from '../index.ts'

const FILE = { type: 'string', format: 'file' } as const
const SHAPE: ObjectData = {
  type: 'object',
  properties: {
    note: { type: 'string' },
    invoice: FILE,
    photos: { type: 'array', items: FILE },
    sender: { type: 'object', properties: { name: { type: 'string' }, passport: { ...FILE, nullable: true } } },
    papers: { type: 'array', items: { type: 'object', properties: { title: { type: 'string' }, paper: FILE } } },
  },
}
const letter = (name: string) => ({ name, text: 'A letter.' })
const WHOLE: Record<string, Json> = {
  note: 'n', invoice: letter('a.pdf'), photos: [letter('b.jpg'), letter('c.jpg')], sender: { name: 'Mia', passport: letter('d.pdf') }, papers: [{ title: 'one', paper: letter('e.pdf') }, { title: 'two' }, { title: 'three', paper: letter('f.pdf') }],
}

test('the files come out with their places, and go back to them', () => {
  const { value, files } = takeFilesOut(SHAPE, WHOLE)
  expect(value).toEqual({ note: 'n', photos: [], sender: { name: 'Mia' }, papers: [{ title: 'one' }, { title: 'two' }, { title: 'three' }] })
  expect(files.map(({ path, file }) => [path.join('.'), (file as { name: string }).name])).toEqual([['invoice', 'a.pdf'], ['photos.0', 'b.jpg'], ['photos.1', 'c.jpg'], ['sender.passport', 'd.pdf'], ['papers.0.paper', 'e.pdf'], ['papers.2.paper', 'f.pdf']])
  const back = putFilesIn(SHAPE, value, files)
  expect(back).toEqual({ ok: true, value: WHOLE })
  // what came in stays as it was
  expect(value).toEqual({ note: 'n', photos: [], sender: { name: 'Mia' }, papers: [{ title: 'one' }, { title: 'two' }, { title: 'three' }] })
})

test('an empty place stays one, and a group that is not there comes with its file', () => {
  expect(takeFilesOut(SHAPE, { sender: { passport: null } })).toEqual({ value: { sender: { passport: null } }, files: [] })
  expect(putFilesIn(SHAPE, { sender: { passport: null } }, [{ path: ['sender', 'passport'], file: 'x' }])).toEqual({ ok: true, value: { sender: { passport: 'x' } } })
  expect(putFilesIn(SHAPE, {}, [{ path: ['sender', 'passport'], file: 'x' }, { path: ['photos', 0], file: 'y' }])).toEqual({ ok: true, value: { sender: { passport: 'x' }, photos: ['y'] } })
})

describe('a file goes only where the shape has one', () => {
  for (const [what, value, path] of [
    ['a field that nobody has', {}, ['other']],
    ['a field for a text', {}, ['note']],
    ['a group', {}, ['sender']],
    ['a list, without a number', {}, ['photos']],
    ['a hole in a list', {}, ['photos', 1]],
    ['a word in a list', {}, ['photos', 'length']],
    ['something that stands there already', { invoice: 'x' }, ['invoice']],
    ['a value that is no group', { sender: 'Mia' }, ['sender', 'passport']],
    ['a list in place of a group', { sender: [] }, ['sender', 'passport']],
    ['what every object has', {}, ['__proto__', 'passport']],
    ['no place', {}, []],
  ] as const) test(what, () => expect(putFilesIn(SHAPE, value as never, [{ path: [...path], file: 'x' }])).toEqual({ ok: false, path: [...path] }))
  test('a value that is no object', () => expect(putFilesIn(SHAPE, 'text', [{ path: ['invoice'], file: 'x' }]).ok).toBe(false))
  test('nothing at all is an empty one', () => expect(putFilesIn(SHAPE, null, [{ path: ['invoice'], file: 'x' }])).toEqual({ ok: true, value: { invoice: 'x' } }))
})
