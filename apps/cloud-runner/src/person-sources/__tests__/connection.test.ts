/** CTL-7: a call to a source over the platform is never made twice, and is never lost without a word. */
import { describe, expect, test } from 'bun:test'
import { PERSON_SOURCE_ANSWER_HEADER, PERSON_SOURCE_CALL_PATH, PERSON_SOURCE_CALL_TYPE, PERSON_SOURCE_NO_HEADER } from '@nexgile/platform-client/internal'
import { OwnSignInRefusal, type OwnSignInCall, type OwnSignInRule } from '@nexgile/shared/sources/own-sign-ins'
import { createPlatformApi } from '../../platform-api.ts'
import { createPersonSourcesConnection } from '../connection.ts'

const MIA = { kind: 'person', id: '01a2ca17-0000-7000-8000-000000000001' } as const
const rule: OwnSignInRule = { id: '01a2ca17-0000-7000-8000-0000000000aa', slug: 'tickets', name: 'Tickets', mode: 'own', isKey: false, address: 'https://tickets.test/mcp' }
const say = (method: string): OwnSignInCall => ({ method: 'POST', path: '', headers: { accept: 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method }) })
const USE = say('tools/call')
const LIST = say('tools/list')
const fromTheSource = (body: string | null = 'yes', status = 200, headers = {}) => new Response(body, { status, headers: { [PERSON_SOURCE_ANSWER_HEADER]: '1', ...headers } })
const no = (why: string, message = `because ${why}`) => Response.json({ error: { code: 'conflict', message } }, { status: 409, headers: { [PERSON_SOURCE_NO_HEADER]: why } })
const broken = (code: string) => Object.assign(new Error(code), { code })

function platform(...answers: Array<Response | Error>) {
  const asked: Array<{ url: string; init: RequestInit }> = []
  let clock = 0
  const connection = createPersonSourcesConnection({
    api: createPlatformApi({ baseUrl: 'https://platform.test/', fetch: async () => Response.json({}) }),
    token: () => `token ${asked.length}`,
    fetch: async (url, init) => {
      asked.push({ url, init })
      const answer = answers.length > 1 ? answers.shift()! : answers[0]!
      if (answer instanceof Error) throw answer
      return answer.clone() as Response
    },
    now: () => clock,
    sleep: async (ms) => { clock += ms },
  })
  const call = (what: OwnSignInCall = USE) => connection.call(MIA, rule, what).then(async (answer) => `${answer.status} ${await answer.text()}`, (error: unknown) => (error instanceof OwnSignInRefusal ? `no ${error.why}: ${error.message}` : String(error)))
  return { connection, call, asked, seconds: () => clock / 1000 }
}

