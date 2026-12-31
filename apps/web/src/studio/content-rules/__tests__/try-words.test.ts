import { describe, expect, test } from 'bun:test'
import { CONTENT_SHAPES } from '@nexgile/agent-spec/content'
import { EXAMPLE_ENDS, RULE_BEGINNINGS, TRIED_GAPS, TRIED_LIMITS, EXAMPLE_LIMITS } from '@nexgile/agent-spec/content-rules'
import { STUDIO_RULE_PLACES, STUDIO_RULE_TRY_LIMITS as L, STUDIO_RULE_TRY_REFUSALS, type StudioTriedSentences, type StudioTriedText } from '@nexgile/platform-client'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { asksForRuntime, endWords, exampleProblems, faultWords, foundLines, gapLines, hiddenLines, shortText, signWords, tryProblem } from '../try-words'

setupI18n()
const t = i18n.t.bind(i18n)
const said = (error: object) => {
  const problem = tryProblem(t, Object.assign(new Error('no'), error))
  return 'text' in problem ? problem.text : t(problem.key, problem.values)
}

test('every word that the service or a Runtime can say has a text', () => {
  for (const [part, words] of [['signs', CONTENT_SHAPES], ['try.at', STUDIO_RULE_PLACES], ['beginning.of', RULE_BEGINNINGS.map(({ id }) => id)], ['example.then', EXAMPLE_ENDS], ['try.gap', TRIED_GAPS], ['try.says', ['note', 'ask', 'refuse', 'wait']]] as const) {
    for (const word of words) expect(i18n.exists(`studio.contentRules.${part}.${word}`), `${part}.${word}`).toBe(true)
  }
  expect(signWords(t, { kind: 'own', number: '4' })).toBe('own word 4')
  expect([signWords(t, { kind: 'date', number: '1', shown: '21 April 2026' }), signWords(t, { kind: 'date', number: '2' })]).toEqual(['21 April 2026', 'date 2'])
  expect([L.chars, L.finds, L.exampleChars, L.hidden, L.words, L.note]).toEqual([TRIED_LIMITS.chars, TRIED_LIMITS.finds, EXAMPLE_LIMITS.chars, EXAMPLE_LIMITS.hidden, EXAMPLE_LIMITS.words, EXAMPLE_LIMITS.note])
})

describe('what is wrong with an example, before it is sent', () => {
  const wrong = (text: string, hidden: string[] = []) => exampleProblems(t, text, hidden)
  test('its text', () => {
    expect(wrong('')).toEqual({ text: 'Enter a text, or take the text of a file.' })
    expect(wrong('a'.repeat(5_001))).toEqual({ text: 'An example has at most 5,000 characters, and this text has 5,001. Take the part that counts.' })
    expect(wrong('a'.repeat(5_000))).toEqual({})
  })
  test('what must be hidden in it', () => {
    const text = 'I am Jonas\n  Weber, born on 4 May 1980.'
    // a line of the text can end in the middle of a name
    expect(wrong(text, ['Jonas Weber', '4 May 1980'])).toEqual({})
    expect(wrong(text, ['Jonas Weber', 'Anna'])).toEqual({ hidden: '“Anna” does not stand in the text.' })
    expect(wrong(text, ['I'])).toEqual({ hidden: '“I” is too short. Each entry needs at least 2 characters.' })
    expect(wrong('a'.repeat(400), ['a'.repeat(301)]).hidden).toContain('is longer than 300 characters.')
    expect(wrong(text, Array.from({ length: 101 }, () => 'Jonas'))).toEqual({ hidden: 'At most 100 entries fit.' })
  })
  test('lines without blanks, and none twice', () => expect(hiddenLines(' Jonas  Weber \n\n4 May\nJonas Weber\n')).toEqual(['Jonas Weber', '4 May']))
})

test('what is not right with an example, in one sentence each', () => {
  const example = { place: 'input', text: 'x', then: 'pass', waits: false, hidden: [], note: '' } as const
  expect(faultWords(t, { what: 'readable', words: 'Jonas' }, { ...example, hidden: [] })).toBe('“Jonas” can be read, and should not be')
  expect(faultWords(t, { what: 'then', is: 'refuse' }, { ...example, hidden: [] })).toBe('It is stopped, and should be: It goes on')
  expect(faultWords(t, { what: 'then', is: 'refuse' }, null)).toBe('It is stopped')
  expect(faultWords(t, { what: 'waits', is: true }, null)).toBe('The next step waits for a person, and should not')
  expect(faultWords(t, { what: 'waits', is: false }, null)).toBe('The next step does not wait for a person, and should')
})

test('the first words of a text: whole words, and no half of a character', () => {
  expect(shortText('  One\n two ')).toBe('One two')
  expect(shortText('One two three', 9)).toBe('One two…')
  expect(shortText('x'.repeat(20), 9)).toBe(`${'x'.repeat(9)}…`)
  expect(shortText(`${'x'.repeat(8)}🚢🚢`, 9)).toBe(`${'x'.repeat(8)}…`)
})

