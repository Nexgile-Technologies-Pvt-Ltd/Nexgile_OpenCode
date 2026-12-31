/** The made-up Slack (BAS-3, #1982). Each refusal of its guide has a test here; the documents are named in `infra/dev/fake-apps/slack.ts`. */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { headerProblem, isSignedWith } from '../../../../apps/platform-api/src/knowledge/threads/slack/signature.ts'
import { DEV_SLACK_APP, PEOPLE, slackSignature, slackUser, startFakeApps, type FakeApps } from '../../fake-apps.ts'
import { blocksProblem } from '../../fake-apps/slack.ts'
import { ask, bearer, form, LONG_TEXT, notRefused, pkce, sentTo, startApp, until, type Seen, type TestApp, type Wrong } from './help.ts'

let apps: FakeApps
let app: TestApp
beforeAll(async () => {
  apps = await startFakeApps({ port: 0 })
  app = startApp()
})
afterAll(async () => {
  app.stop()
  await apps.stop()
})
const challenge = (seen: Seen) => (seen.body?.type === 'url_verification' ? new Response(seen.body.challenge) : new Response())
beforeEach(async () => {
  apps.reset()
  app.answers = challenge
  await apps.do('slack', 'app', { request_url: `${app.url}/events`, interactivity_url: `${app.url}/press`, commands_url: `${app.url}/commands`, events: ['app_mention', 'message.im', 'message.channels', 'app_home_opened', 'member_joined_channel'] })
  app.seen.length = 0
})

const BOT = bearer(DEV_SLACK_APP.botToken)
const user = (key: string) => slackUser(PEOPLE.find(p => p.key === key)!)
const post = (method: string, body: unknown, headers: Record<string, string> = BOT) => ask(`${apps.at('slack.com')}/api/${method}`, 'POST', body, headers)
const get = (method: string, fields: Record<string, string> = {}, headers: Record<string, string> = BOT) => ask(`${apps.at('slack.com')}/api/${method}?${form(fields)}`, 'GET', undefined, headers)
const channel = (name: string) => apps.state('slack').channels.find((c: any) => c.name === name)
/** The sign-in of the app, and what it gets for the code. */
const authorize = (more: Record<string, string> = {}) => ask(`${apps.at('slack.com')}/oauth/v2/authorize?${form({ client_id: DEV_SLACK_APP.clientId, scope: 'chat:write,users:read', redirect_uri: 'http://127.0.0.1:4150/back', state: 's', as: 'adam', ...more })}`)
const access = (fields: Record<string, string>) => post('oauth.v2.access', form({ client_id: DEV_SLACK_APP.clientId, client_secret: DEV_SLACK_APP.clientSecret, ...fields }), {})
const events = () => app.seen.filter(s => s.path === '/events').map(s => s.body)
const say = (input: Record<string, unknown>) => apps.do('slack', 'say', { person: 'mia', ...input })
/** By the check that this repository has for Slack since #916. */
const signedRight = (seen: Seen): boolean => {
  const [time, signature] = [seen.headers.get('x-slack-request-timestamp'), seen.headers.get('x-slack-signature')]
  return headerProblem(time, signature, Date.now()) === null && isSignedWith(DEV_SLACK_APP.signingSecret, time!, signature!, Buffer.from(seen.text))
}

describe('what a person says', () => {
  it('what the bot said itself is told by itself, and settle waits for an answer that is still on its way', async () => {
    let answer = () => {}
    app.answers = () => new Promise<Response>(done => (answer = () => done(new Response())))
    expect((await post('chat.postMessage', { channel: channel('finance').id, text: 'done' })).body.ok).toBe(true)
    await until(() => app.seen.length === 1, 'the event')
    let settled = false
    const settling = apps.settle().then(() => (settled = true))
    await ask(`${apps.url}/_dev/log`)
    expect(settled).toBe(false)
    answer()
    await settling
    expect(apps.log.filter(e => e.way === 'send').at(-1)).toMatchObject({ status: 200 })
  })

  it('arrives as an event that the check of this repository takes', async () => {
    const said = await say({ text: 'Is invoice 4711 paid? <b> & more' })
    expect(said).toMatchObject({ sent: true, answer: { status: 200 } })
    const [event] = events()
    expect(event).toMatchObject({ type: 'event_callback', api_app_id: DEV_SLACK_APP.appId, event: { type: 'message', channel_type: 'im', user: user('mia'), ts: said.ts, text: 'Is invoice 4711 paid? &lt;b&gt; &amp; more' } })
    expect(event.event.bot_id).toBeUndefined()
    expect(signedRight(app.seen[0]!)).toBe(true)
    expect(app.seen[0]!.headers.get('x-slack-retry-num')).toBeNull()
  })

  it('in a channel with a mention makes two events, without one only the message', async () => {
    await say({ channel: 'finance', text: 'help' })
    expect(events().map(e => e.event.type).sort()).toEqual(['app_mention', 'message'])
    expect(new Set(events().map(e => e.event_id)).size).toBe(2)
    expect(events()[0].event.text).toBe('<@U0MADEUPBOT> help')
    app.seen.length = 0
    await say({ channel: 'finance', text: 'just us', mention: false })
    expect(events().map(e => [e.event.type, e.event.text])).toEqual([['message', 'just us']])
    // The bot is not in #random: it hears nothing there
    app.seen.length = 0
    await say({ channel: 'random', text: 'hello?' })
    expect(events()).toEqual([])
  })

  it('an answer in a thread belongs to its first message', async () => {
    const first = await say({ channel: 'general', text: 'one' })
    const second = await say({ channel: 'general', text: 'two', thread_ts: first.ts })
    await say({ channel: 'general', text: 'three', thread_ts: second.ts })
    expect((await get('conversations.replies', { channel: first.channel, ts: first.ts })).body.messages.map((m: any) => [m.text.split(' ').at(-1), m.thread_ts])).toEqual([['one', first.ts], ['two', first.ts], ['three', first.ts]])
  })

  it('a part of a thread is what lies between two times, always with its first message', async () => {
    const first = await say({ channel: 'finance', text: 'one' })
    const [two, three] = [await say({ channel: 'finance', text: 'two', thread_ts: first.ts }), await say({ channel: 'finance', text: 'three', thread_ts: first.ts })]
    const read = async (range: Record<string, string>) => (await get('conversations.replies', { channel: first.channel, ts: first.ts, ...range })).body.messages.map((m: any) => m.text.split(' ').at(-1))
    expect([await read({ latest: three.ts }), await read({ oldest: two.ts }), await read({ oldest: two.ts, latest: three.ts })]).toEqual([['one', 'two'], ['one', 'three'], ['one']])
  })

  it('somebody changes a message to the bot, and deletes it: the app hears both, and only of its own chat with them', async () => {
    const { ts } = await say({ text: 'Is 4711 paid?' })
    app.seen.length = 0
    expect(await apps.do('slack', 'edit', { person: 'mia', ts, text: 'Is 4712 paid?' })).toMatchObject({ sent: true })
    expect(await apps.do('slack', 'remove', { person: 'mia', ts })).toMatchObject({ sent: true })
    expect(events().map((e) => e.event)).toMatchObject([
      { type: 'message', subtype: 'message_changed', channel_type: 'im', message: { ts, text: 'Is 4712 paid?', user: user('mia'), edited: { user: user('mia') } }, previous_message: { text: 'Is 4711 paid?' } },
      { type: 'message', subtype: 'message_deleted', channel_type: 'im', deleted_ts: ts, previous_message: { ts, text: 'Is 4712 paid?' } },
    ])
    await expect(apps.do('slack', 'edit', { person: 'mia', ts, text: 'gone' })).rejects.toThrow('has no message')
    const there = await say({ channel: 'finance', text: 'Is 4711 paid?' })
    await expect(apps.do('slack', 'edit', { person: 'adam', channel: 'finance', ts: there.ts, text: 'mine' })).rejects.toThrow('has no message')
  })

  it('says the language of a person only to whoever asks for it', async () => {
    await apps.do('slack', 'language', { person: 'mia', locale: 'de-DE' })
    const info = async (more: Record<string, string>, who = 'mia') => (await get('users.info', { user: user(who), ...more })).body.user.locale
    expect([await info({}), await info({ include_locale: 'true' }), await info({ include_locale: 'true' }, 'adam')]).toEqual([undefined, 'de-DE', 'en-US'])
  })

  it('a message of 40,000 characters with emoji, right-to-left text and a file comes as it was written', async () => {
    const text = LONG_TEXT.replaceAll('&', '+').replaceAll('<', '(').replaceAll('>', ')')
    expect(text.length).toBe(40_000)
    await say({ text, files: [{ name: 'دليل 📄.txt', text: 'the file שלום' }] })
    const [event] = events()
    expect(event.event.text).toBe(text)
    expect(event.event.subtype).toBe('file_share')
    expect(signedRight(app.seen[0]!)).toBe(true)
    const file = event.event.files[0]
    expect(file.name).toBe('دليل 📄.txt')
    const got = await ask(file.url_private_download, 'GET', undefined, BOT)
    expect([got.status, got.text]).toEqual([200, 'the file שלום'])
    await expect(say({ text: 'x'.repeat(40_001) })).rejects.toThrow('40,000')
  })

  it('goes to nobody when the app did not ask for the event, or lacks the right', async () => {
    await apps.do('slack', 'app', { events: ['app_mention'] })
    expect(await say({ text: 'hello' })).toMatchObject({ sent: false })
    await apps.do('slack', 'app', { events: ['message.im'], scopes: ['chat:write'] })
    expect(await say({ text: 'hello' })).toMatchObject({ sent: false })
    expect(events()).toEqual([])
    await expect(say({ channel: 'old-project', text: 'hi' })).rejects.toThrow('archived')
    await expect(apps.do('slack', 'say', { person: 'gina', channel: 'finance', text: 'hi' })).rejects.toThrow('is not in finance')
  })
})

