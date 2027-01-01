/** What Slack tells of the channels: signs on messages, and what other programs write. The examples are those of https://docs.slack.dev (read on 31 December 2026). */
import { describe, expect, test } from 'bun:test'
import { markOf, toldOfRooms, wordsOfMessage } from '../rooms.ts'

const BOT = 'U0BOT'
const envelope = (event: Record<string, unknown>) => ({ type: 'event_callback', event_time: 1_360_782_804, event })
const heard = (event: Record<string, unknown>, hearsPrograms = true) => toldOfRooms(envelope(event), BOT, { hearsPrograms })
const NOTHING = { kind: 'nothing' as const }

// https://docs.slack.dev/reference/events/message/message_changed and message_deleted
describe('a message that somebody changes or deletes', () => {
  const was = (text: string) => ({ type: 'message', user: 'U123ABC456', text, ts: '1355517523.000005' })
  const at = { type: 'message', channel: 'C123ABC456', channel_type: 'channel', ts: '1358878755.000001' }
  const changed = (from: string, to: string) => heard({ ...at, subtype: 'message_changed', message: was(to), previous_message: was(from) })
  const deleted = (text: string) => heard({ ...at, subtype: 'message_deleted', deleted_ts: '1355517523.000005', previous_message: was(text) })
  const called = '<@U0BOT> repair it'

  test('says whether it names the bot, which may not have heard it before, and when it was written', () => {
    expect(changed(called, `${called} now`)).toMatchObject({ event: { kind: 'changed', about: 'C123ABC456/1355517523.000005', isCall: true, saidAt: '2012-12-14T20:38:43.000Z', writtenAt: '2013-01-22T18:19:15.000Z' } })
    expect(deleted(called)).toMatchObject({ event: { kind: 'deleted', about: 'C123ABC456/1355517523.000005', isCall: true, text: '' } })
  })
  test('of other people, without the name of the bot: nobody is called', () => {
    for (const told of [changed('One', 'Two'), changed(called, 'Never mind'), deleted('One')]) expect((told as { event: object }).event).not.toHaveProperty('isCall')
  })
  test('with the name of the bot for the first time: it is a message', () => {
    expect(changed('repair it', called)).toMatchObject({ event: { kind: 'message', key: 'C123ABC456/1355517523.000005' } })
  })
})

describe('a sign on a message', () => {
  // https://docs.slack.dev/reference/events/reaction_added
  const ADDED = { type: 'reaction_added', user: 'U123ABC456', reaction: 'thumbsup', item_user: 'U222222222', item: { type: 'message', channel: 'C123ABC456', ts: '1360782400.498405' }, event_ts: '1360782804.083113' }

  test('names the message, the sign, and who put it there', () => {
    expect(heard(ADDED)).toEqual({
      event: {
        kind: 'marked', key: 'mark:C123ABC456/1360782400.498405:U123ABC456:thumbsup:1360782804.083113', about: 'C123ABC456/1360782400.498405', mark: 'thumbsup', user: 'U123ABC456',
        place: { id: 'C123ABC456', isPrivate: false, isChannel: true, room: { id: 'C123ABC456' } }, writtenAt: '2013-02-13T19:13:24.083Z',
      },
    })
  })
  test('another skin is the same sign', () => {
    expect([markOf('wave::skin-tone-3'), markOf('wave'), markOf('+1')]).toEqual(['wave', 'wave', '+1'])
    expect(heard({ ...ADDED, reaction: 'thumbsup::skin-tone-6' })).toMatchObject({ event: { mark: 'thumbsup' } })
  })
  test.each<[string, Record<string, unknown>]>([
    ['the bot itself', { user: BOT }],
    ['nobody', { user: undefined }],
    ['a file', { item: { type: 'file', file: 'F0HS27V1Z' } }],
    ['the own chat of the bot with somebody', { item: { ...ADDED.item, channel: 'D024BE91L' } }],
    ['a message without its number', { item: { type: 'message', channel: 'C123ABC456' } }],
    ['nothing at all', { item: undefined }],
    ['no sign', { reaction: '' }],
  ])('of or on %s is nothing', (_, change) => {
    expect(heard({ ...ADDED, ...change })).toEqual(NOTHING)
  })
})

