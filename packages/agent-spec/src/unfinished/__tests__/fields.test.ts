import { describe, expect, test } from 'bun:test'
import { textsOfInput, unfinishedIn } from '../index.ts'

const MAIL = { id: 'write-to-customer', title: 'Write to a customer' }
const text = { type: 'string' }
const mail = (more: Record<string, unknown> = {}) => ({ type: 'object', properties: { to: { type: 'string', format: 'email' }, subject: text, text, ...more } })
const look = (action: typeof MAIL & { description?: string }, schema: unknown, input: unknown) => {
  const { texts, hasPlace: _, ...around } = textsOfInput(action, schema, input)
  return { ...around, paths: texts.map(({ path }) => path), found: unfinishedIn(texts, { ...around }).map(({ kind, path }) => `${kind} ${path}`) }
}
const LETTER = { to: 'ada@example.test', subject: 'Your label', text: 'Dear Ada,\nplease find the label attached.' }

describe('what goes along with a letter', () => {
  test('an action without a place for files sends none', () => {
    expect(look(MAIL, mail(), LETTER)).toEqual({ attachments: 'none', hasSubject: true, paths: ['/subject', '/text'], found: ['attachment /text'] })
  })

  test.each([
    ['attachments', { type: 'array', items: { type: 'string', format: 'file' } }, ['file-1']], ['file', { type: 'string', format: 'file' }, 'file-1'], ['label', { type: 'string', format: 'file' }, 'file-1'], ['Anhänge', { type: 'array' }, ['x']],
    ['attachedFiles', { type: 'array' }, [{ id: 'x' }]], ['message', { type: 'object', properties: { attachments: { type: 'array' } } }, { attachments: ['x'] }], ['pieces_jointes', {}, ['x']],
  ])('%s: a file is there, or its place is empty', (name, schema, value) => {
    const given = mail({ [name]: schema })
    expect(look(MAIL, given, { ...LETTER, [name]: value })).toMatchObject({ attachments: 'some', found: [] })
    for (const empty of [undefined, null, '', [], [''], {}]) expect(look(MAIL, given, { ...LETTER, ...(empty !== undefined && { [name]: empty }) }).attachments).toBe('none')
  })

  test.each([
    { id: 'send-invoice', title: 'Send an invoice' }, { id: 'send', title: 'Send it', description: 'The system puts the document to the mail.' }, { id: 'rechnung', title: 'Mahnung mit Rechnung schicken' }, { id: 'send-envelope', title: 'Ask for a signature' },
  ])('$title: the system can put it there itself, so nobody is asked', (action) => {
    expect(look(action, mail(), LETTER)).toMatchObject({ attachments: 'unknown', found: [] })
    expect(look(action, mail({ attachments: { type: 'array' } }), LETTER)).toMatchObject({ attachments: 'none', found: ['attachment /text'] })
  })
})

describe('which texts are looked at', () => {
  test('a choice, a day, an address, a query and a file with JSON are none', () => {
    const schema = { type: 'object', properties: { kind: { type: 'string', enum: ['[name]'] }, only: { const: '[name]' }, day: { type: 'string', format: 'date' }, query: text, returnUrl: text, body: text, note: text } }
    const input = { kind: '[name]', only: '[name]', day: '[date]', query: 'name = {name}', returnUrl: 'https://example.test/{name}', body: '{"text":"Dear {name}"}', note: 'Dear [Name]' }
    expect(look({ id: 'x', title: 'Do it' }, schema, input).found).toEqual(['gap /note'])
  })

  test('lists, entries in entries, and what the schema does not name', () => {
    const schema = { type: 'object', properties: { lines: { type: 'array', items: { type: 'object', properties: { note: text } } } } }
    expect(look(MAIL, schema, { lines: [{ note: 'fine' }, { note: 'For [Name]' }], more: { said: 'Hi [Name]' } }).found).toEqual(['gap /lines/1/note', 'gap /more/said'])
    expect(look(MAIL, null, { text: 'Hi [Name]' }).found).toEqual(['gap /text'])
    expect(look(MAIL, undefined, null)).toMatchObject({ paths: [], found: [] })
  })

  test.each([
    [{ id: 'save-template', title: 'Save a template' }, text], [{ id: 'make-campaign', title: 'Make a mail campaign' }, text], [{ id: 'vorlage', title: 'Vorlage anlegen' }, text], [MAIL, { type: 'string', description: 'The text. {{first_name}} becomes the name.' }],
    [MAIL, { type: 'string', title: 'Text with placeholders' }], [MAIL, { type: 'string', description: 'The text, with merge tags.' }],
  ])('$id: gaps that the system fills in', (action, field) => {
    expect(look(action, mail({ text: field }), { ...LETTER, text: 'Dear {{first_name}}' }).found).toEqual([])
    expect(look(action, mail({ text: field }), { ...LETTER, text: 'Dear {{first_name}}, the label is attached.' }).found).toEqual(['attachment /text'])
  })
  test('a letter that is made from a template gives the words for its gaps', () => {
    expect(look({ id: 'send-from-template', title: 'Send a mail from a template' }, mail(), { ...LETTER, text: 'Dear [Name]' }).found).toEqual(['gap /text'])
    expect(look({ id: 'brief', title: 'Brief mit einer Vorlage schicken' }, mail(), { ...LETTER, text: 'Dear [Name]' }).found).toEqual(['gap /text'])
  })

  test('a subject in the text is right where the action has no field for it', () => {
    const letter = 'Subject: Your lamp\n\nDear Ada,\nit is here.'
    expect(look(MAIL, mail(), { ...LETTER, text: letter }).found).toEqual(['to_us /text'])
    expect(look(MAIL, { type: 'object', properties: { text } }, { text: letter })).toMatchObject({ hasSubject: false, found: [] })
  })
})
