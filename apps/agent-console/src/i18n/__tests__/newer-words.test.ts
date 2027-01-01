/**
 * A page that was opened before the Runtime was replaced meets words that are newer than its lists. What is said about such a word is the word itself, and never nothing: an empty
 * place in a list looks as if nothing had happened. `e2e/newer-words.e2e.ts` tries the same with the whole pages.
 */
import { expect, test } from 'bun:test'
import { foundTitle, placeOf, type Told, type When, whenTitle } from '../../alerts/words.ts'
import { answer, person } from '../../chat/__tests__/made-up.ts'
import { entriesOf } from '../../chat/entries.ts'
import { byWords, changeWords, exceptionWords } from '../../evidence/words.ts'
import { pieceText } from '../../files/piece-text.ts'
import { endWords } from '../../people/words.ts'
import { factWords } from '../../runs/ask/facts.ts'
import { timesIn } from '../../runs/times.ts'
import { type WaitsFor, waitSentences } from '../../runs/waits.ts'
import { lookWords as secretWords } from '../../secrets/words.ts'
import type { Look } from '../../settings/overview/asked.ts'
import { lookWords } from '../../settings/overview/words.ts'
import { textsOf } from '../all.ts'
import { LANGUAGES } from '../index.ts'

/** A word that no list has, whatever its type says. */
const NEWER = 'from_tomorrow' as never
const SAID = 'from tomorrow'

for (const texts of LANGUAGES.map(textsOf)) {
  const { t, language } = texts

  test(`what is worth a look, in ${language}`, () => {
    const at = '2026-12-04T02:00:00Z'
    const look = { id: 'l-1', at, seen: null, what: 'approver', to: null, by: null, count: 1 }
    const words = (one: object) => lookWords(texts, { ...look, ...one } as unknown as Look, timesIn(language, 'UTC', at, at))
    expect(words({ kind: NEWER })).toEqual({ what: SAID, why: '', tone: 'none' })
    expect(words({ kind: 'right', right: NEWER }).what).toBe(SAID)
  })

  test(`a change, an exception and who did it, in ${language}`, () => {
    expect(changeWords(texts, { kind: NEWER, about: 'refunds', more: '1.9.0' })).toBe(`${SAID} refunds 1.9.0`)
    expect(changeWords(texts, { kind: NEWER, about: null, more: null })).toBe(SAID)
    expect(exceptionWords(texts, { kind: NEWER, about: '' })).toBe(SAID)
    expect([byWords(texts, { kind: NEWER, id: null, name: null } as never), byWords(texts, { kind: NEWER, id: 'x', name: 'Ada' } as never)]).toEqual([SAID, 'Ada'])
  })

  test(`an alert, in ${language}`, () => {
    const when = { kind: NEWER } as When
    const told = { about: {}, titles: {}, found: {}, asked: { when } } as unknown as Told
    expect([whenTitle(texts, when), foundTitle(texts, told, 'UTC'), placeOf(told)]).toEqual([SAID, SAID, null])
  })

  test(`why a run waits, a number of an answer, the end of a role, and a look at a secret, in ${language}`, () => {
    const waits: WaitsFor = { about: NEWER, id: 'a', role: null, people: [], name: null, key: null, pages: null, since: '2026-12-04', until: null }
    expect(waitSentences(texts, [waits], (at) => at)).toEqual([{ id: `${NEWER} a`, text: SAID }])
    expect(factWords({ kind: NEWER, value: 38, name: null }, { language, timeZone: 'UTC', askedAt: '2026-12-04' })).toBe('38')
    expect([endWords(texts, { end: NEWER, takenBy: null }), endWords(texts, { end: null, takenBy: null })]).toEqual([SAID, null])
    expect(secretWords(t, NEWER)).toEqual({ tone: 'none', text: SAID })
    expect(pieceText(texts, { kind: NEWER } as never)).toBe('')
  })
}

test('a message of somebody whom this page does not know is left out of the conversation, and the others stay', () => {
  expect(entriesOf([person(1), { ...answer(1), role: NEWER }, person(2), answer(2)]).map(({ by, message }) => `${by} ${message.turn}`)).toEqual(['person 1', 'person 2', 'agent 2'])
})
