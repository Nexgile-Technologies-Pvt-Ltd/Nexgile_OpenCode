/** What an answer of Slack means for a message (CHN-3): tried again soon, later, with another token, or never. */
import { describe, expect, test } from 'bun:test'
import type { Fetch } from '../../../http/index.ts'
import { ChannelProblem } from '../../channel.ts'
import { SlackService } from '../service.ts'

const answering = (answer: () => Response) =>
  new SlackService({ botToken: () => Promise.resolve('xoxb-made-up'), appToken: () => Promise.resolve(null) }, { fetch: (() => Promise.resolve(answer())) as unknown as Fetch, socket: () => { throw new Error('no line here') }, now: () => new Date('2026-12-28T10:00:00Z') })
const problemOf = async (answer: () => Response): Promise<[string, string, number | null]> => {
  const problem = await answering(answer).call('auth.test').then(() => null, (error: unknown) => error)
  if (!(problem instanceof ChannelProblem)) throw new Error('It was taken, or it broke in another way.')
  return [problem.code, problem.word, problem.retryAfterMs ?? null]
}
const said = (error: string, init?: ResponseInit) => () => Response.json({ ok: false, error }, init)

describe('what Slack answers', () => {
  test.each(['invalid_auth', 'not_authed', 'account_inactive', 'token_revoked', 'token_expired', 'not_allowed_token_type', 'org_login_required'])('%s: another token is needed', async (word) => {
    expect(await problemOf(said(word))).toEqual(['login', word, null])
  })

  test.each([['channel_not_found', 'gone'], ['is_archived', 'gone'], ['not_in_channel', 'gone'], ['internal_error', 'away'], ['service_unavailable', 'away'], ['ratelimited', 'busy'], ['invalid_blocks', 'refused'], ['constructor', 'refused'], ['', 'refused']])('%p: %s', async (word, code) => {
    expect((await problemOf(said(word)))[0]).toBe(code)
  })

  test('it wants us to wait: as long as it says, and two seconds when it says nothing, also when its answer is no JSON', async () => {
    expect(await problemOf(said('ratelimited', { status: 429, headers: { 'retry-after': '30' } }))).toEqual(['busy', 'ratelimited', 30_000])
    expect(await problemOf(() => new Response('<html>Too many</html>', { status: 429 }))).toEqual(['busy', 'ratelimited', 2000])
  })

  test('its server is broken: later, whatever it says', async () => {
    expect((await problemOf(() => new Response('<html>Bad gateway</html>', { status: 502 })))[0]).toBe('away')
    expect((await problemOf(said('invalid_blocks', { status: 503 })))[0]).toBe('away')
  })
})
