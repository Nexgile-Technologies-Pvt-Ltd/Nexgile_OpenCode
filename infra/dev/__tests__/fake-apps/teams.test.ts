/** The made-up Teams for a bot (BAS-3, #1982). Each refusal of its guide has a test here; the documents are named in `infra/dev/fake-apps/teams.ts`. */
import { createPublicKey, verify, type JsonWebKey } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { madeUpCertificate, signedInWith } from '../../../../apps/platform-api/test/fakes/certificate.ts'
import { cardProblem, DEV_ENTRA, DEV_TEAMS_BOT, entraId, PEOPLE, startFakeApps, teamsUser, type FakeApps } from '../../fake-apps.ts'
import { ask, bearer, form, LONG_TEXT, notRefused, startApp, until, type Got, type Seen, type TestApp, type Wrong } from './help.ts'

const { bot, tenantId, connections } = DEV_ENTRA
let apps: FakeApps
let app: TestApp
let access = ''
beforeAll(async () => {
  apps = await startFakeApps({ port: 0 })
  app = startApp()
})
afterAll(async () => {
  app.stop()
  await apps.stop()
})
const tokenFor = async (scope: string, fields: Record<string, string> = { client_secret: bot.clientSecret }, clientId: string = bot.clientId) =>
  (await ask(`${apps.at('login.microsoftonline.com')}/${tenantId}/oauth2/v2.0/token`, 'POST', form({ grant_type: 'client_credentials', client_id: clientId, scope, ...fields }))).body.access_token as string
beforeEach(async () => {
  apps.reset()
  app.answers = null
  await apps.do('teams', 'bot', { messaging_endpoint: `${app.url}/api/messages` })
  access = await tokenFor('https://api.botframework.com/.default')
  app.seen.length = 0
})

const say = (input: Record<string, unknown>) => apps.do('teams', 'say', { person: 'mia', ...input })
const activities = (type?: string) => app.seen.map(s => s.body).filter(a => type === undefined || a.type === type)
const last = () => activities().at(-1)
const person = (key: string) => PEOPLE.find(p => p.key === key)!
const conversations = () => apps.state('teams').conversations as any[]
const named = (name: string, who?: string) => conversations().find(c => c.name === name && (who === undefined || c.person === who))!
const call = (method: string, path: string, body?: unknown, token = access) => ask(`${last()?.serviceUrl ?? `${apps.at('smba.trafficmanager.net')}/emea/${tenantId}/`}v3${path}`, method, body, bearer(token))
const send = (conversation: string, body: Record<string, unknown>) => call('POST', `/conversations/${encodeURIComponent(conversation)}/activities`, { type: 'message', ...body })
const refused = async (got: Promise<Got>) => {
  const answer = await got
  return [answer.status, answer.body.error?.code]
}
const card = (body: unknown[], more: Record<string, unknown> = {}) => ({ contentType: 'application/vnd.microsoft.card.adaptive', content: { type: 'AdaptiveCard', version: '1.5', body, ...more } })

/** The seven rules of the document "Authenticate requests from the Bot Connector service to your bot", step by step, as a bot has to hold them. */
async function trusted(seen: Seen): Promise<string> {
  const token = /^Bearer (.+)$/.exec(seen.headers.get('authorization') ?? '')?.[1]
  if (!token) return 'no bearer'
  const [head, claims] = token.split('.').slice(0, 2).map(p => JSON.parse(Buffer.from(p!, 'base64url').toString())) as [any, any]
  const metadata = (await ask(`${apps.at('login.botframework.com')}/v1/.well-known/openidconfiguration`)).body
  if (claims.iss !== metadata.issuer || claims.iss !== 'https://api.botframework.com') return 'issuer'
  if (claims.aud !== bot.clientId) return 'audience'
  const now = Date.now() / 1000
  if (claims.exp < now - 300 || claims.nbf > now + 300) return 'time'
  const key = (await ask(metadata.jwks_uri)).body.keys.find((k: any) => k.kid === head.kid)
  if (!key || !metadata.id_token_signing_alg_values_supported.includes(head.alg)) return 'key'
  const [h, b, signature] = token.split('.')
  if (!verify('sha256', Buffer.from(`${h}.${b}`), createPublicKey({ key: key as JsonWebKey, format: 'jwk' }), Buffer.from(signature!, 'base64url'))) return 'signature'
  if (!key.endorsements.includes(seen.body.channelId)) return 'endorsement'
  if (claims.serviceurl !== seen.body.serviceUrl) return 'service url'
  if (seen.body.conversation.tenantId !== tenantId || seen.body.channelData.tenant.id !== tenantId) return 'tenant'
  return 'trusted'
}

