/** Every state and every reason that the Runtime can give has a sentence of its own in both languages. */
import { describe, expect, test } from 'bun:test'
import { textsOf } from '../../../i18n/all.ts'
import { type ActionBefore, actionWords, asksPeople, type LookedAt, lookWords, type RepeatLook, whyWords } from '../words.ts'

/** Without those that no page says with these words: a run that is not there, the name of another request, and a budget, which has a sentence of its own. */
type Reason = Exclude<NonNullable<RepeatLook['whyNot']>['reason'], 'no_such_run' | 'other_input' | 'budget_over'>
const REASONS: Record<Reason, true> = {
  not_repeatable: true, run_open: true, repeat_open: true, data_deleted: true, results_left: true, no_such_step: true, begins_unknown: true, done_anew: true, release_unusable: true, release_retired: true, release_revoked: true,
  release_changed: true, steps_differ: true, input_differs: true, in_their_name: true, no_values: true, input_wrong: true, content_refused: true, runtime_full: true,
}
const STATES: Record<ActionBefore['state'], string> = { done: 'good', taken_back: 'waiting', failed: 'bad', unknown: 'waiting', sent: 'waiting', claimed: 'plain' }
const at = () => '4 Dec 2026, 09:00'

test('nobody is asked about an action that is not done a second time', () => {
  const with_ = (kind: string, states: ActionBefore['state'][], more: object = {}) => asksPeople({ asks: true, kind, places: 1, hasMore: false, actions: states.map((state) => ({ state }) as ActionBefore), ...more })
  expect([with_('action', ['done']), with_('action', ['taken_back']), with_('action', ['done', 'done'], { places: 2 })]).toEqual([false, false, false])
  // it failed, it was never reached, one of its places was not, there are more than the page has, an agent can want another one, a question
  expect([with_('action', ['failed']), with_('action', []), with_('action', ['done'], { places: 2 }), with_('action', ['done'], { hasMore: true }), with_('agent', ['done']), with_('ask', [])]).toEqual([true, true, true, true, true, true])
  expect(with_('action', ['failed'], { asks: false })).toBe(false)
})

for (const language of ['en', 'de'] as const) {
  const { t } = textsOf(language)
  describe(language, () => {
    test('why nobody can repeat it', () => {
      const all = Object.keys(REASONS).map((reason) => whyWords(t, { reason, step: 'Book the refund' }))
      expect(new Set(all).size).toBe(all.length)
      for (const text of all) expect(text).toMatch(/^[^{}]{20,}\.$/)
      expect(whyWords(t, { reason: 'steps_differ', step: 'Book the refund' })).toContain('Book the refund')
      for (const reason of [null, 'something_new', '__proto__']) expect(whyWords(t, { reason })).toBeNull()
    })

    test('how an action of the run before stands', () => {
      const all = Object.keys(STATES).map((state) => actionWords(t, { state: state as ActionBefore['state'], at: '2026-12-04T09:00:00Z' }, at))
      expect(new Set(all.map(({ text }) => text)).size).toBe(all.length)
      expect(all.map(({ tone }) => tone)).toEqual(Object.values(STATES) as never)
      for (const { text } of all) expect(text).not.toMatch(/[{}]|undefined/)
    })

    test('what the system shows', () => {
      const found = (saw: LookedAt['saw'], times: number | null = null) => ({ saw, times, system: 'Ledgerly', at: '2026-12-04T09:00:00Z' }) as LookedAt
      const said = (one: LookedAt, wasDone = false) => lookWords(t, one, wasDone, at)
      for (const one of [found('happened', 1), found('happened', 2), found('not_happened', 0), found('unclear')]) expect(said(one).text).toMatch(/Ledgerly[^{}]*\.$/)
      expect(said(found('happened', 2)).text).toContain('2')
      expect([said(found('happened', 1)).tone, said(found('unclear')).tone]).toEqual(['good', 'waiting'])
      // nothing there is what somebody hopes for before they repeat it, and a riddle when the record says that it was done
      expect([said(found('not_happened', 0)).tone, said(found('not_happened', 0), true).tone]).toEqual(['good', 'waiting'])
    })
  })
}
