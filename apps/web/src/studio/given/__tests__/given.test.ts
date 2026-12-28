/** The files of a try and of a test, without a page (FIL-1): what a field takes, what fits, and how a value travels with its files and without. */
import { describe, expect, test } from 'bun:test'
import type { Json, ObjectData } from '@nexgile/agent-spec/schema'
import { STUDIO_TRY_FILE_LIMITS, StudioKeptFile } from '@nexgile/platform-client'
import { EVERYTHING, MODEL } from '../../try/__tests__/made-up'
import { asMadeUp, filesOfProject, fitting, isGiven, isList, isMadeUp, LONGEST_TEXT, newName, problemOf, problemsIn, takesInField, toSend, withFileNames, withFiles, withGiven, withNames, withNumbers, withStandIns, withTexts, type GivenFile, type Takes } from '../given'

export const SHAPE: ObjectData = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    letter: { type: 'string', format: 'file', types: ['application/pdf', 'image/*'], max_bytes: 1_000 },
    photos: { type: 'array', items: { type: 'string', format: 'file', types: ['image/*'] }, maxItems: 3 },
    case: { type: 'object', properties: { any: { type: 'string', format: 'file' }, all: { type: 'array', items: { type: 'string', format: 'file' } } } },
  },
  required: ['letter'],
}
const PDF: GivenFile = { name: 'letter.pdf', text: 'The lamp arrived broken.' }
const KEPT_ID = '00000000-0000-4000-8000-0000000000f1'
const KEPT: GivenFile = { name: 'damage.jpg', file: KEPT_ID }
const EARLIER: GivenFile = { name: 'first.jpg', number: 'fil_1' }
const inStudio = (more: object = {}) => StudioKeptFile.parse({ id: KEPT_ID, name: 'damage.jpg', type: 'image/jpeg', bytes: 900, addedAt: '2027-03-01T08:00:00.000Z', addedBy: null, goneAt: '2027-03-31T08:00:00.000Z', ...more })
const LETTER = takesInField(SHAPE, 'letter')!

describe('what a field takes', () => {
  test('one file or a list of them, with its kinds and its size; every other field takes none', () => {
    expect(LETTER).toEqual({ most: 1, types: ['application/pdf', 'image/*'], maxBytes: 1_000 })
    expect(takesInField(SHAPE, 'photos')).toEqual({ most: 3, types: ['image/*'], maxBytes: STUDIO_TRY_FILE_LIMITS.fileBytes })
    expect(takesInField(SHAPE, 'case.any')).toEqual({ most: 1, types: null, maxBytes: STUDIO_TRY_FILE_LIMITS.fileBytes })
    // no more than an input can have
    expect(takesInField(SHAPE, 'case.all')!.most).toBe(STUDIO_TRY_FILE_LIMITS.perInput)
    for (const id of ['title', 'case', 'nothing', 'constructor', 'title.letter']) expect(takesInField(SHAPE, id), id).toBeNull()
    expect(['letter', 'photos', 'case.all', 'title'].map((id) => isList(SHAPE, id))).toEqual([false, true, true, false])
  })
  test('a list of lists of files takes none in one field', () => {
    const lists: ObjectData = { type: 'object', properties: { pages: { type: 'array', items: { type: 'array', items: { type: 'string', format: 'file' } } } } }
    expect(takesInField(lists, 'pages')).toBeNull()
  })
  test('a new one has the name of the field and an ending that fits', () => {
    const all: Array<[string, Takes['types'], string]> = [
      ['letter', ['application/pdf', 'image/*'], 'letter.pdf'], ['case.photos', ['image/*'], 'photos.jpg'], ['note', ['text/plain'], 'note.txt'], ['any', null, 'any.pdf'], ['rows', ['text/csv'], 'rows.csv'], ['odd', ['application/x-odd'], 'odd.pdf'],
    ]
    for (const [field, types, name] of all) expect(newName(field, { types }), field).toBe(name)
  })
})