describe('what a person writes', () => {
  it('installs the app first, and then comes as a message with a token that holds', async () => {
    const said = await say({ text: 'Is invoice 4711 <paid> & done?' })
    expect(said).toMatchObject({ sent: true, answer: { status: 200 } })
    expect(activities().map(a => [a.type, a.action, a.membersAdded?.length])).toEqual([['conversationUpdate', undefined, 2], ['installationUpdate', 'add', undefined], ['message', undefined, undefined]])
    expect(last()).toMatchObject({
      channelId: 'msteams', id: said.id, text: 'Is invoice 4711 <paid> & done?', textFormat: 'plain', from: { id: teamsUser(person('mia')), name: 'Mia Member', aadObjectId: entraId(person('mia')) }, recipient: { id: DEV_TEAMS_BOT.id },
      conversation: { conversationType: 'personal', tenantId }, channelData: { tenant: { id: tenantId } }, localTimezone: 'Europe/Berlin',
    })
    expect(last().attachments[0].content).toContain('&lt;paid&gt; &amp; done?')
    for (const seen of app.seen) expect(await trusted(seen)).toBe('trusted')
    app.seen.length = 0
    await say({ text: 'again' })
    expect(activities().map(a => a.type)).toEqual(['message'])
  })

  it('in a channel and a group chat comes only with a mention, and names the thread', async () => {
    const first = await say({ in: 'Finance/General', text: 'how many are open?' })
    expect(last()).toMatchObject({ text: '<at>Nexgile Agents</at> how many are open?', conversation: { conversationType: 'channel', isGroup: true, id: expect.stringMatching(new RegExp(`@thread\\.tacv2;messageid=${first.id}$`)) }, channelData: { team: { id: expect.any(String) }, channel: { id: expect.any(String) } } })
    expect(last().entities[0]).toEqual({ type: 'mention', mentioned: { id: DEV_TEAMS_BOT.id, name: 'Nexgile Agents' }, text: '<at>Nexgile Agents</at>' })
    const second = await say({ in: 'Finance/General', text: 'and today?', reply_to: first.id })
    expect(second.conversation).toBe(first.conversation)
    expect(last().replyToId).toBe(first.id)
    app.seen.length = 0
    expect(await say({ in: 'Finance/General', text: 'only us', mention: false })).toMatchObject({ sent: false })
    expect(await say({ in: 'Everybody/General', text: 'hello?' })).toMatchObject({ sent: false, why: 'the app is not installed there' })
    expect(activities()).toEqual([])
    await apps.do('teams', 'bot', { all_messages: true })
    await say({ in: 'Refunds', text: 'only us', mention: false })
    expect(last()).toMatchObject({ text: 'only us', conversation: { conversationType: 'groupChat', name: 'Refunds' } })
  })

  it('is private in a channel when it is written to the bot only', async () => {
    await say({ in: 'Finance/General', text: 'what do I earn?', private: true })
    expect(last()).toMatchObject({ recipient: { id: DEV_TEAMS_BOT.id, isTargeted: true }, text: 'what do I earn?' })
    await apps.do('teams', 'bot', { targeted_messages: false })
    await expect(say({ in: 'Finance/General', text: 'x', private: true })).rejects.toThrow('targeted')
  })

  it('takes 40,000 characters with every kind of letter', async () => {
    await say({ text: LONG_TEXT })
    expect(last().text).toBe(LONG_TEXT)
  })

  it('can be changed, deleted and brought back after the bot began to work', async () => {
    const { id } = await say({ text: 'refund 10 €' })
    await apps.do('teams', 'edit', { person: 'mia', id, text: 'refund 100 €' })
    expect(last()).toMatchObject({ type: 'messageUpdate', id, text: 'refund 100 €', channelData: { eventType: 'editMessage' } })
    await apps.do('teams', 'delete', { person: 'mia', id })
    expect(last()).toMatchObject({ type: 'messageDelete', id, channelData: { eventType: 'softDeleteMessage' } })
    expect(last().text).toBeUndefined()
    await apps.do('teams', 'undelete', { person: 'mia', id })
    expect(last()).toMatchObject({ type: 'messageUpdate', id, channelData: { eventType: 'undeleteMessage' } })
    await expect(apps.do('teams', 'edit', { person: 'victor', id, text: 'x' })).rejects.toThrow('there is no message')
  })

  it('every forged message fails at exactly one rule', async () => {
    const forged = async (kind: string) => {
      await say({ text: 'let me in', forged: kind })
      return trusted(app.seen.at(-1)!)
    }
    expect([await forged('none'), await forged('no_bearer'), await forged('other_bot'), await forged('wrong_issuer'), await forged('ran_out'), await forged('other_service_url'), await forged('not_endorsed'), await forged('other_tenant')])
      .toEqual(['no bearer', 'no bearer', 'audience', 'issuer', 'time', 'service url', 'endorsement', 'tenant'])
    apps.fault({ fault: 'wrong_signature', service: 'teams' })
    await say({ text: 'x' })
    expect(await trusted(app.seen.at(-1)!)).toBe('signature')
    apps.fault({ fault: 'old_signature', service: 'teams' })
    await say({ text: 'x' })
    expect(await trusted(app.seen.at(-1)!)).toBe('time')
    app.seen.length = 0
    apps.fault({ fault: 'sent_twice', service: 'teams' })
    await say({ text: 'x' })
    expect(activities().map(a => a.id)).toEqual([last().id, last().id])
  })

  it('goes nowhere without an address, when the bot is turned off, or from somebody of another company', async () => {
    await apps.do('teams', 'bot', { messaging_endpoint: null })
    expect(await say({ text: 'hello' })).toMatchObject({ sent: false })
    await apps.do('teams', 'bot', { messaging_endpoint: `${app.url}/api/messages`, disabled: true })
    app.seen.length = 0
    await say({ text: 'hello' })
    expect(app.seen).toEqual([])
    expect(await refused(send(named('personal', 'mia').id, { text: 'x' }))).toEqual([403, 'BotDisabledByAdmin'])
    await expect(say({ person: 'otto', text: 'hi' })).rejects.toThrow('is not in this company')
    await apps.do('microsoft', 'guest', { person: 'otto' })
    await apps.do('teams', 'guest', { person: 'otto', in: 'Finance/General' })
    await apps.do('teams', 'bot', { disabled: false })
    await say({ person: 'otto', in: 'Finance/General', text: 'hi' })
    const { id } = last().from
    expect((await call('GET', `/conversations/${encodeURIComponent(last().conversation.id)}/members/${encodeURIComponent(id)}`)).body).toMatchObject({ userRole: 'guest', email: 'otto@northwind.test', userPrincipalName: 'otto_northwind.test#EXT#@fabrikam.test' })
    await expect(apps.do('teams', 'bot', { messaging_endpoint: 'https://bot.example.com/' })).rejects.toThrow('an address of this machine')
  })
})

