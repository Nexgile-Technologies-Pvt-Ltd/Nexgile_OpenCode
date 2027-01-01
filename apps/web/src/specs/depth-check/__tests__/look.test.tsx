/** DPH-5: the line of a check of depth with its buttons, and the card "Is it complete?" beside a page, for each kind of reader. */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import type { DepthCheck } from '@nexgile/platform-client'
import { render, textOf } from '../../__tests__/fixtures'
import type { PageCase, RequirementCases } from '../../depth/model'
import { Card } from '../CompleteCard'
import { LookLine, type LookActions } from '../LookLine'

const ID = '01a2273d-97a2-7000-9e62-0000000000c1'
const look = (more: Partial<DepthCheck> = {}): DepthCheck => ({
  id: ID, state: 'done', reason: null, pages: 1, requirements: 14, added: 0, changed: 0, questions: 0, told: 0, missing: 0, notLooked: 0, costUsd: null, startedAt: '2026-12-31T00:00:00.000Z', endedAt: null, ...more,
})
const ALL: LookActions = { onStop: async () => {}, onGoOn: async () => {}, read: async () => ({ check: look(), pages: [] }) }
const line = (check: DepthCheck, actions?: LookActions, isPart = false) => render(createElement(LookLine, { check, actions, locale: 'en', isPart }))

describe('the line of a check', () => {
  test('at work it says so, and has Stop for who may', () => {
    const html = line(look({ state: 'working', questions: 2 }), ALL)
    expect(textOf(html)).toContain('A second agent looks at 14 requirements.')
    expect(html).toContain('data-depth-look-stop')
    expect(html).toContain('data-goes-on')
    expect(html).not.toContain('data-depth-look-on')
    // its questions may change still
    expect(html).not.toContain('data-depth-look-questions')
    expect(line(look({ state: 'working' }))).not.toContain('<button')
  })

  test('only where it stands is read out, not each number that goes up', () => {
    const [status] = [.../<span role="status"[^>]*>([^<]*)</.exec(line(look({ state: 'working', added: 3 }), ALL))!].slice(1)
    expect(status).toBe('A second agent looks at 14 requirements.')
  })

  test('ended, with its questions to open; ended early, with Go on', () => {
    const done = line(look({ questions: 2, told: 1, costUsd: 0.04 }), ALL)
    expect(textOf(done)).toContain('Show the 3 questions')
    expect(done).toContain('data-depth-look-cost="0.04"')
    expect(done).not.toContain('<button')
    const early = line(look({ state: 'failed', reason: 'cost_limit', notLooked: 4 }), ALL)
    expect(early).toContain('data-depth-look-on')
    expect(early).toContain('data-depth-look-reason="cost_limit"')
    expect(line(look({ state: 'failed', reason: 'gone' }), ALL)).not.toContain('data-depth-look-on')
    expect(line(look({ state: 'failed', reason: 'cost_limit' }))).not.toContain('<button')
  })

  test('within a card it has no border of its own', () => {
    expect(line(look(), ALL)).toContain('border-border')
    expect(line(look(), ALL, true)).not.toContain('border-border')
  })
})

const cased = (state: PageCase['state'], id: string): PageCase => ({ id, name: `Case ${id}`, question: '', state, criteria: [], reason: null, source: null, byName: null, at: null, threadId: null, isOutdated: false }) as PageCase
const requirement = (anchor: string, states: Record<string, PageCase['state']>): RequirementCases => ({ anchor, title: anchor, criteria: 2, saved: null, cases: Object.entries(states).map(([id, state]) => cased(state, id)) })
const card = (requirements: RequirementCases[]) =>
  render(createElement(Card, { ctx: { orgId: 'o', projectId: 'p', documentId: 'd' } as never, client: { call: async () => ({}) } as never, cases: { requirements }, look: { said: null, read: async () => false, put: () => {} } }))

describe('the card beside a page', () => {
  test('a line for each case that comes up, full or with something open, and never the colour alone', () => {
    const html = card([requirement('1', { a: 'answered', b: 'missing', c: 'not_needed' }), requirement('2', { a: 'answered', b: 'answered', c: 'not_needed' })])
    expect(textOf(html)).toContain('Is it complete?')
    expect([...html.matchAll(/data-complete-case="(\w)" data-complete-full="(\w+)"/g)].map((m) => m.slice(1))).toEqual([['a', 'true'], ['b', 'false']])
    expect(textOf(html)).toContain('2 of 2')
    expect(textOf(html)).toContain('1 of 2')
  })

  test('nobody looked yet: it says so instead of numbers', () => {
    const html = card([requirement('1', { a: 'unchecked', b: 'unchecked' })])
    expect(html).toContain('data-complete-unlooked')
    expect(html).not.toContain('data-complete-case')
  })

  test('before the platform said whether the reader may, there is no button to fill', () => {
    const html = card([requirement('1', { a: 'missing' })])
    expect(html).not.toContain('data-complete-fill')
    expect(html).toContain('data-complete-show')
  })

  test('more than six cases: the others with one press', () => {
    const states = Object.fromEntries('abcdefgh'.split('').map((id) => [id, 'answered' as const]))
    const html = card([requirement('1', states)])
    expect(html.match(/data-complete-case=/g)).toHaveLength(6)
    expect(textOf(html)).toContain('Show all 8 cases')
  })
})
