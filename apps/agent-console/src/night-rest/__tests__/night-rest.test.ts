import { describe, expect, test } from 'bun:test'
import { textsOf } from '../../i18n/all.ts'
import { type Action, draftOf, isNamed, isSameDraft, problemsOfDraft, valueOfDraft, withAction } from '../draft.ts'
import { daysInWords, titleOf } from '../words.ts'

const action = (of: string, id: string, title: string): Action => ({ package: of, packageTitle: of === 'dunning' ? 'Reminders' : 'Sign-in', action: id, title, reaches: 'phone', isAtAnyHour: false })
const ACTIONS = [action('dunning', 'send-text', 'Send a text message'), action('dunning', 'call', 'Call somebody'), action('codes', 'send-code', 'Send a code')]
const [TEXT, CALL] = ACTIONS as [Action, Action, Action]

describe('the fields', () => {
  test('nobody has said anything: the usual day stands there, and nothing is saved until somebody turns it on', () => {
    for (const nothing of [{}, null, undefined]) {
      const draft = draftOf(nothing)
      expect([draft.isSaid, valueOfDraft(draft), problemsOfDraft(draft).size]).toEqual([false, {}, 0])
      expect(isSameDraft(draft, { ...draft, isSaid: true })).toBe(false)
      expect(valueOfDraft({ ...draft, isSaid: true })).toEqual({ hours: '08:00-20:00', freeDays: ['sun', 'holidays'] })
    }
  })

  test('what is saved is read again as the same, and a day until midnight ends at 24:00', () => {
    const said = { hours: '09:00-24:00', freeDays: [], emails: true, always: ['codes', 'dunning/call'], counts: ['dunning/remind'], numbers: ['+49 170 1234567', '0041 44 668 18 00'] }
    const draft = draftOf(said)
    expect([draft.until, draft.numbers]).toEqual(['00:00', '+49 170 1234567\n0041 44 668 18 00'])
    expect(valueOfDraft(draft)).toEqual(said)
    expect(isSameDraft(draft, { ...draft, numbers: `\n  ${draft.numbers} \n\n`, always: ['dunning/call', 'codes'] })).toBe(true)
    expect(problemsOfDraft(draft).size).toBe(0)
  })

  test('what cannot be saved says where and why', () => {
    const draft = { ...draftOf({ hours: '08:00-20:00' }) }
    const wrong = (part: Partial<typeof draft>) => [...problemsOfDraft({ ...draft, ...part })].map(([field, { text, line }]) => [field, text, ...(line === undefined ? [] : [line])])
    expect(wrong({ from: '' })).toEqual([['hours', 'nightRest.hours.missing']])
    for (const until of ['08:00', '07:59']) expect(wrong({ until })).toEqual([['hours', 'nightRest.hours.order']])
    expect(wrong({ freeDays: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] })).toEqual([['freeDays', 'nightRest.days.all']])
    for (const line of ['0170 1234567', '+49', 'the one of Mia', '+0049 170 1234567', '+49 170 1234567 89012345']) expect(wrong({ numbers: `+49 170 1234567\n${line}` })).toEqual([['numbers', 'nightRest.numbers.wrong', line]])
    for (const line of ['+49 (0)170 / 123-45.67', '0081 3 1234 5678']) expect(wrong({ numbers: line })).toEqual([])
    expect(wrong({ isSaid: false, from: '', numbers: 'x' })).toEqual([])
  })
})

describe('what may go out at any hour', () => {
  test('an action comes in and goes out by itself', () => {
    expect(withAction([], TEXT, true, ACTIONS)).toEqual(['dunning/send-text'])
    expect(withAction(['codes', 'dunning/send-text'], TEXT, false, ACTIONS)).toEqual(['codes'])
  })

  test('where the whole package stands there, taking out one of its actions keeps the others', () => {
    const names = ['codes', 'dunning']
    expect([isNamed(names, TEXT), isNamed(names, CALL)]).toEqual([true, true])
    const now = withAction(names, TEXT, false, ACTIONS)
    expect(now).toEqual(['codes', 'dunning/call'])
    expect(withAction(names, TEXT, true, ACTIONS)).toEqual(names)
  })
})

describe('in words', () => {
  test('days, and a package that is not here any more', () => {
    const [en, de] = [{ ...textsOf('en'), language: 'en' as const }, { ...textsOf('de'), language: 'de' as const }]
    expect([daysInWords(en, ['holidays', 'sun']), daysInWords(de, ['sat', 'sun', 'holidays']), daysInWords(en, [])]).toEqual(['Sunday and public holidays', 'Samstag, Sonntag und Feiertage', 'none'])
    expect(['dunning/call', 'dunning', 'gone/call'].map((name) => titleOf(en, name, ACTIONS))).toEqual(['Call somebody (Reminders)', 'Everything of Reminders', 'gone/call, which is not here any more'])
  })
})
