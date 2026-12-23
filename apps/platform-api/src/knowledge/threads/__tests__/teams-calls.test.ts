/** SRC-13 (#916): what we ask Microsoft for, and who may read a thread, against the made-up Teams (`test/fakes/fake-teams.ts`). */
import { beforeEach, describe, expect, test } from 'bun:test'
import { createFakeGraph, type FakeGraph, type FakePerson } from '../../../../test/fakes/fake-graph.ts'
import { createFakeTeams, type FakeTeam, type FakeTeams, type FakeTeamsChannel } from '../../../../test/fakes/fake-teams.ts'
import { ConnectorError } from '../../connectors/connector.ts'
import { GROUP_PEOPLE_MAX } from '../../connectors/reader-rules.ts'
import { NOTHING_KNOWN } from '../../connectors/readers.ts'
import { channelMember, channelMembers, firstMessage, groupOf, isClosed, isGone, readThreadKey, teamsAsk, TeamsNo, threadIdOf, threadKey, threadMessages, type TeamsAsk } from '../teams/calls.ts'
import { TeamsReaders } from '../teams/readers.ts'

const CLIENT = '7c1d5f0e-0000-4000-a000-0000000000aa'
const NOW = Date.parse('2026-12-03T14:05:00Z')
const signal = new AbortController().signal
let time = NOW
let graph: FakeGraph
let teams: FakeTeams
let team: FakeTeam
let mia: FakePerson
let adam: FakePerson
let calls: string[]
const tokens: Record<string, string> = {}

async function tokenFor(scope: string): Promise<string> {
  const answer = await graph.handle({ method: 'POST', host: 'login.microsoftonline.com', url: new URL(`https://login.microsoftonline.com/${graph.tenantId}/oauth2/v2.0/token`), headers: {}, body: new TextEncoder().encode(new URLSearchParams({ grant_type: 'client_credentials', client_id: CLIENT, client_secret: 'made-up-secret', scope }).toString()) })
  return (answer.body as { access_token: string }).access_token
}
const ask: TeamsAsk = teamsAsk(async (path, { signedFor }) => {
  const url = new URL(path.startsWith('https:') ? path : `https://graph.microsoft.com/v1.0${path}`)
  calls.push(decodeURIComponent(url.pathname + url.search).replaceAll(team.id, 'TEAM').replace(/19:[0-9a-f]+@thread\.tacv2/g, 'CHANNEL'))
  const scope = signedFor === 'bot' ? 'https://api.botframework.com/.default' : 'https://graph.microsoft.com/.default'
  const res = await teams.handle({ method: 'GET', host: url.host, url, headers: { authorization: `Bearer ${(tokens[scope] ??= await tokenFor(scope))}` }, body: new Uint8Array() })
  return { status: res.status, headers: new Headers(), json: () => (typeof res.body === 'string' ? JSON.parse(res.body) : res.body) } as never
}, signal)
const status = async (run: Promise<unknown>) => run.then(() => 'none', (err: unknown) => (err instanceof TeamsNo ? err.status : String(err)))
const idOf = (channel: FakeTeamsChannel, message = '1766498700000') => ({ team: channel.team.id, channel: channel.id, message })

beforeEach(() => {
  time = NOW
  calls = []
  for (const scope of Object.keys(tokens)) delete tokens[scope]
  graph = createFakeGraph({ now: () => time })
  teams = createFakeTeams(graph, { now: () => time })
  graph.app({ clientId: CLIENT, secret: 'made-up-secret', permissions: [] })
  mia = graph.person('Mia Miller', 'mia@fabrikam.test')
  adam = graph.person('Adam Berg', 'adam@fabrikam.test')
  team = teams.team('Shop', [mia, adam])
  team.addApp(CLIENT)
})

test('the id of a thread, and what is none', () => {
  const [guid, channel, message] = ['7C1D5F0E-0000-4000-a000-0000000000aa', '19:561fbdbbfca848a484f0a6f00ce9dbbd@thread.tacv2', '1616989510408']
  expect(threadIdOf(guid, channel, message)).toEqual({ team: guid.toLowerCase(), channel, message })
  expect(readThreadKey(threadKey({ team: guid, channel, message }))).toEqual({ team: guid.toLowerCase(), channel, message })
  for (const bad of ['', 'x', `${guid}/..`, null]) expect(threadIdOf(bad, channel, message)).toBeNull()
  for (const bad of ['', '19:x@evil.test', '19:a/../b@thread.tacv2', '19:x@thread.tacv2?$expand=x', undefined]) expect(threadIdOf(guid, bad, message)).toBeNull()
  for (const bad of ['', '12', '1616989510408/replies', "1'", 1616989510408]) expect(threadIdOf(guid, channel, bad)).toBeNull()
  for (const key of ['', guid, `${guid}/${channel}`, `${guid}/${channel}/${message}/x`]) expect(readThreadKey(key)).toBeNull()
})