describe('what Slack does when the app does not answer', () => {
  it('sends the event again at once, after a minute and after five, with the reason, and then no more', async () => {
    app.answers = () => new Response(null, { status: 500 })
    await say({ text: 'hello' })
    await until(() => events().length === 2, 'the first repetition')
    await apps.settle()
    await apps.settle()
    expect(await apps.settle()).toBe(0)
    expect(app.seen.map(s => [s.headers.get('x-slack-retry-num'), s.headers.get('x-slack-retry-reason')])).toEqual([[null, null], ['1', 'http_error'], ['2', 'http_error'], ['3', 'http_error']])
    expect(new Set(events().map(e => e.event_id)).size).toBe(1)
    expect(app.seen.every(s => signedRight(s))).toBe(true)
  })
  it('does not send it again when the app says so', async () => {
    app.answers = () => new Response(null, { status: 500, headers: { 'x-slack-no-retry': '1' } })
    await say({ text: 'hello' })
    expect(await apps.settle()).toBe(0)
    expect(events().length).toBe(1)
  })
  it('a wrong and an old signature are refused by the check of this repository', async () => {
    for (const fault of ['wrong_signature', 'old_signature'] as const) {
      apps.fault({ fault })
      await say({ text: fault })
      expect(signedRight(app.seen.at(-1)!)).toBe(false)
    }
    // The old one is signed right, for a time that is ten minutes ago
    const old = app.seen.at(-1)!
    const time = old.headers.get('x-slack-request-timestamp')!
    expect(slackSignature(DEV_SLACK_APP.signingSecret, time, old.text)).toBe(old.headers.get('x-slack-signature')!)
    expect(Date.now() / 1000 - Number(time)).toBeGreaterThan(590)
  })
})

describe('what the bot writes', () => {
  it('a message, a reply, a change and a deletion', async () => {
    const sent = await post('chat.postMessage', { channel: channel('general').id, text: 'Paid *yesterday*.' })
    expect(sent.body).toMatchObject({ ok: true, channel: channel('general').id, message: { text: 'Paid *yesterday*.', bot_id: 'B0MADEUPBOT' } })
    const { ts } = sent.body
    await post('chat.postMessage', { channel: 'general', text: 'More', thread_ts: ts })
    expect((await post('chat.update', { channel: channel('general').id, ts, text: 'Paid today.' })).body).toMatchObject({ ok: true, text: 'Paid today.' })
    expect(channel('general').messages.map((m: any) => [m.text, m.thread])).toEqual([['Paid today.', null], ['More', ts]])
    expect((await post('chat.delete', { channel: channel('general').id, ts })).body.ok).toBe(true)
    expect((await post('chat.delete', { channel: channel('general').id, ts })).body.error).toBe('message_not_found')
    expect((await get('chat.getPermalink', { channel: channel('general').id, message_ts: ts })).body.error).toBe('message_not_found')
  })

  it('comes back to the app as an event of its own: an app that answers it talks to itself', async () => {
    await post('chat.postMessage', { channel: 'general', text: 'I said this' })
    await until(() => events().length === 1, 'the echo')
    expect(events()[0].event).toMatchObject({ type: 'message', bot_id: 'B0MADEUPBOT', text: 'I said this' })
  })

  it('to a person: their id opens the direct messages; only one person sees an ephemeral message', async () => {
    expect((await post('chat.postMessage', { channel: user('mia'), text: 'hello Mia' })).body.channel).toStartWith('D0')
    expect((await post('conversations.open', { users: user('mia') })).body.channel.id).toStartWith('D0')
    expect((await post('conversations.open', { users: 'U0NOBODY' })).body.error).toBe('user_not_found')
    expect((await post('conversations.open', {})).body.error).toBe('users_list_not_supplied')
    expect((await post('chat.postEphemeral', { channel: 'finance', user: user('mia'), text: 'psst' })).body.ok).toBe(true)
    expect((await post('chat.postEphemeral', { channel: 'finance', user: user('gina'), text: 'psst' })).body.error).toBe('user_not_in_channel')
    expect((await post('conversations.history', { channel: channel('finance').id })).body.messages).toEqual([])
  })

  it('piece by piece, and only in a thread', async () => {
    const { ts: first, channel: im } = await say({ text: 'tell me' })
    expect((await post('chat.startStream', { channel: im })).body.error).toBe('invalid_thread_ts')
    const { ts } = (await post('chat.startStream', { channel: im, thread_ts: first })).body
    for (const markdown_text of ['One ', 'two ']) expect((await post('chat.appendStream', { channel: im, ts, markdown_text })).body.ok).toBe(true)
    expect((await post('chat.appendStream', { channel: im, ts })).body.error).toBe('markdown_text_or_chunks_required')
    expect((await post('chat.update', { channel: im, ts, text: 'x' })).body.error).toBe('streaming_state_conflict')
    expect((await post('chat.stopStream', { channel: im, ts, markdown_text: 'three' })).body.message.text).toBe('One two three')
    expect((await post('chat.appendStream', { channel: im, ts, markdown_text: 'late' })).body.error).toBe('message_not_in_streaming_state')
    const inChannel = await say({ channel: 'finance', text: 'tell us' })
    expect((await post('chat.startStream', { channel: inChannel.channel, thread_ts: inChannel.ts })).body.error).toBe('missing_recipient_user_id')
  })
})

