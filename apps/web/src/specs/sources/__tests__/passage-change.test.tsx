/** TRC-2: a passage that a new version of its file changed, in the Sources tab: which words differ, and what may be said of it. */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import type { RequirementSource } from '@nexgile/platform-client'
import { en, render, textOf } from '../../__tests__/fixtures'
import { changedAtOf, changedWords, groupSources, placesOfList, sourceProblem, toCheck } from '../model'
import { SourcesPanelView, type SourcesPanelViewProps } from '../SourcesPanel'
import { A, CHANGED, code, FILE, hidden, ORG, places, source, text } from './fixtures'

const noop = () => undefined
const anchors = places(text([1, A]))
const now = { fileId: FILE, fileName: 'Refund policy.pdf', version: 4, headingPath: ['Refunds'], passage: 'A refund is paid within 7 days.', quote: 'A refund is paid within 7 days.' }
const change = { state: 'changed' as const, changedAt: '2026-12-20T10:00:00.000Z', readBetter: false, was: 'A refund is paid within 14 days.', now }
const view = (sources: RequirementSource[], extra: Partial<SourcesPanelViewProps> = {}) =>
  render(createElement(SourcesPanelView, { status: 'ready', problem: null, versionName: null, groups: groupSources(sources, placesOfList(sources, new Map(), anchors), anchors), waiting: [], mayEdit: true, locked: false, notice: null, orgId: ORG, pathname: '/x', onAdd: noop, onPlace: noop, onRemove: noop, onOpenComment: noop, onRetry: noop, ...extra }))

describe('the words that differ', () => {
  const marked = (parts: ReturnType<typeof changedWords>['before']) => parts.map((p) => (p.changed ? `[${p.text}]` : p.text)).join('')
  test('are marked in each passage, without the space before them; nothing is lost', () => {
    const { before, after } = changedWords(change.was, now.passage)
    expect([marked(before), marked(after)]).toEqual(['A refund is paid within [14] days.', 'A refund is paid within [7] days.'])
    const added = changedWords('One two.', 'One and two.')
    expect([marked(added.before), marked(added.after)]).toEqual(['One two.', 'One [and] two.'])
    expect(marked(changedWords('', 'New words').after)).toBe('[New words]')
  })
  test('of texts too long to compare are not marked, and the texts are whole', () => {
    const long = Array.from({ length: 1300 }, (_, i) => `w${i}`).join(' ')
    expect(changedWords(long, 'short')).toEqual({ before: [{ text: long, changed: false }], after: [{ text: 'short', changed: false }] })
  })
})

describe('in the Sources tab', () => {
  test('a passage that changed is one to look at, with both passages and "Still right" for who may say so', () => {
    const mine = source({ change })
    expect([toCheck(mine), toCheck(source()), changedAtOf(mine), changedAtOf(source())]).toEqual([true, false, change.changedAt, null])
    const markup = view([mine], { onStillRight: noop })
    expect(textOf(markup)).toContain('As it was · Version 3')
    expect(textOf(markup)).toContain('As it is now · Version 4 · Refunds')
    expect(markup).toContain('data-source-still-right')
    expect(view([mine])).not.toContain('data-source-still-right')
    // gone: nothing to say yes to
    const gone = source({ change: { ...change, state: 'gone', now: null } })
    expect([toCheck(gone), changedAtOf(gone)]).toEqual([true, null])
    expect(view([gone], { onStillRight: noop })).not.toContain('data-source-still-right')
  })
  test('one the reader cannot open says that it changed, and nothing more', () => {
    const markup = view([hidden({ change: { ...change, was: null, now: null } })], { onStillRight: noop })
    expect(textOf(markup)).toContain('A source changed that you cannot open.')
    for (const part of ['data-source-passage', 'data-source-still-right', 'Refund policy']) expect(markup).not.toContain(part)
  })
  test('one that somebody looked at says who, when and why', () => {
    const said = textOf(view([source({ confirmed: { at: '2026-12-21T10:00:00.000Z', by: ORG, byName: 'Ben Admin', note: 'Only the wording changed.' } })]))
    expect(said).toContain('Ben Admin said that it is still right, Dec 21, 2026.')
    expect(said).toContain('Note: Only the wording changed.')
  })
  test('refusals of "Still right" in words', () => {
    const said = (details: Record<string, unknown>) => {
      const problem = sourceProblem({ status: 409, code: 'conflict', details })
      return en(problem.key, problem.values)
    }
    expect(said({ reason: 'changed_again' })).toBe('This source changed again. Look at it once more.')
    expect(said({ reason: 'no_passage' })).toBe('There are no new words to take over: the passage is no longer in the file.')
    expect(said({ reason: 'removed', by: 'Ben Admin' })).toBe('Ben Admin took this source away meanwhile.')
    expect(said({ reason: 'removed' })).toBe('This source was taken away meanwhile.')
  })
  test('lines of code keep their own rule: only what a push changed can be said yes to', () => {
    expect(changedAtOf(code({ ...CHANGED }))).toBe(CHANGED.changedAt!)
    expect(changedAtOf(code({ ...CHANGED, state: 'gone', now: null }))).toBeNull()
  })
})
