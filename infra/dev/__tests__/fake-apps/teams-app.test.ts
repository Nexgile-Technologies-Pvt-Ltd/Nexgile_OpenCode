/** The made-up Teams with an app that somebody uploaded as a file (DOR-6): what it may in a team, private and shared channels, the menu of a message, files in a channel. */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { strToU8, zipSync } from 'fflate'
import { DEV_ENTRA, DEV_TEAMS_BOT, entraId, PEOPLE, startFakeApps, type FakeApps } from '../../fake-apps.ts'
import { ask, bearer, form, startApp, type TestApp } from './help.ts'

const { bot, tenantId } = DEV_ENTRA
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
const tokenFor = async (scope: string) =>
  (await ask(`${apps.at('login.microsoftonline.com')}/${tenantId}/oauth2/v2.0/token`, 'POST', form({ grant_type: 'client_credentials', client_id: bot.clientId, client_secret: bot.clientSecret, scope }))).body.access_token as string

const READ = 'ChannelMessage.Read.Group'
const manifest = (more: Record<string, unknown> = {}) => ({
  manifestVersion: '1.31', id: '8f0b1c52-9f2c-4a7e-a7d1-3f1f3f0c9d11', version: '1.0.0', name: { short: 'Nexgile Cowork' }, icons: { color: 'color.png', outline: 'outline.png' },
  bots: [{ botId: bot.clientId, scopes: ['personal', 'team', 'groupChat'], supportsFiles: true, supportsTargetedMessages: true, commandLists: [{ scopes: ['team'], triggers: ['slash'], commands: [{ title: 'status', description: 'What I work on' }] }] }],
  composeExtensions: [{ botId: bot.clientId, commands: [{ id: 'work_on_this', type: 'action', title: 'Work on this', context: ['message'], fetchTask: true }] }],
  webApplicationInfo: { id: bot.clientId, resource: 'https://nexgile.test' },
  authorization: { permissions: { resourceSpecific: [{ name: READ, type: 'Application' }] } },
  supportsChannelFeatures: 'tier1',
  ...more,
})
const zip = (content: unknown, files: Record<string, Uint8Array> = { 'color.png': new Uint8Array(1), 'outline.png': new Uint8Array(1) }) => Buffer.from(zipSync({ 'manifest.json': strToU8(typeof content === 'string' ? content : JSON.stringify(content)), ...files })).toString('base64')
const upload = (more?: Record<string, unknown>) => apps.do('teams', 'app_file', { base64: zip(manifest(more)) })
const wrong = (work: Promise<unknown>) => work.then(() => 'nothing was wrong', (error: Error) => error.message)

beforeEach(async () => {
  apps.reset()
  app.answers = null
  await apps.do('teams', 'bot', { messaging_endpoint: `${app.url}/api/messages` })
  app.seen.length = 0
})
const say = (input: Record<string, unknown>) => apps.do('teams', 'say', { person: 'mia', in: 'Finance/General', ...input }) as Promise<any>
const heard = (type?: string) => app.seen.map(s => s.body).filter(a => type === undefined || a.type === type)
const last = () => heard().at(-1)
const team = (name = 'Finance') => (apps.state('teams').teams as any[]).find(t => t.name === name)
const place = (name: string) => (apps.state('teams').conversations as any[]).find(c => c.name === name)
/** The app goes out of the team and comes in again, so that its owner agrees to what the file asks for. */
async function takesIn(where = 'Finance/General', person = 'olivia') {
  await apps.do('teams', 'install', { person, in: where, remove: true })
  const answer = await apps.do('teams', 'install', { person, in: where })
  return answer
}
const connector = async (method: string, path: string, body?: unknown) => ask(`${apps.at('smba.trafficmanager.net')}/teams/v3${path}`, method, body, bearer(await tokenFor('https://api.botframework.com/.default')))
const graph = async (path: string) => {
  const answer = await ask(`${apps.at('graph.microsoft.com')}/v1.0${path}`, 'GET', undefined, bearer(await tokenFor('https://graph.microsoft.com/.default')))
  await apps.forward(1100)
  return answer
}
const messagesOf = (name: string, more = '') => `/teams/${team(name.split('/')[0]).group_id}/channels/${encodeURIComponent(place(name).id)}/messages${more}`

