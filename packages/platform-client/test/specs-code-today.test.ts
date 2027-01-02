/** QAL-2: the sentences about a place that says something else than the code does today, as a page and as a file has them. */
import { describe, expect, test } from 'bun:test'
import en from '../../shared/src/i18n/locales/en.json'
import { CODE_TODAY_WHYS, codeTodayWords, forFile, isOtherToday, isSameWork, type CodeToday } from '../src'

const words = en as Record<string, string>
const t = (key: string, values: Record<string, unknown> = {}): string => {
  const said = words[key] ?? words[`${key}_${values.count === 1 ? 'one' : 'other'}`]
  if (said === undefined) throw new Error(`no words for ${key}`)
  return said.replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(values[name]))
}
const say = (c: CodeToday) => codeTodayWords(c, t, (at) => at.slice(0, 10))
const known = (more: Partial<CodeToday> = {}): CodeToday => ({ why: 'code_is_wrong', does: 'more than 45 days late', right: null, differences: [], openPoint: null, at: null, work: [], ...more })

describe('what is known of the code', () => {
  test('a person decided that the code is wrong: what it does, where that was decided, and what will change it', () => {
    expect(say(known({ differences: [1, 2], openPoint: 13, work: [{ key: 'PA-1', title: 'a' }, { key: 'PA-3', title: 'b' }, { key: 'BUG-1', title: 'c' }] }))).toBe(
      'The code does something else today: “more than 45 days late”. A person decided that the code is wrong (differences 1 and 2 on the page “Code and documents”, OP-13). It is to be changed with PA-1, PA-3, and BUG-1.',
    )
    expect(say(known({ does: null, differences: [4] }))).toBe('The code does something else today. A person decided that the code is wrong (difference 4 on the page “Code and documents”).')
  })
  test('the words are what the code does, and a person called them wrong: what is right; the page says nothing else than the code', () => {
    const wrong = known({ does: null, right: 'After 60 days.', openPoint: 14 })
    expect(say(wrong)).toBe('This is what the code does today, and a person decided that it is wrong (OP-14). Right is: “After 60 days.”')
    expect(CODE_TODAY_WHYS.map((why) => isOtherToday({ why, right: null }))).toEqual([true, true, true, true])
    expect(isOtherToday(wrong)).toBe(false)
  })
  test('a card and a bug with the same letters and number, in a project whose key is BUG, are two', () => {
    const [card, bug] = [{ key: 'BUG-3', title: 'a' }, { key: 'BUG-3', title: 'b', isBug: true as const }]
    expect([isSameWork(card, bug), isSameWork(bug, card), isSameWork(card, { ...card, title: 'c' }), isSameWork(bug, { ...bug }), isSameWork(bug, { ...bug, key: 'BUG-4' })]).toEqual([false, false, true, true, false])
  })
  test('lines that were changed: the day, when it is known', () => {
    expect(say(known({ why: 'changed', does: null, at: '2026-12-29T08:00:00.000Z' }))).toBe('Its lines of code were changed on 2026-12-29, and nobody has compared them with this text since.')
    expect(say(known({ why: 'changed', does: null }))).toBe('Its lines of code were changed, and nobody has compared them with this text since.')
  })
  test('words that nobody accepted stand on a page of the project, and a file says only that they wait', () => {
    const waiting = known({ why: 'new_words', does: 'After 45 days, not 60.' })
    expect(say(waiting)).toEndWith('Nobody has accepted the new words yet: “After 45 days, not 60.”')
    expect(say(forFile(waiting))).toBe('This was read beside the code again, and the code does not do exactly this today. New words wait in the project, and nobody has accepted them yet.')
    // what the code does was found in the code, and is in a file as well
    for (const why of ['code_is_wrong', 'undecided'] as const) expect(forFile(known({ why, differences: [1] })).does).toBe('more than 45 days late')
  })
})
