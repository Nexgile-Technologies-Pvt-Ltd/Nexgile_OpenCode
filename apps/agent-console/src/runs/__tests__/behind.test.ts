/** What the page of a run and the window that ends runs say of what stands in other systems: each way in which an action can stand, in both languages. */
import { describe, expect, test } from 'bun:test'
import { textsOf } from '../../i18n/all.ts'
import { type ActionLeft, canBeTakenBack, inNumbers, missingOf, nameOfAction, standOf, type StepLeft } from '../behind.ts'

const [en, de] = [textsOf('en'), textsOf('de')]
const moment = (at: string): string => `[${at}]`
const action = (more: Partial<ActionLeft> = {}): ActionLeft => ({ id: 'a-1', action: 'book-refund', title: 'Book a refund', state: 'done', contradiction: null, about: ['INV-1'], at: '10:00', run: null, undo: { action: 'cancel-refund', title: 'Cancel a refund' }, takenBack: null, ...more })
const back = (more: Partial<NonNullable<ActionLeft['takenBack']>> = {}): NonNullable<ActionLeft['takenBack']> => ({ id: 'a-2', action: 'cancel-refund', title: 'Cancel a refund', state: 'done', at: '10:05', by: 'person', person: { id: 'person-1', name: 'Otto' }, ...more })
const numbers = (stand = 0, atWork = 0, unknown = 0, takenBack = 0) => ({ stand, atWork, unknown, takenBack })

test.each([
  [numbers(), 'This run has done nothing in other systems.', 'Dieser Lauf hat in anderen Systemen nichts getan.'],
  [numbers(0, 0, 0, 3), 'Everything that this run did in other systems was taken back.', 'Alles, was dieser Lauf in anderen Systemen getan hat, wurde zurückgenommen.'],
  [numbers(1), '1 thing that this run did stands in another system.', '1 Sache, die dieser Lauf getan hat, steht in einem anderen System.'],
  [numbers(1204, 1, 2, 1), '1,204 things that this run did stand in other systems. 1 is at its system at this moment. Of 2 nobody knows whether they happened. 1 was taken back.', '1.204 Dinge, die dieser Lauf getan hat, stehen in anderen Systemen. 1 ist in diesem Moment bei seinem System. Von 2 weiß niemand, ob sie geschehen sind. 1 wurde zurückgenommen.'],
])('%j in numbers', (given, english, german) => {
  expect([inNumbers(en, given).join(' '), inNumbers(de, given).join(' ')]).toEqual([english, german])
})

describe('one action', () => {
  test.each<[string, Partial<ActionLeft>, string | null, boolean]>([
    ['can be taken back', {}, 'It can be taken back', true],
    ['is final', { undo: null }, 'It is final: nothing in the package takes it back', false],
    ['of a release that nobody can read now', { undo: undefined, title: null }, null, false],
    ['at its system', { state: 'sent' }, 'Sent, and its end is awaited', false],
    ['that nobody knows', { state: 'unknown' }, 'Nobody knows whether it happened', false],
    ['that happened after all', { state: 'failed', contradiction: 'happened_after_all' }, 'Counted as not done, and it happened after all', true],
    ['done twice', { contradiction: 'more_than_once' }, 'Done more than once', true],
    ['taken back by a person', { takenBack: back() }, 'Otto took it back on [10:05]', false],
    ['taken back by a person who is not there any more', { takenBack: back({ person: null }) }, 'Somebody took it back on [10:05]', false],
    ['about to be taken back', { takenBack: back({ state: 'sent' }) }, 'Otto is taking it back at this moment', false],
    ['perhaps taken back', { takenBack: back({ state: 'unknown' }) }, 'Otto wanted to take it back, and nobody knows whether that happened', false],
    ['taken back by the run', { takenBack: back({ by: 'run', person: null }) }, 'The run took it back itself on [10:05]: Cancel a refund', false],
    ['about to be taken back by the run', { takenBack: back({ by: 'run', person: null, state: 'claimed', title: null }) }, 'The run is taking it back itself at this moment: cancel-refund', false],
    ['perhaps taken back by the run', { takenBack: back({ by: 'run', person: null, state: 'unknown' }) }, 'The run wanted to take it back itself, and nobody knows whether that happened: Cancel a refund', false],
  ])('%s', (_, more, words, canBe) => {
    expect([standOf(en, action(more), moment), canBeTakenBack(action(more))]).toEqual([words, canBe])
    const german = standOf(de, action(more), moment)
    expect(german === null).toBe(words === null)
    expect(german ?? '').not.toMatch(/runs\.|undo\.|\{\{/)
  })

  test('is called by its title and by what it is about, and what came from outside shows its hidden signs', () => {
    expect([nameOfAction(action()), nameOfAction(action({ about: ['INV-1', 'EUR'] })), nameOfAction(action({ about: [] })), nameOfAction(action({ title: null, about: undefined }))]).toEqual(['Book a refund · INV-1', 'Book a refund · INV-1, EUR', 'Book a refund', 'book-refund'])
    expect(nameOfAction(action({ about: ['INV\u202e1'] }))).not.toContain('\u202e')
  })
})

test.each<[Partial<StepLeft>, string, string]>([
  [{}, 'never begun', 'nie begonnen'],
  [{ state: 'not_finished' }, 'broken off', 'abgebrochen'],
  [{ state: 'failed' }, 'failed', 'fehlgeschlagen'],
  [{ state: 'partly' }, 'not done for all', 'nicht für alle getan'],
  [{ state: 'partly', items: { left: 2, of: 5 } }, 'not done for 2 of 5', 'für 2 von 5 nicht getan'],
  [{ state: 'not_begun', items: { left: 5, of: 5 } }, 'never begun', 'nie begonnen'],
  [{ isPossible: true }, 'never begun, if it was needed at all', 'nie begonnen, falls es überhaupt nötig war'],
])('a step with %j', (more, english, german) => {
  const step: StepLeft = { step: 'book', title: 'Book', kind: 'action', uses: 'book-refund', state: 'not_begun', isPossible: false, items: null, ...more }
  expect([missingOf(en, step), missingOf(de, step)]).toEqual([english, german])
})
