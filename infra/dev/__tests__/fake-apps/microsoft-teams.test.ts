/** Teams, channels, who is in them, online meetings and their notes over Microsoft Graph, made up (ACT-2, #2136). The documents are named in `infra/dev/fake-apps/microsoft/{teams,meetings,talk}.ts`. */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { entraId, PEOPLE, startFakeApps, type FakeApps } from '../../fake-apps.ts'
import { graphOf, refusal } from './graph-help.ts'

let apps: FakeApps
beforeAll(async () => { apps = await startFakeApps({ port: 0 }) })
afterAll(() => apps.stop())
const { asPerson, asApp, call } = graphOf(() => apps)
const RIGHTS = ['Team.Create', 'TeamSettings.ReadWrite.All', 'TeamMember.ReadWrite.All', 'Channel.Create', 'Channel.Delete.All', 'ChannelSettings.ReadWrite.All', 'ChannelMember.ReadWrite.All', 'ChannelMessage.Read.All', 'ChannelMessage.ReadWrite', 'ChatMember.ReadWrite', 'OnlineMeetingTranscript.Read.All']
const ALL = [...RIGHTS, 'Team.ReadBasic.All', 'Channel.ReadBasic.All', 'ChannelMessage.Send', 'ChatMessage.Send', 'Chat.ReadWrite', 'OnlineMeetings.ReadWrite', 'Files.ReadWrite.All']
let adam = ''
beforeEach(async () => {
  apps.reset()
  apps.limits(false)
  await apps.do('microsoft', 'app', { agreed_for_everybody: RIGHTS })
  adam = await asPerson('adam', ...ALL)
})
const get = (path: string, access = adam) => call(access, 'GET', path)
const send = (method: string, path: string, body?: unknown, access = adam) => call(access, method, path, body)
const user = (key: string) => entraId(PEOPLE.find((p) => p.key === key)!)
const bind = (key: string) => ({ 'user@odata.bind': `https://graph.microsoft.com/v1.0/users('${user(key)}')` })
const member = (key: string, ...roles: string[]) => ({ '@odata.type': '#microsoft.graph.aadUserConversationMember', roles, ...bind(key) })
const TEMPLATE = (kind = 'standard') => ({ 'template@odata.bind': `https://graph.microsoft.com/v1.0/teamsTemplates('${kind}')` })
const finance = async (access = adam) => `/teams/${(await get('/me/joinedTeams', access)).body.value.find((t: any) => t.displayName === 'Finance').id}`
const names = async (path: string, access = adam) => (await get(path, access)).body.value.map((one: any) => one.displayName)
/** Makes a team and gives its address and the one of its operation. */
const makes = async (more: object = {}) => {
  const answer = await send('POST', '/teams', { ...TEMPLATE(), displayName: 'Adatum', description: 'The new customer', ...more })
  expect([answer.status, answer.text]).toEqual([202, ''])
  const [, id] = /^\/teams\('([^']+)'\)$/.exec(answer.headers.get('content-location')!)!
  return { team: `/teams/${id}`, operation: `/teams/${id}/operations/${/operations\('([^']+)'\)$/.exec(answer.headers.get('location')!)![1]}` }
}

