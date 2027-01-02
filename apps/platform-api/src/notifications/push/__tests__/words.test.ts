import { describe, expect, test } from 'bun:test'
import { PUSH_KINDS } from '@nexgile/platform-client'
import { NOTIFICATION_TYPES, notificationTypeSpec, type NotificationType } from '../../catalogue.ts'
import { emailTranslator } from '../../email/templates/layout.ts'
import { SAMPLE_PAYLOADS } from '../../email/templates/samples.ts'
import { groupOf, QUIET_GROUP, tagOf, waitGroup } from '../groups.ts'
import { resultOf } from '../transport.ts'
import { TOPIC } from '../web-push.ts'
import { pushWords, shortAnswers, type PushItem } from '../words.ts'

const WS = '01890a5d-ac96-774b-bcce-b302099a8057'
const ctx = { t: emailTranslator(), publicUrl: 'https://app.nexgile.test', orgName: 'Acme GmbH', orgSlug: 'acme', personal: false, usesAi: true, detail: 'full' as const }
const item = (type: NotificationType, payload: Record<string, unknown> = {}): PushItem => ({ type, kind: notificationTypeSpec(type).push!, payload: { workspaceId: WS, projectSlug: 'shop', threadId: 't-1', title: 'Prices of Miller', ...payload } })
const withKind = (Object.keys(NOTIFICATION_TYPES) as NotificationType[]).filter((type) => notificationTypeSpec(type).push)

