/** The made-up Discord (CNX-6, #2014, and ACT-11, #2145). Each refusal of its guide has a test here; the documents are named there. */
import { afterAll, beforeAll, beforeEach, expect, it } from 'bun:test'
import { DEV_DISCORD_BOT, DISCORD_CHANNELS, type FakeApps, PEOPLE, startFakeApps } from '../../fake-apps.ts'
import { DISCORD_CATEGORY, DISCORD_ROLES, DISCORD_SERVER, discordUser } from '../../fake-apps/discord.ts'
import { ask } from './help.ts'

const START = new Date('2027-03-31T09:00:00Z')
let apps: FakeApps
let time = START
beforeAll(async () => { apps = await startFakeApps({ port: 0, now: () => time }) })
afterAll(() => apps.stop())
beforeEach(() => {
  time = START
  apps.reset()
})
const HEADERS = { authorization: `Bot ${DEV_DISCORD_BOT.token}`, 'user-agent': 'DiscordBot (https://acme.test, 1.0)' }
const api = (path: string, body?: unknown, headers: Record<string, string> = HEADERS) => ask(`${apps.at('discord.com')}/api/v10${path}`, body === undefined ? 'GET' : 'POST', body, headers)
const place = (channel: keyof typeof DISCORD_CHANNELS = 'general') => `/channels/${DISCORD_CHANNELS[channel]}/messages`
const texts = (channel = 'general') => apps.state('discord').channels[channel].map(({ text }: { text: string }) => text)

