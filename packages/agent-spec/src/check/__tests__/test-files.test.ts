/** The files that people give in a test: what may stand there, and that the check knows the places from the form and from the input of what is tested. */
import { describe, expect, test } from 'bun:test'
import { mediaTypeOf, PACKAGE_LIMITS, readPart, TestFileSchema, withFilesAs, type Json, type ObjectData } from '../../schema/index.ts'
import { swap, write, type Change } from '../examples/index.ts'
import { found } from './helpers.ts'

const REFUND = 'workflows/refund.yaml'
const TEST = 'tests/letter.yaml'
const FORM = `- { id: letter, label: The letter, kind: file, required: true }
      - { id: note, label: A note, kind: text }`
const asks: Change = swap(REFUND, 'steps:\n  - id: read-letter\n', `steps:
  - id: ask
    title: Ask for the letter
    kind: ask
    to: role:finance-lead
    question: Which letter came?
    form:
      ${FORM}
    deadline: 48h
    stand_in: role:finance-head

  - id: read-letter
`)
const reads: Change = swap(REFUND, 'letter: ${input.letter}', 'letter: ${steps.ask.output.letter}')
const takesFile: Change = swap('agents/letter-reader.yaml', 'letter: { type: string, maxLength: 20000 }', 'letter: { type: string, format: file }')
const aTest = (body: string): Change => write(TEST, `id: letter\ntitle: A letter comes\n${body}\nexpect: { state: done }\n`)
const answered = (value: string) => aTest(`workflow: refund\ninput: { invoiceId: INV-1, letter: none }\nanswers: [{ step: ask, value: ${value} }]`)
const problems = (one: Change) => found('refund', asks, reads, takesFile, one).map(({ code, severity, file, path, message, fix, line }) => ({ code, severity, file, at: path.join('.'), message, fix, line }))

describe('in the answer to a question', () => {
  test('its name and its text, or the name alone', () => {
    expect(problems(answered('{ letter: { name: letter.pdf, text: The lamp arrived broken. } }'))).toEqual([])
    expect(problems(answered('{ letter: { name: damage.jpg }, note: a photo }'))).toEqual([])
    // what a program recognises in it
    expect(problems(answered('{ letter: { name: damage.jpg, text: Broken } }'))).toEqual([])
  })

  test('something else than a file: says what to write', () => {
    for (const value of ['letter.pdf', '7', '[letter.pdf]'])
      expect(problems(answered(`{ letter: ${value} }`))).toEqual([{
        code: 'wrong_type', severity: 'error', file: TEST, at: 'answers.0.value.letter', line: 5,
        message: 'Here a person gives a file. Write the file itself: { name: letter.pdf, text: "What stands in it." }, or without "text" for one that nobody can read.', fix: expect.stringContaining('At "answers[0].value.letter" in tests/letter.yaml'),
      }])
  })

  test('a recording with a text, a name that is missing, and a field too many', () => {
    expect(problems(answered('{ letter: { name: call.mp3, text: Broken } }'))).toMatchObject([{ at: 'answers.0.value.letter.text', message: 'Nobody can read the text of such a file, so take "text" out, or give the name of one that can be read: "letter.pdf", "letter.docx", "letter.xlsx", "letter.txt", "letter.jpg".' }])
    expect(problems(answered('{ letter: { text: Broken } }'))).toMatchObject([{ code: 'missing', at: 'answers.0.value.letter.name' }])
    expect(problems(answered('{ letter: { name: letter.pdf, content: Broken } }'))).toMatchObject([{ code: 'unknown_field', at: 'answers.0.value.letter.content' }])
  })

  test('an archive with what lies in it, for an agent that unpacks it', () => {
    const zip = (body: string) => problems(answered(`{ letter: ${body} }`))
    expect(zip('{ name: delivery.zip, files: [{ name: prices/north.csv, text: "a;b" }, { name: prices/south.csv }] }')).toEqual([])
    expect(zip('{ name: delivery.pdf, files: [{ name: a.csv, text: a }] }')).toMatchObject([{ at: 'answers.0.value.letter.files', message: expect.stringContaining('ends in ".zip"') }])
    expect(zip('{ name: delivery.zip, text: Broken, files: [{ name: a.csv, text: a }] }')).toMatchObject([{ at: 'answers.0.value.letter.text', message: 'An archive has either files or a text. Take one of them out.' }])
    expect(zip('{ name: delivery.zip, files: [] }')).toHaveLength(1)
    for (const name of ['../a.csv', '/etc/a.csv', 'a//b.csv', './a.csv', 'a/..', 'a\\b.csv']) expect([name, zip(`{ name: delivery.zip, files: [{ name: '${name}', text: a }] }`)]).toMatchObject([name, [{ at: 'answers.0.value.letter.files.0.name' }]])
    expect(zip('{ name: delivery.zip, files: [{ name: a.csv, text: a }, { name: a.csv, text: b }] }')).toMatchObject([{ at: 'answers.0.value.letter.files.1.name', message: 'Another file of the archive has this name.' }])
  })

  test('a text of 100,000 characters, and one more', () => {
    const long = (length: number) => problems(answered(`{ letter: { name: letter.txt, text: ${'a'.repeat(length)} } }`))
    expect(long(PACKAGE_LIMITS.documentText)).toEqual([])
    expect(long(PACKAGE_LIMITS.documentText + 1)).toMatchObject([{ code: 'wrong_value', at: 'answers.0.value.letter.text', message: 'This text has at most 100000 characters. It has 100001.' }])
  })

  test('only fields for a file are looked at, and only where a step asks', () => {
    expect(problems(answered('{ letter: { name: letter.pdf }, note: letter.pdf }'))).toEqual([])
    expect(problems(answered('{ letter: { name: letter.pdf }, note: { name: letter.pdf } }'))).toMatchObject([{ code: 'wrong_type', at: 'answers.0.value.note', message: 'Here has to be a text, not a group of fields.' }])
    // the answer to an approval, and to a step that asks nobody, is said elsewhere
    expect(problems(aTest('workflow: refund\ninput: { invoiceId: INV-1, letter: none }\nanswers: [{ step: decide, value: { letter: x } }]')).map(({ code, at }) => [code, at])).toEqual([['UNKNOWN_NAME', 'answers.0.step']])
  })

  test('also in a workflow that the tested one starts', () => {
    const outer = write('workflows/post.yaml', `id: post
title: The post of a day
time_zone: UTC
case: { key: "\${input.invoiceId}" }
triggers: [{ id: by-hand, kind: manual }]
input: { type: object, properties: { invoiceId: { type: string, minLength: 1, maxLength: 40 } }, required: [invoiceId] }
steps: [{ id: one, title: One letter, kind: workflow, workflow: refund, with: { invoiceId: "\${input.invoiceId}", letter: none } }]
deadline: 60d
`)
    const inside = aTest('workflow: post\ninput: { invoiceId: INV-1 }\nanswers: [{ step: ask, value: { letter: letter.pdf } }]')
    expect(found('refund', asks, reads, takesFile, outer, inside).map(({ code, path }) => [code, path.join('.')])).toEqual([['wrong_type', 'answers.0.value.letter']])
  })
})