describe('an incoming webhook', () => {
  const hook = (path: string, body: unknown, method = 'POST') => fetch(`${apps.at('hooks.slack.com')}/services/${path}`, { method, headers: { 'content-type': 'application/json' }, ...(method === 'POST' ? { body: typeof body === 'string' ? body : JSON.stringify(body) } : {}) })
  it('writes into its channel, for whoever has the address, and says so in plain text', async () => {
    const [name, address] = Object.entries(apps.signIns('slack').webhooks as Record<string, string>)[0]!
    const before = channel(name).messages.length
    const answer = await hook(new URL(address).pathname.replace('/services/', ''), { text: 'Checkout answers 500 <https://app.nexgile.test/1|Report>' })
    expect([answer.status, await answer.text()]).toEqual([200, 'ok'])
    expect(channel(name).messages.slice(before)).toMatchObject([{ bot: true, text: 'Checkout answers 500 <https://app.nexgile.test/1|Report>' }])
  })
  it('refuses as the real one', async () => {
    const path = (name: string) => `T0MADEUPTM/B0MADEUPBOT/${name}-made-up`
    const name = apps.state('slack').channels.find((c: any) => c.name && !c.archived).name
    for (const [at, body, wanted] of [[path('nowhere'), { text: 'x' }, [404, 'channel_not_found']], ['T1/B1/x', { text: 'x' }, [404, 'no_service']], [path(name), '{', [400, 'invalid_payload']], [path(name), {}, [400, 'no_text']]] as const) {
      const answer = await hook(at, body)
      expect([at, answer.status, await answer.text()]).toEqual([at, ...wanted])
    }
    expect((await hook(path(name), null, 'GET')).status).toBe(405)
  })
})

describe('it refuses', () => {
  const long = (n: number) => 'x'.repeat(n)
  it('a call without a token, with an unknown one, or with the one of the sockets', async () => {
    expect((await post('chat.postMessage', { channel: 'general', text: 'x' }, {})).body).toEqual({ ok: false, error: 'not_authed' })
    expect((await post('auth.test', {}, bearer('xoxb-made-up-other'))).body.error).toBe('invalid_auth')
    expect((await post('auth.test', {}, bearer(DEV_SLACK_APP.appToken))).body.error).toBe('not_allowed_token_type')
    expect((await post('apps.connections.open', {})).body.error).toBe('not_allowed_token_type')
    expect((await post('chat.dance', {})).body.error).toBe('unknown_method')
    // In the address a token does not count
    expect((await get('auth.test', { token: DEV_SLACK_APP.botToken }, {})).body.error).toBe('not_authed')
    expect((await post('auth.test', form({ token: DEV_SLACK_APP.botToken }), {})).body.ok).toBe(true)
  })

  it('a scope that the app does not have, and says which', async () => {
    await apps.do('slack', 'app', { scopes: ['channels:read'] })
    expect((await post('chat.postMessage', { channel: 'general', text: 'x' })).body).toEqual({ ok: false, error: 'missing_scope', needed: 'chat:write', provided: 'channels:read' })
    expect((await get('conversations.list', { types: 'public_channel,im' })).body).toMatchObject({ error: 'missing_scope', needed: 'im:read' })
    await apps.do('slack', 'app', { scopes: ['users:read'] })
    expect((await get('users.info', { user: user('mia') })).body.user.profile.email).toBeUndefined()
    expect((await get('users.lookupByEmail', { email: 'member@acme.test' })).body.error).toBe('missing_scope')
  })

  it('a channel without the bot, an archived one, and hides a private one', async () => {
    const write = async (to: string) => (await post('chat.postMessage', { channel: to, text: 'x' })).body.error
    expect(await write('random')).toBe('not_in_channel')
    expect(await write('old-project')).toBe('is_archived')
    expect(await write(channel('board').id)).toBe('channel_not_found')
    expect(await write('C0NOTHING')).toBe('channel_not_found')
    expect((await get('conversations.list', { types: 'public_channel,private_channel' })).body.channels.map((c: any) => c.name)).not.toContain('board')
    await apps.do('slack', 'invite', { person: 'olivia', channel: 'board' })
    expect(await write(channel('board').id)).toBeUndefined()
    await apps.do('slack', 'invite', { person: 'olivia', channel: 'board', remove: true })
    expect(await write(channel('board').id)).toBe('channel_not_found')
  })

  it('a text above its limit: a new message is cut at 40,000, a change refused at 4,001, markdown at 12,001', async () => {
    const full = await post('chat.postMessage', { channel: 'general', text: LONG_TEXT })
    expect(full.body.warning).toBeUndefined()
    expect(channel('general').messages[0].text).toBe(LONG_TEXT)
    const cut = await post('chat.postMessage', { channel: 'general', text: long(40_001) })
    expect(cut.body).toMatchObject({ ok: true, warning: 'message_truncated' })
    expect(cut.body.message.text.length).toBe(40_000)
    const at = { channel: channel('general').id, ts: cut.body.ts }
    expect((await post('chat.update', { ...at, text: long(4001) })).body.error).toBe('msg_too_long')
    expect((await post('chat.update', { ...at, text: long(4000) })).body.ok).toBe(true)
    expect((await post('chat.postMessage', { channel: 'general', markdown_text: long(12_001) })).body.error).toBe('msg_too_long')
    expect((await post('chat.postMessage', { channel: 'general', markdown_text: 'a', text: 'b' })).body.error).toBe('markdown_text_conflict')
    expect((await post('chat.postMessage', { channel: 'general' })).body.error).toBe('no_text')
  })

  it('blocks that are too many, too long or of a wrong form, with the place', async () => {
    const section = (text: string) => ({ type: 'section', text: { type: 'mrkdwn', text } })
    const button = (text: string, more = {}) => ({ type: 'actions', elements: [{ type: 'button', action_id: 'a', text: { type: 'plain_text', text }, ...more }] })
    const tried = async (blocks: unknown) => (await post('chat.postMessage', { channel: 'general', text: 'x', blocks })).body
    apps.limits(false)
    expect((await tried(Array.from({ length: 51 }, () => section('x')))).error).toBe('invalid_blocks')
    expect((await tried(Array.from({ length: 50 }, () => section('x')))).ok).toBe(true)
    expect((await tried([section(long(3001))])).errors[0]).toContain('/blocks/0/text/text')
    expect((await tried([section(long(3000))])).ok).toBe(true)
    expect((await tried([button(long(76))])).error).toBe('invalid_blocks')
    expect((await tried([button('ok', { value: long(2001) })])).error).toBe('invalid_blocks')
    expect((await tried([button('ok', { text: { type: 'mrkdwn', text: 'ok' } })])).error).toBe('invalid_blocks')
    expect((await tried([{ type: 'marquee' }])).error).toBe('invalid_blocks')
    expect((await tried([{ ...section('a'), block_id: 'b' }, { ...section('a'), block_id: 'b' }])).error).toBe('invalid_blocks')
    expect((await tried('no list')).error).toBe('invalid_blocks_format')
  })

  it('more than one message a second in a channel after a burst, and says when to come back', async () => {
    const answers = await Promise.all(Array.from({ length: 6 }, () => post('chat.postMessage', { channel: 'general', text: 'x' })))
    const refused = answers.filter(a => a.status === 429)
    expect(refused.length).toBe(1)
    expect(refused[0]!.headers.get('retry-after')).toBe('1')
    expect((await post('chat.postMessage', { channel: 'finance', text: 'x' })).status).toBe(200)
    // 20 calls a minute for a method of tier 2
    const lists = await Promise.all(Array.from({ length: 21 }, () => get('users.list')))
    expect(lists.filter(a => a.status === 429).length).toBe(1)
  })

  it('arguments in JSON for a method that takes a form only', async () => {
    expect((await post('files.getUploadURLExternal', { length: 3, filename: 'a.txt' })).body.error).toBe('missing_argument')
    expect((await post('files.getUploadURLExternal', form({ length: '3', filename: 'a.txt' }))).body.ok).toBe(true)
    expect((await post('chat.postMessage', '{"channel"', { ...BOT, 'content-type': 'application/json' })).body.error).toBe('invalid_json')
    expect((await post('chat.postMessage', '<xml/>', { ...BOT, 'content-type': 'text/xml' })).body.error).toBe('invalid_post_type')
  })

  it('an address for events that does not give the challenge back, and keeps the one before', async () => {
    app.answers = () => new Response('hello')
    await expect(apps.do('slack', 'app', { request_url: `${app.url}/new` })).rejects.toThrow('challenge')
    expect(apps.state('slack').app.requestUrl).toBe(`${app.url}/events`)
    app.answers = seen => Response.json({ challenge: seen.body.challenge })
    await apps.do('slack', 'app', { request_url: `${app.url}/new` })
    expect(apps.state('slack').app.requestUrl).toBe(`${app.url}/new`)
  })
})