it('takes a message, and the number of it begins with its time', async () => {
  const { status, body } = await api(place(), { content: 'Gate 4 is open', nonce: 'n-1' })
  expect({ status, body }).toMatchObject({ status: 200, body: { content: 'Gate 4 is open', nonce: 'n-1', channel_id: DISCORD_CHANNELS.general, author: { id: DEV_DISCORD_BOT.id, bot: true }, timestamp: '2027-03-31T09:00:00.000000+00:00' } })
  expect(Number((BigInt(body.id) >> 22n) + 1_420_070_400_000n)).toBe(START.getTime())
  expect((await api('/users/@me')).body).toMatchObject({ id: DEV_DISCORD_BOT.id, username: DEV_DISCORD_BOT.name })
})
it('takes away a message of the bot, and none of a person', async () => {
  const goes = (id: string) => ask(`${apps.at('discord.com')}/api/v10${place()}/${id}`, 'DELETE', undefined, HEADERS)
  const { body: { id } } = await api(place(), { content: 'Gate 4 is open' })
  await apps.do('discord', 'say', { person: 'mia', text: 'Thanks' })
  const [theirs] = (await api(place())).body
  expect(await goes(id)).toMatchObject({ status: 204 })
  expect(await goes(id)).toMatchObject({ status: 404, body: { code: 10008 } })
  expect(await goes(theirs.id)).toMatchObject({ status: 403, body: { code: 50013 } })
  expect(texts()).toEqual(['Thanks'])
})
it('refuses a wrong token, and a program that does not say what it is', async () => {
  expect(await api('/users/@me', undefined, { ...HEADERS, authorization: 'Bot other' })).toMatchObject({ status: 401, body: { code: 0 } })
  expect(await api('/users/@me', undefined, { ...HEADERS, authorization: `Bearer ${DEV_DISCORD_BOT.token}` })).toMatchObject({ status: 401 })
  expect(await api('/users/@me', undefined, { ...HEADERS, 'user-agent': 'Nexgile-Agents' })).toMatchObject({ status: 403, body: { code: 40333 } })
})
it('refuses a channel that is not there, that the bot does not see, and in which it may not write', async () => {
  expect(await api('/channels/1100000000000009999/messages', { content: 'x' })).toMatchObject({ status: 404, body: { code: 10003 } })
  expect(await api(place('board'))).toMatchObject({ status: 403, body: { code: 50001 } })
  expect(await api(place('rules'), { content: 'x' })).toMatchObject({ status: 403, body: { code: 50013 } })
  expect(await api(place('rules'))).toMatchObject({ status: 200, body: [] })
})
it('refuses an empty text, a long one, and an answer to nothing', async () => {
  expect(await api(place(), { content: ' ' })).toMatchObject({ status: 400, body: { code: 50006 } })
  expect(await api(place(), { content: 'x'.repeat(2001) })).toMatchObject({ status: 400, body: { code: 50035 } })
  expect(await api(place(), { content: 'x', nonce: 'n'.repeat(26) })).toMatchObject({ status: 400, body: { code: 50035 } })
  expect(await api(place(), { content: 'x', message_reference: { message_id: '1' } })).toMatchObject({ status: 400, body: { code: 50035 } })
  expect(texts()).toEqual([])
})
it('gives the first message once more for the same nonce, for some minutes, and only when it is asked to', async () => {
  const first = await api(place(), { content: 'Once', nonce: 'n-1', enforce_nonce: true })
  expect((await api(place(), { content: 'Once', nonce: 'n-1', enforce_nonce: true })).body.id).toBe(first.body.id)
  expect(texts()).toEqual(['Once'])
  time = new Date(time.getTime() + 10 * 60_000)
  await api(place(), { content: 'Once', nonce: 'n-1', enforce_nonce: true })
  await api(place(), { content: 'Once', nonce: 'n-1' })
  expect(texts()).toEqual(['Once', 'Once', 'Once'])
})
it('calls those whom a text names, unless the request says otherwise', async () => {
  await api(place(), { content: '@everyone <@123>' })
  await api(place(), { content: '@everyone <@123>', allowed_mentions: { parse: [] } })
  expect(apps.state('discord').channels.general).toMatchObject([{ everyone: true, calls: ['123'] }, { everyone: false, calls: [] }])
})
it('gives what was written from the newest to the oldest, and the text of others only with the intent', async () => {
  for (const text of ['one', 'two', 'three']) await apps.do('discord', 'say', { person: 'mia', text })
  const all = (await api(place())).body as Array<{ id: string; content: string }>
  expect(all.map(({ content }) => content)).toEqual(['three', 'two', 'one'])
  const some = async (query: string) => ((await api(`${place()}?${query}`)).body as typeof all).map(({ content }) => content)
  expect([await some(`before=${all[0]!.id}&limit=1`), await some(`after=${all[2]!.id}&limit=1`), await some('limit=2')]).toEqual([['two'], ['two'], ['three', 'two']])
  expect(await api(`${place()}?limit=101`)).toMatchObject({ status: 400 })
  await apps.do('discord', 'bot', { reads_text: false })
  await api(place(), { content: 'mine' })
  expect(await some('limit=2')).toEqual(['mine', ''])
})
it('limits how much goes into a channel, and says how long to wait', async () => {
  const all = []
  for (let index = 0; index < 6; index++) all.push(await api(place(), { content: String(index) }))
  expect(all.map(({ status }) => status)).toEqual([200, 200, 200, 200, 200, 429])
  expect([all[5]!.headers.get('retry-after'), all[5]!.body.retry_after]).toEqual(['1', 1])
})

