/** What the list of tries says about each one, and what goes to the Runtime. */
import { describe, expect, test } from 'bun:test'
import type { ObjectData } from '@nexgile/agent-spec/schema'
import { allOf, besideOf, headOf, numberOf, pauseOf, valuesOf, withFiles } from '../words.ts'

const COMMIT: ObjectData = {
  type: 'object',
  required: ['repo', 'branch', 'message', 'files'],
  properties: {
    note: { type: 'string', title: 'Note' },
    repo: { type: 'string', title: 'Repository, such as acme/shop' },
    branch: { type: 'string', title: 'Branch' },
    message: { type: 'string', title: 'Message' },
    draft: { type: 'boolean', title: 'Draft' },
    labels: { type: 'array', title: 'Labels', items: { type: 'string' } },
    files: { type: 'array', title: 'Files', items: { type: 'object', required: ['path'], properties: { path: { type: 'string', title: 'File' }, text: { type: 'string' }, paper: { type: 'string', format: 'file' } } } },
  },
}
const FIRST = { note: 'n', repo: 'acme/shop', branch: 'agent/price', message: 'x', files: [{ path: 'a.txt', text: 'a' }] }

describe('with which values', () => {
  test('the first try says what the action needs, in the order of the form', () => {
    expect(valuesOf(COMMIT, FIRST, null)).toEqual([{ name: 'Repository', value: 'acme/shop' }, { name: 'Branch', value: 'agent/price' }])
    // an action that needs nothing says what somebody has written all the same
    expect(valuesOf({ ...COMMIT, required: [] }, { note: 'n' }, null)).toEqual([{ name: 'Note', value: 'n' }])
    expect(valuesOf(COMMIT, {}, null)).toEqual([])
  })

  test('a field without a title has its name, and of a long title the beginning is enough', () => {
    const form: ObjectData = { type: 'object', properties: { a: { type: 'string' }, b: { type: 'string', title: '(none)' } } }
    expect(valuesOf(form, { a: '1', b: '2' }, null)).toEqual([{ name: 'a', value: '1' }, { name: '(none)', value: '2' }])
  })

  test('the next ones say what is different, however deep it stands', () => {
    expect(valuesOf(COMMIT, { ...FIRST, branch: 'main' }, FIRST)).toEqual([{ name: 'Branch', value: 'main' }])
    expect(valuesOf(COMMIT, { ...FIRST, files: [{ path: '.github/workflows/ci.yml', text: 'a' }] }, FIRST)).toEqual([{ name: 'File', value: '.github/workflows/ci.yml' }])
    expect(valuesOf(COMMIT, { ...FIRST, draft: false, labels: ['bug', 'new'] }, FIRST)).toEqual([{ name: 'Draft', value: 'false', isYes: false }, { name: 'Labels', value: 'bug, new' }])
  })

  test('the same values once more, or one of them left out, say the first ones again', () => {
    for (const again of [FIRST, { ...FIRST, note: undefined }]) expect(valuesOf(COMMIT, again, FIRST).map(({ name }) => name)).toEqual(['Repository', 'Branch'])
  })

  test('a long text is cut to one line, and never in the middle of a sign', () => {
    const [long] = valuesOf(COMMIT, { repo: `${'x'.repeat(59)}😀 and more` }, null)
    expect(long!.value).toBe(`${'x'.repeat(59)}…`)
    expect(valuesOf(COMMIT, { repo: 'one\ntwo' }, null)).toEqual([{ name: 'Repository', value: 'one…' }])
  })

  test('a value of another shape than its form breaks nothing', () => {
    expect(valuesOf(COMMIT, { repo: { a: 1 }, files: 'none', labels: 7, branch: null }, null)).toEqual([])
    expect(valuesOf(COMMIT, { constructor: 'x', toString: 'y' }, null)).toEqual([])
  })
})