describe('files', () => {
  async function upload(bytes: string, length = bytes.length) {
    const { body } = await post('files.getUploadURLExternal', form({ length: String(length), filename: 'answer.csv' }))
    return { id: body.file_id as string, put: await ask(body.upload_url, 'POST', bytes, { 'content-type': 'text/csv' }) }
  }
  it('of the bot: an address, the bytes, and then they are shared', async () => {
    const { id, put } = await upload('a;b\n1;2\n')
    expect(put.status).toBe(200)
    const done = await post('files.completeUploadExternal', { files: [{ id, title: 'The answer' }], channel_id: channel('general').id, initial_comment: 'Here' })
    expect(done.body).toMatchObject({ ok: true, files: [{ id, title: 'The answer' }] })
    expect(channel('general').messages[0]).toMatchObject({ text: 'Here', files: ['answer.csv'] })
    expect((await post('files.completeUploadExternal', { files: [{ id }] })).body.error).toBe('file_not_found')
    // the message stays, with a stone in its place
    expect((await post('files.delete', { file: id })).body).toEqual({ ok: true })
    expect((await get('conversations.history', { channel: channel('general').id })).body.messages[0].files).toEqual([{ id, mode: 'tombstone' }])
    expect([(await post('files.delete', { file: id })).body.error, (await post('files.delete', { file: 'F0NOWHERE99' })).body.error]).toEqual(['file_deleted', 'file_not_found'])
  })
  it('come with blocks in place of a text, and blocks of a wrong form are refused', async () => {
    const brought = async () => {
      const { upload_url, file_id } = (await get('files.getUploadURLExternal', { length: '2', filename: 'a.txt' })).body
      await ask(upload_url, 'POST', 'ok')
      return file_id as string
    }
    const [id, other] = [await brought(), await brought()]
    const blocks = (type: string) => [{ type, block_id: 'mine', elements: [] }]
    const done = await post('files.completeUploadExternal', form({ files: JSON.stringify([{ id }]), channel_id: channel('general').id, blocks: JSON.stringify(blocks('rich_text')) }))
    expect(done.body.ok).toBe(true)
    expect(channel('general').messages.at(-1)).toMatchObject({ text: '', files: ['a.txt'], blocks: blocks('rich_text') })
    expect((await post('files.completeUploadExternal', { files: [{ id: other }], channel_id: channel('general').id, blocks: blocks('poem') })).body.error).toBe('invalid_blocks')
  })

  it('with another size are not taken, and cannot be shared', async () => {
    const { id, put } = await upload('12345', 4)
    expect(put.status).toBe(400)
    expect((await post('files.completeUploadExternal', { files: [{ id }] })).body.error).toBe('file_update_failed')
    expect((await post('files.getUploadURLExternal', form({ length: '0', filename: 'a' }))).body.error).toBe('invalid_arguments')
  })
  it('without a right to them answer with a page to sign in, not with an error', async () => {
    const { url_private_download: url, id } = await (async () => {
      await say({ channel: 'finance', files: [{ name: 'a.txt', text: 'secret' }] })
      return events()[0].event.files[0]
    })()
    const without = await ask(url)
    expect(without.status).toBe(302)
    const page = await ask(without.headers.get('location')!)
    expect([page.status, page.headers.get('content-type')]).toEqual([200, 'text/html; charset=utf-8'])
    await apps.do('slack', 'app', { scopes: ['chat:write'] })
    expect((await ask(url, 'GET', undefined, BOT)).status).toBe(302)
    await apps.do('slack', 'app', { scopes: ['files:read'] })
    expect((await get('files.info', { file: id })).body.file.name).toBe('a.txt')
    await apps.do('slack', 'invite', { person: 'mia', channel: 'finance', remove: true })
    expect((await ask(url, 'GET', undefined, BOT)).status).toBe(302)
    expect((await get('files.info', { file: id })).body.error).toBe('file_not_found')
  })
})

describe('emoji and other programs', () => {
  it('an emoji of a person is told to an app that asked for it, and stands on the message until it is taken back', async () => {
    const { ts } = (await say({ channel: 'finance', text: 'The total is wrong', mention: false })) as { ts: string }
    app.seen.length = 0
    // the app has not asked for the event
    expect(await apps.do('slack', 'react', { person: 'mia', channel: 'finance', ts, reaction: ':bug:' })).toMatchObject({ sent: false })
    await apps.do('slack', 'app', { events: ['reaction_added'], scopes: ['reactions:read', 'channels:history', 'groups:history'] })
    expect(await apps.do('slack', 'react', { person: 'adam', channel: 'finance', ts, reaction: 'bug' })).toMatchObject({ sent: true })
    const id = channel('finance').id
    expect(events()[0].event).toMatchObject({ type: 'reaction_added', user: user('adam'), reaction: 'bug', item_user: user('mia'), item: { type: 'message', channel: id, ts } })
    const shown = async () => (await get('conversations.replies', { channel: id, ts })).body.messages[0].reactions
    expect(await shown()).toEqual([{ name: 'bug', users: [user('mia'), user('adam')], count: 2 }])
    await expect(apps.do('slack', 'react', { person: 'adam', channel: 'finance', ts, reaction: 'bug' })).rejects.toThrow('has already reacted so')
    for (const person of ['mia', 'adam']) await apps.do('slack', 'react', { person, channel: 'finance', ts, reaction: 'bug', remove: true })
    expect(await shown()).toBeUndefined()
    await expect(apps.do('slack', 'react', { person: 'mia', channel: 'finance', ts: '1.0', reaction: 'bug' })).rejects.toThrow('there is no message')
  })
  it('of many people some are named, and all are counted', async () => {
    const { ts } = (await say({ channel: 'finance', text: 'Who comes?', mention: false })) as { ts: string }
    for (let i = 0; i < 52; i++) {
      await apps.do('slack', 'person', { key: `many${i}`, name: `Many ${i}` })
      await apps.do('slack', 'join', { person: `many${i}`, channel: 'finance' })
      await apps.do('slack', 'react', { person: `many${i}`, channel: 'finance', ts, reaction: 'wave' })
    }
    const [wave] = (await get('conversations.replies', { channel: channel('finance').id, ts })).body.messages[0].reactions
    expect([wave.users.length, wave.count]).toEqual([50, 52])
  })
  it('another program writes, as a bot with a name of its own', async () => {
    const attachments = [{ title: 'TypeError', text: 'x is undefined' }]
    app.seen.length = 0
    expect(await apps.do('slack', 'program', { name: 'Shop errors', channel: 'finance', attachments })).toMatchObject({ sent: true })
    const said = events()[0].event
    expect(said).toMatchObject({ type: 'message', subtype: 'bot_message', username: 'Shop errors', text: '', attachments })
    expect(said.bot_id).toMatch(/^B/)
    expect(said.user).toBeUndefined()
    expect((await get('conversations.history', { channel: channel('finance').id })).body.messages[0]).toMatchObject({ subtype: 'bot_message', username: 'Shop errors', attachments })
  })
  it('whoever leaves a channel is no member of it, and its channels are only those in which they are', async () => {
    const names = async () => (await get('users.conversations', { user: user('mia'), types: 'public_channel,private_channel' })).body.channels.map((one: { name: string }) => one.name)
    expect(await names()).toContain('finance')
    await apps.do('slack', 'join', { person: 'mia', channel: 'finance', leave: true })
    expect(await names()).not.toContain('finance')
    await apps.do('slack', 'join', { person: 'mia', channel: 'finance' })
    expect(await names()).toContain('finance')
  })
})

