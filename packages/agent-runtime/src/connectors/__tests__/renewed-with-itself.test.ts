/** A service that gives nothing beside an access with which a new one could be had (Instagram): a short access becomes a long one, and a long one gets a new end. */
import { expect, test } from 'bun:test'
import type { Fetch } from '../../http/index.ts'
import type { TokenServiceSettings } from '../settings.ts'
import { askForTokens, TokenRefused } from '../token-service.ts'

const NOW = new Date('2027-03-30T10:00:00Z')
const DAY = 86_400_000
const LONG = 'https://graph.example.test/access_token'
const RENEW = 'https://graph.example.test/refresh_access_token'
const settings = {
  token_url: 'https://api.example.test/oauth/access_token', client_id: 'c-1', client_in: 'body', rightsIn: 'permissions', answerAt: ['data', 0],
  renewsItself: { change: { url: LONG, grant: 'to_long' }, renew: { url: RENEW, grant: 'to_new_end' }, afterMs: DAY },
} as const satisfies TokenServiceSettings & Record<string, unknown>

type Answer = [status: number, body: unknown]
interface Asked { method: string; url: string; body: string }
function service(...answers: Answer[]) {
  const asked: Asked[] = []
  const fetch: Fetch = async (input, init) => {
    asked.push({ method: init?.method ?? 'GET', url: String(input), body: String(init?.body ?? '') })
    const [status, body] = answers.shift()!
    return Response.json(body, { status })
  }
  const ask = (grant: Record<string, string>, more: Partial<Parameters<typeof askForTokens>[0]> = {}) => askForTokens({ settings, secret: 'hush', system: 'the pictures', ...more }, grant, { fetch, now: () => NOW })
  return { asked, ask }
}
const CODE = { grant_type: 'authorization_code', code: 'k-1', redirect_uri: 'https://agents.example.test/back' }
const OLD = { grant_type: 'refresh_token', refresh_token: 'long-1' }
const SHORT: Answer = [200, { data: [{ access_token: 'short-1', user_id: 7, permissions: ['read', 'publish'] }] }]
const failureOf = async (asking: Promise<unknown>): Promise<TokenRefused> => {
  const error = await asking.then(() => null, (error: unknown) => error)
  if (!(error instanceof Error)) throw new Error('It should be refused.')
  // the access and the secret stand behind the "?", so an address in a message would tell both
  expect(error.message).not.toMatch(/hush|short-1|long-1|\?/)
  return error as TokenRefused
}

test('the short access of a code is changed for a long one, which is kept in place of a refresh token', async () => {
  const { asked, ask } = service(SHORT, [200, { access_token: 'long-1', token_type: 'bearer', expires_in: 60 * 86_400 }])
  const { access, refresh, scope, renewAt, endsAt } = await ask(CODE)
  expect([access, refresh, scope]).toEqual(['long-1', 'long-1', 'read publish'])
  expect(asked.map(({ method, url }) => [method, url])).toEqual([['POST', settings.token_url], ['GET', `${LONG}?grant_type=to_long&client_secret=hush&access_token=short-1`]])
  expect(asked[0]!.body).toContain('code=k-1')
  // it gets a new end after a day, and not on its last one: nobody may be there then
  expect([new Date(renewAt).getTime() - NOW.getTime(), new Date(endsAt).getTime() - NOW.getTime() > 59 * DAY]).toEqual([DAY, true])
})

test('the rights can stand in one text, and the answer at the top as everybody else has it', async () => {
  const { ask } = service([200, { access_token: 'short-1', permissions: 'read,publish' }], [200, { access_token: 'long-1', expires_in: 5_000_000 }])
  expect(await ask(CODE)).toMatchObject({ access: 'long-1', scope: 'read,publish' })
})

test('a long one gets a new end with itself alone: the secret does not go along', async () => {
  const { asked, ask } = service([200, { access_token: 'long-2', expires_in: 60 * 86_400 }])
  expect(await ask(OLD)).toMatchObject({ access: 'long-2', refresh: 'long-2' })
  expect(asked).toEqual([{ method: 'GET', url: `${RENEW}?grant_type=to_new_end&access_token=long-1`, body: '' }])
})

test('one that is over asks the person again, and any other no is no fault of theirs', async () => {
  const no = (code: number, status = 400): Answer => [status, { error: { message: 'Cannot parse access token long-1', code } }]
  for (const [answer, isOver] of [[no(190), true], [no(190, 401), true], [no(1), false], [[400, 'no'], false]] as Array<[Answer, boolean]>) {
    const failure = await failureOf(service(answer).ask(OLD))
    expect([failure instanceof TokenRefused, failure.isOver]).toEqual([true, isOver])
  }
  // for a new one the same number means that the client or its secret is wrong
  const first = await failureOf(service(SHORT, no(190)).ask(CODE))
  expect([first.isOver, first.isOfClient]).toEqual([false, true])
  expect(first.message).toContain('The client or its secret in the settings of the connection may be wrong.')
})

test('an answer without an access that can be used, and a client without its secret', async () => {
  for (const body of [{}, null, 'long-1', { access_token: 7 }, { access_token: 'long 1\n' }]) expect(await failureOf(service([200, body]).ask(OLD))).toMatchObject({ code: 'sign_in_not_possible' })
  const { asked, ask } = service(SHORT)
  expect(await failureOf(ask(CODE, { secret: null }))).toMatchObject({ code: 'no_secret' })
  expect(asked.filter(({ url }) => url.startsWith(LONG))).toEqual([])
})
