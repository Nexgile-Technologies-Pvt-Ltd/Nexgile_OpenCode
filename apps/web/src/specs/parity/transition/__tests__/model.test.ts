/** RPL-3: what the transition steps' page works out: how things stand in each step, its problems, its filters and its sentences. */
import { describe, expect, test } from 'bun:test'
import { PlatformApiError, TRANSITION_LIMITS, TRANSITION_OWNERS, TRANSITION_PROBLEMS, TRANSITION_SHARES, TRANSITION_USES } from '@nexgile/platform-client'
import * as rules from '@nexgile/spec-model/transition'
import en from '../../../../../../../packages/shared/src/i18n/locales/en.json'
import { findingKey, laterSteps, placeOf, tableOf, transitionProblem, withBelow } from '../model'
import { rowsOf } from '../TransitionView'
import { F, R, S, step, transition } from './fixtures'

const failed = (status: number, code: string, details?: unknown) => new PlatformApiError({ status, code, message: 'x', details } as ConstructorParameters<typeof PlatformApiError>[0])

describe('the table', () => {
  test('a cell is as in the step before until a step says something else', () => {
    const table = tableOf(transition())
    expect(table.features.map((r) => [r.feature.name, ...r.cells.map((c) => `${c.rule.use}${c.rule.own ? '!' : ''}`)])).toEqual([
      ['Checkout', 'old', 'old', 'new!'],
      ['Payment', 'old', 'both!', 'both'],
      ['Stock', 'old', 'old', 'old'],
    ])
    expect(table.records.map((r) => [r.record.name, ...r.cells.map((c) => `${c.rule.owner} ${c.rule.share}${c.rule.own ? '!' : ''}`)])).toEqual([
      ['Address', 'old none', 'old reads!', 'new copies_back!'],
      ['Order', 'old none', 'old none', 'old none'],
    ])
    expect(table.today).toBe(S[0])
    expect(tableOf(transition({ steps: [step(0)] })).today).toBeNull()
  })

  test('problems stand in their cells, and the filters keep the rows that have one or change', () => {
    const table = tableOf(transition())
    expect(table.findings.map((f) => f.kind)).toEqual(['no_copy_back', 'no_way_back', 'copy_unclear'])
    const [, payment] = table.features
    expect(payment!.cells.map((c) => c.problems.map((p) => p.kind))).toEqual([[], ['no_copy_back'], []])
    expect(table.records[0]!.cells.map((c) => c.problems.map((p) => p.kind))).toEqual([[], ['no_copy_back'], ['copy_unclear']])
    const names = (filter: 'all' | 'changing' | 'problems') => {
      const rows = rowsOf(table, filter)
      return [...rows.features.map((f) => f.feature.name), ...rows.records.map((r) => r.record.name)]
    }
    expect(names('all')).toEqual(['Checkout', 'Payment', 'Stock', 'Address', 'Order'])
    expect(names('changing')).toEqual(['Checkout', 'Payment', 'Address'])
    expect(names('problems')).toEqual(['Payment', 'Address'])
  })

  test('a feature with everything below it, and the place of a step', () => {
    const { features, steps } = transition()
    expect(withBelow(features, F.checkout).map((f) => f.name)).toEqual(['Checkout', 'Payment'])
    expect(withBelow(features, F.stock).map((f) => f.name)).toEqual(['Stock'])
    expect(withBelow(features, R.order)).toEqual([])
    expect([placeOf(steps, S[0]), placeOf(steps, S[2])]).toEqual(['', S[1]])
  })
})

describe('words', () => {
  test('the API, the shared rules and the page know the same words', () => {
    expect([rules.TRANSITION_USES, rules.TRANSITION_OWNERS, rules.TRANSITION_SHARES]).toEqual([TRANSITION_USES, TRANSITION_OWNERS, TRANSITION_SHARES])
    const at = { step: S[0], record: R.order, feature: F.stock } as const
    const each = [
      { kind: 'two_owners', ...at },
      { kind: 'no_copy_back', ...at, system: 'new' },
      { kind: 'no_copy_back', ...at, system: 'old' },
      { kind: 'copy_unclear', ...at, missing: ['delay', 'conflict'] },
      { kind: 'copy_unclear', ...at, missing: ['delay'] },
      { kind: 'copy_unclear', ...at, missing: ['conflict'] },
      { kind: 'no_way_back', step: S[0] },
      { kind: 'out_of_order', step: S[1], before: S[0] },
    ] as const satisfies readonly rules.TransitionFinding[]
    expect([...new Set(each.map((f) => f.kind))].sort()).toEqual([...TRANSITION_PROBLEMS].sort())
    const keys = each.map(findingKey)
    expect(new Set(keys).size).toBe(each.length)
    for (const key of keys) expect([key, key in en]).toEqual([key, true])
  })

  test('what the API refuses has its own sentence, and a changed or deleted row is read again', () => {
    const conflict = (reason: string, details = {}) => failed(409, 'conflict', { reason, ...details })
    expect(laterSteps(conflict('transition_later_steps', { steps: 2, days: -3 }))).toEqual({ steps: 2, days: -3 })
    expect(laterSteps(conflict('transition_no_copies'))).toBeNull()
    expect(laterSteps(new Error('offline'))).toBeNull()
    expect(transitionProblem(conflict('transition_no_copies'))).toEqual({ key: 'specs.transition.errors.noCopies' })
    expect(transitionProblem(conflict('transition_record_exists'))).toEqual({ key: 'specs.transition.errors.recordExists' })
    expect(transitionProblem(failed(409, 'version_conflict', { version: 4 }))).toEqual({ key: 'specs.transition.errors.changed', stale: true })
    expect(transitionProblem(failed(404, 'not_found'))).toEqual({ key: 'specs.transition.errors.gone', stale: true })
    expect(transitionProblem(failed(422, 'limit_reached', { limit: 'transition_steps', max: 30 }))).toEqual({ key: 'specs.transition.errors.tooManySteps', values: { max: TRANSITION_LIMITS.steps } })
    expect(transitionProblem(failed(422, 'limit_reached', { limit: 'transition_records', max: 100 }))).toEqual({ key: 'specs.transition.errors.tooManyRecords', values: { max: TRANSITION_LIMITS.records } })
    expect(transitionProblem(failed(400, 'validation_failed', [{ path: 'body.doneOn', message: 'has not come yet' }]))).toEqual({ key: 'specs.transition.errors.notYet' })
    expect(transitionProblem(failed(403, 'forbidden')).key).not.toContain('transition')
  })
})