describe('buttons, commands and the Home tab', () => {
  const blocks = [{ type: 'section', text: { type: 'mrkdwn', text: 'Refund 120 EUR?' } }, { type: 'actions', elements: [{ type: 'button', action_id: 'yes', style: 'primary', text: { type: 'plain_text', text: 'Yes' }, value: 'case-1' }] }]
  const payload = () => JSON.parse(new URLSearchParams(app.seen.at(-1)!.text).get('payload')!)

  it('a press arrives signed, and its response_url changes the message five times', async () => {
    const { ts } = (await post('chat.postMessage', { channel: 'finance', text: 'Refund?', blocks })).body
    app.seen.length = 0
    expect(await apps.do('slack', 'press', { person: 'mia', channel: 'finance', ts, action_id: 'yes' })).toMatchObject({ sent: true })
    const press = app.seen.find(s => s.path === '/press')!
    expect(signedRight(press)).toBe(true)
    const got = JSON.parse(new URLSearchParams(press.text).get('payload')!)
    expect(got).toMatchObject({ type: 'block_actions', user: { id: user('mia') }, actions: [{ action_id: 'yes', value: 'case-1' }], container: { message_ts: ts } })
    const answer = (body: unknown) => ask(got.response_url, 'POST', body)
    expect((await answer({ replace_original: true, text: 'Approved by Mia' })).body).toEqual({ ok: true })
    expect(channel('finance').messages[0].text).toBe('Approved by Mia')
    for (let i = 0; i < 4; i++) expect((await answer({ text: `more ${i}` })).status).toBe(200)
    expect((await answer({ text: 'a sixth time' })).body.error).toBe('used_url')
    // Without response_type only the person sees it
    expect(channel('finance').messages[1].only).toBe(user('mia'))
    await expect(apps.do('slack', 'press', { person: 'mia', channel: 'finance', ts, action_id: 'yes' })).rejects.toThrow('nothing there has the action_id')
  })

  it('a response_url ends after 30 minutes, a trigger_id after 3 seconds and after one use', async () => {
    await apps.do('slack', 'command', { person: 'mia', command: '/agents', text: 'help me' })
    const sent = new URLSearchParams(app.seen.at(-1)!.text)
    expect(signedRight(app.seen.at(-1)!)).toBe(true)
    expect([sent.get('command'), sent.get('text'), sent.get('user_id')]).toEqual(['/agents', 'help me', user('mia')])
    const modal = { type: 'modal', title: { type: 'plain_text', text: 'x' }, blocks }
    expect((await post('views.open', { trigger_id: sent.get('trigger_id'), view: modal })).body.ok).toBe(true)
    expect((await post('views.open', { trigger_id: sent.get('trigger_id'), view: modal })).body.error).toBe('exchanged_trigger_id')
    expect((await post('views.open', { trigger_id: 'x', view: modal })).body.error).toBe('invalid_trigger_id')
    await apps.do('slack', 'command', { person: 'mia', command: '/agents' })
    const second = new URLSearchParams(app.seen.at(-1)!.text)
    await apps.forward(3001)
    expect((await post('views.open', { trigger_id: second.get('trigger_id'), view: modal })).body.error).toBe('expired_trigger_id')
    await apps.forward(30 * 60_000)
    expect((await ask(second.get('response_url')!, 'POST', { text: 'late' })).body.error).toBe('expired_url')
    expect((await ask(second.get('response_url')!.replace(/\w+$/, 'x'), 'POST', { text: 'x' })).body.error).toBe('invalid_url')
  })

  it('the answer to a command is shown to the person; a failure is what the person sees', async () => {
    app.answers = () => Response.json({ text: 'Working on it' })
    await apps.do('slack', 'command', { person: 'mia', command: '/agents' })
    const direct = apps.state('slack').channels.find((c: any) => c.type === 'im')
    expect(direct.messages).toMatchObject([{ text: 'Working on it', only: user('mia') }])
    app.answers = () => new Response(null, { status: 500 })
    await apps.do('slack', 'command', { person: 'mia', command: '/agents' })
    expect(apps.state('slack').problems[0]).toContain('/agents failed with the error dispatch_failed')
    await expect(apps.do('slack', 'command', { person: 'mia', command: '/other' })).rejects.toThrow('is not a command')
  })

  it('the Home tab: published for one person, changed only from what was there, and pressed', async () => {
    await apps.do('slack', 'open_home', { person: 'mia' })
    expect(events()[0].event).toMatchObject({ type: 'app_home_opened', user: user('mia'), tab: 'home' })
    const publish = (more = {}) => post('views.publish', { user_id: user('mia'), view: { type: 'home', blocks }, ...more })
    const { body } = await publish()
    expect(body.ok).toBe(true)
    expect((await publish({ hash: 'old' })).body.error).toBe('hash_conflict')
    expect((await publish({ hash: body.view.hash })).body.ok).toBe(true)
    expect((await publish({ view: { type: 'modal', blocks } })).body.error).toBe('invalid_arguments')
    expect((await publish({ user_id: 'U0NOBODY' })).body.error).toBe('user_not_found')
    await apps.do('slack', 'press', { person: 'mia', action_id: 'yes' })
    expect(payload()).toMatchObject({ container: { type: 'view' }, actions: [{ action_id: 'yes' }] })
    expect(payload().response_url).toBeUndefined()
    await expect(apps.do('slack', 'press', { person: 'adam', action_id: 'yes' })).rejects.toThrow('sees nothing')
  })
})