describe('what another program writes into a channel', () => {
  // https://docs.slack.dev/reference/events/message/bot_message
  const SAID = { type: 'message', subtype: 'bot_message', ts: '1358877455.000010', text: 'Pushing is the answer', bot_id: 'BB12033', username: 'github', channel: 'C123ABC456', channel_type: 'channel', event_ts: '1358877455.000010' }

  test('is an aside of a bot, for whoever listens for programs, and nothing for others', () => {
    expect(heard(SAID)).toMatchObject({ event: { kind: 'message', key: 'C123ABC456/1358877455.000010', user: 'BB12033', stranger: 'bot', isAside: true, text: 'Pushing is the answer' } })
    expect(heard(SAID, false)).toEqual(NOTHING)
  })
  test('that calls the bot is heard either way, and is no aside', () => {
    for (const hears of [true, false]) {
      const told = heard({ ...SAID, text: '<@U0BOT> look at this' }, hears)
      expect(told).toMatchObject({ event: { stranger: 'bot' } })
      expect((told as { event: object }).event).not.toHaveProperty('isAside')
    }
  })
  test('changes nothing when it edits itself, and is no news when it is the bot itself', () => {
    expect(heard({ type: 'message', subtype: 'message_changed', channel: 'C1', channel_type: 'channel', ts: '1358878755.000001', message: { ...SAID, text: 'b' }, previous_message: SAID })).toEqual(NOTHING)
    expect(heard({ ...SAID, user: BOT })).toEqual(NOTHING)
  })

  test.each<[string, Record<string, unknown>, string]>([
    ['its text alone', { text: 'An error' }, 'An error'],
    ['its attachments', { text: '', attachments: [{ pretext: 'New alert', title: 'TypeError', title_link: 'https://errors.test/1', text: 'x is undefined', fields: [{ title: 'Priority', value: 'High', short: false }, { value: 'web' }], fallback: 'not this' }] }, 'New alert\nTypeError\nx is undefined\nPriority: High\nweb'],
    ['the fallback of one that says nothing else', { text: '', attachments: [{ fallback: 'Build 12 failed', color: '#f00' }] }, 'Build 12 failed'],
    [
      'its blocks', {
        text: '',
        blocks: [
          { type: 'header', text: { type: 'plain_text', text: 'Build failed' } }, { type: 'divider' }, { type: 'section', text: { type: 'mrkdwn', text: 'On `main`' }, fields: [{ type: 'mrkdwn', text: '*Step* test' }] },
          { type: 'context', elements: [{ type: 'image', image_url: 'https://a.test/b.png', alt_text: 'x' }, { type: 'mrkdwn', text: '2 min' }] }, { type: 'actions', elements: [{ type: 'button', text: { type: 'plain_text', text: 'Open' } }] },
          { type: 'markdown', text: '**More**' },
        ],
      }, 'Build failed\nOn `main`\n*Step* test\n2 min\n**More**',
    ],
    ['blocks in an attachment', { text: 'Alarm', attachments: [{ blocks: [{ type: 'section', text: { type: 'mrkdwn', text: 'CPU at 98 %' } }] }] }, 'Alarm\nCPU at 98 %'],
    ['a text that its blocks say too, once', { text: 'Build failed', blocks: [{ type: 'section', text: { type: 'mrkdwn', text: 'Build failed on main' } }] }, 'Build failed on main'],
    ['the same twice, once', { text: 'Same', attachments: [{ text: 'Same' }, { text: 'Same' }] }, 'Same'],
    ['nothing', { text: '', blocks: 'broken', attachments: [null, 7] }, ''],
  ])('is read out of %s', (_, said, expected) => {
    expect(wordsOfMessage({ bot_id: 'B1', ...said })).toBe(expected)
  })
  test('of a person it is their text: what a link shows is not theirs', () => {
    expect(wordsOfMessage({ user: 'U1', text: 'see https://errors.test/1', attachments: [{ title: 'TypeError' }] })).toBe('see https://errors.test/1')
  })
})