describe('the file of an app', () => {
  it('says what the bot takes, where it can be, and what stands in the menu of a message', async () => {
    expect(await upload()).toEqual({
      id: '8f0b1c52-9f2c-4a7e-a7d1-3f1f3f0c9d11', version: '1.0.0', name: 'Nexgile Cowork', files: true, targeted: true, scopes: ['personal', 'team', 'groupChat'], actions: [{ id: 'work_on_this', title: 'Work on this', fetches: true }],
      commands: [{ title: 'status', triggers: ['slash'], scopes: ['team'] }], permissions: { team: [READ], chat: [] }, channels: true,
    })
    expect(apps.state('teams').bot).toMatchObject({ files: true, targeted: true })
    await upload({ version: '1.0.1', bots: [{ botId: bot.clientId, scopes: ['team'] }] })
    expect(apps.state('teams').bot).toMatchObject({ files: false, targeted: false })
  })

  it('is refused with the reason', async () => {
    const two = manifest()
    expect(await wrong(apps.do('teams', 'app_file', { base64: 'bm8gemlw' }))).toContain('is a ZIP')
    expect(await wrong(apps.do('teams', 'app_file', { base64: zip('{') }))).toContain('no JSON')
    expect(await wrong(apps.do('teams', 'app_file', { base64: zip(two, {}) }))).toContain('the two pictures')
    for (const [more, words] of [
      [{ id: 'nexgile' }, 'is a GUID'], [{ version: 'one' }, 'version'], [{ name: { short: 'x'.repeat(31) } }, '1 to 30'], [{ bots: [{ botId: DEV_ENTRA.connections.clientId }] }, 'bots[0].botId'],
      [{ composeExtensions: [{ botId: DEV_ENTRA.connections.clientId, commands: [] }] }, 'composeExtensions[0].botId'], [{ webApplicationInfo: undefined }, 'webApplicationInfo.id'],
      [{ authorization: { permissions: { resourceSpecific: Array.from({ length: 17 }, () => ({ name: READ, type: 'Application' })) } } }, 'at most 16'], [{ authorization: { permissions: { resourceSpecific: [{ name: READ }] } } }, 'type Application or Delegated'],
    ] as const) expect(await wrong(upload(more as Record<string, unknown>))).toContain(words)
    await upload()
    expect(await wrong(upload())).toContain('has a higher version')
    await upload({ version: '1.0.10' })
    expect(await wrong(upload({ version: '1.0.9' }))).toContain('1.0.10')
    await apps.do('teams', 'bot', { own_apps: false })
    expect(await wrong(upload({ version: '2.0.0' }))).toContain('does not let anybody upload')
  })
})

