/** MAP-4: what is said of the design of a feature, which are chosen at first, and what became of a request. */
import { describe, expect, test } from 'bun:test'
import { FEATURE_DESIGN_LIMITS, FEATURE_DESIGN_STATES, type FeatureDesign, type SpecNotInDesign } from '@nexgile/platform-client'
import en from '../../../../../../packages/shared/src/i18n/locales/en.json'
import { behindLine, canWrite, chosenAtFirst, notUpdatedKey, stateLine, writeProblem, writtenSum } from '../model'
import { designOf, isFrom, notIn } from './fixtures'

const words = en as Record<string, string>
const isSaid = (key: string) => words[key] !== undefined || (words[`${key}_one`] !== undefined && words[`${key}_other`] !== undefined)
const day = (iso: string) => iso.slice(0, 10)

describe('what is said of a design', () => {
  test('each state has its words, and only what lacks something has something to write', () => {
    const said = FEATURE_DESIGN_STATES.map((state) => stateLine(designOf({ state })).key)
    expect(new Set(said).size).toBe(FEATURE_DESIGN_STATES.length)
    expect(said.filter((key) => !isSaid(key))).toEqual([])
    expect(FEATURE_DESIGN_STATES.filter((state) => canWrite({ state }))).toEqual(['none', 'empty', 'behind'])
  })
  test('numbers: finished specs to start from, specs that are not in it, suggestions that wait', () => {
    expect(stateLine(designOf({ state: 'none', finishedSpecs: 3 }))).toEqual({ key: 'specs.featureDesigns.state.noneWithSpecs', values: { count: 3 } })
    expect(isSaid('specs.featureDesigns.state.noneWithSpecs')).toBe(true)
    expect(stateLine(designOf({ state: 'behind', behindCount: 21, suggestions: 4 })).values).toEqual({ count: 21 })
    expect(stateLine(designOf({ state: 'suggested', suggestions: 4 })).values).toEqual({ count: 4 })
  })
  test('older than: the newest finished spec by its name and day, the others by their number', () => {
    expect(behindLine(designOf(), day)).toBeNull()
    expect(behindLine(designOf({ behind: [notIn('Gift cards')], behindCount: 1 }), day)).toEqual({ key: 'specs.featureDesigns.olderThan', values: { title: 'Gift cards', date: '2026-12-28' } })
    expect(behindLine(designOf({ behind: [notIn('Gift cards'), notIn('Basket')], behindCount: 22 }), day)).toEqual({ key: 'specs.featureDesigns.olderThanMore', values: { title: 'Gift cards', date: '2026-12-28', count: 21 } })
  })
  test('older than the page of its feature, while nothing of it is built; a finished spec is named before it', () => {
    const late = designOf({ state: 'behind', pageChangedAt: '2026-12-30T10:00:00.000Z' })
    expect([stateLine(late), behindLine(late, day)]).toEqual([{ key: 'specs.featureDesigns.state.behindPage' }, { key: 'specs.featureDesigns.olderThanPage', values: { date: '2026-12-30' } }])
    expect([stateLine(late).key, behindLine(late, day)!.key].filter((key) => !isSaid(key))).toEqual([])
    expect(behindLine({ ...late, behind: [notIn('Gift cards')], behindCount: 1 }, day)!.key).toBe('specs.featureDesigns.olderThan')
    expect(behindLine(designOf({ pageChangedAt: null }), day)).toBeNull()
  })
  test('why nothing was suggested is said when somebody tried, and not of a spec that was finished before', () => {
    const none: SpecNotInDesign = notIn('Before', { state: 'none', reason: null })
    expect(notUpdatedKey([])).toBeNull()
    expect(notUpdatedKey([none])).toBeNull()
    expect(notUpdatedKey([none, notIn('Later', { state: 'not_updated', reason: 'cost_limit' })])).toBe('specs.features.changes.reason.costLimit')
    // a reason that a later version of the service gives is still a sentence
    expect(isSaid(notUpdatedKey([notIn('Later', { state: 'not_updated', reason: 'made_up' })])!)).toBe(true)
  })
})

describe('several at once', () => {
  test('chosen at first: what is behind, and what has finished specs and no text; never more than one request takes', () => {
    const rows: FeatureDesign[] = [designOf({ state: 'none' }), designOf({ state: 'none', finishedSpecs: 1 }), designOf({ state: 'empty', finishedSpecs: 2 }), designOf({ state: 'behind' }), designOf({ state: 'running', finishedSpecs: 1 }), designOf({ state: 'suggested', finishedSpecs: 1 }), designOf({ state: 'up_to_date', finishedSpecs: 1 })]
    expect(chosenAtFirst(rows)).toEqual([rows[1]!, rows[2]!, rows[3]!].map((d) => d.featureId))
    expect(chosenAtFirst(Array.from({ length: 30 }, () => designOf({ state: 'behind' })))).toHaveLength(FEATURE_DESIGN_LIMITS.chosen)
  })
  test('what became of them: how many started, and for the others the features under each reason', () => {
    const row = (featureId: string, jobId: string | null, reason: string | null) => ({ featureId, documentId: null, jobId, reason })
    const sum = writtenSum([row('a', 'job', null), row('b', null, 'nothing_to_write_from'), row('c', null, 'phase_approved'), row('d', null, 'nothing_to_write_from'), row('e', null, 'up_to_date'), row('f', null, 'made_up')], (id) => id.toUpperCase())
    expect(sum.started).toBe(1)
    expect(sum.not.map((n) => [n.reason, n.titles])).toEqual([['nothing_to_write_from', ['B', 'D']], ['phase_approved', ['C']], ['up_to_date', ['E']], ['made_up', ['F']]])
    expect(sum.not.filter((n) => !isSaid(n.key))).toEqual([])
    expect(new Set(sum.not.map((n) => n.key)).size).toBe(4)
  })
  test('why nothing started: nothing to write from, no AI connection, a limit, somebody signed out', () => {
    expect(writeProblem(isFrom(409, 'conflict', { reason: 'nothing_to_write_from' })).key).toBe('specs.featureDesigns.refused.nothingToWriteFrom')
    expect(writeProblem(isFrom(409, 'conflict', { reason: 'no_requirements' })).key).toBe('specs.featureDesigns.refused.nothingToWriteFromPage')
    for (const error of [isFrom(409, 'agent_not_ready', { reason: 'no_ai_connection' }), isFrom(429, 'limit_reached', {}), isFrom(403, 'forbidden', {}), isFrom(503, 'unavailable', {}), new Error('the network')]) expect([error, isSaid(writeProblem(error).key)]).toEqual([error, true])
    expect(writeProblem(isFrom(503, 'unavailable', {})).retryable).toBe(true)
  })
})