describe('what the bot writes', () => {
  it('stands in the conversation, can be changed and deleted, and answers in the thread', async () => {
    const { id, conversation } = await say({ in: 'Finance/General', text: 'how many?' })
    const sent = await call('POST', `/conversations/${encodeURIComponent(conversation)}/activities/${id}`, { type: 'message', text: '**12** are open', textFormat: 'markdown' })
    expect(sent.status).toBe(201)
    expect(named('Finance/General').messages.at(-1)).toMatchObject({ id: sent.body.id, from: 'bot', text: '**12** are open', root: id })
    const change = await call('PUT', `/conversations/${encodeURIComponent(conversation)}/activities/${sent.body.id}`, { type: 'message', text: '13' })
    expect([change.status, change.body]).toEqual([200, { id: sent.body.id }])
    expect(named('Finance/General').messages.at(-1)).toMatchObject({ text: '13', edited: true })
    expect((await call('DELETE', `/conversations/${encodeURIComponent(conversation)}/activities/${sent.body.id}`)).status).toBe(200)
    expect(await refused(call('PUT', `/conversations/${encodeURIComponent(conversation)}/activities/${sent.body.id}`, { type: 'message', text: '14' }))).toEqual([404, 'ActivityNotFoundInConversation'])
    // "An agent can't update or delete messages sent by the user"
    expect(await refused(call('PUT', `/conversations/${encodeURIComponent(conversation)}/activities/${id}`, { type: 'message', text: 'x' }))).toEqual([403, 'NotEnoughPermissions'])
    expect(await refused(call('DELETE', `/conversations/${encodeURIComponent(conversation)}/activities/${id}`))).toEqual([403, 'NotEnoughPermissions'])
  })

  it('is refused without a token of the bot', async () => {
    await say({ text: 'x' })
    const id = named('personal', 'mia').id
    const path = `/conversations/${encodeURIComponent(id)}/activities`
    expect((await call('POST', path, { type: 'message', text: 'x' }, 'made-up')).status).toBe(401)
    expect((await call('POST', path, { type: 'message', text: 'x' }, await tokenFor('https://graph.microsoft.com/.default'))).status).toBe(401)
    const other = await tokenFor('https://api.botframework.com/.default', { client_secret: connections.clientSecret }, connections.clientId)
    expect(await refused(call('POST', path, { type: 'message', text: 'x' }, other))).toEqual([401, 'BotNotRegistered'])
    apps.fault({ fault: 'token_ended', service: 'teams' })
    expect((await call('POST', path, { type: 'message', text: 'x' })).status).toBe(401)
    expect((await call('POST', path, { type: 'message', text: 'x' })).status).toBe(401)
  })

  it('is refused where the app is not, and by a person who blocked it', async () => {
    const everybody = conversations().find(c => c.name === 'Everybody/General').id
    expect(await refused(send(everybody, { text: 'x' }))).toEqual([403, 'BotNotInConversationRoster'])
    expect(await refused(send('19:nowhere@thread.v2', { text: 'x' }))).toEqual([404, 'ConversationNotFound'])
    await say({ text: 'x' })
    const id = named('personal', 'mia').id
    await apps.do('teams', 'block', { person: 'mia' })
    expect(await refused(send(id, { text: 'x' }))).toEqual([403, 'ConversationBlockedByUser'])
    await apps.do('teams', 'block', { person: 'mia', on: false })
    expect((await send(id, { text: 'x' })).status).toBe(201)
    app.seen.length = 0
    await apps.do('teams', 'install', { person: 'mia', in: 'Finance/General', remove: true })
    expect(activities().map(a => [a.type, a.action, a.channelData.eventType])).toEqual([['conversationUpdate', undefined, 'teamMemberRemoved'], ['installationUpdate', 'remove', 'teamMemberRemoved']])
    expect(await refused(send(named('Finance/Invoices').id, { text: 'x' }))).toEqual([403, 'BotNotInConversationRoster'])
  })

  it('is refused when it is empty, too long, of an unknown kind, or mentions somebody who is not in the text', async () => {
    await say({ text: 'x' })
    const { id } = named('personal', 'mia')
    for (const body of [{}, { text: 7 }, { text: 'x', textFormat: 'html' }, { text: 'x', attachments: [{ contentType: 'application/x-nothing' }] }, { type: 'event', name: 'x' }, { text: 'hi', entities: [{ type: 'mention', text: '<at>Mia</at>', mentioned: { id: 'member@acme.test', name: 'Mia' } }] }]) expect(await refused(send(id, body))).toEqual([400, 'Bad Argument'])
    expect(await refused(ask(`${last().serviceUrl}v3/conversations/${encodeURIComponent(id)}/activities`, 'POST', 'no JSON', { ...bearer(access), 'content-type': 'application/json' }))).toEqual([400, 'Bad Argument'])
    expect(await refused(send(id, { text: 'x'.repeat(52_000) }))).toEqual([413, 'MessageSizeTooBig'])
    expect((await send(id, { text: 'x'.repeat(40_000) })).status).toBe(201)
    expect((await send(id, { text: 'Hi <at>Mia</at>', entities: [{ type: 'mention', text: '<at>Mia</at>', mentioned: { id: 'member@acme.test', name: 'Mia' } }] })).status).toBe(201)
  })

  it('with a text and a card becomes two messages, and no id comes back', async () => {
    await say({ text: 'x' })
    const { id } = named('personal', 'mia')
    const sent = await send(id, { text: 'Here it is', attachments: [card([{ type: 'TextBlock', text: 'Refund' }])] })
    expect([sent.status, sent.body]).toEqual([201, {}])
    expect(named('personal', 'mia').messages.slice(-2).map((m: any) => [m.text, m.attachments?.length])).toEqual([['Here it is', undefined], ['', 1]])
  })

  it('is told to wait after 7 in a second, and after 60 in half a minute', async () => {
    const calm = await startFakeApps({ port: 0, now: () => new Date('2026-12-28T10:00:00Z') })
    try {
      await calm.do('teams', 'install', { person: 'mia' })
      const token = (await ask(`${calm.at('login.microsoftonline.com')}/${tenantId}/oauth2/v2.0/token`, 'POST', form({ grant_type: 'client_credentials', client_id: bot.clientId, client_secret: bot.clientSecret, scope: 'https://api.botframework.com/.default' }))).body.access_token
      const id = calm.state('teams').conversations.find((c: any) => c.person === 'mia').id
      const one = () => ask(`${calm.at('smba.trafficmanager.net')}/emea/${tenantId}/v3/conversations/${encodeURIComponent(id)}/activities`, 'POST', { type: 'message', text: 'x' }, bearer(token))
      const first = []
      for (let i = 0; i < 8; i++) first.push(await one())
      expect(first.map(g => g.status)).toEqual([201, 201, 201, 201, 201, 201, 201, 429])
      expect(first.at(-1)!.body.error.code).toBe('Throttled')
      expect(Number(first.at(-1)!.headers.get('retry-after'))).toBeGreaterThanOrEqual(1)
      await calm.forward(1000)
      expect((await one()).status).toBe(201)
      calm.limits(false)
      for (let i = 0; i < 20; i++) expect((await one()).status).toBe(201)
    } finally {
      await calm.stop()
    }
  })

  it('answers 412, 429 and 502 when a message is changed, and the last text gets there after that', async () => {
    await say({ text: 'x' })
    const { id } = named('personal', 'mia')
    const sent = (await send(id, { text: 'one' })).body.id
    const change = (text: string) => call('PUT', `/conversations/${encodeURIComponent(id)}/activities/${sent}`, { type: 'message', text })
    await apps.do('teams', 'crowded')
    expect(await refused(change('two'))).toEqual([412, 'PreconditionFailed'])
    apps.fault({ fault: 'limit_429', service: 'teams', method: 'PUT', retry_after: 3 })
    const wait = await change('two')
    expect([wait.status, wait.headers.get('retry-after')]).toEqual([429, '3'])
    apps.fault({ fault: 'error_500', service: 'teams', method: 'PUT' })
    expect(await refused(change('two'))).toEqual([502, 'ServiceError'])
    expect((await change('three')).status).toBe(200)
    expect(named('personal', 'mia').messages.at(-1).text).toBe('three')
  })

  it('can go to one person only, in front of everybody', async () => {
    await say({ in: 'Refunds', text: 'my salary?' })
    const id = named('Refunds').id
    const path = `/conversations/${encodeURIComponent(id)}/activities?isTargetedActivity=true`
    const sent = await call('POST', path, { type: 'message', text: 'only for you', recipient: { id: teamsUser(person('mia')) } })
    expect(sent.status).toBe(201)
    expect(named('Refunds').messages.at(-1)).toMatchObject({ only: 'mia', text: 'only for you' })
    expect(await refused(call('POST', path, { type: 'message', text: 'x' }))).toEqual([400, 'Bad Argument'])
    expect(await refused(call('POST', path, { type: 'message', text: 'x', recipient: { id: teamsUser(person('victor')) } }))).toEqual([400, 'Bad Argument'])
    expect((await call('POST', path, { type: 'message', text: 'x' })).text).toContain('recipient of a targeted message is missing')
    expect(await refused(call('PUT', `/conversations/${encodeURIComponent(id)}/activities/${sent.body.id}?isTargetedActivity=true`, { type: 'message', text: 'x', recipient: { id: teamsUser(person('mia')) } }))).toEqual([400, 'Bad Argument'])
    await expect(apps.do('teams', 'react', { person: 'mia', id: sent.body.id })).resolves.toMatchObject({ sent: true })
    await apps.forward(25 * 3_600_000)
    access = await tokenFor('https://api.botframework.com/.default')
    expect(await refused(call('PUT', `/conversations/${encodeURIComponent(id)}/activities/${sent.body.id}`, { type: 'message', text: 'x' }))).toEqual([404, 'ActivityNotFoundInConversation'])
  })

  it('can begin a chat with a person who has the app, and a thread in a channel', async () => {
    const start = (body: Record<string, unknown>) => call('POST', '/conversations', { bot: { id: DEV_TEAMS_BOT.id }, tenantId, ...body })
    expect(await refused(start({ members: [{ id: entraId(person('victor')) }] }))).toEqual([403, 'ForbiddenOperationException'])
    await apps.do('teams', 'install', { person: 'victor' })
    const chat = await start({ members: [{ id: entraId(person('victor')) }] })
    expect(chat).toMatchObject({ status: 201, body: { id: named('personal', 'victor').id } })
    expect(await refused(start({ members: [{ id: entraId(person('victor')) }], tenantId: DEV_ENTRA.otherTenantId }))).toEqual([403, 'ForbiddenOperationException'])
    expect(await refused(start({ members: [{ id: '29:1nobody' }] }))).toEqual([403, 'ForbiddenOperationException'])
    expect(await refused(start({ members: [] }))).toEqual([400, 'Bad Argument'])
    const channel = named('Finance/Invoices').id
    const thread = await start({ isGroup: true, channelData: { channel: { id: channel } }, activity: { type: 'message', text: 'A new month' } })
    expect(thread.body).toEqual({ id: `${channel};messageid=${thread.body.activityId}`, activityId: expect.any(String) })
    expect((await send(thread.body.id, { text: 'and more' })).status).toBe(201)
    expect(named('Finance/Invoices').messages.map((m: any) => m.root)).toEqual([thread.body.activityId, thread.body.activityId])
  })
})

