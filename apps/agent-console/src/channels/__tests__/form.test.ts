import { describe, expect, test } from 'bun:test'
import { type ApprovalsThere, type Draft, draftOf, formOf, isSame, problemsOf, settingsOf } from '../form.ts'

const slack = formOf('slack')!
const draft = (approvals: Partial<ApprovalsThere>, yes: Record<string, boolean> = {}): Draft => {
  const { approvals: usual, yes: off, ...more } = draftOf('en', slack, { name: 'Helper', agents: ['refund-agent'] })
  return { ...more, yes: { ...off, ...yes }, approvals: { ...usual, ...approvals } }
}

describe('what people may answer in a chat program', () => {
  test('settings from before say nothing of it, and saving them as they are changes nothing', () => {
    const before = { name: 'Helper', agents: ['refund-agent'], inChannels: true }
    const read = draftOf('en', slack, before)
    expect([read.approvals, read.yes.alsoForGood, read.yes.questions]).toEqual([{ may: 'none', most: '', currency: 'EUR' }, false, false])
    expect(settingsOf(slack, read)).toEqual(before)
    // and a new one has nothing of it either
    expect(settingsOf(slack, draftOf('en', slack, null))).toEqual({ inChannels: true, agents: [] })
  })

  test('each choice is written as the Runtime reads it, and read back as the same', () => {
    const cases: Array<[Draft, object]> = [
      [draft({ may: 'all' }), { approvals: 'all' }],
      [draft({ may: 'all' }, { alsoForGood: true, questions: true }), { approvals: 'all', alsoForGood: true, questions: true }],
      [draft({ may: 'upTo', most: ' 1 500,50 ', currency: 'chf ' }), { approvals: { upTo: { value: '1500.50', currency: 'CHF' } } }],
      // without approvals it says nothing whether those that cannot be undone are among them
      [draft({ may: 'none', most: '500' }, { alsoForGood: true, questions: true }), { questions: true }],
    ]
    for (const [one, written] of cases) {
      expect(problemsOf(slack, one)).toEqual(new Map())
      const settings = settingsOf(slack, one)
      expect(settings).toEqual({ name: 'Helper', agents: ['refund-agent'], ...written })
      for (const language of ['en', 'de'] as const) expect(isSame(slack, draftOf(language, slack, settings as never), one)).toBe(true)
    }
  })

  test('an amount stands there as people of the language write it, and is never read in two ways', () => {
    const most = (language: 'en' | 'de', value: string): string => draftOf(language, slack, { approvals: { upTo: { value, currency: 'EUR' } } } as never).approvals.most
    expect([most('en', '500.01'), most('de', '500.01'), most('de', '1500'), most('en', '1.250'), most('de', '1.250')]).toEqual(['500.01', '500,01', '1500', '1.2500', '1,2500'])
  })

  test('what is no amount or no currency is said at its field, and only while it counts', () => {
    const wrong = (approvals: Partial<ApprovalsThere>): object => Object.fromEntries(problemsOf(slack, draft(approvals)))
    expect(wrong({ may: 'upTo' })).toEqual({ most: 'connect.problem.missing' })
    for (const most of ['0', '0.00', '-5', 'many', '1,234,567', '007', '5.1234567', '1e3', '٥٠٠']) expect([most, wrong({ may: 'upTo', most })]).toEqual([most, { most: 'channels.answers.most.wrong' }])
    for (const most of ['1.250', '1,250']) expect([most, wrong({ may: 'upTo', most })]).toEqual([most, { most: 'inbox.field.unclear' }])
    for (const currency of ['', 'EU', '€', 'E1R']) expect([currency, wrong({ may: 'upTo', most: '500', currency })]).toEqual([currency, { currency: 'channels.answers.currency.wrong' }])
    expect(wrong({ may: 'all', most: 'many', currency: '' })).toEqual({})
  })
})

describe('Telegram, which belongs to another company', () => {
  const telegram = formOf('telegram')!
  const of = (more: Partial<Draft>): Draft => ({ ...draftOf('en', telegram, null), ...more })

  test('a new one has nothing but its agents, and nothing that is not possible there is ever written', () => {
    expect(settingsOf(telegram, of({ agents: ['driver-help'] }))).toEqual({ agents: ['driver-help'] })
    const written = settingsOf(telegram, of({ agents: ['driver-help'], yes: { tellsWhatWaits: true } }))
    expect(written).toEqual({ agents: ['driver-help'], tellsWhatWaits: true })
    expect(isSame(telegram, draftOf('en', telegram, written as never), of({ agents: ['driver-help'], yes: { tellsWhatWaits: true } }))).toBe(true)
  })

  test('it needs an agent, or says at least that something waits', () => {
    expect(Object.fromEntries(problemsOf(telegram, of({})))).toEqual({ agents: 'channels.telegram.agents.missing' })
    expect(problemsOf(telegram, of({ yes: { tellsWhatWaits: true } })).size).toBe(0)
    expect(Object.fromEntries(problemsOf(slack, draftOf('en', slack, null))).agents).toBe('channels.agents.missing')
  })
})