describe('a new team', () => {
  it('is not there at once: its order says so, and only then can anybody see it', async () => {
    await apps.do('microsoft', 'teams-take', { looks: 2 })
    const { team, operation } = await makes({ firstChannelName: 'Orders', visibility: 'public' })
    expect(await refusal(get(team))).toEqual([404, 'NotFound'])
    expect(await names('/me/joinedTeams')).not.toContain('Adatum')
    const seen = []
    for (let look = 0; look < 4; look++) seen.push((await get(operation)).body.status)
    expect(seen).toEqual([expect.stringMatching(/inProgress|notStarted/), expect.stringMatching(/inProgress|notStarted|succeeded/), 'succeeded', 'succeeded'])
    expect((await get(team)).body).toMatchObject({ displayName: 'Adatum', description: 'The new customer', visibility: 'public', isArchived: false })
    expect(await names(`${team}/channels`)).toEqual(['Orders'])
    expect((await get(`${team}/members`)).body.value.map((m: any) => [m.email, m.roles])).toEqual([['admin@acme.test', ['owner']]])
  })
  it('can come to nothing, and its order says why', async () => {
    await apps.do('microsoft', 'teams-take', { looks: 0, breaks: 'No more teams for this account.' })
    const { team, operation } = await makes()
    expect((await get(operation)).body).toMatchObject({ status: 'failed', error: { message: 'No more teams for this account.' } })
    expect((await get(team)).status).toBe(404)
  })
  it('needs one of the kinds that Microsoft offers, a name, and at most one owner', async () => {
    const wrong = async (body: object) => refusal(send('POST', '/teams', body))
    expect(await wrong({ displayName: 'x' })).toEqual([400, 'BadRequest'])
    expect(await wrong({ ...TEMPLATE('party'), displayName: 'x' })).toEqual([404, 'NotFound'])
    expect(await wrong({ ...TEMPLATE(), displayName: ' ' })).toEqual([400, 'BadRequest'])
    expect(await wrong({ ...TEMPLATE(), displayName: 'x'.repeat(257) })).toEqual([400, 'BadRequest'])
    expect(await wrong({ ...TEMPLATE(), displayName: 'x', members: [member('adam', 'owner'), member('mia', 'owner')] })).toEqual([400, 'BadRequest'])
    expect(await wrong({ ...TEMPLATE(), displayName: 'x', colour: 'red' })).toEqual([400, 'BadRequest'])
    expect(await refusal(send('POST', '/teams', { ...TEMPLATE(), displayName: 'x' }, await asPerson('adam', 'Team.ReadBasic.All')))).toEqual([403, 'Forbidden'])
  })
  it('by the app in its own name needs an owner', async () => {
    const app = await asApp('Team.Create')
    expect(await refusal(send('POST', '/teams', { ...TEMPLATE(), displayName: 'x' }, app))).toEqual([400, 'BadRequest'])
    expect((await send('POST', '/teams', { ...TEMPLATE(), displayName: 'x', members: [member('mia', 'owner')] }, app)).status).toBe(202)
  })
})

describe('a team that is there', () => {
  it('is changed by its owners alone, and only in what a team has', async () => {
    const team = await finance()
    expect((await send('PATCH', team, { description: 'Money', memberSettings: { allowDeleteChannels: false } })).status).toBe(204)
    expect((await get(team)).body).toMatchObject({ description: 'Money', memberSettings: { allowDeleteChannels: false } })
    expect(await refusal(send('PATCH', team, { owner: 'mia' }))).toEqual([400, 'BadRequest'])
    expect(await refusal(send('PATCH', team, { description: 'Mine' }, await asPerson('mia', 'TeamSettings.ReadWrite.All')))).toEqual([403, 'Forbidden'])
  })
  it('is archived and brought back, and takes no message in between', async () => {
    const team = await finance()
    const channel = `${team}/channels/${(await get(`${team}/channels`)).body.value[0].id}`
    await apps.do('microsoft', 'teams-take', { looks: 0 })
    expect((await send('POST', `${team}/archive`)).status).toBe(202)
    expect((await get(team)).body.isArchived).toBe(true)
    expect(await refusal(send('POST', `${team}/archive`))).toEqual([400, 'BadRequest'])
    expect((await refusal(send('POST', `${channel}/messages`, { body: { content: 'x' } })))[0]).toBe(403)
    expect((await send('POST', `${team}/unarchive`)).status).toBe(202)
    expect(await refusal(send('POST', `${team}/unarchive`))).toEqual([400, 'BadRequest'])
    expect((await send('POST', `${channel}/messages`, { body: { content: 'x' } })).status).toBe(201)
  })
  it('takes members one after the other, keeps its last owner, and lets go whoever is taken out', async () => {
    const team = await finance()
    const added = await send('POST', `${team}/members`, member('nora'))
    expect(added).toMatchObject({ status: 201, body: { displayName: 'Nora Nobody', roles: [] } })
    const nora = await asPerson('nora', 'Team.ReadBasic.All')
    expect(await names('/me/joinedTeams', nora)).toContain('Finance')
    expect((await send('DELETE', `${team}/members/${encodeURIComponent(added.body.id)}`)).status).toBe(204)
    expect(await names('/me/joinedTeams', nora)).not.toContain('Finance')
    const owners = (await get(`${team}/members`)).body.value.filter((m: any) => m.roles.includes('owner'))
    const gone = []
    for (const { id } of [...owners].sort((one: any) => (one.userId === user('adam') ? 1 : -1))) gone.push((await send('DELETE', `${team}/members/${encodeURIComponent(id)}`)).status)
    expect(gone).toEqual([...Array(owners.length - 1).fill(204), 400])
    expect(await refusal(send('POST', `${team}/members`, { roles: [] }))).toEqual([400, 'BadRequest'])
    expect(await refusal(send('POST', `${team}/members`, { ...member('nora'), 'user@odata.bind': "https://graph.microsoft.com/v1.0/users('0')" }))).toEqual([404, 'NotFound'])
  })
})

