/** Two people change the same thing at the same moment: what the second one sees, and what "Keep both" makes of it. */
import { describe, expect, test } from 'bun:test'
import { beginFrom, bothFields, bothLists, bothTexts, isChangedMeanwhile, ownSaved, savedElsewhere } from '../meanwhile'

const same = (a: string, b: string) => a.trim() === b.trim()

describe('what is saved comes to an open form', () => {
  test('nothing was typed yet: the form shows the newer one, without a word', () => {
    expect(savedElsewhere(beginFrom('old'), 'new', 'old', same)).toEqual({ state: { begun: 'new', theirs: null, sent: null }, draft: 'new' })
  })
  test('something was typed: it stays, and the person is told', () => {
    const next = savedElsewhere(beginFrom('old'), 'new', 'mine', same)
    expect(next.draft).toBeUndefined()
    expect(next.state).toEqual({ begun: 'old', theirs: { value: 'new' }, sent: null })
  })
  test('both wrote the same: nobody has to choose', () => {
    expect(savedElsewhere(beginFrom('old'), 'mine', 'mine ', same)).toEqual({ state: { begun: 'mine', theirs: null, sent: null } })
  })
  test('their own save comes back while they type on: no news', () => {
    const state = { ...beginFrom('old'), sent: { value: 'mine' } }
    expect(savedElsewhere(state, 'mine', 'mine and more', same)).toEqual({ state: { begun: 'mine', theirs: null, sent: { value: 'mine' } } })
  })
  test('the other one takes their change back: nothing is left to choose', () => {
    const told = savedElsewhere(beginFrom('old'), 'new', 'mine', same).state
    expect(savedElsewhere(told, 'old', 'mine', same).state.theirs).toBeNull()
  })
  test('it was deleted: the words stay, also when nothing was typed', () => {
    expect(savedElsewhere(beginFrom('old'), null, 'mine', same).state.theirs).toEqual({ value: null })
    expect(savedElsewhere(beginFrom('old'), null, 'old', same).state.theirs).toEqual({ value: null })
  })
  test('… and somebody made it again', () => {
    const gone = savedElsewhere(beginFrom('old'), null, 'mine', same).state
    expect(savedElsewhere(gone, 'again', 'mine', same).state.theirs).toEqual({ value: 'again' })
  })
})

describe('the own save went through', () => {
  test('the person goes on from what they sent, also before it comes back', () => {
    expect(ownSaved(beginFrom('old'), 'mine', 'mine', same).state).toEqual({ begun: 'mine', theirs: null, sent: { value: 'mine' } })
  })
  test('somebody changed what was just saved before the answer was here: the form shows that', () => {
    const state = savedElsewhere({ ...beginFrom('old'), sent: { value: 'mine' } }, 'mine, then theirs', 'mine', same).state
    expect(ownSaved(state, 'mine', 'mine', same)).toEqual({ state: { begun: 'mine, then theirs', theirs: null, sent: { value: 'mine' } }, draft: 'mine, then theirs' })
  })
  test('… and the person had typed on: they are told', () => {
    const state = savedElsewhere({ ...beginFrom('old'), sent: { value: 'mine' } }, 'mine, then theirs', 'mine and more', same).state
    expect(ownSaved(state, 'mine', 'mine and more', same).state).toMatchObject({ begun: 'mine', theirs: { value: 'mine, then theirs' } })
  })
})

describe('both in one', () => {
  test('two paragraphs of one text', () => {
    expect(bothTexts('a\n\nb\n\nc', 'a changed\n\nb\n\nc', 'a\n\nb\n\nc\n\nd')).toBe('a changed\n\nb\n\nc\n\nd')
    expect(bothTexts('a\nb\nc\n', 'a\nb\nc\nd\n', 'z\na\nb\nc\n')).toBe('z\na\nb\nc\nd\n')
  })
  test('the same line, or a line of their own at the same place: the person chooses', () => {
    expect(bothTexts('a\nb', 'a\nmine', 'a\ntheirs')).toBeNull()
    expect(bothTexts('a', 'a\nmine', 'a\ntheirs')).toBeNull()
    expect(bothTexts('', 'mine', 'theirs')).toBeNull()
  })
  test('the same change twice is one change', () => {
    expect(bothTexts('a\nb', 'a\nc', 'a\nc')).toBe('a\nc')
  })
  test('field by field, the texts line by line', () => {
    const begun = { name: 'Report', prompt: 'one\n\ntwo', cron: '0 9 * * *' }
    expect(bothFields(begun, { ...begun, name: 'Daily report', prompt: 'one!\n\ntwo' }, { ...begun, cron: '0 8 * * *', prompt: 'one\n\ntwo\n\nthree' }, ['prompt']))
      .toEqual({ name: 'Daily report', prompt: 'one!\n\ntwo\n\nthree', cron: '0 8 * * *' })
    expect(bothFields(begun, { ...begun, cron: '0 7 * * *' }, { ...begun, cron: '0 8 * * *' })).toBeNull()
    expect(bothFields(begun, { ...begun, prompt: 'x\n\ntwo' }, { ...begun, prompt: 'y\n\ntwo' }, ['prompt'])).toBeNull()
  })
  test('a list of named things: added, changed and taken out by either', () => {
    const row = (name: string, value: string) => ({ name, value })
    const nameOf = (one: { name: string }) => one.name
    const begun = [row('A', '1'), row('B', '2'), row('C', '3')]
    expect(bothLists(begun, [row('A', '9'), row('B', '2'), row('C', '3'), row('M', 'm')], [row('A', '1'), row('C', '3'), row('T', 't')], nameOf))
      .toEqual([row('A', '9'), row('C', '3'), row('T', 't'), row('M', 'm')])
    // One takes out what the other changes
    expect(bothLists(begun, [row('A', '9'), row('B', '2'), row('C', '3')], [row('B', '2'), row('C', '3')], nameOf)).toBeNull()
    expect(bothLists([], [row('N', '1')], [row('N', '2')], nameOf)).toBeNull()
  })
})

test('the workspace\'s refusal is known by its code', () => {
  expect(isChangedMeanwhile(Object.assign(new Error('x'), { code: 'CHANGED_MEANWHILE' }))).toBe(true)
  expect(isChangedMeanwhile(new Error('CHANGED_MEANWHILE'))).toBe(false)
  expect(isChangedMeanwhile(null)).toBe(false)
})