describe('which team it is', () => {
  const at = () => teams.serviceUrl

  test('as the message says, without a call', async () => {
    expect(await groupOf(ask, { id: team.threadId, aadGroupId: team.id.toUpperCase() }, at())).toBe(team.id)
    expect(calls).toEqual([])
  })
  test('otherwise the Bot Connector is asked, at the address that the message is from', async () => {
    expect(await groupOf(ask, { id: team.threadId }, at())).toBe(team.id)
    expect(await groupOf(ask, { id: team.threadId, aadGroupId: 'x' }, 'https://smba.trafficmanager.net/emea/some-tenant')).toBe(team.id)
    expect(calls).toEqual(['/emea/v3/teams/CHANNEL', '/emea/some-tenant/v3/teams/CHANNEL'])
  })
  test('nobody else is, and nothing that is no id', async () => {
    for (const url of ['https://evil.test/emea/', 'http://smba.trafficmanager.net/emea/', 'https://smba.trafficmanager.net.evil.test/', 'https://smba.trafficmanager.net:8443/', '']) expect([url, await groupOf(ask, { id: team.threadId }, url)]).toEqual([url, null])
    for (const id of [undefined, '', '../../v3/conversations', '19:x@thread.tacv2/../x']) expect(await groupOf(ask, { id }, at())).toBeNull()
    expect(calls).toEqual([])
  })
  test('of a team that the app is not in, it is told no', async () => {
    const other = teams.team('Board', [mia])
    const err = await groupOf(ask, { id: other.threadId }, at()).catch((e: unknown) => e)
    expect([isClosed(err), isGone(err)]).toEqual([true, false])
  })
})

describe('a thread', () => {
  const thread = (channel: FakeTeamsChannel, n: number) => {
    const first = channel.post(mia, '<p>First</p>')
    for (let i = 1; i < n; i++) channel.post(i % 2 ? adam : mia, `<p>Answer ${i}</p>`, { thread: first })
    return idOf(channel, first)
  }
  const words = (messages: ReadonlyArray<Record<string, unknown>>) => messages.map((m) => String((m.body as { content: string }).content).replace(/<\/?p>/g, ''))

  test('is read whole, page after page, and in its order although Graph gives the newest first', async () => {
    const { messages, cut } = await threadMessages(ask, thread(team.channel('Orders'), 121), 1000)
    expect([messages.length, cut]).toEqual([121, false])
    expect(words(messages)).toEqual(['First', ...Array.from({ length: 120 }, (_, i) => `Answer ${i + 1}`)])
    expect(calls.map((c) => c.replace(/\/messages\/\d+/, '/messages/ID').replace(/next-\d+/, 'NEXT'))).toEqual([
      '/v1.0/teams/TEAM/channels/CHANNEL/messages/ID',
      '/v1.0/teams/TEAM/channels/CHANNEL/messages/ID/replies?$top=50',
      '/v1.0/teams/TEAM/channels/CHANNEL/messages/ID/replies?$top=50&$skiptoken=NEXT',
      '/v1.0/teams/TEAM/channels/CHANNEL/messages/ID/replies?$top=50&$skiptoken=NEXT',
    ])
  })
  test('of more messages than are copied the first are read, and it says so', async () => {
    const { messages, cut } = await threadMessages(ask, thread(team.channel('Orders'), 75), 20)
    expect([messages.length, cut, words(messages).at(-1)]).toEqual([20, true, 'Answer 19'])
    expect((await threadMessages(ask, thread(team.channel('Orders 2'), 20), 20)).cut).toBe(false)
  })
  test('what was deleted, a notice of Teams, and what a rule against leaks hides are not in it', async () => {
    const channel = team.channel('Orders')
    const first = channel.post(mia, 'First', { subject: 'Refunds' })
    const taken = channel.post(adam, 'Taken back', { thread: first })
    channel.post(adam, '<systemEventMessage/>', { thread: first, more: { messageType: 'systemEventMessage' } })
    channel.post(adam, 'IBAN', { thread: first, more: { policyViolation: { dlpAction: 'notifySender, blockAccess' } } })
    channel.post(adam, 'Watched', { thread: first, more: { policyViolation: { dlpAction: 'notifySender' } } })
    channel.delete(taken)
    const read = await threadMessages(ask, idOf(channel, first), 10)
    expect([words(read.messages), read.subject]).toEqual([['First', 'Watched'], 'Refunds'])
    // without its first message it is its answers, and what it was about is not said
    channel.delete(first)
    const rest = await threadMessages(ask, idOf(channel, first), 10)
    expect([words(rest.messages), rest.subject]).toEqual([['Watched'], null])
  })
  test('that is not there, in a channel that is gone, and one that the app was not added to', async () => {
    const channel = team.channel('Orders')
    const id = thread(channel, 1)
    expect(await status(threadMessages(ask, { ...id, message: '1616989510408' }, 10))).toBe(404)
    // an answer is not the start of a thread
    const answer = channel.post(adam, 'Answer', { thread: id.message })
    expect(await status(threadMessages(ask, { ...id, message: answer }, 10))).toBe(404)
    channel.remove()
    expect(await status(threadMessages(ask, id, 10))).toBe(404)
    const secret = team.channel('Board', { kind: 'private', members: [mia] })
    const hidden = thread(secret, 1)
    const err = await threadMessages(ask, hidden, 10).catch((e: unknown) => e)
    expect([isClosed(err), isGone(err)]).toEqual([true, false])
    secret.addApp(CLIENT)
    expect((await threadMessages(ask, hidden, 10)).messages).toHaveLength(1)
    team.removeApp(CLIENT)
    expect(await status(threadMessages(ask, hidden, 10))).toBe(403)
  })
  test('an answer that leads elsewhere, or in a ring, ends it', async () => {
    const id = thread(team.channel('Orders'), 1)
    const answers = (next: string): TeamsAsk => async (path) => (path.includes('/replies') ? { value: [], '@odata.nextLink': next } : ask(path))
    for (const next of ['https://evil.test/v1.0/x', 'https://graph.microsoft.com.evil.test/v1.0/', 'https://graph.microsoft.com/v1.0/teams/x/replies']) expect([next, await status(threadMessages(answers(next), id, 10))]).toEqual([next, 0])
  })
  test('one with more answers than are read is none of ours', async () => {
    const id = thread(team.channel('Orders'), 1)
    let page = 0
    const endless: TeamsAsk = async (path) => (path.includes('/replies') ? { value: Array.from({ length: 50 }, () => ({})), '@odata.nextLink': `https://graph.microsoft.com/v1.0/replies?p=${++page}` } : ask(path))
    expect(await status(threadMessages(endless, id, 10))).toBe(0)
    expect(page).toBe(201)
  })
})

