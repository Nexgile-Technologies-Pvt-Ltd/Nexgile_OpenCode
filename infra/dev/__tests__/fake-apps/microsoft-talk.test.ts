/** Messages of Teams over Microsoft Graph, made up (BAS-3, #1982). The documents are named in `infra/dev/fake-apps/microsoft/talk.ts`. */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { DEV_ENTRA, entraId, PEOPLE, startFakeApps, type FakeApps } from '../../fake-apps.ts'
import { graphOf, refusal } from './graph-help.ts'
import { startApp, type TestApp } from './help.ts'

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
const { asPerson, asApp, call } = graphOf(() => apps)
let mia = ''
beforeEach(async () => {
  apps.reset()
  apps.limits(false)
  app.seen.length = 0
  await apps.do('microsoft', 'app', { agreed_for_everybody: ['ChannelMessage.Read.All'] })
  mia = await asPerson('mia', 'Team.ReadBasic.All', 'Channel.ReadBasic.All', 'ChannelMessage.Send', 'ChannelMessage.Read.All', 'ChatMessage.Send', 'Chat.ReadWrite')
})
const get = (path: string, access = mia) => call(access, 'GET', path)
const post = (path: string, body: unknown, access = mia) => call(access, 'POST', path, body)
const said = () => (apps.state('teams').conversations as any[]).flatMap(p => p.messages.map((m: any) => [m.from, m.text]))
const user = (key: string) => entraId(PEOPLE.find(p => p.key === key)!)
const text = (content: string) => ({ body: { content } })
const channel = async (name = 'Invoices', team = 'Finance') => {
  const { id } = (await get('/me/joinedTeams')).body.value.find((t: any) => t.displayName === team)
  return `/teams/${id}/channels/${(await get(`/teams/${id}/channels`)).body.value.find((p: any) => p.displayName === name).id}`
}
const refunds = async () => `/chats/${(await get('/me/chats')).body.value.find((p: any) => p.topic === 'Refunds').id}`
const member = (key: string, more = {}) => ({ '@odata.type': '#microsoft.graph.aadUserConversationMember', roles: ['owner'], 'user@odata.bind': `https://graph.microsoft.com/v1.0/users('${user(key)}')`, ...more })

describe('a message', () => {
  it('goes into a channel and under another one, in the name of the person', async () => {
    const at = await channel()
    const made = await post(`${at}/messages`, text('Month end is done'))
    expect(made).toMatchObject({ status: 201, body: { replyToId: null, from: { user: { id: user('mia'), displayName: 'Mia Member' } }, body: { contentType: 'text', content: 'Month end is done' } } })
    const answer = await post(`${at}/messages/${made.body.id}/replies`, { body: { contentType: 'html', content: '<b>Thanks</b> &amp; bye' } })
    expect(answer).toMatchObject({ status: 201, body: { replyToId: made.body.id } })
    expect((await get(`${at}/messages`)).body.value.map((m: any) => m.id)).toEqual([made.body.id])
    expect((await get(`${at}/messages/${made.body.id}/replies`)).body.value.map((m: any) => m.body.content)).toEqual(['<b>Thanks</b> &amp; bye'])
    expect(said()).toEqual([['mia', 'Month end is done'], ['mia', 'Thanks & bye']])
    expect(await refusal(post(`${at}/messages/1/replies`, text('x')))).toEqual([404, 'NotFound'])
  })

  it('goes into a chat; a new one is made for a group, and only once for two', async () => {
    expect((await post(`${await refunds()}/messages`, text('hello'))).status).toBe(201)
    const two = () => post('/chats', { chatType: 'oneOnOne', members: [member('mia'), member('adam')] })
    const first = await two()
    expect(first).toMatchObject({ status: 201, body: { chatType: 'oneOnOne', topic: null } })
    expect((await two()).body.id).toBe(first.body.id)
    await post(`/chats/${first.body.id}/messages`, text('just you'))
    const adam = await asPerson('adam', 'Chat.Read')
    expect((await get(`/chats/${first.body.id}/messages`, adam)).body.value[0].body.content).toBe('just you')
    const group = await post('/chats', { chatType: 'group', topic: 'Audit', members: [member('mia'), member('adam'), member('nora')] })
    expect((await get('/me/chats?$expand=members', adam)).body.value.map((c: any) => [c.topic, c.members.length])).toEqual([[null, 2], ['Audit', 3]])
    expect(await refusal(get(`/chats/${group.body.id}/messages`, await asPerson('eddie', 'Chat.Read')))).toEqual([403, 'Forbidden'])
  })

  it('a chat without the one who makes it, with a title for two, with an unknown person', async () => {
    expect(await refusal(post('/chats', { chatType: 'group', topic: 'x', members: [member('adam'), member('nora')] }))).toEqual([403, 'Forbidden'])
    const wrong: Record<string, unknown>[] = [{ chatType: 'oneOnOne', topic: 'x' }, { chatType: 'pair' }, { members: 'mia' }, { members: [member('mia'), member('mia')] }, { members: [member('mia')] }, { members: [member('mia'), member('adam', { roles: [] })] }, { members: [member('mia'), { ...member('adam'), 'user@odata.bind': 'https://graph.microsoft.com/v1.0/users(\'made-up\')' }] }, { members: [member('mia'), member('adam'), member('nora')], chatType: 'oneOnOne' }]
    for (const more of wrong) expect(await refusal(post('/chats', { chatType: 'group', members: [member('mia'), member('adam')], ...more }))).toEqual([400, 'BadRequest'])
  })

  it('mentions a person only when the text and the list of mentions belong together', async () => {
    const at = await channel()
    const mention = { id: 0, mentionText: 'Adam', mentioned: { user: { id: user('adam'), displayName: 'Adam Admin' } } }
    const html = (content: string) => ({ contentType: 'html', content })
    expect((await post(`${at}/messages`, { body: html('<at id="0">Adam</at> please look'), mentions: [mention] })).body.mentions).toHaveLength(1)
    const card = { id: 'a1', contentType: 'application/vnd.microsoft.card.adaptive', content: JSON.stringify({ type: 'AdaptiveCard', version: '1.4', body: [{ type: 'TextBlock', text: 'Invoice 4711' }] }) }
    expect((await post(`${at}/messages`, { body: html('<attachment id="a1"></attachment>'), attachments: [card] })).status).toBe(201)
    const wrong = [{ body: html('no mark'), mentions: [mention] }, { body: html('<at id="1">Adam</at>') }, { body: { contentType: 'text', content: '<at id="0">Adam</at>' }, mentions: [mention] }, { body: html('x'), attachments: [card] }, {}, { body: {} }, { body: { content: '  ' } }, { body: { content: 'x', contentType: 'markdown' } }, { body: html('x'), mentions: 'Adam' }]
    for (const body of wrong) expect(await refusal(post(`${at}/messages`, body))).toEqual([400, 'BadRequest'])
    expect(await refusal(post(`${at}/messages`, text('x'.repeat(110 * 1024))))).toEqual([413, 'RequestEntityTooLarge'])
    expect(said()).toHaveLength(2)
  })
})

