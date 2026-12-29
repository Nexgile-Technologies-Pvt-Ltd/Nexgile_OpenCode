/** QAL-2: which rules of a document a hit of the search is out of (`sentencesIn`): the note about the code of today stands at these and at no other. */
import { describe, expect, test } from 'bun:test'
import { sentencesIn } from '../search.ts'

const REMINDER = 'WHEN a premium stays unpaid for 21 days after the due date, THE SYSTEM SHALL send a reminder to the policyholder.'
const LAPSE = 'IF a premium stays unpaid for 60 days after the due date, THEN THE SYSTEM SHALL start the lapse of the contract on the next night.'
const LETTER = 'WHEN the lapse of a contract starts, THE SYSTEM SHALL send a letter to the policyholder.'
const SHORT = 'Lapse after sixty days'
const RULES = [REMINDER, LAPSE, LETTER, SHORT]
const found = (snippet: string, sentences = RULES) => [...sentencesIn(snippet, sentences)]

describe('sentencesIn', () => {
  test('a cut of the rule, its marks and its spaces do not matter', () => {
    for (const snippet of [LAPSE, '… premium stays UNPAID for 60 days after the …', '2. IF a **premium** stays unpaid for\n60 days', 'something else … start the lapse of the contract … more']) expect([snippet, found(snippet)]).toEqual([snippet, [1]])
  })

  test('another rule that begins or ends alike is not it, and a piece over two rules is of both', () => {
    expect(found('WHEN a premium stays unpaid for 21 days, THE SYSTEM SHALL …')).toEqual([0])
    expect(found(REMINDER)).toEqual([0])
    expect(found(LETTER)).toEqual([2])
    expect(found(`${REMINDER}\n${LAPSE}`)).toEqual([0, 1])
    expect(found('… to the policyholder. IF a premium stays unpaid for 60 days …')).toEqual([1])
  })

  test('words that are in no rule in this order, and pieces of one or two words, are of none', () => {
    for (const snippet of ['the due date … the system shall … the contract', 'unpaid 60 days', 'sixty days', 'sixty days before', '', '…']) expect([snippet, found(snippet)]).toEqual([snippet, []])
  })

  test('a rule of a few words is found as a whole; the same sentence twice is both', () => {
    expect(found('Lapse after sixty days')).toEqual([3])
    expect(found('After sixty days')).toEqual([3])
    expect(found(LAPSE, [LAPSE, REMINDER, LAPSE])).toEqual([0, 2])
  })

  test('letters of other languages are letters', () => {
    expect(found('… ein Beitrag 60 Tage überfällig ist …', ['WENN ein Beitrag 60 Tage überfällig ist, DANN SOLL DAS SYSTEM den Vertrag ruhen lassen.'])).toEqual([0])
  })
})
