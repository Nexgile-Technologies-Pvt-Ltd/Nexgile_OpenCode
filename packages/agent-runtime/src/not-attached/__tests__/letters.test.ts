import { describe, expect, test } from 'bun:test'
import type { Json } from '../../contracts/index.ts'
import { bringsFile, kindsOf, notAttachedIn, notAttachedInWords } from '../letters.ts'
import { tellNotAttached } from '../told.ts'

const SAYS = 'My lamp is broken. The receipt is attached.'
const FILE = 'file-01a2d670-7c2d-720a-afbc-614429630350'
const why = (value: Json, isInput = false): string[] => notAttachedIn(value, { isInput }).map((one) => `${one.why}: ${one.sentence}`)
const mail = (more: Record<string, Json> = {}): Json => ({ from: 'anna@one.test', body: SAYS, ...more })

describe('what came in says something is attached', () => {
  test.each<[string, Json, string[]]>([
    ['nothing is said of files', mail(), ['unknown: The receipt is attached.']],
    ['an empty list', mail({ attachments: [] }), ['none: The receipt is attached.']],
    ['a list that is not there', mail({ attachments: null }), ['none: The receipt is attached.']],
    ['a number', mail({ attachmentCount: 0 }), ['none: The receipt is attached.']],
    ['"no"', mail({ has_attachments: false }), ['none: The receipt is attached.']],
    ['in German', mail({ anlagen: [] }), ['none: The receipt is attached.']],
    ['the address of a file', mail({ body: `${SAYS} https://we.tl/t-abc` }), ['link: The receipt is attached.']],
    ['only the title says it', mail({ subject: 'Receipt attached', body: 'Please see my order R-1.' }), ['unknown: Receipt attached']],
    ['a file is here', mail({ attachments: [{ name: 'receipt.pdf' }] }), []],
    ['there are three', mail({ attachmentCount: 3 }), []],
    ['"yes"', mail({ hasAttachments: true }), []],
    ['the files stand beside the mail', { mail: mail(), attachments: [{ name: 'receipt.pdf' }] }, []],
    ['the file was sent after it', { messages: [{ ...(mail({ sentAt: '2027-01-02T10:00:00Z' }) as object) }, { from: 'anna@one.test', body: 'Here it is.', sentAt: '2027-01-02T10:09:00Z', attachments: [{ name: 'a.pdf' }] }] }, []],
    ['a file came long before it', { messages: [{ from: 'anna@one.test', body: 'My order.', sentAt: '2026-12-02T10:09:00Z', attachments: [{ name: 'a.pdf' }] }, { ...(mail({ sentAt: '2027-01-02T10:00:00Z', attachments: [] }) as object) }] }, ['none: The receipt is attached.']],
    ['we have answered it', { messages: [{ ...(mail({ isFromCustomer: true, sentAt: '2027-01-02T10:00:00Z' }) as object) }, { body: 'Nothing was attached.', isFromCustomer: false, sentAt: '2027-01-02T11:00:00Z' }] }, []],
    ['we have written it', { body: SAYS, isFromCustomer: false }, []],
    ['it is no letter', { name: 'Terms', text: SAYS }, []],
  ])('%s', (_, value, expected) => {
    expect(why(value)).toEqual(expected)
  })

  test.each<[string, Json, string[]]>([
    ['a form calls its fields as it likes', { question: SAYS }, ['unknown: The receipt is attached.']],
    ['one text', SAYS, ['unknown: The receipt is attached.']],
    ['a file under any name', { question: SAYS, whatever: FILE }, []],
    ['a file deep inside', { form: { question: SAYS }, more: [{ one: FILE }] }, []],
    ['a list of files without one', { question: SAYS, files: [] }, ['none: The receipt is attached.']],
  ])('what a run began with: %s', (_, value, expected) => {
    expect(why(value, true)).toEqual(expected)
  })

  test('its day is the one of the letter, or the one on which it was read', () => {
    const came = new Date('2027-01-03T08:00:00Z')
    expect(notAttachedIn(mail({ sentAt: '2027-01-02T10:00:00Z' }), { came })[0]!.at).toEqual(new Date('2027-01-02T10:00:00Z'))
    expect(notAttachedIn(mail(), { came })[0]!.at).toEqual(came)
  })
})

test('whether something brings a file', () => {
  expect([bringsFile(mail({ attachments: [{ name: 'a.pdf' }] }), false), bringsFile(mail(), false), bringsFile({ question: SAYS, whatever: FILE }, true), bringsFile({ question: FILE }, false)]).toEqual([true, false, true, false])
})

test('in a conversation everybody knows that no file came with the words', () => {
  expect(notAttachedInWords(SAYS, null)).toEqual([{ sentence: 'The receipt is attached.', kinds: ['receipt'], why: 'none', at: null }])
  expect(tellNotAttached(notAttachedInWords(SAYS, null), true)).toContain('say that it did not arrive, and ask for it again')
})

test('two letters, and one does not say what it is: it can be anything', () => {
  const [photo, receipt, thing] = [{ kinds: ['picture' as const] }, { kinds: ['receipt' as const] }, { kinds: [] }]
  expect([kindsOf([photo, receipt, photo]), kindsOf([photo, thing])]).toEqual([['picture', 'receipt'], []])
})

test('of several letters it hears the days, and no word of them', () => {
  const told = tellNotAttached([{ sentence: 'The receipt is attached.', kinds: [], why: 'none', at: new Date('2027-01-02T10:00:00Z') }, { sentence: 'Photo attached', kinds: [], why: 'link', at: new Date('2027-01-03T10:00:00Z') }])
  expect(told).toContain('(2027-01-02 10:00 UTC, 2027-01-03 10:00 UTC)')
  expect(told).toContain('only the address of a file stands in the letter')
  expect(told).not.toContain('receipt is attached')
  expect(tellNotAttached([])).toBeNull()
})