const PLACES: Array<'input'> = ['input']
test('how strongly each find is shown: an account number and a hidden order more than a name, and what is only noted hardly', () => {
  const value = { what: 'value' as const, rule: null, words: 'x', places: PLACES, count: 1 }
  const tones = (found: StudioTriedText['found']) => foundLines(t, { verdict: 'pass', raises: false, reads: [], found, more: 0, gaps: [], tookMs: 1 }, 'input').map(({ tone }) => tone)
  expect(tones([{ ...value, kind: 'name', then: 'hide' }, { ...value, kind: 'iban', then: 'hide' }, { ...value, kind: 'iban', then: 'note' }, { ...value, kind: 'name', then: 'refuse' }])).toEqual(['attention', 'stop', 'quiet', 'stop'])
  const mark = { what: 'mark' as const, mark: 'speaks_to_model', words: 'x', places: PLACES, count: 1 }
  expect(tones([{ ...mark, then: 'approval' }, { ...mark, then: 'note' }])).toEqual(['stop', 'quiet'])
})

test('a text that waits names the servers that are away, and not those that answered', () => {
  const server = { what: 'server' as const, reason: null, places: PLACES }
  const found: StudioTriedText['found'] = [{ ...server, name: 'export-control', says: 'wait', isAway: true }, { ...server, name: 'letters', says: 'note', isAway: false }]
  expect(endWords(t, { verdict: 'wait', raises: false, reads: [], found, more: 0, gaps: [], tookMs: 1 }, 'input').map(({ text }) => text)).toEqual(['This text waits, because export-control does not answer.'])
})

const SENTENCES: StudioTriedSentences = { claims: 1, held: 0, unknown: 1, percent: 0, least: '0.8', below: 'person', without: null, pieces: [], passages: [] }
test('a Runtime is offered for what only a Runtime can look for', () => {
  expect(asksForRuntime({ gaps: [{ gap: 'names', why: 'no_memory' }, { gap: 'server', name: 'letters' }] })).toBeNull()
  expect(asksForRuntime({ gaps: [{ gap: 'server', name: 'letters', why: 'not_here' }] })).toBe('found')
  expect(asksForRuntime({ gaps: [{ gap: 'topic', name: 'Law', why: 'not_here' }] })).toBe('found')
  expect(asksForRuntime({ gaps: [{ gap: 'judged', why: 'not_here' }] })).toBe('found')
  // what a sentence means only a model can say, and one press asks for all of it
  expect(asksForRuntime({ gaps: [], sentences: { ...SENTENCES, without: 'not_here' } })).toBe('sentences')
  expect(asksForRuntime({ gaps: [{ gap: 'topic', name: 'Law', why: 'not_here' }], sentences: { ...SENTENCES, without: 'not_here' } })).toBe('found')
  expect(asksForRuntime({ gaps: [], sentences: { ...SENTENCES, without: 'no_model' } })).toBeNull()
  expect(asksForRuntime({ gaps: [], sentences: SENTENCES })).toBeNull()
})

test('gaps for the same reason are one line', () => {
  expect(gapLines(t, { gaps: [{ gap: 'server', name: 'opa', why: 'not_here' }, { gap: 'server', name: 'letters', why: 'not_here' }, { gap: 'server', name: 'letters', why: 'not_here' }] }).map(({ text }) => text)).toEqual(['All OPA servers and letters: only a Runtime in your network reaches it.'])
})

test('rules in words have a line of their own, for nobody is there who judges', () => {
  const [line] = gapLines(t, { gaps: [{ gap: 'judged', why: 'not_here' }] })
  expect(line!.text).toBe(t('studio.contentRules.try.gap.judged'))
})

describe('why nothing came of it', () => {
  test('the file', () => {
    expect(said({ code: 'document_unreadable', details: { reason: 'no_text' } })).toBe('Nobody can read a text in this file, as in a photo.')
    expect(said({ code: 'document_unreadable', details: { reason: 'needs_password' } })).toContain('has a password')
    expect(said({ code: 'document_unreadable', details: { reason: 'convert_error' } })).toContain('could not be read')
    expect(said({ code: 'payload_too_large' })).toBe('This file is too large. It can have at most 20.0 MB.')
  })
  test('the limits', () => {
    expect(said({ code: 'limit_reached', details: { limit: 'studio_rule_try_chars', max: 500_000 } })).toContain('At most 500,000 characters')
    expect(said({ code: 'limit_reached', details: { limit: 'studio_rule_examples', max: 1_000 } })).toContain('There can be 1,000 examples.')
    expect(said({ code: 'limit_reached', details: { limit: 'studio_rule_examples_chars', max: 1_000_000 } })).toContain('at most 1,000,000 characters')
  })
  test('the version, the project and a Runtime, each with a sentence of its own', () => {
    const reasons = ['package_rules', 'changed', 'runtime_not_connected', 'runtime_silent', 'runtime_too_old', 'order_not_taken', 'area_unknown', 'area_not_for_tests', 'too_many_orders', ...STUDIO_RULE_TRY_REFUSALS]
    const texts = reasons.map((reason) => said({ code: 'conflict', status: 409, details: { reason } }))
    expect(new Set(texts).size).toBe(reasons.length)
    // the sentence of the page of the rules is about a change that somebody made there
    expect(texts[1]).toBe('This version is not there any more. Choose another one.')
    expect(said({ code: 'unavailable', status: 503, details: { reason: 'texts_waiting' } })).toContain('Some long texts are being checked already.')
  })
  test('what can happen everywhere, as everywhere', () => {
    expect(tryProblem(t, Object.assign(new Error('no'), { code: 'unavailable', status: 503 }))).toMatchObject({ key: 'cloud.errors.unavailable' })
    expect(tryProblem(t, Object.assign(new Error('no'), { code: 'forbidden', status: 403 }))).toMatchObject({ key: 'studio.errors.notAllowed' })
  })
})