describe('who may', () => {
  it('nobody outside of the team, and no app in its own name', async () => {
    const at = await channel()
    const nora = await asPerson('nora', 'Team.ReadBasic.All', 'ChannelMessage.Send', 'Channel.ReadBasic.All')
    expect((await get('/me/joinedTeams', nora)).body.value.map((t: any) => t.displayName)).toEqual(['Everybody'])
    expect(await refusal(post(`${at}/messages`, text('x'), nora))).toEqual([403, 'Forbidden'])
    expect(await refusal(post(`${at}/messages`, text('x'), await asPerson('mia', 'Chat.ReadWrite')))).toEqual([403, 'Forbidden'])
    const application = await asApp('ChannelMessage.Read.All', 'Chat.Read.All', 'Chat.ReadWrite.All', 'Group.ReadWrite.All')
    expect(await refusal(post(`${at}/messages`, text('x'), application))).toEqual([403, 'Forbidden'])
    expect(await refusal(post(`${await refunds()}/messages`, text('x'), application))).toEqual([403, 'Forbidden'])
    expect((await get(`${at}/messages`, application)).status).toBe(200)
    expect((await get('/teams/made-up/channels')).status).toBe(404)
    expect((await get('/chats/made-up')).status).toBe(404)
  })

  it('one message a second into one place and by one person', async () => {
    const calm = await startFakeApps({ port: 0, now: () => new Date('2026-12-28T10:00:00Z') })
    try {
      const its = graphOf(() => calm)
      const access = await its.asPerson('mia', 'ChatMessage.Send', 'Chat.ReadWrite')
      const [{ id }] = (await its.call(access, 'GET', '/me/chats')).body.value
      const other = (await its.call(access, 'POST', '/chats', { chatType: 'oneOnOne', members: [member('mia'), member('adam')] })).body.id
      expect((await its.call(access, 'POST', `/chats/${id}/messages`, text('1'))).status).toBe(201)
      const second = await its.call(access, 'POST', `/chats/${id}/messages`, text('2'))
      expect([second.status, second.body.error.code, second.headers.get('retry-after')]).toEqual([429, 'TooManyRequests', '1'])
      expect((await its.call(access, 'POST', `/chats/${other}/messages`, text('3'))).status).toBe(429)
      await calm.forward(1000)
      expect((await its.call(access, 'POST', `/chats/${other}/messages`, text('4'))).status).toBe(201)
    } finally {
      await calm.stop()
    }
  })
})

it('a bot in the same channel hears what the app wrote for the person when it is mentioned, or hears everything', async () => {
  await apps.do('teams', 'bot', { messaging_endpoint: `${app.url}/bot` })
  const at = await channel()
  await post(`${at}/messages`, text('nobody listens'))
  await apps.settle()
  expect(app.seen).toHaveLength(0)
  await post(`${at}/messages`, { body: { contentType: 'html', content: '<at id="0">Nexgile Agents</at> help &lt;me&gt;' }, mentions: [{ id: 0, mentionText: 'Nexgile Agents', mentioned: { application: { id: DEV_ENTRA.bot.clientId, applicationIdentityType: 'bot' } } }] })
  await apps.settle()
  expect(app.seen.at(-1)!.body).toMatchObject({ type: 'message', text: '<at>Nexgile Agents</at> help <me>', from: { name: 'Mia Member' } })
  await apps.do('teams', 'bot', { messaging_endpoint: `${app.url}/bot`, all_messages: true })
  await post(`${at}/messages`, text('everything'))
  await apps.settle()
  expect(app.seen.at(-1)!.body.text).toBe('everything')
  expect(app.seen).toHaveLength(2)
})

it('names a channel that is not in the team', async () => {
  const at = await channel()
  expect((await get(`${at.split('/channels/')[0]}/channels/19:none@thread.tacv2/messages`)).body.error).toMatchObject({ code: 'NotFound', message: 'NotFound: the channel is not in this team.' })
})