describe('the files of a project', () => {
  const agent = EVERYTHING.tests['one-agent']!
  const withPhoto = (title: string, photo: Json) => ({ ...agent, title, input: { orderId: 'o-1', photo } })
  const model = {
    ...EVERYTHING,
    tests: {
      first: withPhoto('A broken lamp', { name: 'damage.jpg' }), same: withPhoto('The same photo', { name: 'damage.jpg' }), other: withPhoto('A letter', PDF as Json), odd: withPhoto('Not a file', 'photo.jpg'), none: agent,
    },
    documents: { policy: { ...MODEL.documents['refund-policy']!, title: 'Our policy', body: 'Within 30 days.' }, long: { ...MODEL.documents['refund-policy']!, title: 'Long', body: 'x'.repeat(200_000) } },
  } as unknown as typeof MODEL

  test('are those that its tests made up, each once with the first test that has it, and its documents', () => {
    expect(filesOfProject(model).map(({ from, title, file }) => [from, title, file])).toEqual([
      ['tests', 'A broken lamp', { name: 'damage.jpg' }], ['tests', 'A letter', PDF], ['documents', 'Our policy', { name: 'policy.md', text: 'Within 30 days.' }],
    ])
    expect(new Set(filesOfProject(model).map(({ key }) => key)).size).toBe(3)
    // as long as the text of a made-up file can be, and one letter more
    const long = (more: number) => ({ ...model, tests: {}, documents: { long: { ...MODEL.documents['refund-policy']!, body: 'x'.repeat(LONGEST_TEXT + more) } } }) as unknown as typeof MODEL
    expect([0, 1].map((more) => filesOfProject(long(more)).length)).toEqual([1, 0])
  })
  test('a field gets those that fit, and a document as a file of a kind that it takes', () => {
    const one = (name: string, from: 'tests' | 'documents' = 'tests') => ({ key: name, from, title: 't', file: { name, text: 'a' } })
    const names = (types: Takes['types']) => fitting([one('a.pdf'), one('b.jpg'), one('c.md', 'documents')], { types }).map(({ file }) => file.name)
    expect(names(null)).toEqual(['a.pdf', 'b.jpg', 'c.md'])
    expect(names(['application/pdf'])).toEqual(['a.pdf', 'c.pdf'])
    expect(names(['text/plain'])).toEqual(['c.md'])
    expect(names(['text/html'])).toEqual(['c.html'])
    // nobody can read the text of a photo, so a document is none
    expect(names(['image/*'])).toEqual(['b.jpg'])
  })
})

describe('what does not fit', () => {
  test('a kind that the field does not take, one that is too large, and one that is gone', () => {
    const why = (file: unknown, kept: readonly StudioKeptFile[] | null = [inStudio()]) => { const problem = problemOf(file, LETTER, kept); return problem && 'why' in problem ? problem.why : problem }
    expect([why(PDF), why({ name: 'photo.png' }), why(KEPT), why(EARLIER)]).toEqual([null, null, null, null])
    expect([why({ name: 'letter.docx', text: 'a' }), why({ name: 'letter' }), why(KEPT, [inStudio({ bytes: 1_001 })]), why(KEPT, [])]).toEqual(['kind', 'kind', 'too_large', 'gone'])
    expect(why(KEPT, [inStudio({ bytes: 1_000 })])).toBeNull()
    expect(why({ name: 'a.docx', file: KEPT_ID })).toBe('kind')
    // as long as nobody knows the list, nothing is said about it
    expect(why(KEPT, null)).toBeNull()
  })
  test('something else in the place of a file says what a file is', () => {
    for (const odd of [1, null, [], {}, { name: '' }, { name: 'a.pdf', text: 1 }, { name: 'a.pdf', more: true }, 'letter.pdf']) {
      const problem = problemOf(odd, LETTER, [])
      expect(problem && 'text' in problem ? problem.text.length : 0, JSON.stringify(odd)).toBeGreaterThan(5)
    }
  })
  test('each with its place in the value', () => {
    const value = { letter: { name: 'a.docx' }, photos: [{ name: 'a.jpg' }, KEPT, { name: 'b.pdf' }], case: { any: { name: 'macro.docm' } } }
    expect(problemsIn(SHAPE, value as Json, []).map(({ path, problem }) => [path, 'why' in problem && problem.why])).toEqual([[['letter'], 'kind'], [['photos', 1], 'gone'], [['photos', 2], 'kind'], [['case', 'any'], 'kind']])
    expect(problemsIn(SHAPE, { letter: PDF } as Json, [])).toEqual([])
  })
  test('three kinds of file, and nothing else is one', () => {
    expect([PDF, { name: 'a' }, KEPT, EARLIER].map(isGiven)).toEqual([true, true, true, true])
    expect([PDF, { name: 'a' }, KEPT, EARLIER].map((one) => isMadeUp(one as GivenFile))).toEqual([true, true, false, false])
    for (const odd of [null, 'a', [], {}, { name: 1 }, { name: 'a', text: 1 }, { name: 'a', file: null }]) expect(isGiven(odd), JSON.stringify(odd)).toBe(false)
  })
})

