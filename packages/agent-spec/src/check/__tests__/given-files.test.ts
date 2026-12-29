/** FILE_NOT_OPENED for everybody who can get the number of a file, and when nothing is said. */
import { describe, expect, test } from 'bun:test'
import { swap, write, type Change } from '../examples/index.ts'
import { codes, found } from './helpers.ts'

const REFUND = 'workflows/refund.yaml'
const READER = 'agents/letter-reader.yaml'
const BOOK = 'ontology/actions/book-refund.yaml'
const RULE = 'ontology/rules/refund-allowed.yaml'

/** The workflow asks for the letter before everything else. */
const ask = (form = '- { id: letter, label: The letter, kind: file, required: true }') => swap(REFUND, 'steps:\n  - id: read-letter\n', `steps:
  - id: ask
    title: Ask for the letter
    kind: ask
    to: role:finance-lead
    question: Which letter came?
    form:
      ${form}
    deadline: 48h
    stand_in: role:finance-head

  - id: read-letter
`)
const LETTER = '${steps.ask.output.letter}'
const reads = (value: string) => swap(REFUND, 'letter: ${input.letter}', `letter: ${value}`)
const takesFile = swap(READER, 'letter: { type: string, maxLength: 20000 }', 'letter: { type: string, format: file }')
/** One more step at the end of those that come before the decision. */
const step = (text: string) => swap(REFUND, '  - id: decide\n', `${text}\n  - id: decide\n`)
const only = (...changes: [Change, ...Change[]]) => found('refund', ...changes).filter(({ code }) => code === 'FILE_NOT_OPENED').map(({ path, message, fix }) => ({ at: path.join('.'), message, fix }))

describe('an agent', () => {
  test('gets the number alone when its field says nothing of a file', () => {
    const [finding, ...others] = found('refund', reads(LETTER), ask())
    expect(others).toEqual([])
    expect(finding).toMatchObject({
      code: 'FILE_NOT_OPENED', severity: 'warning', file: REFUND, path: ['steps', 1, 'with', 'letter'],
      message: 'The field "letter" of the agent "letter-reader" gets the number of a file here, and not what is in it. The model never sees the text of the file.',
      fix: `Write "format: file" for "letter" in the "input" of ${READER}. Then the agent reads the text of the file.`,
    })
    expect(finding!.line).toBeGreaterThan(20)
  })

  test('nothing is said when the field says it, and a file that no person has to give is one too', () => {
    expect(codes('refund', reads(LETTER), ask(), takesFile)).toEqual([])
    expect(only(reads(LETTER), ask('- { id: letter, label: The letter, kind: file, required: false }'))).toHaveLength(1)
  })

  test('a text of a person is no file, and neither is a file that nobody hands on', () => {
    expect(codes('refund', reads(LETTER), ask('- { id: letter, label: The letter, kind: text, required: true, max_length: 1000 }'))).toEqual([])
    expect(codes('refund', ask())).toEqual([])
  })

  test('words around the number: also for a field that says "format: file"', () => {
    for (const field of [[], [takesFile]]) {
      const [finding, ...others] = only(reads(`"This came: ${LETTER}"`), ask(), ...field)
      expect(others).toEqual([])
      expect(finding).toEqual({
        at: 'steps.1.with.letter',
        message: 'The field "letter" of the agent "letter-reader" gets the number of a file here, and not what is in it. Between other words nobody finds the file again.',
        fix: `Write the reference alone into a field in line ${found('refund', reads(`"This came: ${LETTER}"`), ask(), ...field)[0]!.line} of ${REFUND}, without words around it, and "format: file" for "letter" in the "input" of ${READER}.`,
      })
    }
  })

  test('a whole answer and a list are looked into, and each field is said once', () => {
    const input = (type: string) => swap(READER, 'letter: { type: string, maxLength: 20000 }', `letter: ${type}`)
    const whole = '{ type: object, properties: { letter: { type: string }, note: { type: string } }, required: [letter] }'
    const both = ask('- { id: letter, label: The letter, kind: file, required: true }\n      - { id: note, label: A note, kind: text, required: false, max_length: 100 }')
    expect(only(reads('${steps.ask.output}'), both, input(whole)).map(({ at, message }) => [at, message.split(' of ')[0]])).toEqual([['steps.1.with.letter', 'The field "letter.letter"']])
    expect(codes('refund', reads('${steps.ask.output}'), both, input(whole.replace('letter: { type: string }', 'letter: { type: string, format: file }')))).toEqual([])

    const list = (item: string) => input(`{ type: array, items: ${item}, maxItems: 5 }`)
    expect(only(reads(`["${LETTER}", "${LETTER}"]`), ask(), list('{ type: string }')).map(({ at }) => at)).toEqual(['steps.1.with.letter.0'])
    expect(codes('refund', reads(`["${LETTER}"]`), ask(), list('{ type: string, format: file }'))).toEqual([])
  })
})

