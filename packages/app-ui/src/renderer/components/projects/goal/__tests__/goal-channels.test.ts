/** The card of a channel beside a workstream's goal (AUT-8). */
import { expect, test } from 'bun:test'
import type { ProjectChatEntry } from '@nexgile/shared/threads/types'
import { firstWords, goalChannels } from '../goal-channels'

let n = 0
const at = '2026-12-28T08:00:00.000Z'
const report = (home: string, detail: string): ProjectChatEntry => ({ id: `r${++n}`, at, kind: 'event', event: 'channel_report', detail, channel: { home, report: `p${n}`, room: '# build in Slack', at } })
const said = (home: string | null, text: string, more: object = {}): ProjectChatEntry =>
  ({ id: `m${++n}`, at, kind: 'user_message', text, files: [], author: { id: 'u1', name: 'Eddie Editor' }, ...(home ? { channel: { key: `k${n}`, home, conversation: 'c1', room: '# build in Slack' } } : {}), ...more }) as ProjectChatEntry
const HOMES = [{ id: 'h1', room: '#build in Slack' }, { id: 'h2', room: 'Build in Microsoft Teams' }]

test('a channel shows its last summary and what people wrote there since, and nothing from the app or another channel', () => {
  const chat = [said('h1', 'Older than the summary'), report('h1', 'Older'), report('h1', '11\\.2 minutes, 2\\.0 less than last week\\. Two pull requests merged\\.\n\n• Merged: Cache'), said(null, 'Only in the app'), said('h2', 'In Teams'), said('h1', 'Leave the login tests alone this week.', { remembered: true }), said('h1', 'Taken back', { deletedAt: at }), said('h1', '  ')]
  const [slack, teams] = goalChannels(HOMES, chat)
  expect(slack).toMatchObject({ room: '# build in Slack', report: { at, text: '11.2 minutes, 2.0 less than last week. Two pull requests merged.' }, said: [{ name: 'Eddie Editor', text: 'Leave the login tests alone this week.', isKept: true }] })
  expect(teams).toEqual({ id: 'h2', room: 'Build in Microsoft Teams', said: [{ entryId: expect.any(String), name: 'Eddie Editor', text: 'In Teams', isKept: false }] })
})

test('of much it shows what came last, and of nothing it shows nothing', () => {
  const [one] = goalChannels(HOMES, Array.from({ length: 40 }, (_, i) => said('h1', `Message ${i}`)))
  expect(one!.said.map(({ text }) => text)).toEqual(['Message 37', 'Message 38', 'Message 39'])
  expect(goalChannels(HOMES, [])).toEqual([{ ...HOMES[0]!, room: '# build in Slack', said: [] }, { ...HOMES[1]!, said: [] }])
  expect(goalChannels([], [said('h1', 'x')])).toEqual([])
})

test('the first paragraph is read without the signs that keep names from being Markdown', () => {
  expect(firstWords('\n\\*Shop\\* \\<b\\> \\#1 a\\\\b\n\n> more')).toBe('*Shop* <b> #1 a\\b')
  expect(firstWords('')).toBe('')
})
