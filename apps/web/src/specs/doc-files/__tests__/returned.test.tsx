/**
 * SGN-3.3 in the web app: what is ticked at first, the requests the real platform client sends (in parts, each with its
 * own key), the sentences of every refusal, and what the list says of a file and of each thing in it. Picking a file,
 * adding and the document afterwards are in specs-word-export.e2e.ts; the reading is platform-api's.
 */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import {
  RETURNED_FILE_LIMITS,
  RETURNED_FILE_REFUSALS,
  RETURNED_ITEM_FAILURES,
  type AddedReturnedItem,
  type ReturnedDocument,
  type ReturnedFileAnswer,
  type ReturnedItem,
} from '@nexgile/platform-client'
import { createWebPlatformClient } from '../../../shell/platform'
import { en, ORG_ID, render, textOf } from '../../__tests__/fixtures'
import { ReturnedList, ReturnedNotices, ReturnedOutcome } from '../ReturnedFileDialog'
import { addBatch, batchesOf, choiceOf, firstChoice, outcomeOf, readReturnedFile, refusedReturnedFile, returnedProblem } from '../returned-model'

const DOCUMENT_ID = '00000000-0000-4000-8000-000000000701'
const OTHER_ID = '00000000-0000-4000-8000-000000000702'
const THREAD_ID = '00000000-0000-4000-8000-000000000703'
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'

let n = 0
const item = (overrides: Partial<ReturnedItem> = {}): ReturnedItem => ({
  key: (++n).toString(16).padStart(32, '0'),
  kind: 'comment',
  author: 'Ben Miller',
  at: '2026-12-12T09:30:00.000Z',
  text: 'Is this enough?',
  words: '15 minutes',
  answers: [],
  paragraph: null,
  anchor: { start: { tname: 'default' }, end: { tname: 'default' }, quote: { exact: '15 minutes', prefix: '', suffix: '' } },
  threadId: null,
  as: 'comment',
  place: 'found',
  now: null,
  resolved: false,
  ...overrides,
})
const documentOf = (items: ReturnedItem[], overrides: Partial<ReturnedDocument> = {}): ReturnedDocument => ({
  documentId: DOCUMENT_ID,
  kind: 'requirements',
  title: 'Checkout: Requirements',
  revision: 4,
  currentRevision: 4,
  blocks: 20,
  changedBlocks: 0,
  muchOlder: false,
  untracked: 0,
  already: 0,
  items,
  ...overrides,
})
const answerOf = (documents: ReturnedDocument[], overrides: Partial<ReturnedFileAnswer> = {}): ReturnedFileAnswer => ({ madeFrom: 'this', documents, hidden: 0, formatting: false, ...overrides })

interface Sent {
  path: string
  type: string | null
  key: string | null
  body: unknown
}
function client(answer: (sent: Sent) => Response) {
  const sent: Sent[] = []
  const c = createWebPlatformClient({
    onUnauthorized: () => {},
    fetch: async (url, init) => {
      const headers = new Headers(init?.headers)
      const { body } = init ?? {}
      const request = { path: new URL(url, 'http://localhost:5180').pathname, type: headers.get('content-type'), key: headers.get('idempotency-key'), body: typeof body === 'string' ? JSON.parse(body) : body }
      sent.push(request)
      return answer(request)
    },
  })
  return { client: c, sent }
}
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } })
const added = (key: string, overrides: Partial<AddedReturnedItem> = {}): AddedReturnedItem => ({ key, outcome: 'added', threadId: THREAD_ID, suggestionId: null, failure: null, ...overrides })