describe('what a message says', () => {
  test('every type with a kind: with `waits` no word of what it is about, and always a page of the app', () => {
    expect(withKind.length).toBeGreaterThan(30)
    for (const type of withKind) {
      const sample = Object.fromEntries(Object.entries(SAMPLE_PAYLOADS[type]).map(([key, value]) => [key, /(title|name|comment|text)$/i.test(key) && typeof value === 'string' ? 'SECRETWORD' : value]))
      const words = pushWords('x', [{ type, kind: notificationTypeSpec(type).push!, payload: sample }], 'waits', ctx, { id: 'w', isQuestion: true, text: 'SECRETWORD', suggestions: ['a', 'b'] })
      expect(`${type} ${words.title} ${words.body}`).not.toContain('SECRETWORD')
      expect(`${type} ${words.title} ${words.body}`).not.toContain('Acme')
      expect(words.title.trim()).not.toBe('')
      expect(words.path).toMatch(/^\/(?!\/)/)
      expect(words.answers).toBeNull()
      const line = pushWords('x', [{ type, kind: notificationTypeSpec(type).push!, payload: SAMPLE_PAYLOADS[type] }], 'line', ctx)
      expect(line.title.trim()).not.toBe('')
      expect(line.title).not.toContain('web.push')
      expect([...line.title].length).toBeLessThanOrEqual(120)
      expect([...line.body].length).toBeLessThanOrEqual(240)
    }
  })

  test('every kind has a sentence for one and for many', () => {
    for (const kind of PUSH_KINDS) {
      const type = withKind.find((t) => notificationTypeSpec(t).push === kind)!
      const one: PushItem = { type, kind, payload: SAMPLE_PAYLOADS[type] }
      for (const items of [[one], [one, one, one]]) {
        const words = pushWords('x', items, 'waits', ctx)
        expect(`${words.title} ${words.body}`).not.toMatch(/web\.push|undefined|\{\{/)
      }
    }
  })

  test('whoever works for several organisations reads which one it is, of one thing and of many, and never where no name may stand', () => {
    const several = { ...ctx, hasSeveralPlaces: true }
    for (const type of withKind) {
      const one: PushItem = { type, kind: notificationTypeSpec(type).push!, payload: SAMPLE_PAYLOADS[type] }
      for (const [group, items] of [['x', [one]], ['x', [one, one, one]], [QUIET_GROUP, [one, one]]] as const) {
        const line = pushWords(group, items, 'line', several)
        expect(`${type} ${items.length} ${group}: ${line.title} | ${line.body}`).toContain('Acme GmbH')
        expect(pushWords(group, items, 'waits', several)).toEqual(pushWords(group, items, 'waits', ctx))
        expect(pushWords(group, items, 'line', { ...several, personal: true })).toEqual(pushWords(group, items, 'line', { ...ctx, personal: true }))
      }
    }
    const asked = (orgName: string, title: string) => pushWords(waitGroup(WS, 't-1'), [item('thread.needs_you', { title })], 'line', { ...several, orgName }, { id: 'w', isQuestion: true, text: 'Which port?', suggestions: [] })
    expect(asked('Acme GmbH', 'Prices of Miller')).toMatchObject({ title: 'Which port?', body: 'Prices of Miller · Acme GmbH' })
    // two long names: both are still there
    const long = asked('B'.repeat(200), 'a'.repeat(200)).body
    expect([...long].length).toBeLessThanOrEqual(240)
    expect(long).toMatch(/^a{150,}… · B{50,}…$/)
  })

  test('a question: its first words without the marks of the text, cut at a whole letter', () => {
    const say = (text: string) => pushWords(waitGroup(WS, 't-1'), [item('thread.needs_you')], 'line', ctx, { id: 'w', isQuestion: true, text, suggestions: ['No', 'Yes'] })
    expect(say('## **Which** `port`?\n\nTell me.')).toMatchObject({ title: 'Which port? Tell me.', body: 'Prices of Miller', answers: ['No', 'Yes'] })
    // the signs in a word are a part of it, in a question and in a name
    expect(say('Rename `user_id` to `owner_id`, or is a > b, 2 * 3 and C# <b>?').title).toBe('Rename user_id to owner_id, or is a > b, 2 * 3 and C# <b>?')
    expect(say('- Use [the guide](https://example.test/a_b)?').title).toBe('Use the guide?')
    const named = pushWords(waitGroup(WS, 't-1'), [item('thread.needs_you', { title: '<b>Müller_AG</b> #7 שלום 🚀' })], 'line', ctx)
    expect(named.title).toContain('<b>Müller_AG</b> #7 שלום 🚀')
    const long = say('😀'.repeat(300)).title
    expect([...long]).toHaveLength(120)
    expect(long.endsWith('😀…')).toBe(true)
    // nothing but marks is no question
    expect(say('***').title).not.toBe('')
  })

  test('several, of the quiet hours: how many of each', () => {
    const words = pushWords(QUIET_GROUP, [item('thread.needs_you'), item('thread.needs_you'), item('thread.finished')], 'waits', ctx)
    expect(words.path).toBe('/inbox')
    expect(words.body).toMatch(/2/)
    expect(words.body).toMatch(/1/)
  })

  test('a name in Arabic keeps its place beside the number behind it, and the line runs from the left (#2509)', () => {
    const [name, sign] = ['المبيعات', '\u200e']
    const of = (items: PushItem[]) => pushWords('x', items, 'line', ctx)
    const answer = { ...item('data.answer'), payload: { ...SAMPLE_PAYLOADS['data.answer'], title: name } }
    expect(of([answer]).title).toStartWith(`${sign}${name}${sign}: `)
    expect(of([item('thread.finished'), item('thread.finished', { title: name })]).body).toBe(`${sign}${name}, and 1 more`)
  })
})

test('two short answers, or none', () => {
  const of = (...suggestions: string[]) => shortAnswers({ id: 'w', isQuestion: true, text: 'x', suggestions })
  expect(of(' Yes ', 'No,\nonly  new')).toEqual(['Yes', 'No, only new'])
  expect(of('x'.repeat(32), 'y')).not.toBeNull()
  expect(of('x'.repeat(33), 'y')).toBeNull()
  expect(shortAnswers({ id: 'w', isQuestion: false, text: null, suggestions: ['Allow', 'Refuse'] })).toBeNull()
  expect(shortAnswers(null)).toBeNull()
})

describe('groups', () => {
  test('a thread, all that is finished, a budget, and each thing somebody shared', () => {
    expect(groupOf('thread.needs_you', { workspaceId: WS, threadId: 't-1' }, 'm')).toBe(waitGroup(WS, 't-1'))
    expect(groupOf('thread.reminder', { workspaceId: WS, threadId: 't-1' }, 'm')).toBe(waitGroup(WS, 't-1'))
    expect(groupOf('thread.finished', { workspaceId: WS, threadId: 't-1' }, 'm')).toBe('finished')
    expect(groupOf('quota.warning', {}, 'm')).toBe('budget')
    expect(groupOf('specs.document.shared', { documentId: 'd' }, 'm')).toBe('named:d')
    expect(groupOf('specs.document.shared', {}, 'm')).toBe('named:m')
  })

  test('a name on the device that says nothing, and is another one for everybody', () => {
    const tag = tagOf('u', 'o', 'finished')
    expect(tag).toMatch(TOPIC)
    expect(new Set([tag, tagOf('v', 'o', 'finished'), tagOf('u', 'p', 'finished'), tagOf('u', 'o', 'budget')]).size).toBe(4)
    expect(tagOf('u', 'o', 'finished')).toBe(tag)
  })
})

test('what the answers of the push services mean', () => {
  const now = Date.parse('2027-01-05T10:00:00Z')
  const of = (status: number, service: 'google' | 'microsoft' = 'google', retryAfter: string | null = null) => resultOf(status, service, retryAfter, now)
  expect([200, 201, 202, 204].map((s) => of(s).result)).toEqual(['sent', 'sent', 'sent', 'sent'])
  expect([404, 410].map((s) => of(s).result)).toEqual(['gone', 'gone'])
  expect([400, 401, 403, 413, 301].map((s) => of(s).result)).toEqual(Array(5).fill('refused'))
  expect(of(406).result).toBe('refused')
  expect(of(406, 'microsoft').result).toBe('later')
  expect(of(429, 'google', '30')).toEqual({ result: 'later', afterMs: 30_000, why: 'status_429' })
  expect(of(503, 'google', 'Tue, 05 Jan 2027 10:01:00 GMT')).toMatchObject({ afterMs: 60_000 })
  expect(of(503, 'google', '999999999')).toMatchObject({ afterMs: 86_400_000 })
  for (const none of ['soon', '-1', '', '0']) expect(of(500, 'google', none)).toMatchObject({ result: 'later', afterMs: null })
})