// ── The server, its channels, roles and members, and files (ACT-11) ───────────
const MIA = discordUser(PEOPLE.find(({ key }) => key === 'mia')!)
const by = (method: string, path: string, body?: unknown) => ask(`${apps.at('discord.com')}/api/v10${path}`, method, body, HEADERS)
const server = (path = '') => `/guilds/${DISCORD_SERVER}${path}`
const uploads = (bytes: number, content = 'The plan') => {
  const upload = new FormData()
  upload.set('payload_json', JSON.stringify({ content }))
  upload.set('files[0]', new File([new Uint8Array(bytes)], 'plan.pdf', { type: 'application/pdf' }))
  return by('POST', place(), upload)
}
it('changes a message of the bot, and none of a person', async () => {
  const { body: { id } } = await api(place(), { content: 'Gate 4 is open' })
  expect(await by('PATCH', `${place()}/${id}`, { content: 'Gate 5 is open' })).toMatchObject({ status: 200, body: { id, content: 'Gate 5 is open', edited_timestamp: '2027-03-31T09:00:00.000000+00:00' } })
  expect(await by('PATCH', `${place()}/${id}`, { content: ' ' })).toMatchObject({ status: 400, body: { code: 50006 } })
  expect(await by('PATCH', `${place()}/${id}`, { content: 'x'.repeat(2001) })).toMatchObject({ status: 400, body: { code: 50035 } })
  const theirs = await apps.do('discord', 'say', { person: 'mia', text: 'Thanks' }) as { id: string }
  expect(await by('PATCH', `${place()}/${theirs.id}`, { content: 'x' })).toMatchObject({ status: 403, body: { code: 50005 } })
  expect(texts()).toEqual(['Gate 5 is open', 'Thanks'])
})
it('takes a reaction once, and takes it back', async () => {
  const { id } = await apps.do('discord', 'say', { person: 'mia', text: 'Done' }) as { id: string }
  const reacts = (method: string, emoji = '👍') => by(method, `${place()}/${id}/reactions/${encodeURIComponent(emoji)}/@me`)
  for (const method of ['PUT', 'PUT']) expect((await reacts(method)).status).toBe(204)
  expect(apps.state('discord').reactions).toEqual([{ message: id, emoji: '👍' }])
  expect(await reacts('PUT', 'thumbs up')).toMatchObject({ status: 400, body: { code: 10014 } })
  for (const method of ['DELETE', 'DELETE']) expect((await reacts(method)).status).toBe(204)
  expect(apps.state('discord').reactions).toEqual([])
})
it('takes a file up to its limit, which grows with the boost level of the server', async () => {
  const MIB = 1024 * 1024
  expect(await uploads(20 * MIB)).toMatchObject({ status: 200, body: { content: 'The plan', attachments: [{ filename: 'plan.pdf', size: 20 * MIB }] } })
  expect(await uploads(20 * MIB + 1)).toMatchObject({ status: 413, body: { code: 40005 } })
  await apps.do('discord', 'server', { level: 2 })
  expect((await uploads(24 * MIB)).status).toBe(200)
  expect(await uploads(25 * MIB)).toMatchObject({ status: 413, body: { code: 40005 } })
})
it('makes channels, also under a category, in which nobody can write', async () => {
  const { status, body } = await by('POST', server('/channels'), { name: 'Case 4711', type: 0, topic: 'A parcel', parent_id: DISCORD_CATEGORY })
  expect({ status, body }).toMatchObject({ status: 201, body: { name: 'case-4711', parent_id: DISCORD_CATEGORY, topic: 'A parcel', type: 0 } })
  expect((await by('GET', server('/channels'))).body.map(({ name }: { name: string }) => name)).toEqual(['general', 'gates', 'rules', 'Cases', 'case-4711'])
  expect(await api(`/channels/${DISCORD_CATEGORY}/messages`, { content: 'x' })).toMatchObject({ status: 400, body: { code: 50024 } })
  for (const wrong of [{ name: 'x', parent_id: DISCORD_CHANNELS.general }, { name: '' }, { name: 'x'.repeat(101) }, { name: 'x', topic: 'x'.repeat(1025) }, { name: 'x', permission_overwrites: [{ id: '1', type: 0 }] }]) expect(await by('POST', server('/channels'), wrong)).toMatchObject({ status: 400, body: { code: 50035 } })
  expect(await by('DELETE', `/channels/${body.id}`)).toMatchObject({ status: 200, body: { id: body.id } })
  expect(await by('GET', `/channels/${body.id}`)).toMatchObject({ status: 404, body: { code: 10003 } })
  expect(await by('DELETE', `/channels/${DISCORD_CHANNELS.rules}`)).toMatchObject({ status: 400, body: { code: 50074 } })
})
it('makes one thread for a message, with its number, and others beside it', async () => {
  const { id } = await apps.do('discord', 'say', { person: 'mia', text: 'Which gate?' }) as { id: string }
  const of = `${place()}/${id}/threads`
  expect(await by('POST', of, { name: 'Which gate' })).toMatchObject({ status: 201, body: { id, type: 11, parent_id: DISCORD_CHANNELS.general } })
  expect(await by('POST', of, { name: 'Which gate' })).toMatchObject({ status: 400, body: { code: 160004 } })
  expect(await by('POST', `/channels/${DISCORD_CHANNELS.general}/threads`, { name: 'Keys', type: 12, auto_archive_duration: 60 })).toMatchObject({ status: 201, body: { type: 12 } })
  expect(await by('POST', `/channels/${DISCORD_CHANNELS.general}/threads`, { name: 'Keys', auto_archive_duration: 61 })).toMatchObject({ status: 400, body: { code: 50035 } })
  expect((await by('GET', server('/threads/active'))).body.threads.map(({ name }: { name: string }) => name)).toEqual(['Keys', 'Which gate'])
})
it('gives and takes the roles below the highest one of the bot, and no other', async () => {
  const role = (method: string, name: keyof typeof DISCORD_ROLES, person = MIA) => by(method, server(`/members/${person}/roles/${DISCORD_ROLES[name]}`))
  for (const method of ['PUT', 'PUT']) expect((await role(method, 'tester')).status).toBe(204)
  expect((await by('GET', server(`/members/${MIA}`))).body.roles).toEqual([DISCORD_ROLES.tester])
  for (const name of ['board', 'admin', 'bot'] as const) expect(await role('PUT', name)).toMatchObject({ status: 403, body: { code: 50013 } })
  expect(await role('PUT', 'tester', '1100000000000009999')).toMatchObject({ status: 404, body: { code: 10007 } })
  expect(await by('PUT', server(`/members/${MIA}/roles/1100000000000009999`))).toMatchObject({ status: 404, body: { code: 10011 } })
  expect((await role('DELETE', 'tester')).status).toBe(204)
  expect((await by('GET', server(`/members/${MIA}`))).body.roles).toEqual([])
})
it('lists the members in the order of their numbers, finds them by the beginning of a name, and does neither for everybody', async () => {
  const listed = async (query: string) => (await by('GET', server(`/members?${query}`))).body as Array<{ user: { id: string; username: string } }>
  const all = await listed('limit=1000')
  expect(all.map(({ user }) => user.id)).toEqual(all.map(({ user }) => user.id).toSorted((a, b) => (BigInt(a) < BigInt(b) ? -1 : 1)))
  expect((await listed(`limit=2&after=${all[0]!.user.id}`)).map(({ user }) => user.id)).toEqual(all.slice(1, 3).map(({ user }) => user.id))
  expect((await listed('')).length).toBe(1)
  expect(await by('GET', server('/members?limit=1001'))).toMatchObject({ status: 400 })
  expect((await by('GET', server('/members/search?query=mi&limit=10'))).body.map((one: { user: { username: string } }) => one.user.username)).toEqual(['mia'])
  await apps.do('discord', 'bot', { lists_members: false })
  expect(await by('GET', server('/members?limit=10'))).toMatchObject({ status: 403, body: { code: 50001 } })
})
it('gives nothing of another server, and nothing of its own when the bot was thrown out', async () => {
  expect((await by('GET', server())).body).toMatchObject({ id: DISCORD_SERVER, premium_tier: 0 })
  expect(await by('GET', '/guilds/1100000000000009999')).toMatchObject({ status: 404, body: { code: 10004 } })
  await apps.do('discord', 'server', { is_out: true })
  for (const path of [server(), server('/channels'), place()]) expect(await by('GET', path)).toMatchObject({ status: 403, body: { code: 50001 } })
})
