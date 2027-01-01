/** EVR-4: "Talk with the agent" on Settings > AI (`TalkPanel.tsx`), rendered on the server with the real English strings. In the running app: e2e/talk.e2e.ts. */
import { describe, expect, test } from 'bun:test'
import type { OrgTalk } from '@nexgile/platform-client'
import { en, render, textOf } from '../../specs/__tests__/fixtures'
import { choiceOf, minutesOf, TalkChoiceView, type TalkChoiceViewProps } from '../TalkPanel'

const words = (key: string, values?: Record<string, unknown>) => en(`web.settings.ai.talk.${key}`, values)
const voice = { connection: 'speech', name: 'Our speech service', model: 'tts-1' }
const stored = (o: Partial<OrgTalk> = {}): OrgTalk => ({ place: { kind: 'any' }, minutesPerDay: 60, isGone: false, voices: [voice], mayTalk: true, mayChange: true, usedSeconds: 0, version: 3, updatedAt: null, ...o }) as OrgTalk
const view = (now: OrgTalk, o: Partial<TalkChoiceViewProps> = {}) => render(<TalkChoiceView stored={now} choice={choiceOf(now)} busy={false} isSaved={false} problem={null} onChange={() => {}} onSave={() => {}} onReload={() => {}} {...o} />)
const saveButton = (html: string) => /<button[^>]*type="submit"[^>]*>/.exec(html)![0]
const isOff = (html: string) => saveButton(html).includes('disabled=""')

describe('who may change it', () => {
  test('three choices and the minutes; Save only after a change that can be kept', () => {
    const now = stored()
    const html = view(now)
    expect([...html.matchAll(/data-choice="talk:(\w+)"/g)].map(([, kind]) => kind)).toEqual(['any', 'connection', 'browser'])
    expect(html).toMatch(/<input[^>]*data-talk-minutes=""[^>]*value="60"|<input[^>]*value="60"[^>]*data-talk-minutes=""/)
    expect(isOff(html)).toBe(true)
    expect(isOff(view(now, { choice: { place: { kind: 'browser' }, minutes: '60' } }))).toBe(false)
    expect(isOff(view(now, { choice: { place: { kind: 'any' }, minutes: '' } }))).toBe(false)
    for (const minutes of ['0', '1441', 'a', '1.5', '-3', '12345']) {
      const wrong = view(now, { choice: { place: { kind: 'any' }, minutes } })
      expect(isOff(wrong)).toBe(true)
      expect(textOf(wrong)).toContain(words('minutesWrong'))
    }
    expect(isOff(view(now, { choice: { place: { kind: 'browser' }, minutes: '60' }, busy: true }))).toBe(true)
  })

  test('what is typed for the minutes', () => {
    expect([' ', '1', ' 90 ', '1440', '0', '1441', '9e9', '٣'].map(minutesOf)).toEqual([null, 1, 90, 1440, undefined, undefined, undefined, undefined])
  })

  test('no connection has a voice: said, and only what works is offered', () => {
    const html = view(stored({ voices: [] }))
    expect([...html.matchAll(/data-choice="talk:(\w+)"/g)].map(([, kind]) => kind)).toEqual(['any', 'browser'])
    expect(textOf(html)).toContain(words('anyNone'))
    expect(textOf(view(stored()))).toContain(words('anyText', { names: 'Our speech service' }))
  })

  test('the chosen connection is gone: said, still named, and it cannot be saved again', () => {
    const html = view(stored({ place: { kind: 'connection', connection: 'old' }, isGone: true }), { choice: { place: { kind: 'connection', connection: 'old' }, minutes: '5' } })
    expect(html).toContain('data-talk-gone')
    expect(textOf(html)).toContain('old')
    expect(isOff(html)).toBe(true)
  })

  test('somebody else was quicker: a way to read it again; saved: a line for screen readers', () => {
    const problem = { key: 'web.settings.ai.changedElsewhere', conflict: true } as unknown as TalkChoiceViewProps['problem']
    expect(view(stored(), { problem })).toContain('data-talk-conflict')
    expect(view(stored(), { isSaved: true })).toMatch(/<p[^>]*role="status"[^>]*data-talk-saved=""/)
    expect(view(stored(), { isSaved: true, choice: { place: { kind: 'browser' }, minutes: '' } })).not.toContain('data-talk-saved=""')
  })
})

test('everybody else reads who speaks and how long a talk may be, and has nothing to press', () => {
  const read = (o: Partial<OrgTalk>) => view(stored({ mayChange: false, ...o }))
  for (const html of [read({}), read({ place: { kind: 'browser' } }), read({ place: { kind: 'connection', connection: 'speech' } })]) {
    expect(html).not.toMatch(/<(input|button|select)/)
    expect(textOf(html)).toContain(words('readOnly'))
    expect(textOf(html)).toContain('60 minutes a day for each person.')
  }
  expect(textOf(read({ minutesPerDay: 1 }))).toContain('1 minute a day for each person.')
  expect(textOf(read({ minutesPerDay: null }))).toContain(words('noLimit'))
  expect(textOf(read({ place: { kind: 'connection', connection: 'speech' } }))).toContain(words('onlyAt', { name: 'Our speech service' }))
})