describe('text that grows', () => {
  const stream = (conversation: string, type: 'typing' | 'message', text: string, info: Record<string, unknown>) => send(conversation, { type, text, entities: [{ type: 'streaminfo', ...info }] })

  it('begins with a sign of work, grows, and ends as a message with a card', async () => {
    apps.limits(false)
    const { conversation } = await say({ text: 'x' })
    const first = await stream(conversation, 'typing', 'Reading the invoices …', { streamType: 'informative', streamSequence: 1 })
    expect(first.status).toBe(201)
    const streamId = first.body.id
    expect((await stream(conversation, 'typing', 'Two', { streamId, streamType: 'streaming', streamSequence: 2 })).status).toBe(202)
    expect((await stream(conversation, 'typing', 'Two are', { streamId, streamType: 'streaming', streamSequence: 4 })).body).toEqual({})
    const late = await stream(conversation, 'typing', 'Two a', { streamId, streamType: 'streaming', streamSequence: 3 })
    expect([late.status, late.body.error.code]).toEqual([202, 'ContentStreamSequenceOrderPreConditionFailed'])
    expect(await refused(stream(conversation, 'typing', 'Three', { streamId, streamType: 'streaming', streamSequence: 5 }))).toEqual([403, 'ContentStreamNotAllowed'])
    expect((await send(conversation, { text: 'Two are open.', attachments: [card([{ type: 'TextBlock', text: 'Sources' }])], entities: [{ type: 'streaminfo', streamId, streamType: 'final' }] })).status).toBe(202)
    expect(named('personal', 'mia').messages.at(-1)).toMatchObject({ id: streamId, text: 'Two are open.', stream: 'closed', attachments: [{ contentType: 'application/vnd.microsoft.card.adaptive' }] })
    expect(await refused(stream(conversation, 'typing', 'Two are open. And', { streamId, streamType: 'streaming', streamSequence: 6 }))).toEqual([403, 'ContentStreamNotAllowed'])
  })

  it('is refused in a wrong order, without a text, faster than once a second, and after ten minutes', async () => {
    const { conversation } = await say({ text: 'x' })
    expect(await refused(stream(conversation, 'typing', '', { streamType: 'informative', streamSequence: 1 }))).toEqual([400, 'BadRequest'])
    expect(await refused(stream(conversation, 'typing', 'x', { streamType: 'streaming', streamSequence: 2 }))).toEqual([400, 'BadRequest'])
    expect(await refused(stream(conversation, 'message', 'x', { streamType: 'final' }))).toEqual([400, 'BadRequest'])
    expect(await refused(stream(conversation, 'typing', 'x', { streamType: 'streaming', streamSequence: 1, streamId: '1' }))).toEqual([400, 'BadRequest'])
    const { id: streamId } = (await stream(conversation, 'typing', 'a', { streamType: 'streaming', streamSequence: 1 })).body
    const fast = []
    for (let i = 2; i < 8; i++) fast.push((await stream(conversation, 'typing', 'a'.repeat(i), { streamId, streamType: 'streaming', streamSequence: i })).status)
    expect(fast).toContain(429)
    expect(await refused(stream(conversation, 'message', 'aaaaaaaaaaa', { streamId, streamType: 'final', streamSequence: 9 }))).toEqual([400, 'BadRequest'])
    await apps.forward(11 * 60_000)
    expect(await refused(stream(conversation, 'message', 'aaaaaaaaaaa', { streamId, streamType: 'final' }))).toEqual([403, 'ContentStreamNotAllowed'])
  })
})

