/** OLD-6: what an answer of an agent means for a text: it counts, it is asked for again, or a person decides. */
import { describe, expect, test } from 'bun:test'
import { WORD_CHANGE_LIMITS } from '@nexgile/platform-client'
import { withCheck, withReading, withRewriting } from '../course.ts'
import { keyOfRule } from '../look.ts'
import type { TextRow } from '../store.ts'

const text = (before: string, after: string | null, over: Partial<TextRow> = {}): TextRow => ({ before, beforeKey: keyOfRule(before), after, afterKey: after === null ? null : keyOfRule(after), madeBy: after === null ? null : 'words', state: 'waiting', step: 'read', tries: 0, reason: null, why: null, ...over }) as TextRow
const said = (t: TextRow) => [t.state, t.step, t.reason, t.why, t.after, t.madeBy, t.tries]
const PAIRS = [{ from: 'Police', to: 'Vertrag', meaning: '', language: 'de' as const }]
const last = WORD_CHANGE_LIMITS.tries - 1

describe('a sentence whose grammar was read', () => {
  const t = text('Die neue Police mit {Nummer} endet.', 'Die neue Vertrag mit {Nummer} endet.')
  const read = (right: string | null | undefined, over: Partial<TextRow> = {}) => withReading({ ...t, ...over }, right, PAIRS)

  test('it holds, or came back as it was: the words of the exchange count', () => {
    for (const right of [null, 'Die neue Vertrag mit {Nummer} endet.', ' die neue  Vertrag mit {Nummer} endet. ']) expect(said(read(right))).toEqual(['made', null, null, null, t.after, 'words', 0])
  })

  test('nothing but the grammar is another one: it counts', () => {
    expect(said(read('Der neue Vertrag mit {Nummer} endet.'))).toEqual(['made', null, null, null, 'Der neue Vertrag mit {Nummer} endet.', 'agent', 0])
  })

  test('more than the grammar, or without the new word: a person sees both', () => {
    // "Vertreter" looks like "Vertrag" with another ending, and is another word
    for (const right of ['Der neue Vertrag mit {Nummer} endet nie.', 'Der neue Vertreter mit {Nummer} endet.', 'Der neue Bescheid mit {Nummer} endet.', 'Die neue mit {Nummer} endet.']) expect(said(read(right))).toEqual(['person', null, 'grammar', right, t.after, 'words', 0])
  })

  test('nothing usable, or a name in braces that went: asked once more, and then a person sees to it', () => {
    for (const right of [undefined, 'Der neue Vertrag endet.', 'Der neue Vertrag mit {Zahl} endet.']) {
      expect(said(read(right))).toEqual(['waiting', 'read', null, null, t.after, 'words', 1])
      expect(said(read(right, { tries: last })).slice(0, 3)).toEqual(['person', null, 'no_answer'])
    }
  })
})

describe('a rule that was written again', () => {
  const t = text('The policy with {Number} ends.', null, { step: 'write' })
  const wrote = (right: string | null | undefined, over: Partial<TextRow> = {}) => withRewriting({ ...t, ...over }, right)

  test('other words are read beside the code next, with all their tries', () => {
    expect(said(wrote('The contract with {Number} ends.', { tries: last }))).toEqual(['waiting', 'check', null, null, 'The contract with {Number} ends.', 'agent', 0])
  })

  test('the same words, or none: it is left as it is', () => {
    for (const right of [null, 'The policy with {Number} ends.', 'the Policy with {Number}  ends.']) expect(said(wrote(right)).slice(0, 5)).toEqual(['left', null, null, null, null])
  })

  test('nothing usable, or a name in braces that went: asked once more, and then a person sees to it', () => {
    for (const right of [undefined, 'The contract ends.']) {
      expect(said(wrote(right)).slice(0, 3)).toEqual(['waiting', 'write', null])
      expect(wrote(right).tries).toBe(1)
      expect(said(wrote(right, { tries: last })).slice(0, 3)).toEqual(['person', null, 'no_answer'])
    }
  })
})

describe('new words that were read beside the code', () => {
  const t = text('The policy ends.', 'The contract ends.', { step: 'check', madeBy: 'agent' })
  const read = (reading: Parameters<typeof withCheck>[1], over: Partial<TextRow> = {}) => withCheck({ ...t, ...over }, reading)
  const answer = (verdict: 'agrees' | 'wrong' | 'cannot_tell', why = '', says = '') => ({ verdict, why, says, needs: null })

  test('only when the reader says that they are right, they count', () => {
    expect(said(read(answer('agrees', 'It is so.', 'MOVE 5'))).slice(0, 5)).toEqual(['made', null, null, null, t.after])
    expect(said(read(answer('wrong', 'The code says 5.', 'MOVE 5 TO FEE'))).slice(0, 5)).toEqual(['person', null, 'against_code', 'The code says 5. MOVE 5 TO FEE', t.after])
    expect(said(read(answer('cannot_tell', '', 'It calls another one.'))).slice(0, 5)).toEqual(['person', null, 'no_code', 'It calls another one.', t.after])
  })

  test('no answer: asked once more, and then a person sees to it', () => {
    for (const reading of [undefined, null]) {
      expect([read(reading).state, read(reading).step, read(reading).tries]).toEqual(['waiting', 'check', 1])
      expect(said(read(reading, { tries: last })).slice(0, 3)).toEqual(['person', null, 'no_answer'])
    }
  })
})