describe('the installation with OAuth', () => {
  it('gives a token for 12 hours, and a new one for a refresh token that is used once', async () => {
    const { verifier, challenge: code_challenge } = pkce()
    const code = sentTo(await authorize({ code_challenge, code_challenge_method: 'S256' })).get('code')!
    const got = await access({ code, redirect_uri: 'http://127.0.0.1:4150/back', code_verifier: verifier })
    expect(got.body).toMatchObject({ ok: true, scope: 'chat:write,users:read', expires_in: 43_200, bot_user_id: 'U0MADEUPBOT', authed_user: { id: user('adam') } })
    expect((await post('auth.test', {}, bearer(got.body.access_token))).body.ok).toBe(true)
    await apps.forward(43_200_000)
    expect((await post('auth.test', {}, bearer(got.body.access_token))).body.error).toBe('token_expired')
    const next = await access({ grant_type: 'refresh_token', refresh_token: got.body.refresh_token })
    expect((await post('auth.test', {}, bearer(next.body.access_token))).body.ok).toBe(true)
    expect((await access({ grant_type: 'refresh_token', refresh_token: got.body.refresh_token })).body.error).toBe('invalid_refresh_token')
  })

  it('refuses a used code, another address, a wrong secret and a wrong app', async () => {
    const code = async () => sentTo(await authorize()).get('code')!
    const fields = { code: await code(), redirect_uri: 'http://127.0.0.1:4150/back' }
    expect((await access({ ...fields, client_secret: 'x' })).body.error).toBe('bad_client_secret')
    expect((await access({ ...fields, client_id: 'x' })).body.error).toBe('invalid_client_id')
    expect((await access(fields)).body.ok).toBe(true)
    expect((await access(fields)).body.error).toBe('invalid_code')
    expect((await access({ code: await code(), redirect_uri: 'http://127.0.0.1:1/' })).body.error).toBe('bad_redirect_uri')
    const late = await code()
    await apps.forward(600_000)
    expect((await access({ ...fields, code: late })).body.error).toBe('code_expired')
    expect((await authorize({ redirect_uri: 'https://evil.example.test' })).status).toBe(400)
    expect((await authorize({ scope: '' })).status).toBe(400)
    expect(sentTo(await authorize({ as: '' })).get('error')).toBe('access_denied')
  })

  it('an app that was taken away has a token that no longer works', async () => {
    expect((await get('auth.revoke')).body.revoked).toBe(true)
    expect((await post('auth.test', {})).body.error).toBe('token_revoked')
  })
})

describe('in the name of a person', () => {
  const MIA = bearer(DEV_SLACK_APP.userToken('mia'))
  const errorOf = async (asked: Promise<{ body: any }>) => (await asked).body.error

  it('a person agrees, and what is done with the token this person has done', async () => {
    const { verifier, challenge: code_challenge } = pkce()
    const asks = { client_id: DEV_SLACK_APP.clientId, scope: 'chat:write,channels:history', redirect_uri: 'http://127.0.0.1:4150/back', as: 'mia', state: 'x', code_challenge, code_challenge_method: 'S256' }
    const agreed = async () => sentTo(await ask(`${apps.at('slack.com')}/oauth/v2_user/authorize?${form(asks)}`)).get('code')!
    const fields = async () => ({ client_id: DEV_SLACK_APP.clientId, client_secret: DEV_SLACK_APP.clientSecret, code: await agreed(), redirect_uri: asks.redirect_uri, code_verifier: verifier })
    const redeem = (given: Record<string, string>) => post('oauth.v2.user.access', form(given), {})
    const { body } = await redeem(await fields())
    expect(body).toMatchObject({ ok: true, token_type: 'Bearer', scope: 'chat:write,channels:history', user_id: user('mia'), team: { id: 'T0MADEUPTM' } })
    const own = bearer(body.access_token)
    expect((await post('auth.test', {}, own)).body).toMatchObject({ ok: true, user: 'mia', user_id: user('mia') })
    const general = channel('general').id
    expect((await post('chat.postMessage', { channel: general, text: 'From Mia' }, own)).body.ok).toBe(true)
    expect(channel('general').messages.at(-1)).toMatchObject({ user: user('mia'), bot: false, text: 'From Mia' })
    expect((await get('users.info', { user: user('mia') }, own)).body).toMatchObject({ error: 'missing_scope', needed: 'users:read' })
    // the code of a person is none for the bot, and the other way round
    expect(await errorOf(access({ code: await agreed(), redirect_uri: asks.redirect_uri, code_verifier: verifier }))).toBe('invalid_code')
    expect(await errorOf(redeem({ ...(await fields()), code: sentTo(await authorize()).get('code')! }))).toBe('invalid_code')
    expect(await errorOf(redeem({ ...(await fields()), client_secret: 'x' }))).toBe('bad_client_secret')
    expect(await errorOf(redeem({ ...(await fields()), client_id: 'x' }))).toBe('invalid_client_id')
  })

  it('a message keeps its metadata for itself until somebody asks for it, and takes none in another form', async () => {
    const general = channel('general').id
    const metadata = { event_type: 'order', event_payload: { number: '4' } }
    expect((await post('chat.postMessage', { channel: general, text: 'x', metadata })).body.ok).toBe(true)
    expect((await get('conversations.history', { channel: general })).body.messages[0].metadata).toBeUndefined()
    expect((await get('conversations.history', { channel: general, include_all_metadata: 'true' })).body.messages[0].metadata).toEqual(metadata)
    expect(await errorOf(post('chat.postMessage', { channel: general, text: 'x', metadata: 'order' }))).toBe('invalid_metadata_format')
    expect(await errorOf(post('chat.postMessage', { channel: general, text: 'x', metadata: { event_type: 'order' } }))).toBe('invalid_metadata_schema')
  })

  it('the search is for people: it finds what this person may read, and a bot gets nothing', async () => {
    await say({ channel: 'general', mention: false, text: 'The gate is closed' })
    await say({ channel: 'finance', mention: false, text: 'The gate costs 400' })
    const search = (more: Record<string, unknown>, headers = MIA) => post('assistant.search.context', { query: 'gate', ...more }, headers)
    const found = async (more: Record<string, unknown> = {}, headers = MIA) => (await search(more, headers)).body.results.messages.map((one: any) => one.content)
    expect(await errorOf(search({}, BOT))).toBe('missing_scope')
    await apps.do('slack', 'app', { scopes: [...apps.state('slack').app.scopes, 'search:read.public'] })
    expect(await errorOf(search({}, BOT))).toBe('invalid_action_token')
    expect(await found()).toContain('The gate is closed')
    expect((await search({})).body.results.messages[0]).toMatchObject({ author_user_id: user('mia'), team_id: 'T0MADEUPTM', is_author_bot: false, permalink: expect.stringContaining('.slack.com/archives/') })
    // a private channel: whoever is in it finds it, and only when it was asked for
    await apps.do('slack', 'say', { person: 'olivia', channel: 'board', mention: false, text: 'The gate is sold' })
    const both = { channel_types: 'public_channel,private_channel' }
    expect([await found(both), await found({}, bearer(DEV_SLACK_APP.userToken('olivia'))), await found(both, bearer(DEV_SLACK_APP.userToken('olivia')))].map((texts) => texts.includes('The gate is sold'))).toEqual([false, false, true])
    expect(await errorOf(search({ limit: 21 }))).toBe('invalid_arguments')
    expect(await errorOf(search({ query: undefined }))).toBeTruthy()
  })
})