describe('the file', () => {
  test('goes as its bytes, and the answer is the list', async () => {
    const answer = answerOf([documentOf([item()])])
    const { client: c, sent } = client(() => json(answer))
    expect(await readReturnedFile(c, ORG_ID, DOCUMENT_ID, new File([new Uint8Array([80, 75, 3, 4])], 'back.docx'))).toEqual(answer)
    expect(sent).toEqual([{ path: `/api/v1/orgs/${ORG_ID}/documents/${DOCUMENT_ID}/returned-file`, type: DOCX, key: null, body: new Uint8Array([80, 75, 3, 4]) }])
  })

  test('that is no .docx, or is too large, is refused before it is sent', () => {
    expect(refusedReturnedFile({ name: 'Back (2).DOCX', size: 1 })).toBeNull()
    expect(refusedReturnedFile({ name: 'back.docx', size: RETURNED_FILE_LIMITS.bytes })).toBeNull()
    const sentence = (name: string, size: number) => {
      const problem = refusedReturnedFile({ name, size })!
      return en(problem.key, problem.values)
    }
    expect(sentence('back.doc', 1)).toBe('This is not a Word file. Choose a .docx file.')
    expect(sentence('back.docx', RETURNED_FILE_LIMITS.bytes + 1)).toBe('This file is too large, or holds too much text to read. A file may have 50 MB.')
  })

  test('every refusal of the service has a sentence of its own', async () => {
    const problemOf = async (response: Response) => {
      const problem = await readReturnedFile(client(() => response).client, ORG_ID, DOCUMENT_ID, new File(['x'], 'a.docx')).then(() => null, returnedProblem)
      return en(problem!.key, problem!.values)
    }
    const refusal = (status: number, code: string, details?: unknown) => json({ error: { code, message: 'test', requestId: 'req_test_1', ...(details ? { details } : {}) } }, status)
    const sentences = await Promise.all(RETURNED_FILE_REFUSALS.map((reason) => problemOf(refusal(422, 'word_file_refused', { reason }))))
    expect(new Set(sentences).size).toBe(RETURNED_FILE_REFUSALS.length)
    for (const sentence of sentences) expect(sentence).not.toContain('{{')
    expect(sentences[RETURNED_FILE_REFUSALS.indexOf('too_many')]).toBe('This file has more than 1,000 comments and changes.')
    // a reason of a newer service, and the refusals every route has
    expect(await problemOf(refusal(422, 'word_file_refused', { reason: 'toString' }))).toBe(sentences[RETURNED_FILE_REFUSALS.indexOf('unreadable')]!)
    expect(await problemOf(refusal(413, 'payload_too_large'))).toBe(sentences[RETURNED_FILE_REFUSALS.indexOf('too_large')]!)
    expect(await problemOf(refusal(404, 'not_found'))).not.toBe(sentences[RETURNED_FILE_REFUSALS.indexOf('unreadable')]!)
  })
})