describe('cards', () => {
  const buttons = [{ type: 'Action.Submit', title: 'Approve', data: { yes: true, case: 'R-1' } }, { type: 'Action.Execute', title: 'Decline', verb: 'decline', data: { case: 'R-1' } }, { type: 'Action.OpenUrl', title: 'Open', url: 'https://console.example.test/r/1' }]
  const asked = async (inside: Record<string, unknown> = {}) => {
    await say({ text: 'x' })
    const { id } = named('personal', 'mia')
    return (await send(id, { attachments: [card([{ type: 'TextBlock', text: 'Refund 120 €?' }, { type: 'Input.Text', id: 'why' }], { actions: buttons, ...inside })] })).body.id as string
  }

  it('a press comes as a message with the data and what was written in the fields', async () => {
    const id = await asked()
    await apps.do('teams', 'press', { person: 'mia', id, button: 'Approve', inputs: { why: 'he paid twice' } })
    expect(last()).toMatchObject({ type: 'message', replyToId: id, value: { yes: true, case: 'R-1', why: 'he paid twice' }, from: { aadObjectId: entraId(person('mia')) } })
    expect(last().text).toBeUndefined()
    expect(await apps.do('teams', 'press', { person: 'mia', id, button: 'Open' })).toEqual({ opens: 'https://console.example.test/r/1' })
    await expect(apps.do('teams', 'press', { person: 'mia', id, button: 'Nothing' })).rejects.toThrow('there is "Approve", "Decline", "Open"')
    await expect(apps.do('teams', 'press', { person: 'victor', id, button: 'Approve' })).rejects.toThrow('does not see')
  })

  it('a press of Action.Execute waits for the new card, and shows what went wrong', async () => {
    const id = await asked()
    app.answers = seen => (seen.body.type === 'invoke' ? Response.json({ statusCode: 200, type: 'application/vnd.microsoft.card.adaptive', value: { type: 'AdaptiveCard', version: '1.4', body: [{ type: 'TextBlock', text: 'Declined by Mia' }] } }) : new Response())
    expect(await apps.do('teams', 'press', { person: 'mia', id, button: 'decline' })).toMatchObject({ sent: true, client: 'shows the new card' })
    expect(last()).toMatchObject({ type: 'invoke', name: 'adaptiveCard/action', value: { action: { type: 'Action.Execute', verb: 'decline', data: { case: 'R-1', why: '' } }, trigger: 'manual' } })
    expect(named('personal', 'mia').messages.at(-1).attachments[0].content.body[0].text).toBe('Declined by Mia')
    const second = await asked()
    app.answers = seen => (seen.body.type === 'invoke' ? Response.json({ statusCode: 200, type: 'application/vnd.microsoft.activity.message', value: 'Somebody was faster' }) : new Response())
    expect(await apps.do('teams', 'press', { person: 'mia', id: second, button: 'Decline' })).toMatchObject({ client: 'says: Somebody was faster' })
    app.answers = () => new Response('oops', { status: 500 })
    expect(await apps.do('teams', 'press', { person: 'mia', id: second, button: 'Decline' })).toMatchObject({ client: 'Something went wrong. Please try again.' })
  })

  it('one that Teams does not show is refused, with the place', async () => {
    await say({ text: 'x' })
    const { id } = named('personal', 'mia')
    const wrong = async (attachment: unknown) => {
      const got = await send(id, { attachments: [attachment] })
      return got.body.error?.message as string | undefined
    }
    expect(await wrong(card([], { version: '1.6' }))).toContain('up to 1.5')
    expect(await wrong(card([{ type: 'Video' }]))).toContain('body[0]: "Video" is no element')
    expect(await wrong(card([{ type: 'Container', items: [{ type: 'TextBlock' }] }]))).toContain('body[0].items[0]: text')
    expect(await wrong(card([{ type: 'Input.Text' }]))).toContain('an input has an id')
    expect(await wrong(card([{ type: 'Input.Text', id: 'a' }, { type: 'Input.Date', id: 'a' }]))).toContain('is there twice')
    expect(await wrong(card([], { version: '1.3', actions: [{ type: 'Action.Execute' }] }))).toContain('needs version 1.4')
    expect(await wrong(card([], { actions: [{ type: 'Action.OpenUrl', url: 'nowhere' }] }))).toContain('actions[0]: url')
    expect(await wrong({ contentType: 'application/vnd.microsoft.card.adaptive', content: { type: 'message' } })).toContain('type AdaptiveCard')
    expect(cardProblem({ type: 'AdaptiveCard', version: '1.5', body: [{ type: 'Table', columns: [{ width: 1 }], rows: [{ type: 'TableRow', cells: [{ type: 'TableCell', items: [{ type: 'TextBlock', text: 'a' }] }] }] }, { type: 'ColumnSet', columns: [{ items: [{ type: 'FactSet', facts: [{ title: 'a', value: 'b' }] }] }] }] })).toBeNull()
  })
})

