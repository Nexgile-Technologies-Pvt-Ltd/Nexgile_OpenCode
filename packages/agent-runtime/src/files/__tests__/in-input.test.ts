import { describe, expect, test } from 'bun:test'
import type { DataSchema } from '@nexgile/agent-spec/schema'
import type { Json } from '../../contracts/index.ts'
import type { FileRow } from '../../store/index.ts'
import { type FilePlace, fieldOf, fileIdsIn, filePlaces, fileProblems, filesStandingIn, isWaiting, withFilesBeside } from '../in-input.ts'

const id = (n: number) => `file-00000000-0000-4000-8000-00000000000${n}`

test('the files in a value whose shape nobody knows are found in their order, with the first place of each', () => {
  const value = { note: `see ${id(9)}`, letter: id(2), papers: [id(1), { scan: id(3) }, id(2)], none: null, count: 3 }
  expect([...filesStandingIn(value)]).toEqual([[id(2), 'letter'], [id(1), 'papers/0'], [id(3), 'papers/1/scan']])
  expect(fileIdsIn(value)).toEqual([id(2), id(1), id(3)])
  expect([...filesStandingIn(id(1))]).toEqual([[id(1), '']])
  expect(filesStandingIn({ letter: 'file-1', other: undefined }).size).toBe(0)
})

test('a value that is nested as deep as nobody can write it stops nothing', () => {
  let value: unknown = id(1)
  for (let at = 0; at < 100_000; at++) value = [value]
  expect(fileIdsIn(value)).toEqual([id(1)])
})

const FILE: DataSchema = { type: 'string', format: 'file' }
const SCHEMA: DataSchema = {
  type: 'object',
  properties: {
    note: { type: 'string' }, count: { type: 'integer' }, letter: { ...FILE, types: ['application/pdf'], max_bytes: 2048 }, papers: { type: 'array', items: FILE }, sender: { type: 'object', properties: { photo: FILE } }, names: { type: 'array', items: { type: 'string' } },
  },
}

describe('the places of an input that hold a file', () => {
  test('with the rules of each, and with its name as an agent reads it', () => {
    const places = filePlaces(SCHEMA, { note: id(9), count: 3, letter: id(1), papers: [id(2), id(3)], sender: { photo: id(4) }, names: ['a'], more: id(5) })
    expect(places.map((place) => [fieldOf(place), place.id, place.maxBytes])).toEqual([['letter', id(1), 2048], ['papers.1', id(2), 25 * 1024 * 1024], ['papers.2', id(3), 25 * 1024 * 1024], ['sender.photo', id(4), 25 * 1024 * 1024]])
    expect(places[0]!.types).toEqual(['application/pdf'])
  })
  test('what has another shape than the package says holds none', () => {
    const values: Array<Json | undefined> = [undefined, null, 'text', 5, [], {}, { letter: null, papers: id(1), sender: 'x' }, { sender: null }, { papers: null }]
    for (const value of values) expect(filePlaces(SCHEMA, value)).toEqual([])
  })
})

describe('files that come beside the input', () => {
  const put = (input: object, ...files: Array<[field: string, id: string]>) => withFilesBeside(SCHEMA, input as never, files.map(([field, file]) => ({ field, id: file })))
  test('go into their fields, the second one of a list behind the first', () => {
    const input = { note: 'x' }
    expect(put(input, ['letter', id(1)], ['papers', id(2)], ['papers', id(3)], ['sender.photo', id(4)])).toEqual({ input: { note: 'x', letter: id(1), papers: [id(2), id(3)], sender: { photo: id(4) } }, problems: [] })
    expect(input).toEqual({ note: 'x' })
    expect(put({ letter: null }, ['letter', id(1)]).input).toEqual({ letter: id(1) })
  })
  test('a field that takes none, or another shape in its way, is said', () => {
    const wrong = (input: object, field: string) => put(input, [field, id(1)]).problems.map(({ path, code }) => [path.join('/'), code])
    for (const field of ['note', 'names', 'sender', 'other', 'sender.other', 'letter.more', 'papers.more', 'constructor', 'sender.__proto__']) expect([field, wrong({}, field)]).toEqual([field, [[field.replace('.', '/'), 'file_wrong']]])
    expect(wrong({ papers: 'text' }, 'papers')).toEqual([['papers', 'file_wrong']])
    for (const sender of ['text', ['a'], 5]) expect(wrong({ sender }, 'sender.photo')).toEqual([['sender/photo', 'file_wrong']])
    expect(put({}, ['letter', id(1)], ['letter', id(2)]).problems).toMatchObject([{ path: ['letter'], code: 'file_twice' }])
  })
})

describe('what is wrong with a file in an input', () => {
  const file = (more: Partial<FileRow> = {}): FileRow => ({
    id: id(1), state: 'ready', name: 'a.pdf', type: 'application/pdf', size: 2048, received: 2048, digest: 'x', hasPassword: false, told: null, reading: null, parts: [], dataKey: null,
    givenBy: { kind: 'person', id: 'mia' }, why: null, finding: null, lookedBy: null, addedAt: new Date(0), until: new Date(1), runId: null, caseId: null, field: null, step: null, requestKey: null, newer: null, drawn: null, opened: null, version: null, template: null, madeFrom: null, holds: null, ...more,
  })
  const place: FilePlace = { path: ['letter'], id: id(1), types: ['application/pdf'], maxBytes: 2048 }
  const said = (row: FileRow | null, more: Partial<FilePlace> = {}) => fileProblems([{ ...place, ...more }], new Map(row ? [[id(1), row]] : [])).map(({ path, code, message }) => [path.join('/'), code, message])

  test('nothing, when it is here, small enough and of its kind, or still waits for a look', () => {
    expect(said(file())).toEqual([])
    expect(said(file({ state: 'waiting', type: 'image/png' }))).toEqual([])
    expect(said(file({ type: 'image/png' }), { types: undefined })).toEqual([])
  })
  test('each reason has its own word and sentence', () => {
    const cases: Array<[FileRow | null, string, string, Partial<FilePlace>?]> = [
      [null, 'file_unknown', 'You gave no such file here'], [file(), 'file_unknown', 'You gave no such file here', { id: 7 }], [file({ state: 'coming', received: 100 }), 'file_not_whole', 'Only 100 of the 2048 bytes'],
      [file({ state: 'refused', why: 'virus', finding: 'Eicar' }), 'file_refused', 'found "Eicar"'], [file({ runId: 'run-1' }), 'file_used', 'A run has begun with this file'],
      [file({ size: 2049 }), 'file_too_large', 'larger than 2048 bytes.'], [file({ size: 3 * 1024 * 1024 }), 'file_too_large', 'larger than 2 MB.', { maxBytes: 2 * 1024 * 1024 }],
      [file({ type: 'image/png' }), 'file_kind', 'By its content, this file is "image/png". Only these are taken here: pdf.'], [file({ type: 'application/x-executable' }), 'file_kind', 'This file holds a program', { types: undefined }],
    ]
    for (const [row, code, sentence, more] of cases) expect(said(row, more)).toEqual([['letter', code, expect.stringContaining(sentence)]])
  })
  test('a look that is not over yet is no mistake: the input waits for it', () => {
    const waiting = (state: FileRow['state']): boolean => isWaiting([{ ...place, id: 'other' }, place], new Map([[id(1), file({ state })]]))
    expect([waiting('waiting'), waiting('ready'), waiting('coming'), waiting('refused')]).toEqual([true, false, false, false])
  })
})