describe('on the way to the service and back', () => {
  const value = { title: 'Broken', letter: PDF, photos: [KEPT, { name: 'b.jpg' }], case: { all: [] } } as unknown as Json
  test('the files travel beside the value, and their places in it are empty', () => {
    const sent = toSend(SHAPE, value)
    // a list stays, so that nobody takes it for one that is missing
    expect(sent.value).toEqual({ title: 'Broken', photos: [], case: { all: [] } })
    expect(sent.files).toEqual([{ path: ['letter'], ...PDF }, { path: ['photos', 0], name: 'damage.jpg', file: KEPT_ID }, { path: ['photos', 1], name: 'b.jpg' }])
    expect(withGiven(SHAPE, sent.value, sent.files)).toEqual(value)
    expect(withFileNames(SHAPE, sent.value, sent.files)).toEqual({ title: 'Broken', letter: 'letter.pdf', photos: ['damage.jpg', 'b.jpg'], case: { all: [] } })
  })
  test('a name goes without the signs that turn its letters round', () => {
    expect(toSend(SHAPE, { letter: { name: 'let\u202Eter.pdf' } } as unknown as Json).files).toEqual([{ path: ['letter'], name: 'letter.pdf' }])
  })
  test('of an earlier try the numbers stay in the value, before the others of their list', () => {
    const sent = toSend(SHAPE, { letter: { name: 'letter.pdf', number: 'fil_2' }, photos: [KEPT, EARLIER] } as unknown as Json)
    expect(sent).toEqual({ value: { letter: 'fil_2', photos: ['fil_1'] }, files: [{ path: ['photos', 1], name: 'damage.jpg', file: KEPT_ID }] })
  })
  test('of a package that has another form by now the value comes back without them', () => {
    const other: ObjectData = { type: 'object', properties: { title: { type: 'string' }, letter: { type: 'integer' } } }
    expect(withGiven(other, { title: 'Broken' }, [{ path: ['letter'], name: 'a.pdf' }])).toEqual({ title: 'Broken' })
    expect(withFileNames(other, { title: 'Broken' }, [{ path: ['letter'], name: 'a.pdf' }])).toEqual({ title: 'Broken' })
  })
  test('a text stands for a file, and for an area without files the file for its text', () => {
    expect(withFiles(SHAPE, { letter: 'Broken.' })).toEqual({ letter: { name: 'letter.txt', text: 'Broken.' } })
    expect(withTexts(SHAPE, { letter: PDF, photos: [{ name: 'a.jpg' }, KEPT], title: 'x' } as unknown as Json)).toEqual({ letter: 'The lamp arrived broken.', photos: ['', ''], title: 'x' })
    expect(withStandIns(SHAPE, value)).toEqual({ title: 'Broken', letter: 'file', photos: ['file', 'file'], case: { all: [] } })
  })
  test('the numbers of a step get the names of their files', () => {
    const names = { fil_1: 'first.jpg' }
    expect(withNumbers(SHAPE, { letter: 'fil_1', title: 'fil_1' }, names)).toEqual({ letter: { name: 'first.jpg', number: 'fil_1' }, title: 'fil_1' })
    // one whose name nobody knows stays as it is
    for (const letter of ['fil_9', 'constructor', 7]) expect(withNumbers(SHAPE, { letter }, names)).toEqual({ letter })
    expect(withNames({ a: ['fil_1', 'constructor', 1], b: { c: 'fil_1' }, d: null }, names)).toEqual({ a: ['first.jpg', 'constructor', 1], b: { c: 'first.jpg' }, d: null })
    expect(withNames('fil_1', undefined)).toBe('fil_1')
    expect(withNames({ photos: ['fil_1', 'fil_1'], none: [], mixed: ['fil_1', 'x'] }, names)).toEqual({ photos: 'first.jpg, first.jpg', none: [], mixed: ['first.jpg', 'x'] })
  })
  test('in a test each one is made up: those that were handed in as somebody says, and the others of a list move up', () => {
    const files = toSend(SHAPE, { letter: PDF, photos: [KEPT, { name: 'b.jpg' }] } as unknown as Json).files
    expect(asMadeUp(files, () => null)).toEqual([{ path: ['letter'], ...PDF }, { path: ['photos', 0], name: 'b.jpg' }])
    expect(asMadeUp(files, (id) => (id === KEPT_ID ? { name: 'damage.jpg', text: 'A crack.' } : null))).toEqual([{ path: ['letter'], ...PDF }, { path: ['photos', 0], name: 'damage.jpg', text: 'A crack.' }, { path: ['photos', 1], name: 'b.jpg' }])
  })
})