describe('a channel', () => {
  it('has a name of its own, without the signs that Teams does not take', async () => {
    const team = await finance()
    expect(await send('POST', `${team}/channels`, { displayName: 'Adatum & Zölle 🧾', description: 'x' })).toMatchObject({ status: 400 })
    expect(await send('POST', `${team}/channels`, { displayName: 'Zölle 🧾', description: 'x' })).toMatchObject({ status: 201, body: { displayName: 'Zölle 🧾', membershipType: 'standard' } })
    for (const displayName of ['In / out', 'zölle 🧾', '_x', 'x.', 'a..b', '', 'x'.repeat(51)]) expect([displayName, ...(await refusal(send('POST', `${team}/channels`, { displayName })))]).toEqual([displayName, 400, 'BadRequest'])
  })
  it('for some of the team alone is seen by nobody else, and a shared one takes a while', async () => {
    const team = await finance()
    const secret = await send('POST', `${team}/channels`, { displayName: 'Salaries', membershipType: 'private', members: [member('adam', 'owner')] })
    expect(secret).toMatchObject({ status: 201, body: { membershipType: 'private' } })
    const mia = await asPerson('mia', 'Channel.ReadBasic.All', 'ChannelMessage.Read.All', 'Team.ReadBasic.All')
    expect(await names(`${team}/channels`, mia)).not.toContain('Salaries')
    expect((await refusal(get(`${team}/channels/${secret.body.id}/messages`, mia)))[0]).toBe(403)
    expect((await send('POST', `${team}/channels/${secret.body.id}/members`, member('mia'))).status).toBe(201)
    expect(await names(`${team}/channels`, mia)).toContain('Salaries')
    expect(await refusal(send('POST', `${team}/channels/${secret.body.id}/members`, member('nora')))).toEqual([400, 'BadRequest'])
    expect((await send('POST', `${team}/channels`, { displayName: 'With Adatum', membershipType: 'shared', members: [member('adam', 'owner')] })).status).toBe(202)
    expect(await refusal(send('POST', `${team}/channels`, { displayName: 'With two', membershipType: 'shared', members: [member('adam', 'owner'), member('mia', 'owner')] }))).toEqual([400, 'BadRequest'])
    const open = (await get(`${team}/channels`)).body.value[0].id
    expect(await refusal(send('POST', `${team}/channels/${open}/members`, member('nora')))).toEqual([400, 'BadRequest'])
  })
  it('of another company stands beside the own ones, and its messages are at the other company', async () => {
    const { channel } = await apps.do('microsoft', 'shared-channel', { with: 'Finance', name: 'Joint delivery', company: 'Adatum' }) as { channel: string }
    const team = await finance()
    const [one] = (await get(`${team}/incomingChannels`)).body.value
    expect(one).toMatchObject({ id: channel, displayName: 'Joint delivery', membershipType: 'shared' })
    expect(await names(`${team}/channels`)).not.toContain('Joint delivery')
    expect((await get(`${team}/channels/${channel}/messages`)).status).toBe(404)
  })
  it('gets another name but no other kind, is deleted, and the general one stays', async () => {
    const team = await finance()
    const { id } = (await send('POST', `${team}/channels`, { displayName: 'Old' })).body
    expect((await send('PATCH', `${team}/channels/${id}`, { displayName: 'New', description: 'y' })).status).toBe(204)
    expect((await get(`${team}/channels/${id}`)).body).toMatchObject({ displayName: 'New', description: 'y' })
    expect(await refusal(send('PATCH', `${team}/channels/${id}`, { membershipType: 'private' }))).toEqual([400, 'BadRequest'])
    expect((await send('DELETE', `${team}/channels/${id}`)).status).toBe(204)
    expect((await get(`${team}/channels/${id}`)).status).toBe(404)
    const general = (await get(`${team}/channels`)).body.value.find((p: any) => p.displayName === 'General').id
    expect(await refusal(send('DELETE', `${team}/channels/${general}`))).toEqual([400, 'BadRequest'])
  })
})