describe('what an owner of a team agrees to', () => {
  it('comes with the app, from an owner only; the events name the channel that was chosen', async () => {
    await upload()
    expect(team()).toMatchObject({ installed: true, consents: [] })
    expect(await wrong(takesIn('Finance/Invoices', 'mia'))).toContain('Mia Member is no owner of Finance')
    app.seen.length = 0
    await apps.do('teams', 'install', { person: 'olivia', in: 'Finance/Invoices' })
    expect(team().consents).toEqual([READ])
    const chosen = place('Finance/Invoices').id
    expect(heard().map(a => [a.type, a.action, a.conversation.id, a.channelData.settings.selectedChannel.id, a.channelData.team.aadGroupId])).toEqual([['conversationUpdate', undefined, chosen, chosen, team().group_id], ['installationUpdate', 'add', chosen, chosen, team().group_id]])
    await apps.do('teams', 'install', { person: 'olivia', in: 'Finance/General', remove: true })
    expect(team()).toMatchObject({ installed: false, consents: [] })
  })

  it('lets the bot hear every message there, and read what stands above', async () => {
    await upload()
    const first = await say({ text: 'The total is wrong', mention: false })
    expect(first.sent).toBe(false)
    const denied = await graph(messagesOf('Finance/General'))
    expect([denied.status, denied.body.error.code]).toEqual([403, 'Forbidden'])
    expect(denied.body.error.message).toContain(`API requires one of '${READ}, `)
    expect(denied.body.error.message).toEndWith("Resource specific consent grants on the request ''.")
    await takesIn()
    expect((await say({ text: 'It is the VAT', mention: false, reply_to: first.id })).sent).toBe(true)
    expect(last()).toMatchObject({ type: 'message', text: 'It is the VAT', replyToId: first.id, conversation: { id: `${place('Finance/General').id};messageid=${first.id}` } })
    expect(last().entities.some((e: any) => e.type === 'mention')).toBe(false)
    await say({ text: 'Look at it', reply_to: first.id })
    const root = await graph(messagesOf('Finance/General', `/${first.id}`))
    expect([root.status, root.body.from.user.displayName, root.body.body]).toEqual([200, 'Mia Member', { contentType: 'html', content: '<div><div>The total is wrong</div>\n</div>' }])
    const answers = await graph(messagesOf('Finance/General', `/${first.id}/replies?$top=50`))
    expect(answers.body.value.map((m: any) => [m.body.content, m.mentions.map((x: any) => x.mentioned.application.id)])).toEqual([
      [`<div><div><at id="0">Nexgile Cowork</at>&nbsp;Look at it</div>\n</div>`, [bot.clientId]], ['<div><div>It is the VAT</div>\n</div>', []],
    ])
    // it is a right in this team, and in no other
    expect((await graph(messagesOf('Everybody/General'))).status).toBe(403)
    // an owner takes it back
    await apps.do('teams', 'consent', { in: 'Finance/General', rights: [] })
    expect((await graph(messagesOf('Finance/General'))).status).toBe(403)
    expect((await say({ text: 'And now?', mention: false })).sent).toBe(false)
  })
})

describe('private and shared channels', () => {
  const channel = async (kind: 'private' | 'shared', people: string[] = ['mia']) => (await apps.do('teams', 'channel', { team: 'Finance', name: `The ${kind} one`, kind, people })) as { id: string; sent: boolean }

  it('are not there for the bot until somebody lets the app in, and it writes in no private one', async () => {
    await upload()
    await takesIn()
    const made = await channel('private')
    expect(made.sent).toBe(false)
    expect((await say({ in: 'Finance/The private one', text: 'x' })).sent).toBe(false)
    const listed = async () => (await connector('GET', `/teams/${encodeURIComponent(team().id)}/conversations`)).body.conversations.map((c: any) => [c.name, c.type])
    expect(await listed()).toEqual([[undefined, 'standard'], ['Invoices', 'standard']])
    app.seen.length = 0
    await apps.do('teams', 'install', { person: 'olivia', in: 'Finance/The private one' })
    expect(heard()).toEqual([expect.objectContaining({ type: 'conversationUpdate', membersAdded: [{ id: DEV_TEAMS_BOT.id }], channelData: expect.objectContaining({ eventType: 'channelMemberAdded', channel: { id: made.id, name: 'The private one' } }) })])
    expect(await listed()).toContainEqual(['The private one', 'private'])
    expect((await say({ in: 'Finance/The private one', text: 'x', mention: false })).sent).toBe(true)
    expect((await connector('POST', `/conversations/${encodeURIComponent(made.id)}/activities`, { type: 'typing' })).status).toBe(403)
  })

  it('takes no app that does not say that it works there', async () => {
    await upload({ supportsChannelFeatures: undefined })
    await takesIn()
    await channel('shared')
    expect(await wrong(apps.do('teams', 'install', { person: 'olivia', in: 'Finance/The shared one' }))).toContain('supportsChannelFeatures')
  })

  it('a shared one has people of another company, who are nowhere else', async () => {
    await upload()
    await takesIn()
    await apps.do('teams', 'person', { key: 'pia', name: 'Pia Partner', kind: 'other_company' })
    expect(await wrong(apps.do('teams', 'join', { person: 'pia', in: 'Finance/General' }))).toContain('only a shared channel')
    const { id } = await channel('shared', ['mia', 'pia'])
    await apps.do('teams', 'install', { person: 'olivia', in: 'Finance/The shared one' })
    await say({ person: 'pia', in: 'Finance/The shared one', text: 'Hello' })
    expect(last()).toMatchObject({ type: 'message', from: { name: 'Pia Partner' }, channelData: { tenant: { id: tenantId } } })
    const member = await connector('GET', `/conversations/${encodeURIComponent(id)}/members/${last().from.aadObjectId}`)
    expect(member.body).toMatchObject({ tenantId: DEV_ENTRA.otherTenantId, userRole: 'user' })
    expect((await connector('POST', `/conversations/${encodeURIComponent(id)}/activities`, { type: 'message', text: 'Hi' })).status).toBe(201)
  })
})

