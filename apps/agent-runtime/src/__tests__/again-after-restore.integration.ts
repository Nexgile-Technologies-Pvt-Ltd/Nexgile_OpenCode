/**
 * The database comes back from last night's copy, and what people have taken away since then stays taken away (#2215): a real copy of the database, beside the object store as
 * it is now. docs/agents/restore.md
 */
import { SQL } from 'bun'
import { writeFileSync } from 'node:fs'
import { readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { systemClock } from '@nexgile/agent-runtime/clock'
import { addAreaEvent, deletePersonalData, verifyArea } from '@nexgile/agent-runtime/record'
import { DONE_AGAIN, SILENT_AFTER_MS } from '@nexgile/agent-runtime/recovery'
import {
  addConversation, addMailFront, addMemoryEntry, addOffer, addPublicAgent, addTurn, addWebhook, getAreaAccess, getConversation, getMemory, getObjection, getOutsideDomain, getPersonAccess, getPersonInArea, getPublicAgent, getRelease, getTraceContent, getWebhook,
  holdMemory, isMailFront, listApprovedPages, listAreaEvents, listChangesSince, listLegalHolds, listMemoryEntries, listOfferCallers, listRecoveries, putApprovedPage, putAreaAccess, putConnection, putIdentity, putOutsideDomain, putPersonAccess, setOfferCallers, setServed,
  setTraceContent,
} from '@nexgile/agent-runtime/store'
import { afterEach, beforeEach, expect, test } from 'bun:test'
import { main } from '../main.ts'
import type { Program } from '../program.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { installedRelease } from './installed-release.ts'
import { recordedRun } from './recorded-run.ts'
import { SOUND } from './sound-settings.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'

let t: TestInstallation
let ahead = 0
/** Of the area Finance. */
let parts: string[] = []
const clock = { now: () => new Date(Date.now() + ahead), waitUntil: systemClock.waitUntil }
const admin = new SQL(process.env.TEST_DATABASE_URL!, { max: 1 })
const copies: string[] = []
beforeEach(async () => {
  ahead = 0
  parts = []
  t = await createInstallation()
  writeFileSync(join(t.folder, 'runtime.yaml'), SOUND)
}, 30_000)
afterEach(async () => {
  await t.drop()
  for (const name of copies.splice(0)) await admin.unsafe(`drop database if exists ${name} with (force)`)
})

const nameOfDatabase = (url: string) => new URL(url).pathname.slice(1)
/** As in `recovery.integration.ts`. */
async function backup(): Promise<() => void> {
  const [from, copy] = [nameOfDatabase(t.env.DB_URL!), `agents_backup_${crypto.randomUUID().slice(0, 8)}`]
  await admin`select pg_terminate_backend(pid) from pg_stat_activity where datname = ${from}`
  await admin.unsafe(`create database ${copy} template ${from}`)
  copies.push(copy)
  return () => {
    const now = nameOfDatabase(t.env.DB_URL!)
    for (const name of ['DB_URL', 'DB_OWNER_URL']) t.env[name] = t.env[name]!.replace(now, copy)
  }
}
const start = (isLook = false) => t.start({ clock, isLook }, t.settings((text) => (parts.length === 0 ? text : text.replace('    name: Finance\n', `    name: Finance\n    memory: { people: { customer: email } }\n    features: [${parts.join(', ')}]\n`))))
/** As often as the loop of the program does it, which here waits for nobody. */
async function rounds(program: Program, times = 1): Promise<void> {
  for (let n = 0; n < times; n++) {
    ahead += 10_000
    await program.runtime.installation.beat().then(({ life }) => program.runtime.changesSince.note(life))
  }
}
const since = async (program: Program, who: TestCaller, area = 'finance') => (await call(program, who, 'GET', `/api/v1/areas/${area}/recovery`)).body.changes as {
  isRead: boolean; unreadable: number; again: { count: number; list: Array<Record<string, unknown>> }; look: { count: number; list: Array<Record<string, unknown>> }
}
const eventsOf = (program: Program, types: string[]) => program.runtime.store.inArea('finance', (tx) => listAreaEvents(tx, { types, limit: 50 }))
const caseOf = async (runId: string): Promise<string> => (await t.owner`select case_id as id from runs where id = ${runId}`)[0].id as string

test('a key that was taken back, a role, a stop, a hold, a no and the data of a case: all of it is so again before the program answers anybody', async () => {
  const first = await start()
  const [ada, otto, lena] = [await addPerson(first, 'Ada', { finance: ['administrator'] }), await addPerson(first, 'Otto', { finance: ['operator'] }), await addPerson(first, 'Lena', { finance: ['approver', 'auditor'] })]
  const [leaked, good] = [await addKey(first, 'finance', 'operator', { name: 'Leaked' }), await addKey(first, 'finance', 'operator', { name: 'Good' })]
  const [told, kept, held] = [await recordedRun(first), await recordedRun(first), await recordedRun(first)]
  const [toldCase, keptCase, heldCase] = [await caseOf(told), await caseOf(kept), await caseOf(held)]
  const before = await call(first, otto, 'POST', '/api/v1/areas/finance/stops', { covers: 'agent', id: 'writer', form: 'pause', reason: 'The vendor repairs it.' })
  expect(before.status).toBe(201)
  await rounds(first)
  await first.stop()
  const restore = await backup()

  // the morning after the copy
  const second = await start()
  const { runtime } = second
  expect((await call(second, leaked, 'GET', '/api/v1/areas/finance/stops')).status).toBe(200)
  expect((await call(second, ada, 'DELETE', `/api/v1/areas/finance/access-keys/${leaked.id}`)).status).toBeLessThan(300)
  expect((await call(second, ada, 'DELETE', `/api/v1/areas/finance/people/${lena.id}/roles/approver`)).status).toBeLessThan(300)
  expect((await call(second, otto, 'POST', '/api/v1/areas/finance/stops', { covers: 'tool', id: 'book-refund', form: 'pause', reason: 'It books twice.' })).status).toBe(201)
  expect((await call(second, otto, 'DELETE', `/api/v1/areas/finance/stops/${before.body.stop.stopId}`, { reason: 'It is repaired.' })).status).toBeLessThan(300)
  // one that was set and taken away again leaves nothing to do
  const short = await call(second, otto, 'POST', '/api/v1/areas/finance/stops', { covers: 'tool', id: 'other', form: 'pause', reason: 'For a moment.' })
  await call(second, otto, 'DELETE', `/api/v1/areas/finance/stops/${short.body.stop.stopId}`, { reason: 'It is over.' })
  expect(await runtime.files.ofArea.hold('finance', heldCase, 'The court asked for it.', { kind: 'person', id: ada.id })).toBe('done')
  await runtime.saidNo.add('finance', { what: 'write', marks: [{ kind: 'email', is: 'mia@customer.test' }], request: null }, { kind: 'person', id: otto.id })
  const over = await runtime.saidNo.add('finance', { what: 'use', marks: [{ kind: 'email', is: 'tom@customer.test' }], request: null }, { kind: 'person', id: otto.id })
  await rounds(second)
  await runtime.saidNo.end('finance', over.number, { kind: 'person', id: otto.id })
  await deletePersonalData({ store: runtime.store, clock, keys: runtime.settings.encryptionKeys }, 'finance', toldCase, { actor: { kind: 'person', id: ada.id }, reason: 'She asked for it.' })
  await rounds(second, 2)
  // what lies there tells nothing to whoever reads the disk, and of a no that is over nothing is left
  const folder = join(t.folder, 'objects', 'finance', 'since')
  const files = await readdir(folder, { recursive: true, withFileTypes: true }).then((all) => all.filter((one) => one.isFile()).map((one) => join(one.parentPath, one.name)))
  expect(files.filter((name) => name.includes('/kept/'))).toHaveLength(1)
  for (const name of files) expect(await Bun.file(name).text()).not.toMatch(/customer\.test|key\.revoked|Leaked/)
  await second.stop()

  // the disk breaks, and last night's copy comes back
  restore()
  t.lines.length = 0
  const third = await start()
  const { store, saidNo } = third.runtime
  const order = (event: string) => t.lines.findIndex((line) => line.event === event)
  expect(t.lines.filter(({ event }) => event === 'changes_read_after_restore')).toMatchObject([{ area: 'finance', again: 6, look: 1, unreadable: 0 }])
  expect(order('database_came_back')).toBeLessThan(order('done_again_after_restore'))
  expect(t.lines.filter(({ event }) => event === 'done_again_after_restore').map(({ type }) => type)).toEqual(['key.revoked', 'role.taken', 'stop.set', 'hold.put', 'no.said'])
  expect(t.lines.findLastIndex(({ event }) => event === 'done_again_after_restore')).toBeLessThan(t.lines.findIndex(({ event, part }) => event === 'part_started' && part === 'gateway'))

  expect((await call(third, leaked, 'GET', '/api/v1/areas/finance/stops')).status).toBe(401)
  expect((await call(third, good, 'GET', '/api/v1/areas/finance/stops')).status).toBe(200)
  expect((await store.inArea('finance', (tx) => getPersonInArea(tx, lena.id)))?.roles).toEqual(['auditor'])
  expect((await third.runtime.switches.list('finance')).map(({ covers, id, reason, by }) => ({ covers, id, reason, by }))).toEqual([
    { covers: 'agent', id: 'writer', reason: 'The vendor repairs it.', by: otto.id }, { covers: 'tool', id: 'book-refund', reason: 'It books twice.', by: otto.id },
  ])
  expect((await store.inArea('finance', (tx) => listLegalHolds(tx))).map((hold) => hold)).toMatchObject([{ reason: 'The court asked for it.', person: ada.id }])
  expect((await saidNo.list('finance', { state: 'open', text: 'Mia@customer.test', limit: 10 })).list).toMatchObject([{ what: 'write', notedBy: otto.id }])
  expect((await saidNo.list('finance', { state: 'open', limit: 10 })).list).toHaveLength(1)

  // the personal data needs the engine, so it goes with the first round of the program
  const isForgotten = async (id: string) => (await t.owner`select data_key_destroyed_at is not null as is from cases where id = ${id}`)[0].is as boolean
  expect(await third.runtime.changesSince.read()).toEqual([])
  const olga = await addPerson(third, 'Olga', { finance: ['operator'] })
  expect(await since(third, olga)).toMatchObject({ isRead: true, unreadable: 0, again: { count: 6 }, look: { count: 1, list: [{ kind: 'stop_lifted', about: 'writer', more: 'agent', by: { kind: 'person', name: 'Otto' }, state: 'look' }] } })
  ahead += SILENT_AFTER_MS
  await third.runtime.installation.beat()
  // whoever opens the area waits for what is still to be done
  expect(await call(third, olga, 'POST', '/api/v1/areas/finance/recovery/open', { reason: 'Compared it.' })).toMatchObject({ status: 200 })
  expect([await isForgotten(toldCase), await isForgotten(keptCase), await isForgotten(heldCase)]).toEqual([true, false, false])
  const changes = await since(third, olga)
  expect(changes.again.list.map(({ kind, state, why }) => ({ kind, state, why }))).toEqual(['case_deleted', 'no_said', 'hold_put', 'stop_set', 'role_taken', 'key_ended'].map((kind) => ({ kind, state: 'done', why: null })))
  expect(changes.again.list.at(-1)).toMatchObject({ about: 'Leaked', by: { kind: 'person', name: 'Ada' } })

  // the record says that the Runtime did it, and holds
  const again = await eventsOf(third, ['key.revoked', 'role.taken', 'stop.set', 'hold.put', 'no.said', 'case.forgotten'])
  expect(again.filter(({ actor }) => actor.kind === 'system').map(({ type }) => type).sort()).toEqual(['case.forgotten', 'hold.put', 'key.revoked', 'no.said', 'role.taken', 'stop.set'])
  expect(again.find(({ type }) => type === 'case.forgotten')!.details.reason).toBe('The database came back from a backup, and this was so before. She asked for it.')
  expect(await verifyArea({ store }, 'finance')).toMatchObject({ problems: [] })
  // who sees only their own runs sees none of it
  const mia = await addPerson(third, 'Mia', { finance: ['employee'] })
  expect(await since(third, mia)).toBeNull()
  // and nothing of it comes a second time
  t.lines.length = 0
  await third.stop()
  const fourth = await start()
  expect(t.lines.filter(({ event }) => event === 'done_again_after_restore' || event === 'changes_read_after_restore')).toEqual([])
  expect(await since(fourth, await addPerson(fourth, 'Olaf', { finance: ['operator'] }))).toMatchObject({ again: { count: 6 }, look: { count: 1 } })
}, 120_000)

test('a second restore, from a copy of before the first one: what was taken away in the life between them counts too, also when no area was opened in it', async () => {
  const first = await start()
  const ada = await addPerson(first, 'Ada', { finance: ['administrator'] })
  const [one, two, three] = [await addKey(first, 'finance', 'operator', { name: 'One' }), await addKey(first, 'finance', 'operator', { name: 'Two' }), await addKey(first, 'finance', 'operator', { name: 'Three' })]
  await rounds(first)
  await first.stop()
  const [restore, restoreOnceMore] = [await backup(), await backup()]
  const second = await start()
  await call(second, ada, 'DELETE', `/api/v1/areas/finance/access-keys/${one.id}`)
  await rounds(second, 2)
  await second.stop()

  restore()
  const waiting = await start()
  // everybody has to sign in again, and the area waits. A key is taken back all the same
  const aron = await addPerson(waiting, 'Aron', { finance: ['administrator'] })
  expect((await call(waiting, aron, 'DELETE', `/api/v1/areas/finance/access-keys/${two.id}`)).status).toBeLessThan(300)
  await rounds(waiting, 2)
  await waiting.stop()

  // it was the wrong copy
  restoreOnceMore()
  t.lines.length = 0
  const statusOf = async (program: Program, key: TestCaller) => (await call(program, key, 'GET', '/api/v1/areas/finance/stops')).status
  // whoever only looks into a copy sees the day of the copy, as it was
  const looking = await start(true)
  expect([await statusOf(looking, one), await statusOf(looking, two), await statusOf(looking, three)]).toEqual([200, 200, 200])
  await looking.stop()
  const last = await start()
  expect(t.lines.find(({ event }) => event === 'database_came_back')).toBeDefined()
  expect(t.lines.filter(({ event }) => event === 'changes_read_after_restore')).toMatchObject([{ again: 2, unreadable: 0 }])
  expect([await statusOf(last, one), await statusOf(last, two), await statusOf(last, three)]).toEqual([401, 401, 200])
}, 120_000)

test('what cannot be done by itself is named: the last administrator, a value that is gone, and notes that nobody can open', async () => {
  const first = await start()
  const [ada, ben] = [await addPerson(first, 'Ada', { finance: ['administrator'] }), await addPerson(first, 'Ben')]
  await rounds(first)
  await first.stop()
  const restore = await backup()
  const second = await start()
  const { store, saidNo } = second.runtime
  // Ben comes, and Ada leaves
  await call(second, ada, 'PUT', `/api/v1/areas/finance/people/${ben.id}/roles/administrator`, {})
  await store.inArea('finance', (tx) => addAreaEvent(tx, clock, { type: 'role.taken', v: 1, actor: { kind: 'person', id: ben.id }, details: { person: ada.id, role: 'administrator', source: 'hand', since: clock.now().toISOString() } }))
  await saidNo.add('finance', { what: 'decide', marks: [{ kind: 'number', is: 'C-1001' }], request: null }, { kind: 'person', id: ada.id })
  await store.inArea('finance', (tx) => addAreaEvent(tx, clock, { type: 'connection.secret_stored', v: 1, actor: { kind: 'person', id: ada.id }, details: { connection: 'mail', part: 'password' } }))
  await rounds(second)
  await store.inArea('finance', (tx) => addAreaEvent(tx, clock, { type: 'outside.domain_allowed', v: 1, actor: { kind: 'person', id: ada.id }, details: { domain: 'partner.test', packages: null, before: null, reason: 'A new partner.' } }))
  await rounds(second)
  await second.stop()
  await rm(join(t.folder, 'objects', 'finance', 'since', 'kept'), { recursive: true })

  restore()
  const third = await start()
  const olga = await addPerson(third, 'Olga', { finance: ['operator'] })
  const changes = await since(third, olga)
  expect(changes.look.list.map(({ kind, about, more, why }) => [kind, about, more, why])).toEqual([
    ['domain_allowed', 'partner.test', null, null], ['secret_given', 'mail', 'password', null], ['no_said', expect.any(String), null, 'not_known'], ['role_taken', 'Ada', 'administrator', 'last_administrator'], ['role_given', 'Ben', 'administrator', null],
  ])
  expect((await third.runtime.store.inArea('finance', (tx) => getPersonInArea(tx, ada.id)))?.roles).toEqual(['administrator'])

  // on the server the same stands in the answer of the command
  const out: string[] = []
  expect(await main(['recovery', 'status', '--area', 'finance', '--settings', join(t.folder, 'runtime.yaml')], { out: (line) => out.push(line), err: (line) => out.push(line) }, t.env)).toBe(0)
  expect(out.slice(1)).toEqual(['  Look at these, which people changed since the backup:', ...changes.look.list.map((one) => expect.stringContaining(String(one.kind).replaceAll('_', ' ')))])
}, 120_000)

test('agents, addresses, accounts, pages and memories: each that somebody has closed, taken away or deleted since the copy is gone again', async () => {
  parts = ['chat', 'flows', 'programs', 'a2a', 'memory', 'public_agents']
  const first = await start()
  const [ada, otto] = [await addPerson(first, 'Ada', { finance: ['administrator'] }), await addPerson(first, 'Otto', { finance: ['operator', 'builder'] })]
  const partner = await addKey(first, 'finance', 'operator', { name: 'Partner' })
  const [runId, runOfTalk] = [await recordedRun(first), await recordedRun(first)]
  const [{ caseId, releaseId }] = await t.owner`select case_id as "caseId", release_id as "releaseId" from runs where id = ${runOfTalk}`
  const old = await installedRelease(first)
  const { runtime } = first
  const [at, later] = [clock.now(), new Date(clock.now().getTime() + 30 * 86_400_000)]
  const [hook, other] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
  const agent = { package: 'refunds', agent: 'writer' }
  const sealed = { ciphertext: new Uint8Array([3]), keyId: 'key-1' }
  await runtime.store.inArea('finance', async (tx) => {
    for (const id of [hook, other]) await addWebhook(tx, { id, kind: 'address', address: `https://erp.test/${id}`, events: ['run.done'], workflows: null, withOutput: false, by: ada.id, at })
    await putOutsideDomain(tx, { domain: 'partner.test', packages: null, reason: 'r', by: ada.id, at })
    await addMailFront(tx, { address: 'https://www.acme.test/answer', reason: 'r', by: ada.id, at })
    await setTraceContent(tx, { from: new Date(at.getTime() - 60_000), until: later })
    await putApprovedPage(tx, { connection: 'handbook', page: 'rules/1', version: '1.0', title: 'Returns', address: 'https://acme.test/returns', owner: 'support-lead', from: '2026-01-01', until: '2029-12-31', holdsFor: {}, note: null, approvedBy: ada.id, approvedAt: at })
    await putIdentity(tx, { kind: 'agent', package: 'refunds', id: 'writer', sponsor: ada.id, until: '2029-12-31', connections: {}, by: ada.id, at })
    await putConnection(tx, { name: 'ledger', kind: 'http', settings: {}, by: ada.id, at })
    await putAreaAccess(tx, { connection: 'ledger', agreedBy: ada.id, sealed, at })
    await putPersonAccess(tx, { connection: 'ledger', personId: otto.id, sealed, at })
    await addPublicAgent(tx, { ...agent, id: 'visitors', name: 'help', byLink: true, byWindow: false, byA2a: false, sites: [], perVisitor: 30, perNetwork: 200, forAll: null, dayUsd: '10', keepDays: 30, title: 'Help', reason: 'r', by: ada.id, at })
    await setServed(tx, { isOn: true, seen: 0, by: ada.id, at })
    for (const name of ['refund', 'writer']) await addOffer(tx, { address: name, kind: name === 'refund' ? 'workflow' : 'agent', package: 'refunds', name, isOn: true, by: ada.id, at })
    for (const name of ['refund', 'writer']) await setOfferCallers(tx, name, [partner.id])
    for (const [id, subject] of [['memory-of-mia', 'C-1'], ['memory-of-tom', 'C-2'], ['memory-of-eva', 'C-3']] as const) {
      await holdMemory(tx, { ...agent, field: 'customer', subjects: [subject], tryCase: null }, id)
      for (const number of [1, 2]) await addMemoryEntry(tx, id, { text: `Wants paper ${number}.`, by: { runId, requestKey: `${id}/${number}` }, at, until: later }, null)
    }
    await addConversation(tx, { id: 'talk-of-otto', personId: otto.id, ...agent, title: null, beginKey: 'begun', keepMs: 86_400_000, at, caseId, firstRunId: runOfTalk, releaseId })
    await addTurn(tx, { conversationId: 'talk-of-otto', number: 1, runId: runOfTalk, key: 'first', body: 'digest', said: new Uint8Array([1]), at, isNewer: false })
  })
  await rounds(first)
  await first.stop()
  const restore = await backup()

  const second = await start()
  const asks = async (who: TestCaller, method: string, path: string, body?: unknown) => {
    const answer = await call(second, who, method, `/api/v1/areas/finance/${path}`, body)
    expect([path, answer.status, answer.status < 300 ? null : answer.body]).toEqual([path, answer.status, null])
    return answer.body
  }
  const reason = 'It is not wanted any more.'
  await asks(ada, 'POST', `webhooks/${hook}/remove`, { reason })
  await asks(ada, 'POST', `webhooks/${other}/switch`, { on: false, seen: 1, reason })
  await asks(ada, 'POST', 'outside/domains/partner.test/forbid', { reason })
  await asks(ada, 'POST', 'mail-designs/fronts/forbid', { address: 'https://www.acme.test/answer', reason })
  await asks(ada, 'DELETE', 'telemetry/content')
  await asks(ada, 'DELETE', 'pages?connection=handbook&page=rules/1')
  await asks(ada, 'DELETE', 'identities/agent/refunds/writer')
  await second.runtime.areaAccess.takeBack('finance', 'ledger', ada.id)
  await second.runtime.personAccess.takeBack('finance', 'ledger', otto.id)
  await asks(ada, 'POST', 'public-agents/visitors/close', { reason })
  await asks(ada, 'POST', 'asked/offers', { kind: 'workflow', package: 'refunds', name: 'refund', on: false, callers: [], seen: 1, reason })
  await asks(otto, 'POST', 'memory/memory-of-mia/delete', { reason })
  await asks(otto, 'POST', 'memory/memory-of-tom/entries/1/delete', { version: 1, reason })
  await asks(otto, 'PUT', 'my-memory/objection')
  await asks(otto, 'DELETE', 'conversations/talk-of-otto')
  await asks(otto, 'POST', `releases/${old}/retire`, { reason, isConfirmed: true })
  await rounds(second, 2)
  await second.stop()

  restore()
  t.lines.length = 0
  const third = await start()
  const olga = await addPerson(third, 'Olga', { finance: ['operator'] })
  ahead += SILENT_AFTER_MS
  await third.runtime.installation.beat()
  expect(t.lines.filter(({ event }) => event === 'not_done_again' || event === 'changes_not_read')).toEqual([])
  expect((await call(third, olga, 'POST', '/api/v1/areas/finance/recovery/open', { reason: 'Compared it.' })).status).toBe(200)
  const { again, look } = await since(third, olga)
  expect(look.list).toEqual([])
  expect(again.list.map(({ kind, state, why }) => [kind, state, why]).sort()).toEqual([
    'access_taken_back', 'account_taken_back', 'asked_changed', 'case_deleted', 'conversation_deleted', 'domain_forbidden', 'front_forbidden', 'identity_ended', 'memory_deleted', 'memory_deleted', 'memory_objected', 'page_withdrawn', 'public_agent_closed',
    'release_retired', 'traces_off', 'webhook_off', 'webhook_removed',
  ].map((kind) => [kind, 'done', null]))
  await third.runtime.store.inArea('finance', async (tx) => {
    expect([(await getWebhook(tx, { id: hook }))?.id, (await getWebhook(tx, { id: other }))?.offWhy]).toEqual([undefined, 'person'])
    expect([await getOutsideDomain(tx, 'partner.test'), await isMailFront(tx, 'https://www.acme.test/answer')]).toEqual([null, false])
    expect((await getTraceContent(tx))!.until.getTime()).toBeLessThan(clock.now().getTime())
    expect(await listApprovedPages(tx, { connection: 'handbook', page: 'rules/1' })).toEqual([])
    expect([(await getAreaAccess(tx, 'ledger'))?.state, (await getPersonAccess(tx, 'ledger', otto.id))?.state]).toEqual(['taken_back', 'taken_back'])
    expect((await getPublicAgent(tx, { id: 'visitors' }))!.state).toBe('closed')
    expect((await listOfferCallers(tx, clock.now())).map(({ address }) => address)).toEqual(['writer'])
    expect([await getMemory(tx, 'memory-of-mia'), (await listMemoryEntries(tx, 'memory-of-tom', clock.now())).map(({ number }) => number), (await listMemoryEntries(tx, 'memory-of-eva', clock.now())).length]).toEqual([null, [2], 2])
    expect(await getObjection(tx, otto.id)).toMatchObject({ at: expect.any(Date) })
    expect(await getConversation(tx, 'talk-of-otto')).toBeNull()
    expect((await getRelease(tx, old))!.state).toBe('retired')
  })
}, 120_000)

test('every kind that is done again has a deed, and each can come when the copy has nothing of it', async () => {
  const program = await start()
  await program.stop()
  const restore = await backup()
  const next = await start()
  const DETAILS: Record<string, Record<string, unknown>> = {
    'stop.set': { stopId: 'stop-1', covers: 'run', id: 'run-gone', form: 'pause', reason: 'x' },
    'asked.changed': { kind: 'agent', package: 'refunds', name: 'writer', on: false, callers: [], address: 'writer' },
    'memory.deleted_together': { deletion: 'd', memories: ['memory-gone'] },
    'memory.program_deleted': { entries: ['memory-gone 3.1'] },
    'webhook.switched_off': { webhook: 'gone-too', address: 'https://erp.test/hook', reason: 'x' },
    'no.said': { no: 7, what: 'write', request: null, marks: ['email'] },
  }
  for (const type of DONE_AGAIN) {
    const details = DETAILS[type] ?? {
      id: 'gone', person: 'gone', role: 'operator', source: 'hand', link: 'gone', public_agent: 'gone', kind: 'agent', package: 'gone', connection: 'gone', domain: 'gone.test', releaseId: 'gone', webhook: 'gone', page: 'gone', base: 'gone', hold: 'gone', case: 'gone', conversation: 'gone',
      memory: 'gone', entry: '1.1', reason: 'x',
    }
    await next.runtime.store.inArea('finance', (tx) => addAreaEvent(tx, clock, { type, v: 1, actor: { kind: 'person', id: 'gone' }, details: details as never }))
  }
  await rounds(next, 2)
  await next.stop()
  restore()
  t.lines.length = 0
  const after = await start()
  const olga = await addPerson(after, 'Olga', { finance: ['operator'] })
  ahead += SILENT_AFTER_MS
  await after.runtime.installation.beat()
  expect((await call(after, olga, 'POST', '/api/v1/areas/finance/recovery/open', { reason: 'Nothing was there.' })).status).toBe(200)
  expect(t.lines.filter(({ event }) => event === 'not_done_again' || event === 'done_again_after_restore' || event === 'changes_not_read')).toEqual([])
  const rows = await after.runtime.store.inArea('finance', async (tx) => listChangesSince(tx, (await listRecoveries(tx, 1))[0]!.id, { states: ['to_do', 'done', 'nothing', 'look'], limit: 100 }))
  expect(rows.map(({ type }) => type).sort()).toEqual([...DONE_AGAIN].sort())
  expect(rows.filter(({ state }) => state !== 'nothing').map(({ type, state, why }) => [type, state, why])).toEqual([['memory.objected', 'look', 'not_known'], ['no.said', 'look', 'not_known']])
}, 120_000)