describe('what came back', () => {
  const output: ObjectData = { type: 'object', properties: { repo: { type: 'string', title: 'Repository', nullable: true }, commit: { type: 'string', title: 'Commit' } } }
  test('the first value of the answer; of a commit the beginning of its number', () => {
    expect(headOf(output, { commit: '9f31c02a'.padEnd(40, '0'), repo: null }, [])).toEqual([{ name: 'Commit', value: '9f31c02' }])
    // what somebody wrote in the form is nothing new
    expect(headOf(output, { repo: 'acme/shop', commit: 'c1' }, [{ name: 'Repository', value: 'acme/shop' }])).toEqual([{ name: 'Commit', value: 'c1' }])
    expect(headOf(output, { repo: 'acme/shop' }, allOf(COMMIT, FIRST))).toBeNull()
    expect(headOf(output, {}, [])).toBeNull()
  })
  test('an answer of lists says how many are in each, so that one that was refused is not missed', () => {
    const list = (title: string) => ({ type: 'array' as const, title, items: { type: 'object' as const, properties: { name: { type: 'string' as const, title: 'Its name' } } } })
    const handed: ObjectData = { type: 'object', properties: { handedOver: list('What has changed hands'), isAlready: { type: 'array', title: 'Those of before', items: { type: 'string' } }, refused: list('What was refused, and why') } }
    const [one, two] = [{ name: 'Lantern works' }, { name: 'Beacon works' }]
    expect(headOf(handed, { handedOver: [one, two], isAlready: [], refused: [one] }, [])).toEqual([{ name: 'What has changed hands', value: '2' }, { name: 'What was refused', value: '1' }])
    expect(headOf(handed, { handedOver: [], isAlready: [], refused: [one] }, [])).toEqual([{ name: 'What was refused', value: '1' }])
    // a value of its own in front of them says more
    expect(headOf({ ...handed, properties: { campaign: { type: 'string', title: 'Campaign' }, ...handed.properties } }, { campaign: 'c1', handedOver: [one] }, [])).toEqual([{ name: 'Campaign', value: 'c1' }])
  })
  test('an answer that begins with counts says each that is not zero, so that nobody takes a part for the whole', () => {
    const count = (title: string) => ({ type: 'integer' as const, title })
    const many: ObjectData = { type: 'object', properties: { changed: count('Changed'), refused: count('Refused'), notFound: count('Not found'), calls: count('Calls'), left: { type: 'array', items: { type: 'object', properties: { why: { type: 'string', title: 'Why' } } } } } }
    expect(headOf(many, { changed: 409, refused: 2, notFound: 1, calls: 5, left: [{ why: 'x' }] }, [])).toEqual([{ name: 'Changed', value: '409' }, { name: 'Refused', value: '2' }, { name: 'Not found', value: '1' }])
    expect(headOf(many, { changed: 0, refused: 2, notFound: 0, calls: 1, left: [] }, [{ name: 'Number', value: '2' }])).toEqual([{ name: 'Refused', value: '2' }, { name: 'Calls', value: '1' }])
    // one count alone, and one behind something else, say no more than any other value
    expect(headOf({ type: 'object', properties: { rows: count('Rows'), name: { type: 'string', title: 'Name' } } }, { rows: 0, name: 'a' }, [])).toEqual([{ name: 'Rows', value: '0' }])
    expect(headOf({ type: 'object', properties: { name: { type: 'string', title: 'Name' }, ...many.properties } }, { name: 'a', changed: 1, refused: 1 }, [])).toEqual([{ name: 'Name', value: 'a' }])
  })
  test('of a list how many there are', () => {
    expect(headOf({ type: 'array', items: output }, [{}, {}], [])).toEqual({ count: 2 })
    expect(headOf({ type: 'array', items: output }, [], [])).toEqual({ count: 0 })
  })
})

test('the fields that nobody needs stand aside, unless the example has something for them', () => {
  expect(besideOf(COMMIT, { repo: 'acme/shop', draft: false })).toEqual(['note', 'labels'])
  expect(besideOf(COMMIT, undefined)).toEqual(['note', 'draft', 'labels'])
  expect(besideOf({ type: 'object', properties: {} }, {})).toEqual([])
})

test('the name of a made-up file goes beside the input, with its place', () => {
  const { input, files } = withFiles(COMMIT, { ...FIRST, files: [{ path: 'a', text: 'a' }, { path: 'b', paper: 'plan.pdf' }] }, 'Made up')
  expect(input['files']).toEqual([{ path: 'a', text: 'a' }, { path: 'b' }])
  expect(files).toEqual([{ path: ['files', 1, 'paper'], name: 'plan.pdf', text: 'Made up' }])
  expect(withFiles(COMMIT, FIRST, 'Made up')).toEqual({ input: FIRST, files: [] })
})

test('the same request has the same number, and it is one that the Runtime takes', () => {
  const name = '0123456789abcdef0123456789abcdef'
  expect(numberOf(name)).toBe('01234567-89ab-4def-8123-456789abcdef')
  expect(numberOf(name)).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
})

test('the page asks often at the beginning, less often later, and hardly ever when it is over', () => {
  const startedAt = '2026-12-01T10:00:00.000Z'
  const after = (seconds: number, state = 'works') => pauseOf({ state, startedAt }, Date.parse(startedAt) + seconds * 1000)
  expect([pauseOf(undefined, 0), after(1), after(20), after(90), after(1, 'waits')]).toEqual([1000, 700, 2000, 5000, 3000])
  for (const over of ['done', 'failed', 'stopped']) expect(after(1, over)).toBeGreaterThan(600_000)
})
