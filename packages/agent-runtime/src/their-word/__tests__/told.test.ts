import { describe, expect, test } from 'bun:test'
import { THEIR_WORD_KINDS } from '@nexgile/agent-spec/their-word'
import type { Json } from '../../contracts/index.ts'
import { claimsIn, claimsInWords } from '../letters.ts'
import { answerConfirmsClaim, tellClaims, tellConfirmsClaim, tellOnlyClaimed } from '../told.ts'

const SAYS = 'I have already paid invoice R-118 on 3 December.'
const mail = (more: object = {}): Json => ({ from: 'anna@lamps.test', subject: 'My invoice', text: `Hello, ${SAYS}`, ...more }) as Json
const kinds = (value: Json, isInput = false): string[] => claimsIn(value, isInput).map(({ kind, named, beside, isAnswered }) => [kind, ...named, '|', ...beside, ...(isAnswered ? ['answered'] : [])].join(' '))

describe('where it stands', () => {
  test('in a mail, in a list of mails and in a ticket, with the numbers beside it', () => {
    expect(kinds(mail({ ticket: 'T-4711' }))).toEqual(['paid r-118 | t-4711'])
    expect(kinds({ order: '4711', messages: [mail(), mail({ text: 'Thank you.' })] } as Json)).toEqual(['paid r-118 | 4711'])
  })
  test('in what a run begins with, and in a text alone', () => {
    expect(kinds({ name: 'Anna', order: '4711', message: SAYS }, true)).toEqual(['paid r-118 | 4711'])
    expect(kinds(SAYS, true)).toEqual(['paid r-118 |'])
  })
  test('what we have written ourselves is none of theirs', () => {
    expect(kinds(mail({ isFromCustomer: false }))).toEqual([])
    expect(kinds({ note: SAYS } as Json)).toEqual([])
  })
})

describe('what the agent hears', () => {
  test('of several things all of them, each place once, and nothing of a letter that was answered', () => {
    const said = tellClaims(claimsInWords('I have already paid the invoice. I was charged twice. My parcel never arrived.'))!
    expect(said).toContain('that they have paid, that they have paid twice and that something has never arrived')
    expect(said).toContain('A system of the company knows it: the invoice or the payments that came in; the delivery at the order or the carrier.')
    expect([tellClaims([]), tellClaims(claimsInWords(SAYS, [], true))]).toEqual([null, null])
    expect(tellClaims(claimsInWords(SAYS), true)).toStartWith('The person writes that they have paid.')
  })
  test.each([...THEIR_WORD_KINDS])('%s: what it is, and where it is known, without a word of the letter', (kind) => {
    const open = { kind, says: null }
    expect(tellOnlyClaimed([open])).toContain('Nothing that you have read says whether that is so.')
    expect(tellConfirmsClaim([{ ...open, path: '/text', written: 'It is so.' }])).toContain('- "text" says: “It is so.”')
    expect(tellOnlyClaimed([open])).not.toBe(tellOnlyClaimed([{ ...open, kind: kind === 'paid' ? 'ended' : 'paid' }]))
  })
  test('what a record says stands there, also when nothing stands in its field, and not when it is for one person', () => {
    const says = (field: string | null, value: string | null, how: 'no' | 'underway' = 'no') => tellOnlyClaimed([{ kind: 'sent_back', says: { says: how, field, value } }])
    expect(says('return_status', 'expected')).toContain('What you have read says something else: "return_status" is “expected”.')
    expect(says('returned_at', '')).toContain('"returned_at" is empty')
    expect(says(null, null)).toContain('What you have read says something else.\n')
    expect(says('return_status', 'in_transit', 'underway')).toContain('It is on its way, and not here yet: "return_status" is “in_transit”.')
  })
  test('of two sentences of one kind it hears once what a record says', () => {
    const one = { kind: 'paid' as const, says: null, path: '' }
    expect(answerConfirmsClaim([{ ...one, written: 'The invoice is paid.' }, { ...one, written: 'Thank you for your payment.' }]).match(/Somebody writes/gu)).toHaveLength(1)
  })
})
