import { describe, expect, test } from 'bun:test'
import { LOCALES, makeTexts } from '../../i18n/all.ts'
import { callsOf, callsQuery, eventWords, lastWords, outcomeWords, searchFor, shortOf } from '../hooks.ts'

const en = makeTexts('en', LOCALES.en)
const de = makeTexts('de', LOCALES.de)
const NOW = Date.parse('2026-12-28T09:00:00.000Z')
const last = { at: '2026-12-28T08:59:00.000Z', status: 500, code: 'http_500', tookMs: 12, again: '2026-12-28T09:02:00.000Z' }

describe('how the last call went', () => {
  test('taken, refused and not reached', () => {
    expect(lastWords(en, { off: null, last: null }, NOW)).toBeNull()
    expect(lastWords(en, { off: null, last: { ...last, status: 200, code: null, tookMs: 41, again: null } }, NOW)).toEqual({ text: '200, 41 ms', isBad: false })
    expect(lastWords(de, { off: null, last: { ...last, status: 204, code: null, tookMs: 12_345, again: null } }, NOW)).toEqual({ text: '204, 12.345 ms', isBad: false })
    expect(lastWords(en, { off: null, last }, NOW)).toEqual({ text: '500, again in 2 minutes', isBad: true })
    expect(lastWords(en, { off: null, last: { ...last, status: null, code: 'timeout' } }, NOW)).toEqual({ text: 'no answer within 20 seconds, again in 2 minutes', isBad: true })
    expect(lastWords(en, { off: null, last: { ...last, again: null } }, NOW)).toEqual({ text: '500', isBad: true })
  })

  test('the time for the next try is over, and nobody has tried yet: the page counts nothing backwards', () => {
    expect(lastWords(en, { off: null, last }, NOW + 600_000)!.text).toBe(lastWords(en, { off: null, last }, Date.parse(last.again))!.text)
  })

  test('an address that is off says so, whatever came before. Only when a person did it, it is no trouble', () => {
    const off = (why: 'person' | 'gone' | 'failed') => lastWords(en, { off: { why, since: last.at }, last }, NOW)
    expect(off('person')).toEqual({ text: 'Switched off', isBad: false })
    expect(off('gone')).toEqual({ text: 'Off: it answered 410, nobody is there any more', isBad: true })
    expect(off('failed')).toEqual({ text: 'Off: it took no call for a day', isBad: true })
  })

  test('a reason that this Console does not know yet stands there by its name', () => {
    expect(outcomeWords(en, { status: null, code: 'moon', tookMs: null })).toBe('moon')
  })
})

test('an address without what all of them begin with, and a test in the words of the reader', () => {
  expect(shortOf('https://erp.acme.test/agents')).toBe('erp.acme.test/agents')
  expect(shortOf('http://localhost:9000/a')).toBe('http://localhost:9000/a')
  expect([eventWords(en, 'run.done'), eventWords(en, 'test'), eventWords(de, 'test')]).toEqual(['run.done', 'Test', 'Test'])
})

test('what somebody looks for stands in the address of the page, and a word that is no state is left out', () => {
  const asked = callsOf(new URLSearchParams('webhook=w1&state=given_up&run=%2001a2%20&before=x'))
  expect(asked).toEqual({ webhook: 'w1', state: 'given_up', run: '01a2', before: 'x' })
  expect(callsOf(new URLSearchParams(searchFor(asked)))).toEqual(asked)
  expect(callsQuery(asked)).toEqual({ webhook: 'w1', state: 'given_up', run: '01a2', before: 'x', limit: 50 })
  expect(callsQuery(callsOf(new URLSearchParams('state=everything')))).toEqual({ limit: 50 })
  expect(searchFor({ webhook: '', state: '' })).toBe('')
})