describe('a message that is there', () => {
  const invoices = async () => { const team = await finance(); return `${team}/channels/${(await get(`${team}/channels`)).body.value.find((p: any) => p.displayName === 'Invoices').id}` }
  it('is changed, taken back and brought back by whoever wrote it, and by nobody else', async () => {
    const at = await invoices()
    const { id } = (await send('POST', `${at}/messages`, { body: { content: 'One' } })).body
    expect((await send('PATCH', `${at}/messages/${id}`, { body: { content: 'Two' } })).status).toBe(204)
    expect((await get(`${at}/messages/${id}`)).body).toMatchObject({ body: { content: 'Two' }, lastEditedDateTime: expect.any(String) })
    const mia = await asPerson('mia', 'ChannelMessage.ReadWrite', 'ChannelMessage.Read.All')
    expect((await refusal(send('PATCH', `${at}/messages/${id}`, { body: { content: 'Mine' } }, mia)))[0]).toBe(403)
    expect((await send('POST', `${at}/messages/${id}/softDelete`)).status).toBe(204)
    expect((await get(`${at}/messages/${id}`)).body).toMatchObject({ deletedDateTime: expect.any(String), body: { content: '' } })
    expect((await send('POST', `${at}/messages/${id}/undoSoftDelete`)).status).toBe(204)
    expect((await get(`${at}/messages/${id}`)).body).toMatchObject({ deletedDateTime: null, body: { content: 'Two' } })
  })
  it('takes one reaction of each kind from a person, and gives it back', async () => {
    const at = await invoices()
    const { id } = (await send('POST', `${at}/messages`, { body: { content: 'One' } })).body
    const reactions = async () => (await get(`${at}/messages/${id}`)).body.reactions.map((r: any) => r.reactionType)
    expect((await send('POST', `${at}/messages/${id}/setReaction`, { reactionType: '👍' })).status).toBe(204)
    expect(await reactions()).toEqual(['👍'])
    expect((await send('POST', `${at}/messages/${id}/unsetReaction`, { reactionType: '👍' })).status).toBe(204)
    expect(await reactions()).toEqual([])
    expect((await send('POST', `${at}/messages/${id}/unsetReaction`, { reactionType: '👍' })).status).toBe(400)
  })
  it('gives its pasted pictures by their own address, with their bytes', async () => {
    const at = await invoices()
    const data = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]).toString('base64')
    const { ids: [id] } = await apps.do('microsoft', 'talks', { in: 'Finance/Invoices', messages: [{ person: 'mia', html: '<p>Look <img src="picture:0"></p>', pictures: [{ data, type: 'image/png' }] }] }) as { ids: string[] }
    const [, picture] = /hostedContents\/([^/"]+)\/\$value/.exec((await get(`${at}/messages/${id}`)).body.body.content)!
    const there = await fetch(`${apps.at('graph.microsoft.com')}/v1.0${at}/messages/${id}/hostedContents/${picture}/$value`, { headers: { authorization: `Bearer ${adam}` } })
    expect([there.status, there.headers.get('content-type'), Buffer.from(await there.arrayBuffer()).toString('base64')]).toEqual([200, 'image/png', data])
    expect((await get(`${at}/messages/${id}/hostedContents/none/$value`)).status).toBe(404)
  })
})

