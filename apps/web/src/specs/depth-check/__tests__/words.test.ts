/** DPH-5: what a check of depth says of itself, for which answers the chat waits, and how the cases of a page are added up. */
import { describe, expect, test } from 'bun:test'
import type { AgentChatMessage, AgentChatProposal, DepthCheck } from '@nexgile/platform-client'
import { DEPTH_CHECK_REASONS, DEPTH_CHECK_STATES } from '@nexgile/platform-client'
import { en as sentences } from '../../__tests__/fixtures'
import { nextWait, FIRST_MS, MOST_MS } from '../follow'
import { costOf, foundWords, headWords, isAtWork, isLookedAt, LINES_AT_FIRST, linesAtFirst, lookAtPage, mayGoOn, wantedLook, type CaseOnPage } from '../words'

const t = (key: string, values?: Record<string, unknown>) => sentences(key, values as never)
const look = (more: Partial<DepthCheck> = {}): DepthCheck => ({
  id: '01a2273d-97a2-7000-9e62-0000000000c1', state: 'done', reason: null, pages: 1, requirements: 14, added: 0, changed: 0, questions: 0, told: 0, missing: 0, notLooked: 0, costUsd: null,
  startedAt: '2026-12-31T00:00:00.000Z', endedAt: '2026-12-31T00:01:00.000Z', ...more,
})

describe('the line', () => {
  test('while it works: at how many requirements a second agent looks', () => {
    expect(headWords(look({ state: 'working' }), t)).toBe('A second agent looks at 14 requirements.')
    expect(headWords(look({ state: 'waiting', requirements: 1 }), t)).toBe('A second agent looks at 1 requirement in a moment.')
    // what is not looked at yet is not said while it goes on
    expect(foundWords(look({ state: 'working', added: 2, notLooked: 40 }), t)).toEqual(['It added 2 criteria.'])
  })

  test('after it: what it did, what is left to people, what stays open, and what it cost', () => {
    const check = look({ added: 9, changed: 1, questions: 2, told: 1, missing: 1, costUsd: 0.042 })
    expect([headWords(check, t), ...foundWords(check, t)].join(' ')).toBe('A second agent looked at 14 requirements. It added 9 criteria. It wrote 1 criterion again. 3 questions are left for people. 1 case still has no answer.')
    expect(costOf(check, t, 'en')).toMatch(/^It cost .*0\.04.*\.$/)
    expect(costOf(look(), t, 'en')).toBeNull()
    expect(costOf(look({ costUsd: 0 }), t, 'en')).toBeNull()
  })

  test('a page that is complete', () => {
    expect(foundWords(look(), t)).toEqual(['Nothing is missing.'])
  })

  test('one that ended early says why, how far it came, and that the page is whole', () => {
    expect(foundWords(look({ state: 'stopped', added: 1, notLooked: 12 }), t)).toEqual(['It added 1 criterion.', '12 cases were not looked at.', 'What is written stays.'])
    expect(headWords(look({ state: 'failed', reason: 'daily_limit' }), t)).toContain('used up for today')
    // there is no page any more
    expect(foundWords(look({ state: 'failed', reason: 'gone' }), t)).toEqual([])
  })

  test('every state and every reason has a sentence of its own', () => {
    const said = [...DEPTH_CHECK_STATES.filter((s) => s !== 'failed').map((state) => look({ state })), ...DEPTH_CHECK_REASONS.map((reason) => look({ state: 'failed', reason })), look({ state: 'failed' })].map((check) => headWords(check, t))
    for (const words of said) expect(words).toMatch(/^[A-Z].*\.$/)
    expect(new Set(said).size).toBe(said.length - 1)
  })

  test('Go on is there for one that ended early, but not where nothing can go on', () => {
    expect(mayGoOn(look({ state: 'stopped' }))).toBe(true)
    expect(mayGoOn(look({ state: 'failed', reason: 'cost_limit' }))).toBe(true)
    expect(mayGoOn(look({ state: 'done', notLooked: 3 }))).toBe(true)
    expect(mayGoOn(look())).toBe(false)
    expect(mayGoOn(look({ state: 'working' }))).toBe(false)
    expect(mayGoOn(look({ state: 'failed', reason: 'gone' }))).toBe(false)
    expect(mayGoOn(look({ state: 'failed', reason: 'turned_off' }))).toBe(false)
  })
})