describe('the people of a channel', () => {
  test('one of them by their id, and nobody else', async () => {
    const guest = graph.person('Gina Guest', 'gina@else.test', { guest: true })
    team.join(guest)
    const channel = team.channel('Orders')
    const stranger = teams.stranger('Else', 'else@y.test')
    const shared = team.channel('Shared', { kind: 'shared', members: [stranger], apps: [CLIENT] })
    const one = (at: FakeTeamsChannel, id: string) => channelMember(ask, idOf(at), teams.tenantId, id)
    expect(await one(channel, mia.id)).toEqual({ id: mia.id, name: 'Mia Miller', isOurs: true, isGuest: false, address: 'mia@fabrikam.test' })
    expect(await one(channel, guest.id)).toMatchObject({ isOurs: true, isGuest: true, address: 'gina@else.test' })
    expect(await one(shared, stranger.id)).toMatchObject({ isOurs: false, address: 'else@y.test' })
    expect(await one(shared, mia.id)).toBeNull()
    expect(calls[0]).toBe(`/v1.0/teams/TEAM/channels/CHANNEL/allMembers?$filter=(microsoft.graph.aadUserConversationMember/userId eq '${mia.id}')`)
    calls = []
    for (const bad of ['', "' or 1 eq 1 or userId eq '", 'mia']) expect(await one(channel, bad)).toBeNull()
    expect(calls).toEqual([])
    // Microsoft answers with somebody else
    expect(await channelMember(async () => ({ value: [{ userId: adam.id, tenantId: teams.tenantId, email: 'adam@fabrikam.test' }] }), idOf(channel), teams.tenantId, mia.id)).toBeNull()
  })
  test('somebody without an address, and one who does not say of which company they are', async () => {
    teams.withoutAddress.add(mia.id)
    expect(await channelMember(ask, idOf(team.channel('Orders')), teams.tenantId, mia.id)).toMatchObject({ address: null, isOurs: true })
    const found = await channelMembers(async () => ({ value: [{ userId: mia.id, email: 'mia@fabrikam.test' }, { userId: 'x', tenantId: teams.tenantId }, {}] }), idOf(team.channel('Orders 2')), teams.tenantId, 10)
    expect(found).toEqual([{ id: mia.id, name: '', isOurs: false, isGuest: false, address: 'mia@fabrikam.test' }])
  })
  test('all of them, page after page; more than may be: none', async () => {
    team.join(...Array.from({ length: 250 }, (_, i) => graph.person(`P ${i}`, `p${i}@fabrikam.test`)))
    const channel = team.channel('Orders')
    expect(await channelMembers(ask, idOf(channel), teams.tenantId, 5000)).toHaveLength(252)
    expect(calls).toHaveLength(3)
    expect(await channelMembers(ask, idOf(channel), teams.tenantId, 251)).toBeNull()
  })
})

