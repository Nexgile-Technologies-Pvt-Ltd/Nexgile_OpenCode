/** What the page says while something new does not count (PRV-2): each way that it can be, in words that hold for who reads them. */
import { describe, expect, test } from 'bun:test'
import { PlatformApiError, type MapGate } from '@nexgile/platform-client'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { onlyOf } from '../QuestionsCard'
import { gateProblem } from '../problem'
import { waitWords } from '../WhatWaits'

setupI18n()
const { t } = i18n
const mark = (number: number | null, day = 1) => ({ at: `2027-01-0${day}T10:00:00.000Z`, number })
const gate = (over: Partial<MapGate> = {}): MapGate => ({ state: 'waits', version: mark(33, 2), model: null, counts: { version: mark(32), model: 'flash' }, since: '2027-01-02T10:00:00.000Z', worse: 0, hidesWorse: false, mayLetCount: true, ...over })
const say = (over: Partial<MapGate>, isMeasured = false) => waitWords(gate(over), isMeasured, t).join(' ')

describe('what waits', () => {
  test('a version, a model and both of them, before and while they are measured', () => {
    expect(say({})).toBe('Version 33 does not count yet. It is measured as soon as nobody has approved anything for a minute. Answers go on coming out of Version 32.')
    expect(say({}, true)).toBe('Version 33 is being measured. It counts when no question comes out worse than before. Answers go on coming out of Version 32.')
    expect(say({ version: null, model: 'pro' }, true)).toBe('pro is being measured. It answers questions to the map when none of them comes out worse than before. flash goes on answering.')
    expect(say({ model: 'pro' })).toContain('Version 33 and the model pro do not count yet.')
    expect(say({ model: 'pro' })).toContain('Answers go on coming out of Version 32. flash goes on answering.')
  })
  test('what came out worse, and who decides', () => {
    expect(say({ state: 'worse', worse: 1 })).toBe('Version 33 does not count: 1 question that was right before comes out wrong with it. Answers go on coming out of Version 32. Change the map and approve it again, go back to an earlier version, or let it count anyway.')
    expect(say({ state: 'worse', worse: 1_200, mayLetCount: false })).toMatch(/: 1,200 questions that were right .* Somebody who may approve decides what happens\.$/)
    // who reads it is told that there is more, and not what
    expect(say({ state: 'worse', worse: 2, hidesWorse: true })).toContain('There are others that you may not see.')
    expect(say({ state: 'worse', worse: 0, hidesWorse: true })).toContain('You may not see them.')
    expect(say({ state: 'worse', version: null, model: 'pro', worse: 2 })).toContain('pro does not answer questions to the map: 2 questions')
  })
  test('nothing counted before, and a version without a number for who does not see all of them', () => {
    expect(say({ counts: { version: null, model: null } })).toContain('Until then no entry of the map counts.')
    expect(say({ version: mark(null) })).toMatch(/^Version of /)
  })
})

test('the address of the message opens the questions that came out worse, and any other word opens all of them', () => {
  expect([onlyOf('worse'), onlyOf('right'), onlyOf('constructor'), onlyOf(null)]).toEqual(['worse', 'right', '', ''])
})
test('a yes to something else than what stands there now is refused in words of its own', () => {
  const conflict = (reason: string) => new PlatformApiError({ status: 409, code: 'conflict', message: 'x', details: { reason } })
  expect([gateProblem(conflict('changed')).key, gateProblem(conflict('off')).key]).toEqual(['companyMap.quality.refused.waitsOther', 'companyMap.quality.refused.off'])
})
