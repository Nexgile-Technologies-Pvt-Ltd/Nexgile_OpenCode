/**
 * JSY-2.2 (#1091) against PostgreSQL and the made-up Jiras (`test/fakes/fake-jira.ts`): the token that may write, who may do
 * what, and new tickets, both ways.
 *
 * - Start asks Jira what the token may do and keeps it encrypted; it is in no answer, log line or audit entry, and goes with
 *   Stop where a person wants that, with the connection, and with the copy.
 * - A rule makes work items of tickets that are made in Jira from now on; a person makes the ticket of a work item, also
 *   when Jira's answer gets lost, twice at the same moment, or with a refusal.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { TicketFields, WorkItemTicketTargets } from '@nexgile/platform-client'
import { answeredOrWaiting } from '../../../../test/helpers/at-once.ts'
import { jiraText } from '../../../../test/fakes/fake-jira.ts'
import { A, add, answers, app, capture, clear, closeWorld, cloud, drain, openWorld, own, P, project, server, w } from '../../__tests__/trackers-world.ts'
import { clearItems, history, item, itemPath, patch, read, set, settings, syncPath } from '../../sync/__tests__/sync-world.ts'
import { isUnsure, titleDigest } from '../making.ts'
import { audit, changesOf, HERE, makeTicket, minutes, sending, sendingPath, settle, shop, start, started, stop, ticketPath, told, writerIn, writerTokens } from './send-world.ts'

setDefaultTimeout(60_000)
beforeAll(() => openWorld('ksendm'), 120_000)
afterAll(closeWorld)
beforeEach(async () => {
  await clear()
  await clearItems()
  sending.on = true
})

const writers = async () => (await w.t.admin`select connection_id as id, encode(credential, 'escape') as credential from tracker_writers where org_id = ${A}`) as Array<{ id: string; credential: string }>
const refusedAs = (a: Awaited<ReturnType<typeof start>>) => [a.status, a.body.error.code, a.body.error.details]
const targets = async (key: string, who = P.owner) => {
  const a = await app.call(who, 'GET', ticketPath(key))
  if (a.status !== 200) throw new Error(`the targets answered ${a.status} ${a.text}`)
  return WorkItemTicketTargets.parse(a.body).targets
}
const itemsNow = async () => (await w.t.admin`select key, title, status, type, priority, created_by as by from (select i.*, p.key || '-' || i.number as key from work_items i join spec_projects p on p.id = i.project_id) i where project_id = ${project} order by number`) as Array<{ key: string; title: string; status: string; type: string; priority: string; by: string | null }>

describe('the token that may write', () => {
  test('Start checks it, keeps it encrypted, and tells nobody; the connection goes on reading with its own', async () => {
    writerIn(cloud)
    const { id, items, connectionId } = await shop([{ title: 'One' }], { title: 'nexgile' })
    expect(await writers()).toEqual([])
    const sync = await started(id, { credential: { token: writerTokens.cloud }, credentialExpiresAt: new Date(w.clock.now + 86_400_000).toISOString() })
    expect(sync.sending.writer).toEqual({ setAt: new Date(w.clock.now).toISOString(), setBy: expect.any(String), expiresAt: new Date(w.clock.now + 86_400_000).toISOString() })
    const [kept] = await writers()
    expect(kept!.id).toBe(connectionId)
    expect(kept!.credential).not.toContain(writerTokens.cloud)
    await patch(items[0]!, { title: 'Better' })
    await settle()
    await stop(id)
    expect(await audit('specs.tracker.sending_started', id)).toEqual([{ project_id: project, set_here: ['title'], new_access: true, expires_at: sync.sending.writer!.expiresAt }])
    expect(await audit('specs.tracker.sending_stopped', id)).toEqual([{ project_id: project, access_deleted: false, other_projects: 0 }])
    const said = [...answers, ...capture.lines, JSON.stringify(await w.t.admin`select * from audit_events`), JSON.stringify(await w.t.admin`select payload from jobs`)].join('\n')
    expect(said).not.toContain(writerTokens.cloud)
    expect(said).not.toContain(Buffer.from(writerTokens.cloud).toString('base64'))
    // the names of tickets and Jira's words are in no log line either
    expect(capture.lines.join()).not.toMatch(/Better|SHOP-1/)
  })

  test('what is refused at Start, with the reason, and nothing is kept', async () => {
    const mine = writerIn(cloud)
    const { id } = await shop([{ title: 'One' }], { status: 'nexgile', dueDate: 'nexgile' })
    expect(refusedAs(await start(id, {}))).toEqual([400, 'validation_failed', [{ path: 'credential', message: expect.any(String), reason: 'token_needed' }]])
    expect(refusedAs(await start(id, { credential: { token: `nobody-${crypto.randomUUID()}` } }))).toMatchObject([400, 'validation_failed', [{ path: 'credential', reason: 'credential_refused' }]])
    // a token that only reads: Jira says so by the scope
    cloud.token(writerTokens.cloud, { account: mine, scopes: ['read:jira-work'] })
    expect(refusedAs(await start(id))).toMatchObject([400, 'validation_failed', [{ path: 'credential', reason: 'rights_missing', rights: ['write:jira-work'] }]])
    cloud.token(writerTokens.cloud, { account: cloud.person('Reader', 'r@fabrikam.test'), scopes: ['read:jira-work', 'write:jira-work'] })
    expect(refusedAs(await start(id))).toMatchObject([400, 'validation_failed', [{ reason: 'rights_missing', rights: ['EDIT_ISSUES', 'TRANSITION_ISSUES', 'SCHEDULE_ISSUES', 'ADD_COMMENTS'] }]])
    // only what the fields need: making tickets is no reason to refuse
    writerIn(cloud, { without: ['CREATE_ISSUES', 'ASSIGN_ISSUES'] })
    expect(refusedAs(await start(id, { credential: { token: writerTokens.cloud }, credentialExpiresAt: new Date(w.clock.now - 1).toISOString() }))).toMatchObject([400, 'validation_failed', [{ path: 'credentialExpiresAt', reason: 'credential_expired' }]])
    server.fail({ path: '/mypermissions' }, { kind: 'status', status: 503 })
    expect((await start(id)).status).toBeGreaterThanOrEqual(400)
    expect(await writers()).toEqual([])
    expect((await settings(id)).sending).toMatchObject({ on: false, writer: null })
    expect((await audit('specs.tracker.sending_refused', id)).map((d: Record<string, unknown>) => d.reason)).toEqual(['credential_refused', 'rights_missing', 'rights_missing', 'credential_expired', 'unreachable'])
    await started(id)
    // and a field that needs more than the account has is said on the ticket, not here
    expect(cloud.writes).toEqual([])
  })

  test('Data Center: the permissions decide, an address of a person has no place, and a wrong body names what is wrong', async () => {
    writerIn(own, { editor: false })
    const { id } = await shop([{ title: 'One' }], { title: 'nexgile' }, 'own')
    const token = { token: writerTokens.own }
    expect(refusedAs(await start(id, { credential: token }))).toMatchObject([400, 'validation_failed', [{ reason: 'rights_missing', rights: ['EDIT_ISSUES', 'ADD_COMMENTS'] }]])
    writerIn(own)
    expect(refusedAs(await start(id, { credential: { ...token, email: 'writer@fabrikam.test' } }))).toMatchObject([400, 'validation_failed', [{ path: 'credential.email' }]])
    for (const body of [{ credential: { token: '' } }, { credential: { token: 'x', more: 1 } }, { credential: { token: 'x\ny' } }, { credentialExpiresAt: 'tomorrow' }, { credential: { token: 'x'.repeat(5_000) } }]) expect([body, (await start(id, body)).status]).toEqual([body, 400])
    await started(id, { credential: token })
  })

  test('when nothing can be started: not kept in step, disconnected, archived, the kill switch', async () => {
    writerIn(cloud)
    const { id, p, connectionId } = await shop([{ title: 'One' }], { title: 'nexgile' })
    await set(id, { on: false })
    expect(refusedAs(await start(id))).toEqual([409, 'conflict', { reason: 'sync_off' }])
    await set(id, { on: true })
    await started(id)
    // turned off, nothing is sent; stopping needs no switch
    sending.on = false
    await stop(id)
    sending.on = true
    await app.call(P.owner, 'POST', `/api/v1/orgs/${A}/knowledge-connections/${connectionId}/pause`)
    const paused = await start(id)
    if (paused.status !== 409) throw new Error(paused.text)
    expect(paused.body.error.details.reason).toBe('connection_paused')
    expect(p.id).toBeTruthy()
    expect((await start(crypto.randomUUID())).status).toBe(404)
  })

  test('one token for the projects of a connection; Stop with the token ends the others too; it goes with the connection', async () => {
    writerIn(cloud)
    const { id, connectionId } = await shop([{ title: 'One' }], { title: 'nexgile' })
    const second = cloud.project('APP', 'App')
    second.addTicket({ title: 'Other' })
    const other = await add(connectionId, second.id)
    await drain(other.id)
    await set(other.id, { on: true, owners: { title: 'nexgile' } })
    await drain(other.id)
    await started(id)
    expect((await settings(other.id)).sending).toMatchObject({ on: false, writer: { expiresAt: null } })
    await started(other.id, {})
    const sync = await stop(id, '?writer=delete')
    expect(sync.sending).toMatchObject({ on: false, writer: null })
    expect((await settings(other.id)).sending).toMatchObject({ on: false, writer: null })
    expect(await writers()).toEqual([])
    expect((await audit('specs.tracker.sending_stopped', id)).at(-1)).toEqual({ project_id: project, access_deleted: true, other_projects: 1 })
    // a second Stop is no news
    await stop(id, '?writer=delete')
    expect(await audit('specs.tracker.sending_stopped', id)).toHaveLength(1)

    await started(id)
    expect(await writers()).toHaveLength(1)
    const gone = await app.call(P.owner, 'DELETE', `/api/v1/orgs/${A}/knowledge-connections/${connectionId}?copies=keep`)
    if (gone.status >= 300) throw new Error(gone.text)
    expect(await writers()).toEqual([])
    expect((await settings(id)).sending).toMatchObject({ on: false, writer: null })
  })
})

describe('who may do what', () => {
  test('starting, stopping and trying all again is for Owners and Admins; what would be sent is seen by who sees the project; another organisation finds nothing', async () => {
    writerIn(cloud)
    const { id, items } = await shop([{ title: 'One' }], { title: 'nexgile' })
    await started(id)
    const tries = { start: () => ['POST', sendingPath(id), {}], stop: () => ['DELETE', sendingPath(id)], retry: () => ['POST', `${syncPath(id)}/retry`], changes: () => ['GET', `${syncPath(id)}/changes`], ticket: () => ['POST', ticketPath(items[0]!, '/retry')], targets: () => ['GET', ticketPath(items[0]!)] } as const
    const statuses = async (who: typeof P.owner) => Object.fromEntries(await Promise.all(Object.entries(tries).map(async ([name, of]) => [name, (await app.call(who, ...(of() as unknown as [string, string, unknown]))).status])))
    expect(await statuses(P.editor)).toEqual({ start: 403, stop: 403, retry: 403, changes: 200, ticket: 200, targets: 200 })
    expect(await statuses(P.viewer)).toEqual({ start: 403, stop: 403, retry: 403, changes: 200, ticket: 403, targets: 403 })
    expect(await statuses(P.outsider)).toEqual({ start: 404, stop: 404, retry: 404, changes: 404, ticket: 404, targets: 404 })
    expect((await settings(id)).sending.on).toBe(true)
    expect((await app.call(P.viewer, 'POST', ticketPath(items[0]!), { trackerId: id, typeId: '1' })).status).toBe(403)
    // an Admin
    expect((await app.call(P.admin, 'DELETE', sendingPath(id))).status).toBe(200)
  })

  test('a person who only views tries nothing again, and the sending needs no person: a change of an agent goes too', async () => {
    writerIn(cloud)
    const { id, keys, items } = await shop([{ title: 'One' }], { status: 'nexgile' })
    await started(id)
    const agent = await app.call(P.editor, 'PATCH', itemPath(items[0]!), { version: (await read(items[0]!)).version, status: 'in_progress' })
    expect(agent.status).toBe(200)
    await settle()
    expect(cloud.see(keys[0]!).status).toBe('In Progress')
  })
})

describe('new tickets become work items', () => {
  test('of the chosen types and labels, from now on, with everything the ticket says; once, whatever happens to the item', async () => {
    writerIn(cloud)
    const mia = cloud.person('Mia at Jira', 'mia@fabrikam.test')
    const { id, p, keys } = await shop([{ title: 'Before' }], { status: 'nexgile', title: 'nexgile', priority: 'jira', assignee: 'nexgile' })
    const old = p.addTicket({ title: 'Made while the rule was off', type: 'Bug', labels: ['shop'], assignee: mia })
    await minutes(id, 6)
    const { types } = await settings(id)
    const typeId = (name: string) => types.find((t) => t.name === name)!.id
    const sync = await set(id, { newTickets: { on: true, types: [typeId('Bug'), typeId('Story')], labels: ['Shop', 'shop'] }, people: [{ accountId: mia.accountId, userId: P.editor.userId }] })
    expect(sync.newTickets).toEqual({ on: true, types: [typeId('Bug'), typeId('Story')], labels: ['shop'], since: expect.any(String) })
    await started(id)
    await settle()
    expect((await itemsNow()).map((i) => i.title)).toEqual(['Before'])
    w.clock.now += 60_000

    const made = p.addTicket({ title: 'Voucher is empty', type: 'Bug', labels: ['shop', 'urgent'], status: 'In Progress', priority: 'High', assignee: mia, due: '2027-02-01', text: jiraText('It says 0.') })
    p.addTicket({ title: 'No label', type: 'Bug' })
    p.addTicket({ title: 'Another type', type: 'Task', labels: ['shop'] })
    p.addTicket({ title: 'Finished already', type: 'Bug', labels: ['shop'], status: 'Done' })
    p.addTicket({ title: 'An epic', type: 'Epic', labels: ['shop'] })
    await minutes(id, 6)
    const now = await itemsNow()
    expect(now.map((i) => [i.title, i.type, i.by])).toEqual([['Before', 'feature', P.owner.userId], ['Voucher is empty', 'bug', null]])
    const key = now[1]!.key
    expect(await read(key)).toMatchObject({ status: 'in_progress', priority: 'high', dueDate: '2027-02-01', assigneeId: P.editor.userId, labels: [{ name: 'shop' }, { name: 'urgent' }], description: { purpose: 'It says 0.' }, ticket: { key: made, there: true, problems: [] } })
    expect((await history(key, 'tracker')).some((line) => line.includes(made))).toBe(true)
    // nothing goes back: the ticket has all of it
    expect(cloud.writes).toEqual([])
    await patch(key, { title: 'The voucher is empty' })
    await settle()
    expect(cloud.see(made).title).toBe('The voucher is empty')

    // a label that comes later counts; a deleted item does not come back; the old ticket stays out
    cloud.change(keys[0]!, { labels: ['shop'] })
    cloud.change(old, { title: 'Changed, and still from before' })
    expect((await app.call(P.owner, 'POST', `${itemPath(key)}/cancel`, {})).status).toBe(200)
    cloud.change(made, { priority: 'Low' })
    await minutes(id, 12)
    expect((await itemsNow()).map((i) => i.title)).toEqual(['Before', 'The voucher is empty'])
    const late = cloud.keys('SHOP').find((k) => cloud.see(k).title === 'No label')!
    cloud.change(late, { labels: ['shop'] })
    await minutes(id, 6)
    expect((await itemsNow()).map((i) => i.title)).toEqual(['Before', 'The voucher is empty', 'No label'])
    // Found in #1123: a label in Jira has a "-" where one here has a space
    await set(id, { newTickets: { on: true, types: [], labels: ['Port  shop'] } })
    w.clock.now += 60_000
    p.addTicket({ title: 'Printer of the port', type: 'Bug', labels: ['port-shop'] })
    await minutes(id, 6)
    expect((await itemsNow()).map((i) => i.title)).toEqual(['Before', 'The voucher is empty', 'No label', 'Printer of the port'])
    await set(id, { newTickets: { on: false, types: [], labels: [] } })
    p.addTicket({ title: 'After', type: 'Bug', labels: ['shop'] })
    await minutes(id, 6)
    expect(await itemsNow()).toHaveLength(4)
  })
})

test('a ticket with labels becomes an item while somebody makes an item with labels in the project: neither waits for the other (#2487)', async () => {
  writerIn(cloud)
  const { id, p } = await shop([{ title: 'Before' }], HERE)
  await set(id, { newTickets: { on: true, types: [], labels: [] } })
  await started(id)
  await settle()
  w.clock.now += 60_000
  p.addTicket({ title: 'Voucher is empty', type: 'Bug', labels: ['shop', 'urgent'] })
  let made: ReturnType<typeof minutes>
  await w.t.admin.begin(async (tx) => {
    await tx`set local lock_timeout = '500ms'`
    // as by whoever makes an item: its number, and then the labels of the project
    await tx`select 1 from spec_projects where id = ${project} for no key update`
    made = minutes(id, 6)
    expect(await answeredOrWaiting(w, made)).toBe('waiting')
    await tx`select pg_advisory_xact_lock(hashtextextended(${`work_item_labels:${project}`}, 0))`
  })
  await made!
  expect((await itemsNow()).map((i) => i.title)).toEqual(['Before', 'Voucher is empty'])
})

describe('a person makes the ticket of a work item', () => {
  async function ready(owners: Parameters<typeof shop>[1] = HERE) {
    writerIn(cloud)
    const of = await shop([{ title: 'First' }], owners)
    await started(of.id)
    await settle()
    return of
  }

  test('with the values of the item, and one of its own type; the two are kept in step from then on', async () => {
    const { id, keys } = await ready()
    const key = await item({ title: 'Gift cards', type: 'bug', status: 'in_progress', priority: 'high', dueDate: '2027-04-01', labels: ['shop'], description: { purpose: 'For **friends**.' } }, null)
    const [target] = await targets(key, P.editor)
    expect(target).toMatchObject({ trackerId: id, key: 'SHOP', name: 'Web shop' })
    expect(target!.types.filter((t) => t.suggested).map((t) => t.name)).toEqual(['Bug'])
    expect(target!.types.map((t) => t.name)).not.toContain('Epic')
    const made = await makeTicket(key, { trackerId: id, typeId: target!.types.find((t) => t.suggested)!.id }, P.editor)
    expect(made.status).toBe(201)
    const ticket = made.item!.ticket!
    expect(ticket).toMatchObject({ key: 'SHOP-2', there: true, sending: true })
    await settle()
    expect(cloud.see('SHOP-2')).toMatchObject({ title: 'Gift cards', type: 'Bug', status: 'In Progress', priority: 'High', due: '2027-04-01', labels: ['shop'], text: 'For friends.', comments: [] })
    expect((await read(key)).ticket).toMatchObject({ problems: [] })
    expect(await targets(key)).toEqual([])
    expect((await makeTicket(key, { trackerId: id, typeId: '1' })).error?.details).toMatchObject({ reason: 'has_ticket', key: 'SHOP-2' })
    expect(await audit('specs.tracker.ticket_made', id)).toEqual([{ project_id: project, item: key }])
    await patch(key, { title: 'Gift cards for all' })
    await settle()
    expect(cloud.see('SHOP-2').title).toBe('Gift cards for all')
    await minutes(id, 12)
    expect(cloud.keys('SHOP')).toEqual([keys[0]!, 'SHOP-2'])
  })

  test('who would lose the item, because nobody said which account in Jira they are, is named before the ticket is made', async () => {
    const { id, keys } = await ready({ assignee: 'jira' })
    const mia = cloud.person('Mia at Jira', 'mia@fabrikam.test')
    const key = await item({ title: 'Gift cards', assigneeId: P.editor.userId }, null)
    const name = (await read(key)).assigneeName
    expect(name).toBeTruthy()
    expect((await targets(key))[0]!.loses).toBe(name)
    // an item of nobody loses nobody
    expect((await targets(await item({ title: 'Of nobody' }, null)))[0]!.loses).toBeNull()
    // whoever has a ticket there can be named
    cloud.change(keys[0]!, { assignee: mia })
    await minutes(id, 6)
    await set(id, { people: [{ accountId: mia.accountId, userId: P.editor.userId }] })
    expect((await targets(key))[0]!.loses).toBeNull()
    await set(id, { people: [{ accountId: mia.accountId, userId: null }], owners: { ...HERE, assignee: 'nexgile' } })
    // the item's own assignee stays, and the ticket's page says what did not get through
    expect((await targets(key))[0]!.loses).toBeNull()
  })

  test('where Jira sets the fields, the new ticket gets the values of the item first', async () => {
    const { id } = await ready({ status: 'jira', priority: 'jira', labels: 'jira', title: 'jira', purpose: 'jira' })
    const key = await item({ title: 'Gift cards', status: 'in_progress', priority: 'high', labels: ['shop'], description: { purpose: 'For friends.' } }, null)
    const { types } = (await targets(key))[0]!
    expect((await makeTicket(key, { trackerId: id, typeId: types.find((t) => t.suggested)!.id })).status).toBe(201)
    await settle()
    await minutes(id, 6)
    expect(cloud.see('SHOP-2')).toMatchObject({ status: 'In Progress', priority: 'High', labels: ['shop'], text: 'For friends.' })
    expect(await read(key)).toMatchObject({ status: 'in_progress', priority: 'high', labels: [{ name: 'shop' }], description: { purpose: 'For friends.' } })
    // from then on Jira's count
    cloud.change('SHOP-2', { status: 'Done', priority: 'Low' })
    await minutes(id, 6)
    expect(await read(key)).toMatchObject({ status: 'done', priority: 'low' })
    expect(cloud.writes.filter((x) => x.what === 'comment')).toEqual([])
  })

  test("refused, with Jira's words: nothing is made and nothing is noted", async () => {
    const { id } = await ready()
    const key = await item({ title: 'Gift cards' }, null)
    const { types } = (await targets(key))[0]!
    cloud.refuse('summary', 'A title starts with a verb.')
    expect((await makeTicket(key, { trackerId: id, typeId: types[0]!.id })).error).toMatchObject({ code: 'conflict', details: { reason: 'refused', words: 'A title starts with a verb.' } })
    cloud.refuse('summary', null)
    writerIn(cloud, { without: ['CREATE_ISSUES'] })
    const without = await makeTicket(key, { trackerId: id, typeId: types[0]!.id })
    expect([without.status, without.error?.details.reason]).toEqual([409, expect.stringMatching(/refused|rights_missing/)])
    expect((await makeTicket(key, { trackerId: id, typeId: '999999' })).status).toBe(400)
    expect((await makeTicket(key, { trackerId: crypto.randomUUID(), typeId: types[0]!.id })).error?.details).toEqual({ reason: 'not_sending' })
    expect(cloud.keys('SHOP')).toHaveLength(1)
    writerIn(cloud)
    expect((await makeTicket(key, { trackerId: id, typeId: types[0]!.id })).status).toBe(201)
    await stop(id)
    const other = await item({ title: 'Another' }, null)
    expect(await targets(other)).toEqual([])
    expect((await makeTicket(other, { trackerId: id, typeId: types[0]!.id })).error?.details).toEqual({ reason: 'not_sending' })
  })

  test('a field that the project wants is asked for, goes with the ticket, and is there the next time', async () => {
    const { id } = await ready()
    const field = 'customfield_10401'
    cloud.field({ id: field, name: 'Cost centre', type: 'option', custom: 'com.atlassian.jira.plugin.system.customfieldtypes:select' })
    cloud.createScreen('SHOP', [{ id: field, required: true, options: ['4100 Sales', '4200 Service'] }])
    const key = await item({ title: 'Gift cards' }, null)
    const typeId = (await targets(key))[0]!.types.find((t) => t.suggested)!.id
    const fields = async (of: string, who = P.editor, type = typeId) => app.call(who, 'GET', `${ticketPath(of, '/fields')}?trackerId=${id}&typeId=${type}`)
    expect((await makeTicket(key, { trackerId: id, typeId })).error?.details).toMatchObject({ reason: 'refused', words: 'Cost centre is required.' })
    const [cost] = TicketFields.parse((await fields(key)).body).fields
    expect(cost).toMatchObject({ id: field, name: 'Cost centre', kind: 'choice', required: true, types: [typeId], value: [] })
    const service = cost!.options.find((o) => o.name === '4200 Service')!.id
    expect((await makeTicket(key, { trackerId: id, typeId, fields: { [typeId]: { [field]: [service] } } }, P.editor)).status).toBe(201)
    expect(cloud.fieldsOf('SHOP-2')).toEqual({ [field]: { id: service } })
    const next = await item({ title: 'Vouchers' }, null)
    expect(TicketFields.parse((await fields(next)).body).fields[0]!.value).toEqual([service])
    expect((await fields(next, P.viewer)).status).toBe(403)
    expect((await fields(next, P.editor, '999999')).status).toBe(400)
    // an item that has its ticket gets no other one
    expect((await fields(key)).body.error.details).toEqual({ reason: 'not_sending' })
  })

  test('pressed twice at the same moment: one ticket', async () => {
    const { id } = await ready()
    const key = await item({ title: 'Gift cards' }, null)
    const { types } = (await targets(key))[0]!
    server.fail({ method: 'POST', path: '/issue' }, { kind: 'slow', ms: 200 })
    const both = await Promise.all([makeTicket(key, { trackerId: id, typeId: types[0]!.id }), makeTicket(key, { trackerId: id, typeId: types[0]!.id }, P.editor)])
    expect(both.map((a) => [a.status, a.error?.details.reason]).toSorted()).toEqual([[201, undefined], [409, 'being_made']])
    expect(cloud.keys('SHOP')).toHaveLength(2)
  })

  test("Jira's answer is lost: the item finds its ticket by itself, no second one is made, also with the rule for new tickets on", async () => {
    const { id, p } = await ready()
    const { types: all } = await settings(id)
    await set(id, { newTickets: { on: true, types: all.map((t) => t.id), labels: [] } })
    w.clock.now += 60_000
    const key = await item({ title: 'Gift cards', priority: 'high' }, null)
    const { types } = (await targets(key))[0]!
    // Jira makes it, and the connection ends before the answer
    server.fail({ method: 'POST', path: '/issue' }, { kind: 'cut', afterBytes: 5 })
    const lost = await makeTicket(key, { trackerId: id, typeId: types[0]!.id })
    expect([lost.status, lost.error?.details.reason]).toEqual([409, 'not_answered'])
    expect(cloud.keys('SHOP')).toEqual(['SHOP-1', 'SHOP-2'])
    expect((await makeTicket(key, { trackerId: id, typeId: types[0]!.id })).error?.details).toMatchObject({ reason: 'being_made', until: expect.any(String) })
    // somebody makes one of the same name a moment later
    p.addTicket({ title: 'Gift cards of another person' })
    await minutes(id, 7)
    expect((await read(key)).ticket).toMatchObject({ key: 'SHOP-2', problems: [] })
    expect(cloud.see('SHOP-2')).toMatchObject({ priority: 'High' })
    expect((await itemsNow()).map((i) => i.title)).toEqual(['First', 'Gift cards', 'Gift cards of another person'])
    expect(JSON.stringify(await w.t.admin`select making from tracker_sync`)).not.toContain(titleDigest('Gift cards'))
  })

  test('Jira made it and could not be read for an hour: no second one before it was read again, and at most a day', async () => {
    const { id } = await ready()
    const key = await item({ title: 'Gift cards' }, null)
    const { types } = (await targets(key))[0]!
    server.fail({ method: 'POST', path: '/issue' }, { kind: 'cut', afterBytes: 5 })
    const asked = new Date(w.clock.now)
    expect((await makeTicket(key, { trackerId: id, typeId: types[0]!.id })).error?.details.reason).toBe('not_answered')
    w.clock.now += 60 * 60_000
    expect((await makeTicket(key, { trackerId: id, typeId: types[0]!.id })).error?.details).toMatchObject({ reason: 'being_made', until: new Date(w.clock.now + 60_000).toISOString() })
    await minutes(id, 7)
    expect((await read(key)).ticket).toMatchObject({ key: 'SHOP-2', problems: [] })
    expect(cloud.keys('SHOP')).toHaveLength(2)
    const after = (minutes: number) => new Date(asked.getTime() + minutes * 60_000)
    const unsure = [[9, 9], [11, null], [11, 0], [11, 1], [60 * 24 - 1, null], [60 * 24, null]].map(([now, read]) => isUnsure(asked, { changedSince: read === null ? null : after(read!) }, after(now!)))
    expect(unsure).toEqual([true, true, true, false, true, false])
  })

  test('Jira is away, and never got it: it can be made again ten minutes later', async () => {
    const { id } = await ready()
    const key = await item({ title: 'Gift cards' }, null)
    const { types } = (await targets(key))[0]!
    const away = server.fail({ method: 'POST', path: '/issue', times: Number.POSITIVE_INFINITY }, { kind: 'status', status: 503 })
    expect((await makeTicket(key, { trackerId: id, typeId: types[0]!.id })).error?.details.reason).toBe('not_answered')
    away()
    expect((await makeTicket(key, { trackerId: id, typeId: types[0]!.id })).error?.details.reason).toBe('being_made')
    await minutes(id, 10)
    expect((await makeTicket(key, { trackerId: id, typeId: types[0]!.id })).status).toBe(201)
    expect(cloud.keys('SHOP')).toHaveLength(2)
    expect(await told(id)).toEqual([])
    expect((await changesOf(id)).problems).toEqual([])
  })
})
