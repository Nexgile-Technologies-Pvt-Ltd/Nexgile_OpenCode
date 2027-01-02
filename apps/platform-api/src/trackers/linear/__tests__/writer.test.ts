/** The calls that change an issue of Linear, against the made-up one: each field, statuses, labels, new issues, webhooks, and who may do what. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { TrackerError } from '../../errors.ts'
import type { TicketAbove, TicketWriter } from '../../writer.ts'
import { NotAllowed } from '../../webhooks.ts'
import { refusedOf } from '../refused.ts'
import { thereAndBack } from '../texts.ts'
import { isOld, linearWebhooks } from '../webhooks.ts'
import { LINEAR_WRITER_ACCESS, LINEAR_WRITER_SCOPE, linearWriter, mayWrite } from '../writer.ts'
import { linearThere, type LinearThere } from './linear-session.ts'

let there: LinearThere
let shop = ''
beforeAll(async () => void (there = await linearThere()))
afterAll(() => there.server.stop())
beforeEach(async () => {
  there.open()
  there.linear.key('writes', { person: 'eddie', scopes: ['read', 'write'] })
  there.linear.key('reads', { person: 'eddie', scopes: ['read'] })
  there.linear.key('elsewhere', { person: 'eddie', scopes: ['read', 'write'], teams: ['OPS'] })
  shop = await there.linear.team('SHOP', 'Web shop')
})
const writer = (token = 'writes', team = shop, key = 'SHOP'): TicketWriter => linearWriter(there.session({ token }), { externalId: team, key })
const add = (issue: Parameters<LinearThere['linear']['add']>[1]) => there.linear.add('SHOP', issue).split('-')[1]!
const see = (id: string) => there.linear.view(`SHOP-${id}`)
const mia = async () => (await personsIds()).mia!
async function personsIds(): Promise<Record<string, string>> {
  const res = await there.session({ token: 'writes' }).request('/graphql', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ query: '{ users(first: 50) { nodes { id displayName } } }' }) })
  return Object.fromEntries((res.json() as { data: { users: { nodes: Array<{ id: string; displayName: string }> } } }).data.users.nodes.map((u) => [u.displayName, u.id]))
}

describe('a change', () => {
  test('every field, in one call; what is not said stays', async () => {
    const id = add({ title: 'Refunds', text: 'Old', labels: ['Feature'], estimate: 3 })
    expect(await writer().edit(id, { title: 'Refunds & more', purpose: 'Within **14 days**.', priority: '2', dueDate: '2027-01-31', labels: ['Bug', 'shop'], assignee: await mia() })).toBeNull()
    expect(see(id)).toMatchObject({ title: 'Refunds & more', text: 'Within **14 days**.', state: 'Backlog', labels: ['Bug', 'shop'], assignee: 'mia', priority: 2, due: '2027-01-31', estimate: 3, comments: [] })
    expect(there.linear.writes).toEqual(['issueLabelCreate', 'issueUpdate'])
    expect(await writer().edit(id, { labels: [], assignee: null, purpose: '', dueDate: null, priority: '0' })).toBeNull()
    expect(see(id)).toMatchObject({ title: 'Refunds & more', text: null, labels: [], assignee: null, priority: 0, due: null })
    const calls = there.linear.writes.length
    expect(await writer().edit(id, {})).toBeNull()
    expect(there.linear.writes).toHaveLength(calls)
  })

  test('a label that somebody else puts on meanwhile stays; one that Linear has in another case is taken; of a group there is one', async () => {
    const { linear } = there
    const id = add({ title: 'Refunds', labels: ['Bug'] })
    const w = writer()
    expect(await w.edit(id, { labels: ['BUG', 'feature'] })).toBeNull()
    expect(see(id).labels.toSorted()).toEqual(['Bug', 'Feature'])
    linear.change(`SHOP-${id}`, { labels: ['Bug', 'Feature', 'Checkout'] })
    expect(await w.edit(id, { labels: ['bug'] })).toBeNull()
    expect(see(id).labels).toEqual(['Bug'])
    // one that was made after the labels were read is nobody's to take away
    linear.label('SHOP', 'Vouchers')
    linear.change(`SHOP-${id}`, { labels: ['Bug', 'Vouchers'] })
    expect(await w.edit(id, { labels: ['feature'] })).toBeNull()
    expect(see(id).labels.toSorted()).toEqual(['Feature', 'Vouchers'])
    linear.change(`SHOP-${id}`, { labels: ['Bug'] })
    expect(await w.edit(id, { labels: ['Checkout', 'Invoices'] })).toMatchObject({ gone: false, fields: { labels: expect.any(String) } })
    expect(see(id).labels).toEqual(['Bug'])
  })

  test('a person who is not there, a day that is none, and an issue that is gone', async () => {
    const id = add({ title: 'Refunds' })
    expect(await writer().edit(id, { assignee: crypto.randomUUID() })).toMatchObject({ gone: false, fields: { assignee: 'Could not find referenced User.' } })
    expect(await writer().edit(id, { title: 'Not either', assignee: crypto.randomUUID() })).toMatchObject({ gone: false, fields: { assignee: expect.any(String) } })
    expect(see(id).title).toBe('Refunds')
    there.linear.remove(`SHOP-${id}`)
    expect(await writer().edit(id, { title: 'Gone' })).toMatchObject({ gone: true })
    expect(await writer().move(id, 'x', null)).toMatchObject({ gone: true })
    expect(await writer().comment(id, 'Hello')).toMatchObject({ gone: true })
    expect(await writer().transitions(id)).toEqual([])
    expect(await writer().edit('999', { title: 'Never' })).toMatchObject({ gone: true })
  })

  test('priorities are the five that Linear has', async () => {
    expect(await writer().priorities('1')).toEqual(['No priority', 'Urgent', 'High', 'Medium', 'Low'].map((name, n) => ({ id: String(n), name })))
  })

  test('a text of ours comes back with other signs for the same, and is known again', async () => {
    const text = 'One  \n\n\n\n- two\n- three\n\n```\n- as it is\n```\n\nhttps://example.test/a_b'
    const id = add({ title: 'Refunds' })
    expect(await writer().edit(id, { purpose: text })).toBeNull()
    const client = (await import('../client.ts')).linearClient(there.session({ token: 'reads' }))
    const [ticket] = await client.some([id], { project: shop, fields: [], epicField: null, sprintField: null, comments: false })
    expect(ticket!.body).not.toBe(text)
    expect(thereAndBack(text)).toContain(ticket!.body)
  })
})

describe('statuses', () => {
  test('from each to each, but never to a duplicate and never back to what waits for a first look', async () => {
    const id = add({ title: 'Refunds' })
    const w = writer()
    expect((await w.statuses(id)).map((s) => s.name)).toEqual(['Backlog', 'Todo', 'In Progress', 'In Review', 'Done', 'Canceled'])
    for (const name of ['Done', 'Todo', 'Canceled', 'In Review', 'Backlog', 'In Progress']) {
      const way = (await w.transitions(id)).find((t) => t.to.name === name)!
      expect(await w.move(id, way.id, null)).toBeNull()
      expect(see(id).state).toBe(name)
      expect((await w.transitions(id)).map((t) => t.to.name)).not.toContain(name)
    }
    expect(await w.move(id, crypto.randomUUID(), null)).toMatchObject({ gone: false, fields: { status: expect.any(String) } })
    const ops = writer('writes', await there.linear.teamId('OPS'), 'OPS')
    expect((await ops.statuses('1')).map((s) => s.name)).toEqual(['Backlog', 'Todo', 'Waiting', 'Done', 'Canceled'])
  })

  test('a comment', async () => {
    const id = add({ title: 'Refunds' })
    expect(await writer().comment(id, 'Done in **SHO-1**.')).toBeNull()
    expect(see(id).comments.map((c) => [c.body, c.by])).toEqual([['Done in **SHO-1**.', 'eddie']])
  })
})

describe('a new issue', () => {
  test('an epic, a story below it, a bug below that; one below something that is gone', async () => {
    const w = writer()
    const epic = await w.create({ project: 'SHOP', type: 'parent', title: 'Payments', purpose: 'All ways to pay.' })
    expect(epic).toEqual({ id: '1', key: 'SHOP-1' })
    const story = await w.create({ project: 'SHOP', type: 'issue', title: 'Pay by card', purpose: '', above: epic as TicketAbove })
    expect(await w.create({ project: 'SHOP', type: 'bug', title: 'The form', purpose: '', above: story as TicketAbove })).toEqual({ id: '3', key: 'SHOP-3' })
    expect(['1', '2', '3'].map((id) => see(id)).map((i) => [i.title, i.text, i.labels, i.parent])).toEqual([['Payments', 'All ways to pay.', [], null], ['Pay by card', '', [], 'SHOP-1'], ['The form', '', ['Bug'], 'SHOP-2']])
    expect(await w.create({ project: 'SHOP', type: 'issue', title: 'Lost', purpose: '', above: { id: '77', key: 'SHOP-77', epic: true } })).toMatchObject({ gone: false, words: expect.stringContaining('SHOP-77') })
    expect(await w.create({ project: 'SHOP', type: 'task', title: 'Lost', purpose: '' })).toMatchObject({ gone: false })
    expect(there.linear.writes).toHaveLength(3)
  })
})

test('whether the credential may write, and whether the account sees the team; nothing is made to find that out', async () => {
  expect(await writer().missing('SHOP')).toEqual([])
  expect(await writer('reads').missing('SHOP')).toEqual([LINEAR_WRITER_SCOPE])
  expect(await writer('elsewhere').missing('SHOP')).toEqual([LINEAR_WRITER_ACCESS])
  expect([await mayWrite(there.session({ token: 'writes' })), await mayWrite(there.session({ token: 'reads' }))]).toEqual([true, false])
  expect(there.linear.writes).toEqual([])
  expect(await writer('reads').edit(add({ title: 'Mine' }), { title: 'No' })).toMatchObject({ gone: false, words: expect.any(String) })
  expect(see('1').title).toBe('Mine')
})

test('the app of the customer: it signs in for itself, and an answer without a token is a refusal', async () => {
  const { clientId, clientSecret } = there.linear.app
  const app = there.session({ clientId, secret: clientSecret })
  const id = add({ title: 'Refunds' })
  expect(await linearWriter(app, { externalId: shop, key: 'SHOP' }).edit(id, { title: 'By the app' })).toBeNull()
  expect(see(id).title).toBe('By the app')
  // an app that reads only asks for no more than that
  expect(await linearWriter(there.session({ secret: clientSecret }, clientId), { externalId: shop, key: 'SHOP' }).missing('SHOP')).toEqual([LINEAR_WRITER_SCOPE])
  expect(there.server.seen.filter((r) => r.path.startsWith('/oauth/token'))).toHaveLength(2)
  await expect(linearWriter(there.session({ clientId, secret: 'made-up-wrong' }), { externalId: shop, key: 'SHOP' }).missing('SHOP')).rejects.toMatchObject({ code: 'credential_refused' })
  there.linear.appSignsIn(false)
  await expect(linearWriter(there.session({ clientId, secret: clientSecret }), { externalId: shop, key: 'SHOP' }).missing('SHOP')).rejects.toMatchObject({ code: 'client_credentials_off' })
})

describe('what Linear says when it refuses', () => {
  const error = (message: string, said: string | null, code: string | null = null) => ({ type: null, path: [], message, code, said })
  test('its words for a person, at the field that they are about', () => {
    expect(refusedOf({ errors: [error('x', 'Due date is in the past.')] }, ['title', 'dueDate'])).toEqual({ gone: false, words: 'Due date is in the past.', fields: { dueDate: 'Due date is in the past.' } })
    expect(refusedOf({ errors: [error('Entity not found: Issue', 'Could not find referenced Issue.')] }, ['title'])).toMatchObject({ gone: true })
    expect(refusedOf({ errors: [error('Entity not found: User', null)] }, ['title', 'assignee'])).toMatchObject({ gone: false, fields: { assignee: 'Entity not found: User' } })
    expect(refusedOf({ errors: [error('No.', null)] }, ['title', 'labels'])).toEqual({ gone: false, words: 'No.', fields: {} })
    expect(refusedOf({ errors: [error('a'.repeat(4_000), null)] }).words.length).toBeLessThanOrEqual(255)
  })
})

describe('the webhook of a team', () => {
  const hook = { url: 'https://app.nexgile.test/api/v1/webhooks/linear/1', secret: 'made-up-hook-secret' }
  test("an administrator's key makes it, sees it, and takes it away; nobody else may", async () => {
    const { linear } = there
    linear.key('admins', { person: 'olivia', scopes: ['read', 'admin'] })
    const admin = there.session({ token: 'admins' })
    const id = await linearWebhooks.make(admin, { ...hook, project: shop })
    expect(linear.webhooks).toEqual([{ id, url: hook.url, team: 'SHOP', enabled: true, types: ['Issue', 'Comment'] }])
    expect(await linearWebhooks.look(admin, id, hook.url)).toBe('there')
    expect(await linearWebhooks.look(admin, id, `${hook.url}2`)).toBe('gone')
    linear.webhooksOff()
    expect(await linearWebhooks.look(admin, id, hook.url)).toBe('off')
    await linearWebhooks.remove(admin, id)
    expect(linear.webhooks).toEqual([])
    expect(await linearWebhooks.look(admin, id, hook.url)).toBe('gone')
    // one that is gone already is no mistake
    await linearWebhooks.remove(admin, id)
    // one whose answer got lost is the one that is used
    there.server.fail({ method: 'POST', path: '/graphql', sent: /webhookCreate/ }, { kind: 'cut', afterBytes: 0 })
    const lost = await linearWebhooks.make(admin, { ...hook, project: shop })
    expect(linear.webhooks.map((one) => one.id)).toEqual([lost])
    await linearWebhooks.remove(admin, lost)
    for (const token of ['writes', 'reads']) await expect(linearWebhooks.make(there.session({ token }), { ...hook, project: shop })).rejects.toBeInstanceOf(NotAllowed)
    await expect(linearWebhooks.make(there.session({ clientId: linear.app.clientId, secret: linear.app.clientSecret }), { ...hook, project: shop })).rejects.toBeInstanceOf(NotAllowed)
    await expect(linearWebhooks.make(admin, { ...hook, project: crypto.randomUUID() })).rejects.toBeInstanceOf(TrackerError)
  })

  test('a message is old after a minute, and one without its time too', () => {
    const now = Date.now()
    for (const [at, old] of [[now, false], [now - 60_000, false], [now - 60_001, true], [now + 60_001, true], [String(now), true], [undefined, true], [Number.NaN, true]] as const) expect([at, isOld({ webhookTimestamp: at }, now)]).toEqual([at, at !== at ? false : old])
    for (const odd of [null, 'x', []]) expect(isOld(odd, now)).toBe(true)
  })
})