describe('files', () => {
  const certified = async () => {
    const certificate = madeUpCertificate()
    await apps.do('microsoft', 'certificate', { app: 'bot', pem: certificate.certificate })
    return tokenFor('https://fabrikam-my.sharepoint.com/.default', signedInWith(certificate, bot.clientId, tenantId, Date.now()))
  }

  it('a file of a person is read with a token that a certificate got, and with no other', async () => {
    await say({ text: 'please read', files: [{ name: 'invoice.pdf', text: 'Total 120 €' }] })
    const file = last().attachments[0]
    expect(file).toMatchObject({ contentType: 'application/vnd.microsoft.teams.file.download.info', name: 'invoice.pdf', content: { fileType: 'pdf', uniqueId: expect.any(String) } })
    const url = file.content.downloadUrl
    expect((await ask(url)).status).toBe(401)
    expect((await ask(url, 'GET', undefined, bearer(await tokenFor('https://fabrikam-my.sharepoint.com/.default')))).status).toBe(401)
    expect((await ask(url, 'GET', undefined, bearer(access))).status).toBe(401)
    const token = await certified()
    const got = await ask(url, 'GET', undefined, bearer(token))
    expect([got.status, got.text]).toEqual([200, 'Total 120 €'])
    await apps.forward(11 * 60_000)
    expect((await ask(url, 'GET', undefined, bearer(token))).status).toBe(404)
    // As it is until 1 March 2027
    await apps.do('teams', 'bot', { file_tokens: 'not_yet' })
    await say({ text: '', files: [{ name: 'a.txt', text: 'x' }] })
    expect((await ask(last().attachments[0].content.downloadUrl)).text).toBe('x')
  })

  it('comes only in a chat with one person; a picture comes everywhere', async () => {
    await say({ in: 'Finance/General', text: 'read', files: [{ name: 'a.pdf', text: 'x' }, { name: 'photo.png', base64: 'iVBORw0KGgo=' }] })
    expect(last().attachments.map((a: any) => a.contentType)).toEqual(['image/*', 'text/html'])
    const url = last().attachments[0].contentUrl
    expect((await ask(url)).status).toBe(401)
    const got = await ask(url, 'GET', undefined, bearer(access))
    expect([got.status, got.headers.get('content-type'), got.bytes.byteLength]).toEqual([200, 'image/png', 8])
  })

  it('of the bot: it asks, the person agrees, it uploads, and shows the file', async () => {
    await say({ text: 'write a letter' })
    const { id: conversation } = named('personal', 'mia')
    const bytes = Buffer.alloc(700_000, 'letter ')
    const offer = (name = 'letter.docx') => send(conversation, { attachments: [{ contentType: 'application/vnd.microsoft.teams.card.file.consent', name, content: { description: 'The letter', sizeInBytes: bytes.length, acceptContext: { file: 7 }, declineContext: { file: 7 } } }] })
    const id = (await offer()).body.id
    await apps.do('teams', 'file', { person: 'mia', id, accept: true })
    expect(last()).toMatchObject({ type: 'invoke', name: 'fileConsent/invoke', replyToId: id, value: { type: 'fileUpload', action: 'accept', context: { file: 7 }, uploadInfo: { name: 'letter.docx', fileType: 'docx', tenantId } } })
    const { uploadUrl, contentUrl, uniqueId, fileType } = last().value.uploadInfo
    const put = (from: number, to: number, token: string | null) => ask(uploadUrl, 'PUT', bytes.subarray(from, to), { ...(token === null ? {} : bearer(token)), 'content-range': `bytes ${from}-${to - 1}/${bytes.length}` })
    expect((await put(0, 327_680, null)).status).toBe(401)
    const token = await certified()
    const first = await put(0, 327_680, token)
    expect([first.status, first.body.nextExpectedRanges]).toEqual([202, [`327680-${bytes.length - 1}`]])
    expect((await put(0, 327_680, token)).status).toBe(416)
    expect((await put(327_680, bytes.length, token)).status).toBe(201)
    expect(apps.state('teams').files).toEqual([{ unique_id: uniqueId, name: 'letter.docx', size: bytes.length, sha256: new Bun.CryptoHasher('sha256').update(bytes).digest('hex') }])
    const info = { contentType: 'application/vnd.microsoft.teams.card.file.info', contentUrl, name: 'letter.docx', content: { uniqueId, fileType } }
    expect((await send(conversation, { attachments: [info] })).status).toBe(201)
    expect(await refused(send(conversation, { attachments: [{ ...info, content: { uniqueId: 'nothing', fileType } }] }))).toEqual([400, 'Bad Argument'])
    await expect(apps.do('teams', 'file', { person: 'mia', id, accept: true })).rejects.toThrow('answered already')
    await apps.do('teams', 'file', { person: 'mia', id: (await offer('b.docx')).body.id, accept: false })
    expect(last().value).toEqual({ type: 'fileUpload', action: 'decline', context: { file: 7 } })
    expect(await refused(send(named('Refunds').id, { attachments: [{ contentType: 'application/vnd.microsoft.teams.card.file.consent', name: 'a', content: { sizeInBytes: 1 } }] }))).toEqual([400, 'Bad Argument'])
  })
})

