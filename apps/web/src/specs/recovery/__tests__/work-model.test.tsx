/** TIM-3: what a page says of the models of a long run: the word, what the run waits for and since when, and which model did what. */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { LONG_WORK_STEPS } from '@nexgile/platform-client'
import { modelLines } from '@nexgile/spec-model/run-report-words'
import { en, render, textOf } from '../../__tests__/fixtures'
import { formatDateTime, formatNumber } from '../../../format'
import { AreaList } from '../AreaList'
import { WhatWasWritten } from '../RunReportCards'
import { ModelFact, ModelsAway, ModelsDid, WorkModelField } from '../WorkModel'
import { awayWords, estimateWords, pricesOfRun, type RunModel } from '../work-model'
import { area, run } from './fixtures'
import { report } from './report-fixtures'
import { TWO_MODELS } from './tree-fixtures'

const SINCE = '2026-12-30T09:05:00.000Z'
const NEXT = '2026-12-30T09:12:00.000Z'
const model = (over: Partial<RunModel> = {}): RunModel => ({ word: 'recommended', mayBeWeaker: false, models: { strong: 'large-model' }, away: [], did: [], ...over })
const away = (over: Partial<RunModel['away'][number]> = {}): RunModel['away'][number] => ({ model: 'large-model', kind: 'strong', why: 'no_answer', since: SINCE, nextAt: NEXT, other: 'middle-model', isReplaced: false, ...over })
const said = (a: RunModel['away'][number], over: { state?: 'running' | 'paused'; mayBeWeaker?: boolean } = {}) => textOf(render(createElement(ModelsAway, { model: model({ away: [a], mayBeWeaker: over.mayBeWeaker ?? false }), state: over.state ?? 'running' })))

describe('what a run waits for', () => {
  test('the model, since when, when it is asked again, and what a person can do', () => {
    expect(said(away())).toBe(`The run waits for large-model, which has not answered since ${formatDateTime(SINCE)}. It is asked again at ${formatDateTime(NEXT)}. middle-model could go on. Pause the run to allow a weaker model or to choose another word.`)
    expect(said(away({ nextAt: null }))).toContain('It is asked again now.')
    expect(said(away(), { state: 'paused' })).toContain('middle-model could go on, if you allow a weaker model or choose another word.')
    // whoever allowed it is told nothing about it, and without another one there is nothing to say
    expect(said(away(), { mayBeWeaker: true })).not.toContain('middle-model')
    expect(said(away({ other: null }))).not.toContain('could go on')
  })

  test('a model that took over, and one that the organisation does not allow any more', () => {
    expect(said(away({ isReplaced: true }))).toBe(`large-model has not answered since ${formatDateTime(SINCE)}. middle-model goes on until it does.`)
    expect(said(away({ why: 'not_offered', nextAt: null }), { state: 'paused' })).toContain('goes on by itself once an owner or admin allows it again')
    expect(said(away({ why: 'not_offered', nextAt: null, isReplaced: true }))).toContain('middle-model does its work.')
    expect(render(createElement(ModelsAway, { model: model(), state: 'running' }))).toBe('')
    expect(awayWords(away({ other: null }), { state: 'paused', mayBeWeaker: false })).toHaveLength(1)
  })
})