describe('what is ticked and sent', () => {
  test('at first all but what is unsure and what was resolved in Word', () => {
    const [found, gone, unsure, resolved] = [item(), item({ place: 'gone', anchor: null }), item({ place: 'unsure' }), item({ resolved: true })]
    expect([...firstChoice(answerOf([documentOf([found, gone, unsure, resolved])]))]).toEqual([found, gone].map((i) => choiceOf(DOCUMENT_ID, i)))
  })

  test('only what is ticked, to the document it belongs to, without what the list alone says', async () => {
    const [mine, other, left] = [item({ now: 'x', place: 'unsure' }), item({ kind: 'answer', threadId: THREAD_ID }), item()]
    const answer = answerOf([documentOf([mine, left]), documentOf([other], { documentId: OTHER_ID })])
    const batches = batchesOf(answer, new Set([choiceOf(DOCUMENT_ID, mine), choiceOf(OTHER_ID, other), choiceOf(OTHER_ID, left)]))
    const { client: c, sent } = client((s) => json({ items: (s.body as { items: ReturnedItem[] }).items.map((i) => added(i.key)) }))
    for (const batch of batches) await addBatch(c, ORG_ID, batch)
    expect(sent.map((s) => s.path)).toEqual([DOCUMENT_ID, OTHER_ID].map((id) => `/api/v1/orgs/${ORG_ID}/documents/${id}/returned-items`))
    const { place: _place, now: _now, resolved: _resolved, ...input } = mine
    expect(sent[0]!.body).toEqual({ items: [input] })
    expect(new Set(sent.map((s) => s.key)).size).toBe(2)
    expect(sent[0]!.key).toBe(batches[0]!.idempotencyKey)
  })

  test('in requests of at most 50 things and a million characters', () => {
    const sizes = (items: ReturnedItem[]) => {
      const answer = answerOf([documentOf(items)])
      return batchesOf(answer, new Set(items.map((i) => choiceOf(DOCUMENT_ID, i)))).map((b) => b.items.length)
    }
    expect(sizes(Array.from({ length: 101 }, () => item()))).toEqual([50, 50, 1])
    const long = (chars: number) => item({ answers: Array.from({ length: chars / 20_000 }, (_, i) => ({ key: i.toString(16).padStart(32, 'a'), author: 'Ann', at: null, text: 'x'.repeat(20_000) })) })
    expect(sizes([long(600_000), long(600_000), item(), long(1_600_000), item()])).toEqual([1, 2, 1, 1])
    expect(sizes([])).toEqual([])
  })

  test('the end counts what each request answered, and names what failed', () => {
    const items = [item(), item({ kind: 'replace', words: 'fifteen', text: 'thirty', as: 'suggestion' }), item({ kind: 'delete', as: 'suggestion' }), item(), item({ author: '', text: 'password = hunter2' })]
    const [batch] = batchesOf(answerOf([documentOf(items)]), new Set(items.map((i) => choiceOf(DOCUMENT_ID, i))))
    const answers = [
      added(items[0]!.key),
      added(items[1]!.key, { threadId: null, suggestionId: OTHER_ID }),
      // a change the document could not hold after all is a comment
      added(items[2]!.key),
      added(items[3]!.key, { outcome: 'already', threadId: null }),
      added(items[4]!.key, { outcome: 'failed', threadId: null, failure: 'secret' }),
    ]
    const outcome = outcomeOf([{ batch: batch!, items: answers }])
    expect(outcome).toEqual({ comments: 2, suggestions: 1, already: 1, failed: [{ item: batch!.items[4]!, failure: 'secret' }] })
    const text = textOf(render(createElement(ReturnedOutcome, { outcome })))
    for (const sentence of [
      '2 comments were added.',
      '1 suggestion was added. Accept or reject it in the document.',
      '1 was in the document already.',
      '1 could not be added:',
      'No name · Dec 12, 2026, 9:30 AM: “password = hunter2” It looks like it holds a password or a key.',
    ])
      expect(text).toContain(sentence)
  })

  test('every reason of a failure has a sentence', () => {
    const sentences = RETURNED_ITEM_FAILURES.map((failure) => textOf(render(createElement(ReturnedOutcome, { outcome: { comments: 0, suggestions: 0, already: 0, failed: [{ item: item(), failure }] } }))))
    expect(new Set(sentences).size).toBe(RETURNED_ITEM_FAILURES.length)
    for (const sentence of sentences) expect(sentence).not.toContain('specs.docFiles')
  })
})