describe('who is there', () => {
  it('300 people come in pages, one by one, and with their address', async () => {
    await apps.do('teams', 'members', { in: 'Finance/General', people: 300 })
    await say({ in: 'Finance/General', text: 'x' })
    const id = encodeURIComponent(named('Finance/General').id)
    const first = await call('GET', `/conversations/${id}/pagedmembers?pageSize=200`)
    const second = await call('GET', `/conversations/${id}/pagedmembers?pageSize=200&continuationToken=${encodeURIComponent(first.body.continuationToken)}`)
    expect([first.body.members.length, second.body.members.length, second.body.continuationToken]).toEqual([200, 100, undefined])
    // "Minimum page size: 50"
    expect((await call('GET', `/conversations/${id}/pagedmembers?pageSize=2`)).body.members).toHaveLength(50)
    expect((await call('GET', `/conversations/${id}/members/${entraId(person('mia'))}`)).body).toMatchObject({ id: teamsUser(person('mia')), email: 'member@acme.test', userPrincipalName: 'member@acme.test', aadObjectId: entraId(person('mia')), tenantId, userRole: 'user' })
    expect(await refused(call('GET', `/conversations/${id}/members/nobody`))).toEqual([404, 'MemberNotFoundInConversation'])
    const team = last().channelData.team.id
    expect((await call('GET', `/teams/${encodeURIComponent(team)}`)).body).toMatchObject({ name: 'Finance', memberCount: 300, channelCount: 2 })
    expect((await call('GET', `/teams/${encodeURIComponent(team)}/conversations`)).body.conversations).toEqual([{ id: team, type: 'standard' }, { id: expect.any(String), name: 'Invoices', type: 'standard' }])
  })
})