describe('socket mode', () => {
  it('brings the same events over a socket that the app opened, once for each ticket', async () => {
    await apps.do('slack', 'app', { socket_mode: true })
    const { url } = (await post('apps.connections.open', {}, bearer(DEV_SLACK_APP.appToken))).body
    const seen: any[] = []
    const socket = new WebSocket(url)
    let answers = true
    socket.onmessage = (message) => {
      const body = JSON.parse(String(message.data))
      seen.push(body)
      if (body.envelope_id && answers) socket.send(JSON.stringify({ envelope_id: body.envelope_id }))
    }
    await until(() => seen.length === 1, 'hello')
    expect(seen[0]).toMatchObject({ type: 'hello', num_connections: 1 })
    expect(await say({ text: 'over the socket' })).toMatchObject({ sent: true, answer: { status: 200 } })
    expect(seen[1]).toMatchObject({ type: 'events_api', payload: { event: { text: 'over the socket' } } })
    expect(app.seen).toEqual([])
    // A ticket opens one socket
    const again = new WebSocket(url)
    const refused = await new Promise(resolve => ((again.onerror = () => resolve('refused')), (again.onopen = () => resolve('open'))))
    expect(refused).toBe('refused')
    answers = false
    const closed = new Promise(resolve => (socket.onclose = () => resolve(true)))
    expect(await apps.do('slack', 'refresh_sockets')).toEqual({ asked: 1 })
    await closed
    expect(seen.at(-1)).toMatchObject({ type: 'disconnect', reason: 'refresh_requested' })
    expect(await say({ text: 'nobody listens' })).toMatchObject({ answer: { status: 0, problem: 'no_connection' } })
  })

  it('a warning before a socket ends, which works until then', async () => {
    await apps.do('slack', 'app', { socket_mode: true })
    const seen: any[] = []
    const socket = new WebSocket((await post('apps.connections.open', {}, bearer(DEV_SLACK_APP.appToken))).body.url)
    socket.onmessage = (message) => {
      const body = JSON.parse(String(message.data))
      seen.push(body)
      if (body.envelope_id) socket.send(JSON.stringify({ envelope_id: body.envelope_id }))
    }
    await until(() => seen.length === 1, 'hello')
    const closed = new Promise(resolve => (socket.onclose = () => resolve(true)))
    expect(await apps.do('slack', 'refresh_sockets', { warn_ms: 50 })).toEqual({ asked: 1 })
    expect(await say({ text: 'still here' })).toMatchObject({ answer: { status: 200 } })
    await closed
    expect(seen.filter(({ type }) => type === 'disconnect').map(({ reason }) => reason)).toEqual(['warning', 'refresh_requested'])
  })

  it('a socket that breaks without a word', async () => {
    await apps.do('slack', 'app', { socket_mode: true })
    const seen: any[] = []
    const socket = new WebSocket((await post('apps.connections.open', {}, bearer(DEV_SLACK_APP.appToken))).body.url)
    socket.onmessage = message => void seen.push(JSON.parse(String(message.data)))
    await until(() => seen.length === 1, 'hello')
    const closed = new Promise<number>(resolve => (socket.onclose = event => resolve(event.code)))
    expect(await apps.do('slack', 'refresh_sockets', { cut: true })).toEqual({ asked: 1 })
    // 1006: the connection was lost, nobody closed it
    expect(await closed).toBe(1006)
    expect(seen).toHaveLength(1)
    expect(apps.state('slack').sockets).toBe(0)
  })
})

describe('a channel that another company shares', () => {
  it('says so in the event, in the message and in the channel', async () => {
    const shared = channel('with-northwind')
    await apps.do('slack', 'say', { person: 'otto', channel: 'with-northwind', text: 'What do we owe?' })
    const [mention] = events()
    expect(mention).toMatchObject({ is_ext_shared_channel: true, authorizations: [{ team_id: mention.team_id }], event: { type: 'app_mention', user: user('otto'), channel: shared.id } })
    expect(mention.event.user_team).toBe(mention.event.team)
    expect(mention.event.team).not.toBe(mention.team_id)
    app.seen.length = 0
    await say({ channel: 'with-northwind', text: 'one of us' })
    expect(events()[0]).toMatchObject({ is_ext_shared_channel: true, event: { user_team: mention.team_id } })
    app.seen.length = 0
    await say({ channel: 'finance', text: 'among us' })
    expect(events()[0].is_ext_shared_channel).toBe(false)
    expect(events()[0].event).not.toHaveProperty('user_team')
    expect((await get('conversations.info', { channel: shared.id })).body.channel).toMatchObject({ is_ext_shared: true, connected_team_ids: [mention.event.team] })
    expect((await get('conversations.info', { channel: channel('finance').id })).body.channel.is_ext_shared).toBe(false)
  })

  it('has members whose address the other company enters, and who are in no list of ours', async () => {
    const info = async () => (await get('users.info', { user: user('otto') })).body.user
    const ours = (await get('users.info', { user: user('mia') })).body.user
    expect((await info()).team_id).not.toBe(ours.team_id)
    expect((await info()).profile.email).toBe('otto@northwind.test')
    // An address proves something only together with the workspace
    await apps.do('slack', 'outside_email', { email: 'admin@acme.test' })
    expect(await info()).toMatchObject({ is_stranger: false, profile: { email: 'admin@acme.test' } })
    expect((await get('users.lookupByEmail', { email: 'admin@acme.test' })).body.user.id).toBe(user('adam'))
    expect((await get('users.lookupByEmail', { email: 'otto@northwind.test' })).body.error).toBe('users_not_found')
    expect((await get('users.list')).body.members.map((m: any) => m.id)).not.toContain(user('otto'))
    expect((await get('conversations.members', { channel: channel('with-northwind').id })).body.members).toContain(user('otto'))
  })

  it('its members may write to the bot and press a button, but have no slash command, no Home tab and no other channel', async () => {
    await apps.do('slack', 'say', { person: 'otto', text: 'directly' })
    expect(events()[0]).toMatchObject({ is_ext_shared_channel: true, event: { channel_type: 'im', user: user('otto') } })
    const { ts } = (await post('chat.postMessage', { channel: channel('with-northwind').id, text: 'Approve?', blocks: [{ type: 'actions', elements: [{ type: 'button', action_id: 'yes', value: '1', text: { type: 'plain_text', text: 'Yes' } }] }] })).body
    app.seen.length = 0
    await apps.do('slack', 'press', { person: 'otto', channel: 'with-northwind', ts, action_id: 'yes' })
    const pressed = JSON.parse(new URLSearchParams(app.seen.find(s => s.path === '/press')!.text).get('payload')!)
    expect(pressed.user).toMatchObject({ id: user('otto') })
    expect(pressed.user.team_id).not.toBe(pressed.team.id)
    await expect(apps.do('slack', 'command', { person: 'otto', command: '/agents', channel: 'with-northwind' })).rejects.toThrow('not shared')
    await expect(apps.do('slack', 'open_home', { person: 'otto' })).rejects.toThrow('not in the workspace')
    await expect(apps.do('slack', 'say', { person: 'otto', text: 'x', channel: 'finance' })).rejects.toThrow('not in finance')
  })
})

