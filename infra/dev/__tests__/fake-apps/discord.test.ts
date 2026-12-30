/** The made-up Discord (CNX-6, #2014). Each refusal of its guide has a test here; the documents are named there. */
import { afterAll, beforeAll, beforeEach, expect, it } from 'bun:test'
import { DEV_DISCORD_BOT, DISCORD_CHANNELS, type FakeApps, startFakeApps } from '../../fake-apps.ts'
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