describe('a sign-in without a second password', () => {
  const signIn = (inside: Record<string, unknown> = {}) => ({ attachments: [{ contentType: 'application/vnd.microsoft.card.oauth', content: { text: 'Sign in', connectionName: 'nexgile', tokenExchangeResource: { id: 'r1', uri: `api://botid-${bot.clientId}` }, buttons: [{ type: 'signin', title: 'Sign in', value: 'https://console.example.test/link' }], ...inside } }] })
  const invoked = () => activities('invoke').filter(a => a.name === 'signin/tokenExchange')

  it('the client sends a token of the person for the app by itself, and the app gets one for Graph with it', async () => {
    await say({ text: 'x' })
    const { id } = named('personal', 'mia')
    await send(id, signIn())
    await until(() => invoked().length === 1, 'signin/tokenExchange')
    const { value } = invoked()[0]
    expect(value).toMatchObject({ id: 'r1', connectionName: 'nexgile' })
    expect(JSON.parse(Buffer.from(value.token.split('.')[1], 'base64url').toString())).toMatchObject({ aud: bot.clientId, tid: tenantId, oid: entraId(person('mia')), preferred_username: 'member@acme.test', scp: 'access_as_user' })
    await until(() => named('personal', 'mia').messages.at(-1).client !== undefined, 'the client')
    expect(named('personal', 'mia').messages.at(-1).client).toContain('signed in')
    const exchange = () => ask(`${apps.at('login.microsoftonline.com')}/${tenantId}/oauth2/v2.0/token`, 'POST', form({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', client_id: bot.clientId, client_secret: bot.clientSecret, assertion: value.token, requested_token_use: 'on_behalf_of', scope: 'https://graph.microsoft.com/User.Read' }))
    expect((await exchange()).body).toMatchObject({ error: 'invalid_grant', suberror: 'consent_required' })
    await apps.do('microsoft', 'app', { app: 'bot', agreed_for_everybody: ['User.Read'] })
    const access = (await exchange()).body.access_token
    expect((await ask(`${apps.at('graph.microsoft.com')}/v1.0/me`, 'GET', undefined, bearer(access))).body.mail).toBe('member@acme.test')
    // A token for the bot opens nothing else
    expect((await ask(`${apps.at('graph.microsoft.com')}/v1.0/me`, 'GET', undefined, bearer(value.token))).status).toBe(401)
  })

  it('falls back to the button when the company or the bot does not take part, and is refused in a channel', async () => {
    await say({ text: 'x' })
    const { id } = named('personal', 'mia')
    const client = async (body: Record<string, unknown>) => {
      const sent = await send(id, body)
      await until(() => named('personal', 'mia').messages.find((m: any) => m.id === sent.body.id).client !== undefined, 'the client')
      return named('personal', 'mia').messages.at(-1).client as string
    }
    app.answers = seen => new Response(null, { status: seen.body.type === 'invoke' ? 412 : 200 })
    expect(await client(signIn())).toContain('the bot did not take the token')
    expect(await client(signIn({ tokenExchangeResource: { id: 'r1', uri: 'api://other' } }))).toContain('names no tokenExchangeResource')
    await apps.do('teams', 'bot', { sign_in_without_password: false })
    expect(await client(signIn())).toContain('does not allow')
    expect(await refused(send(named('Finance/General').id, signIn()))).toEqual([400, 'Bad Argument'])
  })
})

describe('what is wrong in a call', () => {
  const GROWS = 'application/vnd.microsoft.teams'
  const at = (id: string) => `/conversations/${encodeURIComponent(id)}`

  it('is named for a message', async () => {
    await apps.do('teams', 'bot', { supports_files: true })
    await say({ text: 'x' })
    const { id } = named('personal', 'mia')
    const channel = named('Finance/General').id
    const mine = (await send(id, { text: 'mine' })).body.id
    const row = (what: string, body: Record<string, unknown>, says: string): Wrong => [what, () => send(id, { text: 'x', ...body }), 400, says]
    const file = (what: string, kind: string, attachment: Record<string, unknown>, says: string) => row(what, { attachments: [{ contentType: `${GROWS}.${kind}`, ...attachment }] }, says)
    apps.limits(false)
    expect(await notRefused([
      ['a thread that is not there', () => send(`${channel};messageid=1`, { text: 'x' }), 404, 'ConversationNotFound'],
      ['a thread in a chat', () => send(`${id};messageid=${mine}`, { text: 'x' }), 404, 'ConversationNotFound'],
      ['an answer to nothing', () => call('POST', `${at(id)}/activities/1`, { type: 'message', text: 'x' }), 404, 'ActivityNotFoundInConversation'],
      row('a sign-in without a connection', { attachments: [{ contentType: 'application/vnd.microsoft.card.oauth', content: {} }] }, 'has a connectionName'),
      file('a file without its size', 'card.file.consent', { name: 'a.txt', content: {} }, 'a content with sizeInBytes'),
      file('a file without its address', 'card.file.info', { name: 'a.txt', content: { uniqueId: 'x' } }, 'has a contentUrl'),
      row('a mention of nobody', { entities: [{ type: 'mention', text: 'x' }] }, 'mentioned with an id'),
      ['a message to one person, in a chat of two', () => call('POST', `${at(id)}/activities?isTargetedActivity=true`, { type: 'message', text: 'x', recipient: { id: teamsUser(person('mia')) } }), 400, 'goes to a group chat or a channel'],
      ['a message that becomes a sign of typing', () => call('PUT', `${at(id)}/activities/${mine}`, { type: 'typing' }), 400, 'A message is replaced by a message'],
      ['an address of another company', () => ask(`${apps.at('smba.trafficmanager.net')}/emea/${DEV_ENTRA.otherTenantId}/v3${at(id)}/members`, 'GET', undefined, bearer(access)), 404, 'does not begin with the serviceUrl'],
      ['members in pages of nothing', () => call('GET', `${at(id)}/pagedmembers?pageSize=0`), 400, 'pageSize is a whole number'],
      ['members from a place that is none', () => call('GET', `${at(id)}/pagedmembers?continuationToken=x`), 400, 'Invalid continuation token'],
      ['an address that is not there', () => call('GET', '/nothing'), 404, 'There is no GET'],
      ['a team that is not there', () => call('GET', '/teams/19%3Anone%40thread.tacv2'), 404, 'Team not found'],
      ['a team without the app', () => call('GET', `/teams/${encodeURIComponent(named('Everybody/General').id)}`), 403, 'BotNotInConversationRoster'],
      ['a picture that is not there', () => call('GET', '/attachments/none'), 404, 'The attachment was not found'],
    ])).toEqual([])
    expect(named('personal', 'mia').messages.at(-1)).toMatchObject({ id: mine, text: 'mine' })
  })

  it('is named for text that grows', async () => {
    await say({ text: 'x' })
    await say({ in: 'Refunds', text: 'x' })
    const [{ id }, group] = [named('personal', 'mia'), named('Refunds')]
    const grow = (conversation: string, body: Record<string, unknown>, info: Record<string, unknown>) => send(conversation, { type: 'typing', text: 'One', entities: [{ type: 'streaminfo', ...info }], ...body })
    const row = (what: string, body: Record<string, unknown>, info: Record<string, unknown>, says: string, status = 400, to = id): Wrong => [what, () => grow(to, body, info), status, says]
    apps.limits(false)
    const streamId = (await grow(id, {}, { streamType: 'streaming', streamSequence: 1 })).body.id
    const next = { streamId, streamType: 'streaming' }
    expect(await notRefused([
      row('a kind that is not there', {}, { streamType: 'slow', streamSequence: 1 }, 'streamType is'),
      row('a message in the middle', { type: 'message' }, { streamType: 'streaming', streamSequence: 1 }, 'Only the final activity'),
      row('in a group, to no message', {}, { streamType: 'streaming', streamSequence: 1 }, 'replyToId is required', 400, group.id),
      row('the end of nothing', { type: 'message' }, { streamType: 'final' }, 'streamId is required'),
      row('an end with another text', { type: 'message', text: 'Two' }, { streamId, streamType: 'final' }, 'should contain the previously streamed content', 403),
      row('a step without its number', {}, next, 'streamSequence is a whole number'),
      row('more than 100 kB', { text: `One${'x'.repeat(52_000)}` }, { ...next, streamSequence: 2 }, 'Message size too large', 403),
    ])).toEqual([])
  })

  it('is named for a new conversation', async () => {
    await say({ text: 'x' })
    const row = (what: string, body: Record<string, unknown>, says: string, status = 400): Wrong => [what, () => call('POST', '/conversations', { bot: { id: DEV_TEAMS_BOT.id }, ...body }), status, says]
    const channel = (id: string, more = {}) => ({ isGroup: true, channelData: { channel: { id } }, activity: { type: 'message', text: 'x' }, ...more })
    expect(await notRefused([
      row('in a channel that is not there', channel('19:none@thread.tacv2'), 'ConversationNotFound', 404),
      row('in a team without the app', channel(named('Everybody/General').id), 'BotNotInConversationRoster', 403),
      row('without a first message', channel(named('Finance/General').id, { activity: undefined }), 'begins with an activity'),
      row('without the company', { members: [{ id: entraId(person('mia')) }] }, 'the tenant is missing'),
    ])).toEqual([])
  })
})