describe('what the chat waits for', () => {
  const now = Date.parse('2026-12-31T00:10:00.000Z')
  const card = (more: Record<string, unknown> = {}) => ({ id: 'p1', kind: 'document', documentType: 'spec', specType: 'feature', flow: 'requirements-first', ...more }) as unknown as AgentChatProposal
  const answer = (more: Partial<AgentChatMessage> = {}) => ({ id: 'm1', role: 'agent', status: 'done', proposals: [card()], finishedAt: '2026-12-31T00:09:50.000Z', ...more }) as AgentChatMessage

  test('only a card of requirements is looked at', () => {
    expect(isLookedAt(card())).toBe(true)
    expect(isLookedAt(card({ documentType: 'feature' }))).toBe(true)
    expect(isLookedAt(card({ specType: 'bugfix' }))).toBe(false)
    expect(isLookedAt(card({ flow: 'design-first' }))).toBe(false)
    expect(isLookedAt(card({ documentType: 'note' }))).toBe(false)
    expect(isLookedAt(card({ kind: 'structure' }))).toBe(false)
  })

  test('the check at work, also under an answer before the last one', () => {
    const works = answer({ depth: look({ state: 'working' }) })
    expect(wantedLook([works, { ...answer({ id: 'm2' }), depth: look() }], now)).toEqual({ messageId: 'm1', checkId: look().id })
  })

  test('for a minute after an answer whether one begins, and then no more', () => {
    expect(wantedLook([answer()], now)).toEqual({ messageId: 'm1', checkId: null })
    expect(wantedLook([answer({ finishedAt: '2026-12-31T00:08:00.000Z' })], now)).toBeNull()
    expect(wantedLook([answer({ status: 'streaming', finishedAt: null })], now)).toBeNull()
    expect(wantedLook([answer({ proposals: [] })], now)).toBeNull()
    expect(wantedLook([answer({ depth: look() })], now)).toBeNull()
    expect(wantedLook([], now)).toBeNull()
  })

  test('it asks less and less often', () => {
    const waits = [FIRST_MS]
    for (let i = 0; i < 6; i++) waits.push(nextWait(waits.at(-1)!))
    expect(waits).toEqual([2_000, 3_000, 4_500, 6_750, 8_000, 8_000, 8_000])
    expect(waits.at(-1)).toBe(MOST_MS)
  })
})

describe('the cases of a page', () => {
  const requirement = (states: Record<string, string>) => ({ cases: Object.entries(states).map(([id, state]) => ({ id, name: id, question: '', state })) }) as never

  test('for each case how many of the requirements for which it comes up answer it', () => {
    const { cases, gaps, unchecked } = lookAtPage([requirement({ normal: 'answered', limits: 'missing', dates: 'not_needed' }), requirement({ normal: 'answered', limits: 'question', dates: 'not_needed' }), requirement({ normal: 'answered', limits: 'answered', dates: 'unchecked' })])
    expect(cases).toEqual([{ id: 'normal', name: 'normal', answered: 3, asked: 0, of: 3 }, { id: 'limits', name: 'limits', answered: 1, asked: 1, of: 3 }])
    // a question was asked already: it is no gap to fill
    expect({ gaps, unchecked }).toEqual({ gaps: 1, unchecked: 1 })
    expect(isAtWork(look())).toBe(false)
  })

  test('six lines at first: what has something open goes in before what is full, in the order of the list', () => {
    const one = (id: string, answered: number): CaseOnPage => ({ id, name: id, answered, asked: 0, of: 2 })
    const cases = [one('a', 2), one('b', 2), one('c', 2), one('d', 2), one('e', 2), one('f', 2), one('g', 1), one('h', 0)]
    expect(linesAtFirst(cases).map((c) => c.id)).toEqual(['a', 'b', 'c', 'd', 'g', 'h'])
    expect(linesAtFirst(cases.slice(0, LINES_AT_FIRST))).toHaveLength(LINES_AT_FIRST)
  })
})