describe('teams and channels change', () => {
  it('and the bot hears of it where the app is', async () => {
    await upload()
    await takesIn()
    app.seen.length = 0
    await apps.do('teams', 'channel', { team: 'Finance', name: 'Refunds' })
    await apps.do('teams', 'rename', { channel: 'Finance/Refunds', name: 'Money back' })
    await apps.do('teams', 'remove', { channel: 'Finance/Money back' })
    expect(await wrong(say({ in: 'Finance/Money back', text: 'x' }))).toContain('there is no place')
    await apps.do('teams', 'remove', { channel: 'Finance/Money back', undo: true })
    await apps.do('teams', 'rename', { team: 'Finance', name: 'Money' })
    await apps.do('teams', 'archive', { team: 'Money' })
    await apps.do('teams', 'archive', { team: 'Money', undo: true })
    expect(heard().map(a => [a.channelData.eventType, a.channelData.team.name, a.channelData.channel?.name])).toEqual([
      ['channelCreated', 'Finance', 'Refunds'], ['channelRenamed', 'Finance', 'Money back'], ['channelDeleted', 'Finance', 'Money back'], ['channelRestored', 'Finance', 'Money back'], ['teamRenamed', 'Money', undefined], ['teamArchived', 'Money', undefined], ['teamUnarchived', 'Money', undefined],
    ])
    expect(new Set(heard().map(a => a.conversation.id))).toEqual(new Set([team('Money').id]))
    app.seen.length = 0
    expect(await apps.do('teams', 'team', { name: 'Sales', owner: 'eddie', channels: ['Leads'] })).toMatchObject({ channels: [{ name: 'General' }, { name: 'Leads' }] })
    await apps.do('teams', 'rename', { channel: 'Sales/Leads', name: 'Offers' })
    expect(heard()).toEqual([])
    expect(await wrong(apps.do('teams', 'rename', { channel: 'Sales/General', name: 'Other' }))).toContain('keeps its name')
    expect(await wrong(apps.do('teams', 'channel', { team: 'Sales', name: 'a/b' }))).toContain('1 to 50')
  })
})

describe('the menu of a message', () => {
  const act = (id: string, person = 'mia') => apps.do('teams', 'action', { person, id }) as Promise<any>

  it('sends the message to the app, also where the app is not, and shows what it answers', async () => {
    await upload()
    const { id } = await say({ in: 'Finance/Invoices', person: 'adam', text: 'The total of <4711> is wrong', mention: false })
    app.answers = () => Response.json({ task: { type: 'message', value: 'I work on it.' } })
    expect(await act(id)).toEqual({ sent: true, answer: { status: 200 }, client: 'says: I work on it.' })
    expect(last()).toMatchObject({
      type: 'invoke', name: 'composeExtension/fetchTask', from: { aadObjectId: entraId(PEOPLE.find(p => p.key === 'mia')!) }, conversation: { id: `${place('Finance/Invoices').id};messageid=${id}` },
      value: { commandId: 'work_on_this', commandContext: 'message', messagePayload: { id, replyToId: null, from: { user: { displayName: 'Adam Admin' } }, body: { contentType: 'html', content: '<div><div>The total of &lt;4711&gt; is wrong</div>\n</div>' } } },
    })
    app.answers = () => new Response(null, { status: 500 })
    expect((await act(id)).client).toBe('Unable to reach the app. Try again.')
    app.answers = () => Response.json({})
    expect((await act(id)).client).toBe('shows nothing')
  })

  it('has no command without a file, for somebody who does not have the app, or with another name', async () => {
    const { id } = await say({ text: 'x', mention: false })
    expect(await wrong(act(id))).toContain('nobody has uploaded')
    await upload({ composeExtensions: [] })
    expect(await wrong(act(id))).toContain('there is none')
    await upload({ version: '1.0.1' })
    await apps.do('teams', 'person', { key: 'dana', name: 'Dana Doe' })
    await apps.do('teams', 'team', { name: 'Alone', owner: 'dana' })
    const other = await say({ person: 'dana', in: 'Alone/General', text: 'x' })
    expect(await wrong(act(other.id, 'dana'))).toContain('does not have the app')
  })
})