describe('a call to a source over the platform', () => {
  test('says for whom it is in its first line, and sends the rest as it is', async () => {
    const { call, asked } = platform(fromTheSource())
    expect(await call()).toBe('200 yes')
    const { url, init } = asked[0]!
    expect(url).toBe(`https://platform.test${PERSON_SOURCE_CALL_PATH}`)
    expect(init.headers).toEqual({ authorization: 'Bearer token 0', 'content-type': PERSON_SOURCE_CALL_TYPE })
    const [line, ...rest] = String(init.body).split('\n')
    expect(JSON.parse(line!)).toEqual({ source: rule.id, for: { person: MIA.id }, method: 'POST', path: '', headers: { accept: 'application/json' } })
    expect(rest.join('\n')).toBe(USE.body!)
  })

  test('gives the answer of the source as it came, without our mark, also when it is a refusal of the source', async () => {
    const { connection } = platform(fromTheSource('no tickets for you', 403, { 'x-of-the-source': '1' }))
    const answer = await connection.call(MIA, rule, USE)
    expect([answer.status, await answer.text(), answer.headers.get('x-of-the-source'), answer.headers.has(PERSON_SOURCE_ANSWER_HEADER)]).toEqual([403, 'no tickets for you', '1', false])
    expect((await platform(fromTheSource(null, 204)).connection.call(MIA, rule, USE)).body).toBeNull()
  })

  test('what did not reach the platform, or was not sent on, waits and goes out once', async () => {
    for (const away of [broken('ConnectionRefused'), broken('ECONNREFUSED'), no('away'), new Response('', { status: 401 }), new Response('', { status: 429 })]) {
      const { call, asked } = platform(away, away, away, fromTheSource())
      expect([await call(), asked.length]).toEqual(['200 yes', 4])
      // and with the token of that moment
      expect((asked[3]!.init.headers as Record<string, string>).authorization).toBe('Bearer token 3')
    }
  })

  test('after 45 seconds it says that nothing was sent, before the tool is given up', async () => {
    const { call, seconds } = platform(broken('ConnectionRefused'))
    expect(await call()).toBe('no away: Nexgile did not answer, and nothing was sent to Tickets. Try again in a minute.')
    expect([seconds() > 35, seconds() <= 45]).toEqual([true, true])
    const short = platform(no('away'))
    expect(await short.call({ ...USE, patienceMs: 7_000 })).toStartWith('no away')
    expect(short.seconds()).toBeLessThanOrEqual(7)
  })

  test('an answer that got lost: what may have done something is not asked again, and the agent hears it', async () => {
    for (const lost of [broken('ECONNRESET'), new Response('bad gateway', { status: 502 }), new Response('', { status: 503 })]) {
      const use = platform(lost, fromTheSource())
      expect(await use.call()).toContain('Whether it did what it was asked is not known')
      expect(use.asked).toHaveLength(1)
      for (const question of [LIST, say('initialize'), say('notifications/initialized'), { method: 'GET', path: '/me', headers: {} }]) {
        const ask = platform(lost, fromTheSource())
        expect([await ask.call(question), ask.asked.length]).toEqual(['200 yes', 2])
      }
      for (const change of [{ method: 'POST', path: '/tickets', headers: {}, body: '{"method":"tools/list"}' }, { method: 'DELETE', path: '', headers: {} }, { ...USE, body: 'not json' }]) {
        const once = platform(lost, fromTheSource())
        expect(await once.call(change)).toStartWith('no unreachable')
        expect(once.asked).toHaveLength(1)
      }
    }
  })

  test('a connection that was kept open is not used for what may do something', async () => {
    const { call, asked } = platform(fromTheSource())
    await call()
    await call(LIST)
    expect(asked.map(({ init }) => init.keepalive)).toEqual([false, undefined])
  })

  test('a no of the platform is said at once, in its words', async () => {
    for (const why of ['sign_in_needed', 'sign_in_ended', 'nobody', 'changed', 'not_below', 'unreachable']) {
      const { call, asked } = platform(no(why))
      expect([await call(), asked.length]).toEqual([`no ${why}: because ${why}`, 1])
    }
    expect(await platform(no('something new')).call()).toBe('no unreachable: because something new')
    expect(await platform(new Response('?', { status: 413 })).call()).toBe('no unreachable: Tickets was not asked.')
  })

  test('too many calls wait as long as they are told, or say so', async () => {
    const soon = platform(new Response('', { status: 429, headers: { 'retry-after': '20' } }), fromTheSource())
    expect([await soon.call(), soon.seconds()]).toEqual(['200 yes', 20])
    expect(await platform(new Response('', { status: 429, headers: { 'retry-after': '55' } })).call()).toContain('too often in the last minute')
  })

  test('nobody that the platform knows has a sign-in there, and nothing is asked', async () => {
    const { connection, asked } = platform(fromTheSource())
    await expect(connection.call({ kind: 'person', id: 'local-user' }, rule, USE)).rejects.toMatchObject({ why: 'nobody' })
    expect(await connection.states({ kind: 'person', id: 'local-user' }, [rule.id])).toEqual({ person: null, states: [] })
    await expect(connection.call(MIA, rule, { ...USE, headers: { a: 'x'.repeat(200_000) } })).rejects.toMatchObject({ why: 'not_below' })
    expect(asked).toEqual([])
  })

  test('whoever gave up is not waited for, and nothing goes out afterwards', async () => {
    const { connection, asked } = platform(no('away'), fromTheSource())
    const controller = new AbortController()
    const call = connection.call(MIA, rule, { ...USE, signal: controller.signal })
    controller.abort(new Error('given up'))
    await expect(call).rejects.toThrow('given up')
    expect(asked.length).toBeLessThanOrEqual(1)
  })

  test('the platform says that it is switched off, or does not answer', async () => {
    const answers = (status: number) => createPersonSourcesConnection({ api: createPlatformApi({ baseUrl: 'https://platform.test', retries: 0, fetch: async () => new Response('{}', { status }) }), token: () => 't' })
    expect([await answers(404).report([]), await answers(500).report([]), await answers(404).states(MIA, []), await answers(500).states(MIA, [])]).toEqual(['off', null, 'off', null])
  })
})