describe('the others', () => {
  test('an action, and the read with which it looks at what it did', () => {
    const field = (type: string) => swap(BOOK, '    invoiceId: { type: string,', `    letter: ${type}\n    invoiceId: { type: string,`)
    const gives = swap(REFUND, '            action: book-refund\n            with:\n', `            action: book-refund\n            with:\n              letter: ${LETTER}\n`)
    const [finding, ...others] = only(ask(), gives, field('{ type: string }'))
    expect(others).toEqual([])
    expect(finding).toEqual({
      at: 'steps.4.branches.0.steps.0.with.letter',
      message: 'The field "letter" of the action "book-refund" gets the number of a file here, and not what is in it. The system that is called cannot open it.',
      fix: expect.stringMatching(new RegExp(`^Write "format: file" for "letter" in the "input" of ${BOOK}\\. Then its call can send the file itself: over HTTP with "as: multipart", "as: file" or "\\$\\{input\\.letter\\.base64\\}", and to ServiceNow, SharePoint or a server over SFTP with "put"\\. Or let an agent read the file, and give its answer in line \\d+ of ${REFUND}\\.$`)),
    })
    expect(only(ask(), gives, field('{ type: string, format: file }'))).toEqual([])

    const looks = swap(BOOK, 'read: get-refund, expect', 'read: get-refund, with: { invoiceId: "${input.letter}" }, expect')
    expect(found('refund', ask(), gives, field('{ type: string, format: file }'), looks).filter(({ code }) => code === 'FILE_NOT_OPENED').map(({ file, path, message }) => [file, path.join('.'), message])).toEqual([
      [BOOK, 'check.with.invoiceId', 'The field "invoiceId" of the read "get-refund" gets the number of a file here, and not what is in it. The system that is called cannot open it.'],
    ])
  })

  test('a read and a rule', () => {
    expect(only(ask(), swap(REFUND, 'read: get-invoice\n    with:\n      invoiceId: ${input.invoiceId}', `read: get-invoice\n    with:\n      invoiceId: ${LETTER}`)).map(({ message }) => message)).toEqual([
      'The field "invoiceId" of the read "get-invoice" gets the number of a file here, and not what is in it. The system that is called cannot open it.',
    ])
    const [finding, ...others] = only(ask(), swap(REFUND, '      status: ${steps.invoice.output.status}', `      status: ${LETTER}`))
    expect(others).toEqual([])
    expect(finding!.message).toBe('The field "status" of the rule "refund-allowed" gets the number of a file here, and not what is in it. A rule cannot open it.')
    expect(finding!.fix).toContain(`Or write "format: file" for "status" in the "input" of ${RULE}, when the rule only looks whether there is a file.`)
  })

  test('another workflow: the field there carries the file on, or loses it', () => {
    const inner = (type: string) => write('workflows/look.yaml', `id: look
title: Look at the letter
time_zone: Europe/Berlin
case: { key: "\${input.invoiceId}" }
triggers: []
input:
  type: object
  properties:
    invoiceId: { type: string, minLength: 1, maxLength: 40 }
    letter: ${type}
  required: [invoiceId, letter]
steps:
  - id: read-letter
    title: Read the letter
    kind: agent
    agent: letter-reader
    with: { invoiceId: "\${input.invoiceId}", letter: "\${input.letter}" }
deadline: 3d
`)
    const starts = step(`  - id: look
    title: Look at the letter
    kind: workflow
    workflow: look
    with: { invoiceId: "\${input.invoiceId}", letter: "${LETTER}" }
`)
    const at = (...changes: [Change, ...Change[]]) => found('refund', ...changes).filter(({ code }) => code === 'FILE_NOT_OPENED').map(({ file, path, message }) => [file, path.join('.'), message])
    expect(at(ask(), starts, inner('{ type: string, maxLength: 20000 }'))).toEqual([
      [REFUND, 'steps.3.with.letter', 'The field "letter" of the workflow "look" gets the number of a file here, and not what is in it. No agent in it can read the file.'],
    ])
    // the next mistake shows when the first one is repaired
    expect(at(ask(), starts, inner('{ type: string, format: file }'))).toEqual([
      ['workflows/look.yaml', 'steps.0.with.letter', 'The field "letter" of the agent "letter-reader" gets the number of a file here, and not what is in it. The model never sees the text of the file.'],
    ])
    expect(at(ask(), starts, inner('{ type: string, format: file }'), takesFile)).toEqual([])
  })

  test('code gets only the number, unless its output says that it hands a file on', () => {
    const code = (output: string) => step(`  - id: count
    title: Count the pages
    kind: code
    connection: own
    function: count-pages
    version: "1"
    with: { letters: { first: "${LETTER}" }, invoiceId: "\${input.invoiceId}" }
    output: { type: object, properties: { pages: ${output} } }
`)
    expect(only(ask(), code('{ type: integer }'))).toEqual([{
      at: 'steps.3.with.letters.first',
      message: 'The code gets the number of a file here, and not what is in it. It cannot open the file.',
      fix: expect.stringContaining('Let an agent read the file in a step before, and give the code its answer in line'),
    }])
    expect(only(ask(), code('{ type: string, format: file }'))).toEqual([])
  })

  test('what a person reads may name the file: they can open it there', () => {
    const question = swap(REFUND, 'question: The refund for invoice ${input.invoiceId} was not booked.', `question: The refund for invoice \${input.invoiceId} was not booked. The letter is ${LETTER}.`)
    expect(codes('refund', ask(), question)).toEqual([])
  })
})
