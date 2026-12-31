import { describe, expect, test } from 'bun:test'
import { markingIn, markingInValue, mayHaveMarking } from '../marking.ts'

const is = (text: string) => {
  const found = markingIn(text, 'pspf')
  // the quick look never overlooks one
  if (found) expect([text, mayHaveMarking(text)]).toEqual([text, true])
  return found?.class ?? null
}

describe('a marking in a text', () => {
  test.each([
    ['PROTECTED\n\nThe plan for the north.', 'protected'],
    ['The plan.\n\nPROTECTED', 'protected'],
    ['TOP SECRET', 'top-secret'],
    ['SECRET//AUSTEO\r\nThe plan.', 'secret'],
    ['PROTECTED // CABINET', 'protected'],
    ['OFFICIAL: Sensitive', 'official-sensitive'],
    ['OFFICIAL:Sensitive//Legal-Privilege', 'official-sensitive'],
    ['OFFICIAL: SENSITIVE', 'official-sensitive'],
    ['OFFICIAL', 'official'],
    ['UNOFFICIAL', 'unofficial'],
    ['**PROTECTED**\n# Plan', 'protected'],
    ['| PROTECTED |', 'protected'],
    ['--- PROTECTED ---', 'protected'],
    ['PROTECTED    Page 2 of 14', 'protected'],
    ['14 PROTECTED', 'protected'],
    ['OFFICIAL: Sensitive 3/9', 'official-sensitive'],
    ['Subject: The plan [SEC=PROTECTED]', 'protected'],
    ['Subject: The plan [SEC=SECRET, CAVEAT=SH:ACCOUNTABLE-MATERIAL, CAVEAT=RI:AUSTEO]', 'secret'],
    ['Subject: The plan [SEC=OFFICIAL:Sensitive, ACCESS=Legal-Privilege]', 'official-sensitive'],
    ['From: a@example.test\nX-Protective-Marking: VER=2025.1, NS=gov.au, SEC=PROTECTED, ORIGIN=a@example.test\nSubject: The plan', 'protected'],
    ['X-Protective-Marking: VER=2025.1, NS=gov.au,\n    SEC=OFFICIAL:Sensitive,\n    ORIGIN=a@example.test\nSubject: x', 'official-sensitive'],
    ['(P) The plan for the north has three parts.', 'protected'],
    ['1. First.\n\n(O:S) The names of the people are below.', 'official-sensitive'],
    ['(TOP SECRET) The plan for the north.', 'top-secret'],
  ])('%j is %s', (text, wanted) => {
    expect(is(text)).toBe(wanted as never)
  })

  test('the highest one of a text holds', () => {
    expect(is('OFFICIAL\n\nFirst part.\n\nPROTECTED\n\nSecond part.\n\nOFFICIAL: Sensitive')).toBe('protected')
    expect(is('OFFICIAL\n\n(S) The plan for the north.\n\nOFFICIAL')).toBe('secret')
  })

  test.each([
    ['HIGHLY PROTECTED', 'secret'], ['CONFIDENTIAL', 'secret'], ['RESTRICTED', 'official-sensitive'], ['STAFF-IN-CONFIDENCE', 'official-sensitive'], ['FOR OFFICIAL USE ONLY', 'official-sensitive'],
    ['Sensitive: Legal', 'official-sensitive'], ['Sensitive: Cabinet', 'protected'],
  ])('the old one %j is handled as %s', (text, wanted) => {
    expect(markingIn(`${text}\nThe plan.`, 'pspf')).toEqual({ class: wanted as never, written: text, isOld: true })
  })

  test.each([
    'This document is protected by copyright.', 'It is a secret.', 'The OFFICIAL opening is on Monday.', 'Protected', 'secret', 'Our official answer: no.', 'PROTECTED SPECIES IN THE NORTH', 'THE SECRET GARDEN',
    '(P) two', '(p) the third point of the list', '(C) Example Ltd 2026, all rights reserved', '(S) small', 'SEC=PROTECTED', 'The word PROTECTED stands in this sentence.', 'TOP\nSECRETS', 'OFFICIAL LANGUAGES', '', '//', 'PROTECTEDS', 'PROTECTED 12 months', '3 SECRET doors',
  ])('%j is none', (text) => {
    expect(is(text)).toBeNull()
  })

  test('a long text of nothing but beginnings of markings is read at once', () => {
    for (const piece of ['PROTECTED//', '(P) A b ', '[SEC=', '*'.repeat(12), 'X-Protective-Marking: \n ', 'OFFICIAL: ', '- - - ', '(P) A', '\nX-Protective-Marking: a\n b\n c\n d\n e SEC =']) {
      const text = piece.repeat(Math.ceil(200_000 / piece.length))
      const began = performance.now()
      markingIn(text, 'pspf')
      expect([piece, performance.now() - began < 500]).toEqual([piece, true])
    }
  })
})

describe('a value of a system', () => {
  const found = (value: unknown) => markingInValue(value, 'pspf')?.class ?? null
  test.each([
    [{ title: 'Plan', classification: 'protected' }, 'protected'],
    [{ rows: [{ 'Security Classification': 'OFFICIAL: Sensitive' }, { 'Security Classification': 'Official' }] }, 'official-sensitive'],
    [{ protective_marking: ['OFFICIAL', 'SECRET'] }, 'secret'],
    [{ class: 'PROTECTED' }, 'protected'],
    [{ text: 'Page 1\nPROTECTED\nThe plan.' }, 'protected'],
    ['OFFICIAL\nA letter.', 'official'],
    // a class of a school or of a ship, a value that is none, and a sentence
    [{ class: 'protected' }, null], [{ class: 'Official' }, null], [{ class: '7B' }, null], [{ classification: 'invoice' }, null], [{ classification: 7 }, null], [{ note: 'protected' }, null],
    [null, null], [7, null], [{}, null], [[], null],
  ])('%j', (value, one) => expect(found(value)).toBe(one as never))
  test('a deep one is no trouble', () => {
    let deep: unknown = { classification: 'PROTECTED' }
    for (let i = 0; i < 20_000; i++) deep = [deep]
    expect(found(deep)).toBe('protected')
  })
})