describe('in the input', () => {
  test('of an agent alone: the file itself, because a number leads to nothing in a test', () => {
    const alone = (letter: string) => problems(aTest(`agent: letter-reader\ninput: { invoiceId: INV-1, letter: ${letter} }`))
    expect(alone('{ name: letter.docx, text: "# Dear shop" }')).toEqual([])
    expect(alone('file-1')).toMatchObject([{ code: 'wrong_type', at: 'input.letter', message: expect.stringContaining('Write the file itself') }])
  })

  test('a text of the input may be as long as that of a file, and other texts of a test may not', () => {
    const [input, long] = [swap(REFUND, 'letter: { type: string, maxLength: 20000 }', 'letter: { type: string, maxLength: 100000 }'), 'a'.repeat(PACKAGE_LIMITS.documentText)]
    const of = (letter: string, more = '') => found('refund', input, aTest(`workflow: refund\ninput: { invoiceId: INV-1, letter: ${letter} }${more}`)).filter(({ file }) => file === TEST).map(({ path }) => path.join('.'))
    expect([of(long), of(`${long}a`), of('a', `\ndescription: ${long}`)]).toEqual([[], ['input.letter'], ['description']])
  })

  test('of a workflow: also a number, which it only hands on', () => {
    const input = swap(REFUND, 'letter: { type: string, maxLength: 20000 }', 'letter: { type: string, format: file }')
    const of = (letter: string) => found('refund', input, aTest(`workflow: refund\ninput: { invoiceId: INV-1, letter: ${letter} }`)).filter(({ file }) => file === TEST).map(({ path }) => path.join('.'))
    expect([of('file-1'), of('{ name: letter.pdf, text: Broken }'), of('{ title: Broken }')]).toEqual([[], [], ['input.letter.name', 'input.letter.title']])
  })
})

test('the places of files in a value: in groups and lists, and none where nothing stands', () => {
  const file = { type: 'string', format: 'file' } as const
  const shape: ObjectData = { type: 'object', properties: { one: file, papers: { type: 'array', maxItems: 5, items: { type: 'object', properties: { paper: file, day: { type: 'string', format: 'date' } } } }, note: { type: 'string' } } }
  const seen: Array<[string, Json]> = []
  const value: Json = { one: 'a', papers: [{ paper: 'b', day: '2027-01-01' }, {} as Json, { paper: null }, { paper: { name: 'c' } }], note: 'd', more: 'e' }
  expect(withFilesAs(shape, value, (file, path) => (seen.push([path.join('.'), file]), seen.length), ['input'])).toEqual({ one: 1, papers: [{ paper: 2, day: '2027-01-01' }, {}, { paper: null }, { paper: 3 }], note: 'd', more: 'e' })
  expect(seen).toEqual([['input.one', 'a'], ['input.papers.0.paper', 'b'], ['input.papers.3.paper', { name: 'c' }]])
  for (const other of [null, 'x', ['x'], { papers: 'x' }]) expect(withFilesAs(shape, other, () => 'a file')).toEqual(other)
})

test('the kind of a file is that of its ending, however it is written', () => {
  expect(['Letter.PDF', 'a.b.docx', 'damage.JPG', 'letter', 'letter.xyz', '.pdf', 'x.constructor'].map(mediaTypeOf)).toEqual([
    'application/pdf', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'image/jpeg', 'application/octet-stream', 'application/octet-stream', 'application/pdf', 'application/octet-stream',
  ])
  expect(readPart(TestFileSchema, { name: 'Letter.PDF', text: 'x' }).ok).toBeTrue()
  expect(readPart(TestFileSchema, { name: 'x.constructor', text: 'x' }).ok).toBeFalse()
})
