/** A thread that Slack gives in many pages, the oldest first: what was said last is read too. */
import { expect, test } from 'bun:test'
import type { Fetch } from '../../http.ts'
import { SlackChannel } from '../slack.ts'

const START = 1_800_000_000
const tsOf = (at: number): string => `${START + at}.000100`

/** A channel with one thread of so many messages, and Slack before it with pages of 200. */
function channelWith(count: number) {
  const pages: number[] = []
  const all = Array.from({ length: count }, (_, at) => ({ type: 'message', user: 'U1', text: `Word ${at}`, ts: tsOf(at), thread_ts: tsOf(0) }))
  const answers: Record<string, (asked: URLSearchParams) => object> = {
    'auth.test': () => ({ user_id: 'UBOT', user: 'help', team_id: 'T1', team: 'Acme', bot_id: 'B1' }),
    'users.info': ({ get: _, ...__ }) => ({ user: { id: 'U1', team_id: 'T1', real_name: 'Mia', profile: { real_name: 'Mia' } } }),
    'bots.info': () => ({ bot: { id: 'B1', app_id: 'A1', name: 'help' } }),
    'conversations.replies': (asked) => {
      const [oldest, latest, size] = [Number(asked.get('oldest') ?? 0), Number(asked.get('latest') ?? Infinity), Number(asked.get('limit'))]
      const from = Number(asked.get('cursor') ?? 0)
      // the message with which the thread begins comes along
      const those = all.filter(({ ts }, at) => at === 0 || (Number(ts) > oldest && Number(ts) < latest))
      pages.push(from)
      return { messages: those.slice(from, from + size), response_metadata: { next_cursor: from + size < those.length ? String(from + size) : '' } }
    },
  }
  const fetch = (async (address: string | URL, init?: RequestInit) => {
    const method = String(address).split('/api/')[1]!
    return Response.json({ ok: true, ...answers[method]!(init!.body as URLSearchParams) })
  }) as unknown as Fetch
  const bot = {
    botToken: () => Promise.resolve('xoxb-made-up'), signingSecret: () => Promise.resolve('made-up'), appToken: () => Promise.resolve(null), isOverSocket: false, shared: [], mostOfAFile: 1000,
    works: { user: 'UBOT', app: 'A1', team: 'T1', rights: [] },
  }
  return { pages, channel: new SlackChannel(bot, { fetch, now: () => new Date(START * 1000), socket: () => { throw new Error('Nobody opens a line here.') } }) }
}

test('what stands above a message in a thread of 3,000: its first one and the newest, and how many are left out between them', async () => {
  const { channel, pages } = channelWith(3_001)
  const said = await channel.before!(`C1/${tsOf(0)}`, `C1/${tsOf(3_000)}`, { since: null, without: new Set() })
  expect(pages).toHaveLength(15)
  const words = said.map(({ text }) => text)
  expect([words[0], words.at(-1)]).toEqual(['Word 0', 'Word 2999'])
  expect(words.join('\n')).toContain('[2950 messages are left out here.]')
})

test('what came after a message while nobody listened: all of it', async () => {
  const { channel } = channelWith(501)
  const missed = await channel.after!(`C1/${tsOf(0)}`, `C1/${tsOf(0)}`)
  expect([missed.length, missed.at(-1)!.text]).toEqual([500, 'Word 500'])
})