describe('the list', () => {
  const list = (answer: ReturnedFileAnswer, chosen = firstChoice(answer)) => render(createElement(ReturnedList, { answer, chosen, disabled: false, onChoose: () => undefined }))
  const line = (one: ReturnedItem) => textOf(list(answerOf([documentOf([one])]))).split('1 chosen ')[1]

  test('has the kind, the author and time as the file gives them, the words and the text of each', () => {
    expect(line(item())).toBe('Comment Ben Miller · Dec 12, 2026, 9:30 AM 15 minutes Is this enough?')
    expect(line(item({ author: '', at: null }))).toBe('Comment No name 15 minutes Is this enough?')
    expect(line(item({ answers: [{ key: 'b'.repeat(32), author: 'Ann', at: null, text: 'It is.' }] }))).toContain('Is this enough? Ann: It is.')
    expect(line(item({ kind: 'replace', words: 'fifteen', text: 'thirty', as: 'suggestion' }))).toBe('Replacement Ben Miller · Dec 12, 2026, 9:30 AM fifteen thirty')
    expect(line(item({ kind: 'insert', words: '', text: 'more', as: 'suggestion' }))).toBe('Addition Ben Miller · Dec 12, 2026, 9:30 AM more')
    expect(list(answerOf([documentOf([item({ kind: 'replace', words: 'fifteen', text: 'thirty', as: 'suggestion' })])]))).toMatch(/<del[^>]*>fifteen<\/del> <ins[^>]*>thirty<\/ins>/)
  })

  test('says where paragraphs begin and end, and tells of rows, a footnote and a picture, also one that says nothing (#2498)', () => {
    const by = 'Ben Miller · Dec 12, 2026, 9:30 AM'
    const change = (overrides: Partial<ReturnedItem>) => line(item({ kind: 'insert', words: '', text: '', ...overrides }))!.replace(' It is added as a comment, because it cannot be a suggestion there.', '')
    expect(change({ paragraph: 'split', words: 'The basket stays' })).toBe(`Paragraph ${by} A new paragraph begins before “The basket stays”`)
    expect(change({ paragraph: 'split', words: 'The basket stays', text: 'We are sorry.' })).toBe(`Paragraph ${by} We are sorry. A new paragraph begins before “The basket stays”`)
    expect(change({ kind: 'delete', paragraph: 'joined', words: 'The basket stays' })).toBe(`Paragraph ${by} “The basket stays” goes on in the paragraph before it.`)
    expect(change({ paragraph: 'note', text: 'From the day of the invoice.' })).toBe(`Footnote ${by} From the day of the invoice.`)
    expect(change({ paragraph: 'picture', text: 'The new map' })).toBe(`Picture ${by} The new map`)
    expect(change({ paragraph: 'picture' })).toBe(`Picture ${by} A picture is added here. It is in the Word file.`)
    expect(change({ kind: 'delete', paragraph: 'picture' })).toBe(`Picture ${by} A picture is taken out here.`)
    expect(list(answerOf([documentOf([item({ kind: 'delete', words: 'Card | 1 EUR\nPayPal | 2 EUR', text: '' })])]))).toMatch(/whitespace-pre-line[^>]*><del[^>]*>Card \| 1 EUR\nPayPal \| 2 EUR<\/del>/)
  })

  test('markup in a name or a text is text', () => {
    const markup = list(answerOf([documentOf([item({ author: '<b>Ben</b>', text: '<img src=x onerror=alert(1)>', words: '**bold** @[Ann](user:1)' })])]))
    expect(markup).toContain('&lt;b&gt;Ben&lt;/b&gt;')
    expect(markup).not.toContain('<img')
    expect(textOf(markup)).toContain('**bold** @[Ann](user:1)')
  })

  test('says where each goes when that is not where it was', () => {
    const place = (overrides: Partial<ReturnedItem>) => /data-returned-place-text="">([^<]*)</.exec(list(answerOf([documentOf([item(overrides)])])))?.[1]
    expect(place({})).toBeUndefined()
    expect(place({ kind: 'delete', text: '', as: 'suggestion' })).toBeUndefined()
    expect(place({ kind: 'answer', threadId: THREAD_ID, anchor: null })).toBe('It goes to the comment it answers.')
    expect(place({ place: 'gone', anchor: null })).toBe('This text is not in the document any more: it is added as a comment on the whole document, with these words.')
    expect(place({ place: 'gone', anchor: null, words: '' })).toBe('It is added as a comment on the whole document.')
    // on the picture of a diagram that is still there
    expect(place({ place: 'found', anchor: null })).toBe('It is added as a comment on the whole document.')
    expect(place({ place: 'unsure', now: '30 minutes' })).toBe('The text here changed since the file was made. Now it says: “30 minutes”')
    expect(place({ place: 'unsure' })).toBe('The text here changed since the file was made.')
    expect(place({ kind: 'insert' })).toBe('It is added as a comment, because it cannot be a suggestion there.')
    expect(place({ kind: 'insert', place: 'unsure', now: 'a' })).toBe('The text here changed since the file was made. Now it says: “a” It is added as a comment, because it cannot be a suggestion there.')
  })

  test('has a box for each, named by who wrote it, and what is unsure is not ticked and explained', () => {
    const markup = list(answerOf([documentOf([item(), item({ place: 'unsure' }), item({ resolved: true })])]))
    const boxes = [...markup.matchAll(/<input type="checkbox"[^>]*aria-labelledby="([^"]+)"[^>]*>/g)]
    expect(boxes.map((b) => b[0].includes('checked=""'))).toEqual([true, false, false])
    for (const [, id] of boxes) expect(markup).toContain(`id="${id}"`)
    expect(textOf(markup)).toContain('1 of 3 chosen')
    expect(textOf(markup)).toContain('look at the place before you tick it')
    expect(textOf(markup)).toContain('resolved in Word')
    expect(textOf(list(answerOf([documentOf([item()])])))).not.toContain('look at the place')
  })

  test('names the documents where there are several, or where it is another one', () => {
    const two = answerOf([documentOf([item()]), documentOf([item()], { documentId: OTHER_ID, title: 'Checkout: Design' }), documentOf([], { title: 'Checkout: Tasks' })])
    expect([...list(two).matchAll(/<h3[^>]*>([^<]*)</g)].map((m) => m[1])).toEqual(['Checkout: Requirements', 'Checkout: Design'])
    expect(list(answerOf([documentOf([item()])]))).not.toContain('<h3')
    expect(list(answerOf([documentOf([item()])], { madeFrom: 'other' }))).toContain('<h3')
  })

  test('a file with nothing new says so', () => {
    expect(textOf(list(answerOf([documentOf([])])))).toBe('There is nothing new in this file.')
    expect(textOf(list(answerOf([])))).toBe('There is nothing new in this file.')
  })
})