describe('the word', () => {
  const fact = (m: RunModel, onChange: (() => void) | null = null) => render(createElement(ModelFact, { model: m, onChange }))
  test('says what it means, without the names of the models, and has a button only for who can change it', () => {
    expect(textOf(fact(model()))).toBe('Recommended decides by the work: a strong model writes and checks, a quick one reads and sorts. When its model does not answer, it waits.')
    expect(fact(model())).not.toMatch(/(?:large|middle|small)-model/)
    expect(textOf(fact(model({ word: 'quick', mayBeWeaker: true })))).toContain('a weaker one goes on')
    expect([fact(model()).includes('<button'), fact(model(), () => {}).includes('data-recovery-press="model"')]).toEqual([false, true])
    expect(textOf(fact(model({ word: null })))).toBe(en('specs.recovery.models.before'))
  })

  test('is no choice where there is one model, and while the models are not known', () => {
    const field = (words: typeof TWO_MODELS | null) => render(createElement(WorkModelField, { words, value: { word: 'recommended', mayBeWeaker: false }, busy: false, onChange: () => {} }))
    expect([field(null), field({ ...TWO_MODELS, canChoose: false })]).toEqual(['', ''])
    expect(/data-model-word-choice="(\w+)"/.exec(field(TWO_MODELS))?.[1]).toBe('recommended')
    expect(textOf(field(TWO_MODELS))).toContain('Recommended decides by the work')
  })

  test('has its cost while the run can be changed', () => {
    const estimates = { quick: { lowUsd: 1.204, highUsd: 1.9 }, recommended: { lowUsd: 9.4, highUsd: 14.2 }, strong: { lowUsd: 12, highUsd: 19 } }
    expect(estimateWords(model({ estimates }), 'recommended', 3)).toEqual({ key: 'specs.recovery.models.costs', values: { low: '$9', high: '$15', spent: '$3' } })
    expect(estimateWords(model({ estimates }), 'quick', 0)!.values.low).toBe('$1.20')
    // nearly all of it is done, and nothing is left
    const said = (lowUsd: number, highUsd: number) => {
      const costs = estimateWords(model({ estimates: { ...estimates, quick: { lowUsd, highUsd } } }), 'quick', 6)
      return costs && en(costs.key, costs.values)
    }
    expect([said(7, 7), said(0, 0)]).toEqual(['The whole run then costs about $7. $6 of it is spent.', null])
    expect(estimateWords(model(), 'quick', 0)).toBeNull()
    // TIM-2: beside each word in the picker, the middle of it
    expect(pricesOfRun(model({ estimates }))).toEqual({ quick: 1.552, recommended: 11.8, strong: 15.5 })
    expect(pricesOfRun(model())).toBeNull()
  })
})

describe('which model did what', () => {
  const did: RunModel['did'] = [{ step: 'read_code', model: 'small-model', insteadOf: null, count: 31 }, { step: 'write', model: 'large-model', insteadOf: null, count: 1200 }, { step: 'write', model: 'middle-model', insteadOf: 'large-model', count: 3 }]
  test('one line for each step', () => {
    const html = render(createElement(ModelsDid, { did }))
    expect([...html.matchAll(/<li[^>]*>(.*?)<\/li>/g)].map((m) => m[1])).toEqual(['Reading the code: small-model (31)', 'Writing the pages: large-model (1,200), middle-model instead of large-model (3)'])
    expect(render(createElement(ModelsDid, { did: [] }))).toBe('')
  })

  test('stands in the report below the numbers, and not in one from before', () => {
    const card = (models?: RunModel['did']) => render(createElement(WhatWasWritten, { report: report(models ? { models } : {}), place: { orgSlug: 'acme', projectKey: 'SHOP' } }))
    expect(card(did)).toContain('data-recovery-models-did="2"')
    expect(card()).not.toContain('data-recovery-models-did')
  })

  test('every step of the table has its words', () => {
    const lines = modelLines(LONG_WORK_STEPS.map((step) => ({ step, model: 'm', insteadOf: null, count: 1 })), { t: en, number: formatNumber })
    expect(lines).toHaveLength(LONG_WORK_STEPS.length)
    expect(lines.filter((l) => l.includes('specs.'))).toEqual([])
  })

  test('an area that another model wrote says so at once', () => {
    const list = (models: { model: string; insteadOf: string | null; word: 'recommended' }[]) =>
      textOf(render(createElement(AreaList, { run: run(), areas: [area(1, { models })], owners: new Map(), peopleOf: new Map(), query: { show: 'all', repository: null, owner: null }, userId: '', mayCreate: false, chatHref: () => '', designHref: () => '', onQuery: () => {}, onAsk: () => {} })))
    expect(list([{ model: 'middle-model', insteadOf: 'large-model', word: 'recommended' }])).toContain('Written by middle-model instead of large-model, which was away.')
    expect(list([{ model: 'large-model', insteadOf: null, word: 'recommended' }])).not.toContain('large-model')
  })
})