describe('what is wrong in a call', () => {
  const plain = (text: unknown) => ({ type: 'plain_text', text })
  const more = (method: string, what: string, fields: unknown, error: string): Wrong => [what, () => post(method, fields), 200, `"error":"${error}"`]
  const read = (method: string, what: string, fields: Record<string, string>, error: string): Wrong => [what, () => get(method, fields), 200, `"error":"${error}"`]

  it('is named for a block, with its place', () => {
    const action = (button: Record<string, unknown>) => ({ type: 'actions', elements: [{ type: 'button', text: plain('x'), ...button }] })
    const table = (...rows: unknown[]) => ({ type: 'table', rows })
    const cell = { type: 'raw_text', text: 'x' }
    const rows: [what: string, block: unknown, says: string][] = [
      ['a block that is a text', 'x', 'missing required field: type [json-pointer:/blocks/0]'],
      ['a long name', { type: 'divider', block_id: 'x'.repeat(256) }, '256 characters [json-pointer:/blocks/0/block_id]'],
      ['a section without a text', { type: 'section' }, 'missing required field: text or fields'],
      ['a section whose text is a text', { type: 'section', text: 'x' }, 'missing required field: text [json-pointer:/blocks/0/text]'],
      ['a section with an empty text', { type: 'section', text: plain('') }, 'must be more than 0 characters'],
      ['a section with eleven fields', { type: 'section', fields: Array.from({ length: 11 }, () => plain('x')) }, 'must have 1 to 10 items [json-pointer:/blocks/0/fields]'],
      ['a line below without anything', { type: 'context', elements: [] }, 'must have 1 to 10 items'],
      ['no button', { type: 'actions', elements: [] }, 'must have 1 to 25 items'],
      ['a button that is a text', { type: 'actions', elements: ['x'] }, 'missing required field: type [json-pointer:/blocks/0/elements/0]'],
      ['a button with a long name', action({ action_id: 'x'.repeat(256) }), '256 characters [json-pointer:/blocks/0/elements/0/action_id]'],
      ['a button with a long address', action({ url: `https://acme.test/${'x'.repeat(3000)}` }), 'must be less than 3001 characters'],
      ['a green button', action({ style: 'success' }), 'must be one of primary, danger'],
      ['two buttons with one name', { type: 'actions', elements: [1, 2].map(() => ({ type: 'button', text: plain('x'), action_id: 'same' })) }, '`action_id` same already exists'],
      ['empty Markdown', { type: 'markdown', text: '' }, 'must be more than 0 characters'],
      ['12,001 characters of Markdown', { type: 'markdown', text: 'x'.repeat(12_001) }, 'must be less than 12001 characters'],
      ['a picture without words', { type: 'image', image_url: 'https://acme.test/a.png' }, 'must have 1 to 2000 characters'],
      ['a picture without its address', { type: 'image', alt_text: 'x' }, 'missing required field: image_url'],
      ['a table without rows', table(), 'must have 1 to 100 rows'],
      ['a row without cells', table([]), 'must have 1 to 20 cells'],
      ['a cell that is a text', table([cell, 'x']), 'must be one of rich_text, raw_text, raw_number [json-pointer:/blocks/0/rows/0/1/type]'],
      ['a field without its name', { type: 'input', element: { type: 'plain_text_input' } }, 'missing required field: element or label'],
    ]
    expect(rows.filter(([, block, says]) => !blocksProblem([block])?.includes(says)).map(([what, block]) => `${what}: ${blocksProblem([block])}`)).toEqual([])
    expect(blocksProblem([table([cell]), table([cell])])).toContain('only one table block is allowed')
    expect(blocksProblem([{ type: 'markdown', text: 'x'.repeat(6001) }, { type: 'markdown', text: 'x'.repeat(6000) }])).toContain('in all markdown blocks')
  })

  it('is named for a message', async () => {
    apps.limits(false)
    await apps.do('slack', 'app', { scopes: ['chat:write', 'channels:history', 'reactions:write'] })
    const asked = await say({ channel: 'finance', text: 'help' })
    const its = { channel: asked.channel, ts: asked.ts }
    const thread = { channel: asked.channel, thread_ts: asked.ts, recipient_user_id: user('mia') }
    const { ts } = (await post('chat.startStream', { ...thread, recipient_team_id: 'T0MADEUP' })).body
    const stream = { channel: asked.channel, ts }
    expect(await notRefused([
      more('chat.postMessage', 'empty Markdown', { channel: 'general', markdown_text: '' }, 'no_text'),
      more('chat.postMessage', 'an answer to a time in words', { channel: 'general', text: 'x', thread_ts: 'yesterday' }, 'invalid_thread_ts'),
      more('chat.update', 'a change of what a person wrote', { ...its, text: 'x' }, 'cant_update_message'),
      more('chat.delete', 'what a person wrote, deleted', its, 'cant_delete_message'),
      more('chat.appendStream', 'more text for what a person wrote', { ...its, markdown_text: 'x' }, 'message_not_owned_by_app'),
      more('chat.startStream', 'text that grows for nobody', thread, 'missing_recipient_team_id'),
      more('chat.appendStream', 'text and pieces', { ...stream, markdown_text: 'x', chunks: [] }, 'cannot_provide_both_markdown_text_and_chunks'),
      more('chat.appendStream', 'pieces that are a text', { ...stream, chunks: 'x' }, 'invalid_chunks'),
      more('chat.appendStream', '12,001 characters in one piece', { ...stream, markdown_text: 'x'.repeat(12_001) }, 'msg_too_long'),
      more('chat.stopStream', 'an end with a wrong block', { ...stream, blocks: [{ type: 'marquee' }] }, 'invalid_blocks'),
      more('reactions.add', 'a name with a space', { ...its, timestamp: asked.ts, name: 'thumbs up' }, 'invalid_name'),
    ])).toEqual([])
    expect((await get('conversations.replies', its)).body.messages.map((m: any) => m.text)).toEqual(['<@U0MADEUPBOT> help', ''])
  })

  it('is named for a list, a channel and a person', async () => {
    const [random, old] = [channel('random').id, (await get('conversations.list')).body.channels.find((c: any) => c.name === 'old-project').id]
    const finance = channel('finance').id
    const { channel: direct } = await say({ text: 'x' })
    await apps.do('slack', 'app', { scopes: ['channels:read', 'channels:join', 'channels:history', 'im:read', 'im:history', 'users:read', 'files:write'] })
    expect(await notRefused([
      read('conversations.list', 'a page of nothing', { limit: '0' }, 'invalid_limit'),
      read('conversations.list', 'a place that is none', { cursor: 'x' }, 'invalid_cursor'),
      read('conversations.list', 'a kind that is not there', { types: 'secret_channel' }, 'invalid_types'),
      more('conversations.join', 'to join a chat', { channel: direct }, 'method_not_supported_for_channel_type'),
      more('conversations.join', 'to join an old channel', { channel: old }, 'is_archived'),
      read('conversations.history', 'what was said where the bot is not', { channel: random }, 'not_in_channel'),
      read('conversations.replies', 'an answer where the bot is not', { channel: random, ts: '1.1' }, 'not_in_channel'),
      read('conversations.history', 'a start in words', { channel: finance, oldest: 'yesterday' }, 'invalid_ts_oldest'),
      read('conversations.history', 'an end in words', { channel: finance, latest: 'today' }, 'invalid_ts_latest'),
      read('conversations.replies', 'the answers to nothing', { channel: finance, ts: '1700000000.000001' }, 'thread_not_found'),
      read('users.info', 'a person who is not there', { user: 'U0NOTHING' }, 'user_not_found'),
      more('files.completeUploadExternal', 'files that are a text', { files: 'x' }, 'invalid_arguments'),
    ])).toEqual([])
  })

  it('is named for a page, a token and a socket', async () => {
    const home = (view: Record<string, unknown>) => ({ user_id: user('mia'), view: { type: 'home', blocks: [], ...view } })
    expect(await notRefused([
      more('views.publish', 'a page of more than 250 kB', home({ private_metadata: 'x'.repeat(250_000) }), 'view_too_large'),
      more('views.publish', 'a page with a wrong block', home({ blocks: [{ type: 'marquee' }] }), 'invalid_blocks'),
      ['a sign-in of another kind', () => ask(`${apps.at('slack.com')}/api/oauth.v2.access`, 'POST', form({ client_id: DEV_SLACK_APP.clientId, client_secret: DEV_SLACK_APP.clientSecret, grant_type: 'password' })), 200, '"error":"invalid_grant_type"'],
      ['a sign-in without its code', () => ask(`${apps.at('slack.com')}/api/oauth.v2.access`, 'POST', form({ client_id: DEV_SLACK_APP.clientId, client_secret: DEV_SLACK_APP.clientSecret })), 200, '"error":"missing_argument"'],
      ['a call with PUT', () => ask(`${apps.at('slack.com')}/api/auth.test`, 'PUT', {}, BOT), 200, '"error":"invalid_post_type"'],
      ['a socket while the app has none', () => post('apps.connections.open', {}, bearer(DEV_SLACK_APP.appToken)), 200, '"error":"forbidden_team"'],
    ])).toEqual([])
    const code = sentTo(await authorize()).get('code')!
    const got = await access({ code, redirect_uri: 'http://127.0.0.1:4150/back' })
    expect((await post('apps.connections.open', {}, bearer(got.body.access_token))).body.error).toBe('not_allowed_token_type')
  })
})