describe('what is said before the list', () => {
  const notices = (answer: ReturnedFileAnswer) => [...render(createElement(ReturnedNotices, { answer })).matchAll(/data-returned-notice="([a-z]+)">(.*?)(?=<div data-returned-notice=|$)/g)].map(([, key, markup]) => [key, textOf(markup!)])

  test('nothing for a file of this version of this document', () => {
    expect(notices(answerOf([documentOf([item()])]))).toEqual([])
  })

  test('another document, an unknown one, and one the person may not comment on', () => {
    expect(notices(answerOf([documentOf([])], { madeFrom: 'other' }))).toEqual([['other', 'This file was made from another document: Checkout: Requirements. What you add goes there, not into the document you have open.']])
    expect(notices(answerOf([], { madeFrom: 'other', hidden: 2 }))).toEqual([
      ['other', 'This file was made from another document, one you cannot comment on.'],
      ['hidden', '2 comments and changes are on documents you cannot comment on.'],
    ])
    expect(notices(answerOf([documentOf([], { revision: null, changedBlocks: 3 })], { madeFrom: 'unknown' }))).toEqual([
      ['unknown', 'This file does not say which document it was made from. It was compared with this document: 3 of 20 paragraphs are not in it.'],
    ])
  })

  test('an older version with both numbers, and more strongly when it is much older', () => {
    expect(notices(answerOf([documentOf([], { currentRevision: 9, changedBlocks: 2 })]))).toEqual([['older', 'The document changed since: the file has version 4, now it is version 9. 2 of 20 paragraphs are different.']])
    expect(notices(answerOf([documentOf([], { currentRevision: 30, changedBlocks: 12, muchOlder: true })]))[0]![1]).toContain('This file is much older than the document: it has version 4, now it is version 30, and 12 of 20 paragraphs are different.')
    const both = notices(answerOf([documentOf([], { currentRevision: 9, changedBlocks: 2 }), documentOf([], { documentId: OTHER_ID, title: 'Checkout: Design' })]))
    expect(both.map(([, text]) => text)).toEqual(['Checkout: Requirements: The document changed since: the file has version 4, now it is version 9. 2 of 20 paragraphs are different.'])
  })

  test('changes that were not tracked, what is there already, and formatting', () => {
    expect(notices(answerOf([documentOf([], { untracked: 1, already: 2 }), documentOf([], { documentId: OTHER_ID, already: 1 })], { formatting: true, hidden: 1 }))).toEqual([
      ['untracked', '1 paragraph was changed or taken out in Word without tracking the change. That change is not in the list.'],
      ['hidden', '1 comment or change is on a document you cannot comment on.'],
      ['already', '3 comments and changes of this file are in the document already.'],
      ['formatting', 'The file also has tracked changes of formatting, which are not brought back.'],
    ])
  })
})