describe('a file in a channel', () => {
  it('lies in the folder of the channel: the bot sees its mark, and Microsoft Graph gives it to an app with a right to files', async () => {
    await upload()
    await takesIn()
    const files = [{ name: 'sales.csv', text: 'a,b\n1,2' }, { name: 'photo.png', base64: 'iVBORw0KGgo=' }]
    const { id } = await say({ text: 'Read it', files })
    expect(last().attachments.map((a: any) => a.contentType)).toEqual(['image/*', 'text/html'])
    const message = (await graph(messagesOf('Finance/General', `/${id}`))).body
    const [reference] = message.attachments
    expect(message.attachments).toEqual([{ id: expect.any(String), contentType: 'reference', contentUrl: expect.stringContaining('/General/sales.csv'), content: null, name: 'sales.csv', thumbnailUrl: null, teamsAppId: null, teamsAppSourceId: null }])
    expect(last().attachments[1].content).toContain(`<attachment id="${reference.id}"></attachment>`)
    const picture = /src="([^"]+)"/.exec(message.body.content)![1]!
    expect((await graph(picture.split('/v1.0')[1]!)).bytes.byteLength).toBe(8)
    const share = `/shares/u!${Buffer.from(reference.contentUrl).toString('base64url')}/driveItem/content`
    expect((await graph(share)).status).toBe(403)
    await apps.do('microsoft', 'app', { app: 'bot', application_permissions: ['Files.Read.All'] })
    // "302 Found response redirecting to a preauthenticated download URL"
    const bytes = async () => {
      const answer = await graph(share)
      expect(answer.status).toBe(302)
      return (await ask(answer.headers.get('location')!)).text
    }
    expect(await bytes()).toBe('a,b\n1,2')
    // a second one with the same name does not take the place of the first
    const second = await say({ text: 'And this', files: [{ name: 'sales.csv', text: 'other' }] })
    expect((await graph(messagesOf('Finance/General', `/${second.id}`))).body.attachments[0].name).toBe('sales 1.csv')
    expect(await bytes()).toBe('a,b\n1,2')
  })
})

describe('a first message of the bot to a person', () => {
  const opens = (id: string) => connector('POST', '/conversations', { bot: { id: DEV_TEAMS_BOT.id }, members: [{ id }], tenantId, channelData: { tenant: { id: tenantId } } })

  it('goes with the id that a team gives of its member; with the one of the company only when they have the app', async () => {
    const mia = PEOPLE.find(p => p.key === 'mia')!
    expect((await opens(entraId(mia))).status).toBe(403)
    const { body: member } = await connector('GET', `/conversations/${encodeURIComponent(place('Finance/General').id)}/members/${entraId(mia)}`)
    const { status, body } = await opens(member.id)
    expect(status).toBe(201)
    expect((await connector('POST', `/conversations/${encodeURIComponent(body.id)}/activities`, { type: 'message', text: 'Hello' })).status).toBe(201)
    // nobody of a team with the app
    expect((await opens(`29:1nobody`)).status).toBe(403)
  })
})