describe('an online meeting', () => {
  const START = { startDateTime: '2027-02-10T14:30:00Z', endDateTime: '2027-02-10T15:00:00Z', subject: 'Month end' }
  it('is made once for the same number of ours, and has a link and a chat', async () => {
    const one = await send('POST', '/me/onlineMeetings/createOrGet', { externalId: 'case-1', ...START })
    const again = await send('POST', '/me/onlineMeetings/createOrGet', { externalId: 'case-1', ...START })
    expect([one.status, again.status, again.body.id]).toEqual([201, 200, one.body.id])
    expect(one.body).toMatchObject({ subject: 'Month end', joinWebUrl: expect.stringContaining('https://teams.microsoft.com/l/meetup-join/'), chatInfo: { threadId: expect.stringContaining('19:meeting_') } })
    expect((await send('POST', '/me/onlineMeetings', START)).body.id).not.toBe(one.body.id)
    expect(await refusal(send('POST', '/me/onlineMeetings', { ...START, endDateTime: '2027-02-10T14:00:00Z' }))).toEqual([400, 'BadRequest'])
    expect(await refusal(send('POST', '/me/onlineMeetings', { ...START, startDateTime: '2027-02-10 14:30' }))).toEqual([400, 'BadRequest'])
    expect(await refusal(send('POST', '/me/onlineMeetings/createOrGet', START))).toEqual([400, 'BadRequest'])
  })
  it('gives its notes only with the right for them, and only as far as the administrator allows', async () => {
    const { id, joinWebUrl } = (await send('POST', '/me/onlineMeetings', START)).body
    await apps.do('microsoft', 'transcript', { meeting: id, says: [{ who: 'mia', text: 'Fourteen are open.' }] })
    const [{ id: note }] = (await get(`/me/onlineMeetings/${id}/transcripts`)).body.value
    const read = (access = adam) => fetch(`${apps.at('graph.microsoft.com')}/v1.0/me/onlineMeetings/${id}/transcripts/${note}/content`, { headers: { authorization: `Bearer ${access}`, accept: 'text/vtt' } })
    expect(await (await read()).text()).toContain('<v Mia Member>Fourteen are open.</v>')
    expect((await read(await asPerson('adam', 'OnlineMeetings.ReadWrite'))).status).toBe(403)
    await apps.do('microsoft', 'transcript', { speakers: false })
    expect((await read()).status).toBe(403)
    await apps.do('microsoft', 'transcript', { transcripts: false })
    expect((await get(`/me/onlineMeetings/${id}/transcripts`)).status).toBe(403)
    // whoever is not invited does not know that it exists
    const mia = await asPerson('mia', 'OnlineMeetings.ReadWrite')
    expect((await get(`/me/onlineMeetings/${id}`, mia)).status).toBe(404)
    expect((await get(`/me/onlineMeetings?$filter=${encodeURIComponent(`JoinWebUrl eq '${joinWebUrl}'`)}`, mia)).body.value).toEqual([])
    expect((await send('DELETE', `/me/onlineMeetings/${id}`)).status).toBe(204)
    expect((await get(`/me/onlineMeetings/${id}`)).status).toBe(404)
  })
})

it('each kind of question has its own limit: one a second for the messages of one channel, and four new members in a minute', async () => {
  const calm = await startFakeApps({ port: 0, now: () => new Date('2026-12-28T10:00:00Z') })
  try {
    await calm.do('microsoft', 'app', { agreed_for_everybody: RIGHTS })
    const its = graphOf(() => calm)
    const access = await its.asPerson('adam', ...ALL)
    const team = `/teams/${(await its.call(access, 'GET', '/me/joinedTeams')).body.value.find((t: any) => t.displayName === 'Finance').id}`
    const [one, other] = (await its.call(access, 'GET', `${team}/channels`)).body.value.map((p: any) => `${team}/channels/${p.id}/messages`)
    const asked = async (path: string) => (await its.call(access, 'GET', path)).status
    expect([await asked(one), await asked(one), await asked(other)]).toEqual([200, 429, 200])
    await calm.forward(1000)
    expect(await asked(one)).toBe(200)
    const added = []
    for (const key of ['nora', 'nora', 'nora', 'nora', 'nora']) added.push((await its.call(access, 'POST', `${team}/members`, member(key))).status)
    expect(added.at(-1)).toBe(429)
  } finally {
    await calm.stop()
  }
})