describe('who may read a thread', () => {
  const readers = (over: Partial<ConstructorParameters<typeof TeamsReaders>[0]> = {}, wide = true) => {
    const of = new TeamsReaders({ ask: () => ask, tenantId: teams.tenantId, channelName: async () => 'Orders', now: () => NOW, ...over })
    return async (...channels: FakeTeamsChannel[]) => {
      const keys = channels.map((c) => threadKey(idOf(c)))
      const found = await of.of(keys.map((externalId) => ({ externalId, name: 'x.md', folderPath: [] }) as never), NOTHING_KNOWN, signal, wide)
      const groups = channels.map((c) => found.groups.get(`channel:${c.team.id}/${c.id}`))
      return { files: keys.map((k) => found.files.get(k)), groups: groups.map((g) => g?.problem ?? g?.members.map((m) => ('address' in m ? (m.address ?? null) : m.externalId))), names: groups.map((g) => g?.name), stopped: found.stopped }
    }
  }

  test('of a standard channel everybody in the team, guests too, and nobody who only could join it', async () => {
    graph.person('Olga Outside', 'olga@fabrikam.test')
    team.join(graph.person('Gina Guest', 'gina@else.test', { guest: true }))
    const channel = team.channel('Orders')
    const { files, groups, names } = await readers()(channel)
    expect(files).toEqual([{ layers: [[{ kind: 'group', externalId: `channel:${team.id}/${channel.id}`, name: null }]] }] as never)
    expect(groups).toEqual([['mia@fabrikam.test', 'adam@fabrikam.test', 'gina@else.test']])
    expect(names).toEqual(['#Orders'])
  })
  test('of a private channel those who were let into it, and of a shared one nobody of another company', async () => {
    const secret = team.channel('Board', { kind: 'private', members: [mia], apps: [CLIENT] })
    const shared = team.channel('With Else', { kind: 'shared', members: [adam, teams.stranger('Else', 'mia@fabrikam.test')], apps: [CLIENT] })
    expect((await readers()(secret, shared)).groups).toEqual([['mia@fabrikam.test'], ['adam@fabrikam.test']])
  })
  test('the members of a channel are read once for all of its threads', async () => {
    const channel = team.channel('Orders')
    const of = readers()
    await of(channel)
    await of(channel)
    expect(calls).toHaveLength(1)
  })
  test('a channel that the app is not in, and one that is gone, have a group that nobody could read', async () => {
    const [secret, gone] = [team.channel('Board', { kind: 'private', members: [mia] }), team.channel('Gone')]
    gone.remove()
    expect((await readers()(secret, gone)).groups).toEqual(['unread', 'unread'])
  })
  test('a channel with more people than are read has a group that is too large, and nobody of it', async () => {
    let page = 0
    const crowd: TeamsAsk = async () => ({ value: Array.from({ length: 999 }, (_, i) => ({ userId: `00000000-0000-4000-a000-${String(page * 999 + i).padStart(12, '0')}`, tenantId: teams.tenantId })), '@odata.nextLink': `https://graph.microsoft.com/v1.0/x?p=${++page}` })
    expect((await readers({ ask: () => crowd })(team.channel('Orders'))).groups).toEqual(['group_too_large'])
    expect(page).toBe(Math.floor(GROUP_PEOPLE_MAX / 999) + 1)
  })
  test('when Microsoft fails, nothing is said, so that what was known stays', async () => {
    for (const err of [new TeamsNo(0), new ConnectorError('unavailable')]) {
      const { files, groups, stopped } = await readers({ channelName: () => Promise.reject(err) })(team.channel('Orders'))
      expect([files, groups, stopped?.code]).toEqual([[undefined], [undefined], 'unavailable'])
    }
  })
  test('what is no thread of ours is nobody\'s', async () => {
    const found = await new TeamsReaders({ ask: () => ask, tenantId: teams.tenantId, channelName: async () => null, now: () => NOW }).of([{ externalId: 'C0AB/1482960137.003543' } as never], NOTHING_KNOWN, signal, true)
    expect(found.files.get('C0AB/1482960137.003543')).toEqual({ reason: 'not_found' })
  })
})

test('the first message alone is read with its link', async () => {
  const channel = team.channel('Orders')
  const id = idOf(channel, channel.post(mia, 'First'))
  expect((await firstMessage(ask, id)).webUrl).toStartWith(`https://teams.microsoft.com/l/message/${encodeURIComponent(channel.id)}/${id.message}?groupId=${team.id}`)
})
