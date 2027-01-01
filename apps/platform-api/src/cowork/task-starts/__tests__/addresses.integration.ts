/**
 * AUT-1 (#2348) on PostgreSQL through platform-api's routes: the address of a task, who may make and change it, what a message to it is
 * answered, what is kept of it, its number and its id, signatures, the limits, the list of what came in, "Start again", the switch, other
 * organisations. What starts the runs is in starts.integration.ts. Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { createHash, createHmac } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { TASK_START_LIMITS, TASK_START_SECRET, TaskAddressChanged, TaskAddressMade, TaskList, TaskMessageContent, TaskMessageList, TaskMessageReceived, TaskOverview } from '@nexgile/platform-client'
import { auditRows } from '../../../../test/helpers/audit-rows.ts'
import { callWith, mintToken, type MintedToken } from '../../../../test/helpers/api-tokens.ts'
import { whileShut } from '../../../../test/helpers/shut-organisation.ts'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { newSecret } from '../address.ts'
import { addMessages, readTask } from '../store.ts'
import { HOUR, MINUTE, startsWorld, task, type StartsWorld } from './world.ts'

setDefaultTimeout(60_000)

let s: StartsWorld
beforeAll(async () => {
  s = await startsWorld('aut1')
}, 120_000)
afterAll(async () => {
  await s?.close()
})

const codeOf = (a: { status: number; body: any }) => [a.status, a.body?.error?.code]
const overview = async (ws: string, id: string, who?: Person) => TaskOverview.parse((await s.call(who ?? s.P.owner, 'GET', s.path(ws, id))).body)
/** A workspace with one task and its address. */
async function fresh(id = 't1', more: Parameters<typeof task>[1] = {}) {
  const ws = await s.workspace()
  expect((await s.tell(ws, [task(id, more)])).status).toBe(200)
  return { ws, id, url: await s.address(ws, id) }
}

describe('the address', () => {
  test('is shown once, its secret is nowhere, and a new one ends the old at once', async () => {
    const { ws, id, url } = await fresh()
    const secret = url.split('/').at(-1)!
    expect(secret).toMatch(TASK_START_SECRET)
    const { address, may } = await overview(ws, id)
    expect(address).toMatchObject({ ends: secret.slice(-4), madeBy: { id: s.P.owner.userId }, lastUsedAt: null, fields: null, idFrom: null, signature: null, version: 1 })
    expect(may).toEqual({ run: true, manage: true })
    expect((await s.send(url, { a: 1 })).status).toBe(202)

    const next = await s.address(ws, id)
    expect(next).not.toBe(url)
    expect(codeOf(await s.send(url, { a: 1 }))).toEqual([404, 'not_found'])
    expect(TaskMessageReceived.parse((await s.send(next, { a: 2 })).body)).toEqual({ number: 2, repeated: false })
    const all = JSON.stringify([await s.w.t.admin`select * from cowork_task_starts`, await s.w.t.admin`select * from audit_events`, await s.w.t.admin`select * from jobs`]) + s.w.lines.join('\n') + s.app.lines.join('\n')
    for (const one of [secret, next.split('/').at(-1)!]) expect(all).not.toContain(one)
    expect((await auditRows(s.w.t.admin, s.A, 'workspace.task_address_made')).filter((r) => r.target_id === ws).map((r) => r.details)).toEqual([{ task_id: id, replaced: false }, { task_id: id, replaced: true }])
  })
  test('a message that waits while the address is made new came to the old one: it starts nothing', async () => {
    const { ws, id, url } = await fresh()
    const isHeld = Promise.withResolvers<void>()
    const changed = s.w.t.db.withOrg(s.A, async (tx) => {
      await readTask(tx, { workspaceId: ws, taskId: id }, { lock: true })
      isHeld.resolve()
      // the message has found its address by now, and waits for the task
      await Bun.sleep(400)
      await tx.named('test.address_new')`update cowork_task_starts set secret_hash = ${'0'.repeat(64)} where org_id = ${tx.orgId} and workspace_id = ${ws} and task_id = ${id}`
    })
    await isHeld.promise
    expect(codeOf(await s.send(url, { n: 1 }))).toEqual([404, 'not_found'])
    await changed
    expect(await s.messages(ws, id)).toEqual([])
  })
  test('two people who make a new one at the same moment: one is told, and one address works', async () => {
    const { ws, id } = await fresh()
    const { address } = await overview(ws, id)
    const both = await Promise.all([1, 2].map(() => s.call(s.P.owner, 'POST', s.path(ws, id, '/address'), { madeAt: address!.madeAt })))
    expect(both.map((a) => a.status).sort()).toEqual([201, 409])
    expect(both.find((a) => a.status === 409)!.body.error.code).toBe('stale')
    const { url } = TaskAddressMade.parse(both.find((a) => a.status === 201)!.body)
    expect((await s.send(new URL(url).pathname, {})).status).toBe(202)
  })
  test('is changed from the version that the person saw, and removed', async () => {
    const { ws, id, url } = await fresh()
    const patch = (body: object, who = s.P.owner) => s.call(who, 'PATCH', s.path(ws, id, '/address'), body)
    const one = TaskAddressChanged.parse((await patch({ version: 1, fields: ['title', 'title', 'labels.service'], idFrom: { in: 'field', name: 'id' } })).body)
    expect(one).toMatchObject({ signingSecret: null, address: { version: 2, fields: ['title', 'labels.service'], idFrom: { in: 'field', name: 'id' } } })
    expect(codeOf(await patch({ version: 1, fields: null }))).toEqual([409, 'stale'])
    // nothing changed: no new version
    expect((await patch({ version: 2, fields: ['title', 'labels.service'] })).body.address.version).toBe(2)
    for (const body of [{}, { version: 2, other: 1 }, { version: '2' }, { version: 2, fields: [''] }, { version: 2, fields: Array(101).fill('a') }, { version: 2, idFrom: { in: 'body', name: 'id' } }, { version: 2, signature: { secret: 'short' } }]) expect((await patch(body)).status).toBe(400)
    expect((await s.call(s.P.owner, 'DELETE', s.path(ws, id, '/address'))).body).toEqual({ deleted: true })
    expect(codeOf(await s.call(s.P.owner, 'DELETE', s.path(ws, id, '/address')))).toEqual([404, 'not_found'])
    expect(codeOf(await patch({ version: 2, fields: null }))).toEqual([404, 'not_found'])
    expect((await overview(ws, id)).address).toBeNull()
    expect((await s.send(url, {})).status).toBe(404)
    expect((await auditRows(s.w.t.admin, s.A, 'workspace.task_address_changed')).filter((r) => r.target_id === ws).map((r) => r.details)).toEqual([{ task_id: id, changed: ['fields', 'id_from'], signed: false }])
  })
  test('of a task or a workspace that is gone opens nothing, and a task that comes back has it still', async () => {
    const { ws, id, url } = await fresh()
    await s.tell(ws, [])
    expect((await s.send(url, {})).status).toBe(404)
    expect((await s.call(s.P.owner, 'GET', s.path(ws, id))).status).toBe(404)
    await s.tell(ws, [task(id)])
    expect((await s.send(url, {})).status).toBe(202)
    await s.w.t.admin`update workspaces set desired_state = 'deleted' where id = ${ws}`
    expect((await s.send(url, {})).status).toBe(404)
  })
})

describe('who', () => {
  test('the owner of the workspace makes it, an editor starts, a viewer reads, others and other organisations get nothing', async () => {
    const { ws, id, url } = await fresh()
    await s.send(url, { title: 'A made-up secret title' })
    const message = (await s.messages(ws, id))[0]!.id
    await s.w.t.admin`update cowork_task_messages set state = 'finished', ended_at = now() where id = ${message}`
    const { address } = await overview(ws, id)
    const routes: Array<[string, string, unknown, Record<'owner' | 'editor' | 'viewer' | 'admin' | 'none' | 'outsider', number>]> = [
      ['GET', '', undefined, { owner: 200, editor: 200, viewer: 200, admin: 403, none: 403, outsider: 404 }],
      ['GET', '/messages', undefined, { owner: 200, editor: 200, viewer: 200, admin: 403, none: 403, outsider: 404 }],
      ['GET', `/messages/${message}`, undefined, { owner: 200, editor: 200, viewer: 200, admin: 403, none: 403, outsider: 404 }],
      ['POST', `/messages/${message}/again`, {}, { owner: 202, editor: 202, viewer: 403, admin: 403, none: 403, outsider: 404 }],
      ['PATCH', '/address', { version: address!.version, fields: null }, { owner: 200, editor: 403, viewer: 403, admin: 403, none: 403, outsider: 404 }],
      ['POST', '/address', { madeAt: null }, { owner: 409, editor: 403, viewer: 403, admin: 403, none: 403, outsider: 404 }],
      ['DELETE', '/address', undefined, { owner: 200, editor: 403, viewer: 403, admin: 403, none: 403, outsider: 404 }],
    ]
    for (const [method, rest, body, expected] of routes) {
      for (const who of ['outsider', 'none', 'admin', 'viewer', 'editor', 'owner'] as const) {
        const got = await s.call(s.P[who], method, s.path(ws, id, rest), body)
        expect([method, rest, who, got.status]).toEqual([method, rest, who, expected[who]])
        if (got.status >= 400) expect(got.text).not.toContain('made-up secret title')
      }
      expect((await s.call(null, method, s.path(ws, id, rest), body)).status).toBe(401)
    }
    expect((await overview(ws, id, s.P.viewer)).may).toEqual({ run: false, manage: false })
    expect((await overview(ws, id, s.P.editor)).may).toEqual({ run: true, manage: false })
    // through an organisation of one's own there is no such workspace
    expect((await s.call(s.P.outsider, 'GET', s.path(ws, id, '', s.B))).status).toBe(404)
  })
  test('with a token: its scopes and its person decide', async () => {
    const { ws, id } = await fresh()
    const ask = (token: MintedToken, method: string, rest = '', body?: unknown) => callWith(s.app, token, method, s.path(ws, id, rest), body)
    const token = (person: Person, scopes: string[]) => mintToken(s.w, s.A, person, scopes)
    const reads = await token(s.P.owner, ['workspaces:read'])
    expect((await ask(reads, 'GET')).text).toContain('Task t1')
    const refused = await ask(reads, 'POST', '/address', { madeAt: null })
    expect(refused.status).toBe(403)
    expect(refused.text).toContain('workspaces:write')
    expect((await ask(await token(s.P.owner, ['workspaces:write']), 'PATCH', '/address', { version: 1, fields: ['title'] })).status).toBe(200)
    expect((await ask(await token(s.P.editor, ['workspaces:write']), 'PATCH', '/address', { version: 2, fields: null })).status).toBe(403)
    expect((await ask(await token(s.P.owner, ['specs:read']), 'GET')).status).toBe(403)
    // a service token is nobody whose rights a run could have
    const service = await mintToken(s.w, s.A, s.P.owner, ['workspaces:write'], { service: 'admin' })
    const nobody = await ask(service, 'POST', '/address', { madeAt: null })
    expect([nobody.status, nobody.body.error.details]).toEqual([403, { reason: 'service_token' }])
    expect((await ask(service, 'PATCH', '/address', { version: 2, fields: null })).status).toBe(403)
    expect((await auditRows(s.w.t.admin, s.A, 'workspace.task_address_changed')).filter((r) => r.target_id === ws).map((r) => r.actor_type)).toEqual(['api_token'])
  })
})

describe('a message', () => {
  test('gets its number, and the same id the number of then, whichever way it comes', async () => {
    const { ws, id, url } = await fresh()
    const send = (key: string | null, body: object = {}) => s.send(url, body, key ? { 'idempotency-key': key } : {})
    expect([(await send('a')).body, (await send('b')).body, (await send('a')).body, (await send(null)).body, (await send(null)).body]).toEqual([{ number: 1, repeated: false }, { number: 2, repeated: false }, { number: 1, repeated: true }, { number: 3, repeated: false }, { number: 4, repeated: false }])
    // the same at the same moment, a hundred times
    const many = await Promise.all(Array.from({ length: 100 }, (_, i) => send(`k${i % 10}`, { n: i })))
    expect(new Set(many.map((a) => a.status))).toEqual(new Set([202]))
    expect(new Set(many.map((a) => a.body.number)).size).toBe(10)
    expect(many.filter((a) => !a.body.repeated).length).toBe(10)
    expect((await s.messages(ws, id)).map((m) => m.number)).toEqual(Array.from({ length: 14 }, (_, i) => i + 1))
    // the list says how often each came
    const listed = TaskMessageList.parse((await s.call(s.P.owner, 'GET', s.path(ws, id, '/messages'))).body).messages
    expect(listed.reduce((sum, m) => sum + m.times, 0)).toBe(105)
    expect(listed.filter((m) => m.times > 1).every((m) => m.lastCameAt !== null && m.lastCameAt >= m.receivedAt)).toBe(true)
    expect(listed.filter((m) => m.number! < 5).map((m) => [m.number, m.times, m.lastCameAt !== null])).toEqual([[4, 1, false], [3, 1, false], [2, 1, false], [1, 2, true]])
    // the id is of one task: another one has its own
    const other = await fresh()
    expect((await s.send(other.url, {}, { 'idempotency-key': 'a' })).body).toEqual({ number: 1, repeated: false })
  })
  test('what it is answered when it is none', async () => {
    const { ws, id, url } = await fresh()
    const secret = url.split('/').at(-1)!
    const wrong = await Promise.all([
      s.send('/api/v1/starts/nothing', {}),
      s.send(`/api/v1/starts/${newSecret(s.A)}`, {}),
      s.send(`/api/v1/starts/${newSecret(Bun.randomUUIDv7())}`, {}),
      s.send(`/api/v1/starts/${secret.slice(0, -1)}${secret.endsWith('A') ? 'B' : 'A'}`, {}),
    ])
    expect(new Set(wrong.map((a) => a.status))).toEqual(new Set([404]))
    expect(new Set(wrong.map((a) => a.body.error.message)).size).toBe(1)
    expect(codeOf(await s.send(url, '{"a":', { 'content-type': 'application/json' }))).toEqual([400, 'bad_request'])
    expect(codeOf(await s.send(url, new Uint8Array([1, 2, 3]), { 'content-type': 'image/png' }))).toEqual([415, 'unsupported_media_type'])
    expect(codeOf(await s.send(url, 'x', { 'content-type': 'text/plain', 'content-encoding': 'gzip' }))).toEqual([415, 'unsupported_media_type'])
    expect(codeOf(await s.send(url, '['.repeat(65) + ']'.repeat(65), { 'content-type': 'application/json' }))).toEqual([422, 'message_refused'])
    expect((await s.send(url, '['.repeat(40) + ']'.repeat(40), { 'content-type': 'application/json' })).status).toBe(202)
    const full = JSON.stringify({ text: '' }).length
    expect((await s.send(url, { text: 'x'.repeat(TASK_START_LIMITS.messageBytes - full) })).status).toBe(202)
    expect((await s.send(url, { text: 'x'.repeat(TASK_START_LIMITS.messageBytes - full + 1) })).status).toBe(413)
    expect((await s.app.fetch(`http://localhost:8080${url}`, { method: 'GET' })).status).toBeGreaterThanOrEqual(404)
    expect((await s.send(url, '')).status).toBe(202)
    const list = await s.messages(ws, id)
    expect(list.filter((m) => m.state === 'refused').map((m) => m.reason)).toEqual(['not_readable', 'not_readable', 'not_readable', 'not_readable'])
    expect(list.find((m) => m.state === 'refused')!.detail).toBe('The message is not valid JSON.')
  })
  test('keys are hidden before it is kept, for the run too', async () => {
    const { ws, id, url } = await fresh()
    const key = `ghp_${'Zz9'.repeat(12)}`
    expect((await s.send(url, { title: `Deploy with ${key}`, token: 'made-up-token-value', nested: { note: 'fine' } })).status).toBe(202)
    expect((await s.send(url, `password: made-up-4711-Word\nall good`, { 'content-type': 'text/plain' })).status).toBe(202)
    await s.jobs()
    const [first] = await s.messages(ws, id)
    const shown = TaskMessageContent.parse((await s.call(s.P.viewer, 'GET', s.path(ws, id, `/messages/${first!.id}`))).body)
    expect(shown.content!.text).toContain('"note": "fine"')
    const all = JSON.stringify([await s.w.t.admin`select * from cowork_task_messages where workspace_id = ${ws}`, s.spaces.runs.get(ws), shown]) + s.app.lines.join('\n')
    for (const secret of [key, 'made-up-token-value', 'made-up-4711-Word']) expect(all).not.toContain(secret)
  })
  test('to a task that is off is refused and says so, and the list has it', async () => {
    const { ws, id, url } = await fresh('t1', { enabled: false })
    expect(codeOf(await s.send(url, { title: 'Too late' }))).toEqual([409, 'task_off'])
    const { messages } = await overview(ws, id)
    expect(messages).toMatchObject([{ number: null, state: 'refused', reason: 'task_off', title: 'Too late', hasContent: false }])
    await s.tell(ws, [task(id)])
    expect((await s.send(url, {})).body.number).toBe(1)
  })
  test('while the switch is off nothing starts, and a wrong address is as before', async () => {
    const { ws, id, url } = await fresh()
    await s.flag(false)
    try {
      expect(codeOf(await s.send(url, {}))).toEqual([403, 'feature_disabled'])
      expect((await s.send(`/api/v1/starts/${newSecret(s.A)}`, {})).status).toBe(404)
      expect(codeOf(await s.call(s.P.owner, 'GET', s.path(ws, id)))).toEqual([403, 'feature_disabled'])
      expect((await s.tell(ws, [])).body).toEqual({ open: [] })
      expect(await s.messages(ws, id)).toEqual([])
    } finally {
      await s.flag(true)
    }
    // the same address again, and the task that the runner said nothing of meanwhile
    expect((await s.send(url, {})).status).toBe(202)
  })
  test('nothing is taken in for an organisation that is suspended, without its own key or deleted, and the same address goes on afterwards', async () => {
    const { ws, id, url } = await fresh()
    const answers: Record<string, unknown> = {}
    await whileShut(s.w.t.admin, s.A, async (state) => { answers[state] = codeOf(await s.send(url, { title: 'Not now' })) })
    expect(answers).toEqual({ suspended: [403, 'org_suspended'], 'without its own key': [403, 'own_key_refused'], deleted: [404, 'not_found'] })
    expect(await s.messages(ws, id)).toEqual([])
    expect((await s.send(url, {})).status).toBe(202)
  })
  test('Linear is answered 200, because it takes every other answer for a failure', async () => {
    const { url } = await fresh()
    const headers = { 'linear-delivery': 'd1', 'linear-event': 'Issue' }
    expect([await s.send(url, {}, headers), await s.send(url, {}, headers)].map((a) => [a.status, a.body.repeated])).toEqual([[200, false], [200, true]])
  })
})

describe('signatures', () => {
  test('an address that asks for them takes signed messages only, says why, and shows a secret once', async () => {
    const { ws, id, url } = await fresh()
    const patch = (body: object) => s.call(s.P.owner, 'PATCH', s.path(ws, id, '/address'), body)
    const own = 'a-secret-of-the-tool'
    const set = TaskAddressChanged.parse((await patch({ version: 1, signature: { secret: own } })).body)
    expect(set).toMatchObject({ signingSecret: null, address: { signature: { ends: 'tool' } } })
    const body = JSON.stringify({ title: 'Signed' })
    const sign = (secret: string, text = body) => ({ 'content-type': 'application/json', 'x-hub-signature-256': `sha256=${createHmac('sha256', secret).update(text).digest('hex')}` })
    expect(codeOf(await s.send(url, body, { 'content-type': 'application/json' }))).toEqual([401, 'unauthenticated'])
    const wrong = await s.send(url, body, sign('another'))
    expect([...codeOf(wrong), wrong.body.error.details]).toEqual([401, 'unauthenticated', { reason: 'signature_wrong' }])
    expect((await s.send(url, body, sign(own))).status).toBe(202)
    expect((await s.send(url, `${body} `, sign(own))).status).toBe(401)

    const made = TaskAddressChanged.parse((await patch({ version: 2, signature: 'new' })).body)
    expect(made.signingSecret).toStartWith('whsec_')
    const key = Buffer.from(made.signingSecret!.slice(6), 'base64')
    const at = Math.floor(s.w.clock.now / 1000)
    const standard = (seconds: number) => ({ 'webhook-id': 'm1', 'webhook-timestamp': String(seconds), 'webhook-signature': `v1,${createHmac('sha256', key).update(`m1.${seconds}.${body}`).digest('base64')}`, 'content-type': 'application/json' })
    expect((await s.send(url, body, standard(at))).body).toEqual({ number: 2, repeated: false })
    expect((await s.send(url, body, standard(at))).body).toEqual({ number: 2, repeated: true })
    expect((await s.send(url, body, standard(at - 301))).body.error.details).toEqual({ reason: 'signature_old' })
    expect((await s.send(url, body, sign(own))).status).toBe(401)
    expect((await overview(ws, id)).messages.map((m) => String(m.reason)).sort()).toEqual(['null', 'null', 'signature_missing', 'signature_old', 'signature_wrong', 'signature_wrong', 'signature_wrong'])
    // a new address keeps it
    const next = await s.address(ws, id)
    expect((await s.send(next, body, { 'content-type': 'application/json' })).status).toBe(401)
    expect((await patch({ version: 4, signature: 'off' })).body.address.signature).toBeNull()
    expect((await s.send(next, body, { 'content-type': 'application/json' })).status).toBe(202)
    const all = JSON.stringify([await s.w.t.admin`select * from audit_events`, (await overview(ws, id)).address]) + s.app.lines.join('\n')
    for (const secret of [own, made.signingSecret!]) expect(all).not.toContain(secret)
    const [row] = (await s.w.t.admin`select signing_secret_encrypted from cowork_task_starts where workspace_id = ${ws}`) as Array<{ signing_secret_encrypted: Uint8Array | null }>
    expect(row!.signing_secret_encrypted).toBeNull()
  })
})

describe('limits', () => {
  test('3,600 messages of one address in a minute, then 429 with the time to wait, and the next minute they go again', async () => {
    const { ws, url } = await fresh()
    const store = s.app.deps.rateLimitStore
    const [row] = (await s.w.t.admin`select id from cowork_task_starts where workspace_id = ${ws}`) as Array<{ id: string }>
    for (let i = 0; i < TASK_START_LIMITS.messagesPerMinute; i++) await store.hit(`task-starts|messages|60|${row!.id}`, TASK_START_LIMITS.messagesPerMinute, 60)
    const over = await s.send(url, {})
    expect(codeOf(over)).toEqual([429, 'rate_limited'])
    expect(Number(over.headers.get('retry-after'))).toBeGreaterThan(0)
    s.w.clock.now += MINUTE + 1_000
    expect((await s.send(url, {})).status).toBe(202)
  })
  test('wrong addresses of one sender: 60 in a minute, and a right one from the same place goes all the same', async () => {
    const { url } = await fresh()
    const from = { 'x-test-ip': '10.77.0.1' }
    const statuses: number[] = []
    for (let i = 0; i < 62; i++) statuses.push((await s.send(`/api/v1/starts/${newSecret(s.A)}`, {}, from)).status)
    expect(statuses.slice(0, 60).every((n) => n === 404)).toBe(true)
    expect(statuses.slice(60)).toEqual([429, 429])
    expect((await s.send(url, {}, from)).status).toBe(202)
  })
  test('a thousand messages wait at most; refused ones do not fill the list', async () => {
    const { ws, id, url } = await fresh()
    await s.w.t.admin`
      insert into cowork_task_messages (id, org_id, workspace_id, task_id, kind, number, received_at, state, bytes)
      select gen_random_uuid(), ${s.A}, ${ws}, ${id}, 'address', n, now(), 'waiting', 10 from generate_series(1, 999) n`
    await s.w.t.admin`update cowork_tasks set last_number = 999 where workspace_id = ${ws}`
    expect((await s.send(url, {})).body.number).toBe(1000)
    const over = await s.send(url, {})
    expect(codeOf(over)).toEqual([429, 'rate_limited'])
    expect(over.headers.get('retry-after')).toBe('60')
    for (let i = 0; i < 25; i++) await s.send(url, '{', { 'content-type': 'application/json' })
    expect((await s.messages(ws, id)).filter((m) => m.number === null).length).toBeLessThanOrEqual(TASK_START_LIMITS.refused)
    await s.w.t.admin`delete from cowork_tasks where workspace_id = ${ws}`
  })
})

describe('a task that has been busy for weeks', () => {
  test('a new message reads none of the thousands before it, whether its id came already or not', async () => {
    const { ws, id, url } = await fresh()
    expect((await s.send(url, { a: 1 })).status).toBe(202)
    const hash = (n: number) => createHash('sha256').update(`old ${n}`).digest('hex')
    await s.w.t.admin`
      insert into cowork_task_messages (id, org_id, workspace_id, task_id, kind, number, key_hash, received_at, ended_at, state, bytes)
      select gen_random_uuid(), ${s.A}, ${ws}, ${id}, 'address', n + 1, encode(sha256(convert_to('old ' || n, 'UTF8')), 'hex'), now() - n * interval '1 minute', now(), 'finished', 10 from generate_series(1, 4000) n`
    await s.w.t.admin`update cowork_tasks set last_number = 4001 where workspace_id = ${ws}`
    await s.w.t.admin`analyze cowork_task_messages`
    const message = (keyHash: string) => ({ kind: 'address' as const, title: null, content: { kind: 'json' as const, value: {} }, bytes: 2, keyHash, inNameOf: s.P.owner.userId })
    // an index that reads all of a task is chosen by a plan that is made once for every task, and that is the one that a busy connection keeps
    const { taken, read } = await s.w.t.db.withOrg(s.A, async (tx) => {
      // these numbers still hold what earlier transactions of the same connection read
      const readSoFar = async () => (await tx.named('test.read')<{ n: number }>`
        select (coalesce(sum(idx_tup_fetch), 0) + coalesce(sum(seq_tup_read), 0))::int as n from pg_stat_xact_user_tables where relname = 'cowork_task_messages'`)[0]!.n
      await tx.named('test.plans')`set local plan_cache_mode = 'force_generic_plan'`
      const before = await readSoFar()
      const { taken } = await addMessages(tx, { workspaceId: ws, taskId: id }, [message(hash(7)), message(hash(0))], new Date(s.w.clock.now))
      return { taken, read: (await readSoFar()) - before }
    })
    expect(taken).toMatchObject([{ result: 'taken', number: 8, repeated: true }, { result: 'taken', number: 4002, repeated: false }])
    expect(read).toBeLessThan(20)
    await s.w.t.admin`delete from cowork_tasks where workspace_id = ${ws}`
  })
})

describe('the list', () => {
  test('in pages, searched and by state, and only the latest ten keep what they held', async () => {
    const { ws, id, url } = await fresh('t1', { uses: ['title'] })
    for (let i = 1; i <= 25; i++) {
      s.w.clock.now += 1_000
      await s.send(url, { title: i % 5 === 0 ? `Invoice ${i}% _late_` : `Order ${i}`, deep: { [`only${i}`]: i } })
    }
    await s.jobs()
    const first = await overview(ws, id)
    expect(first.messages.map((m) => m.number)).toEqual([25, 24, 23, 22, 21, 20, 19, 18, 17, 16])
    expect(first.more).toBe(true)
    expect(first.known.map((k) => k.name).slice(0, 2)).toEqual(['title', 'deep.only25'])
    expect(first.known.find((k) => k.name === 'title')!.example).toBe('Invoice 25% _late_')
    const list = async (query: string, who = s.P.viewer) => TaskMessageList.parse((await s.call(who, 'GET', s.path(ws, id, `/messages?${query}`))).body)
    const seen: Array<number | null> = []
    for (let cursor: string | null = ''; cursor !== null; ) {
      const page: { messages: Array<{ number: number | null }>; nextCursor: string | null } = await list(`limit=10${cursor ? `&cursor=${cursor}` : ''}`)
      seen.push(...page.messages.map((m) => m.number))
      cursor = page.nextCursor
    }
    expect(seen).toEqual(Array.from({ length: 25 }, (_, i) => 25 - i))
    expect((await list('q=invoice')).messages.map((m) => m.number)).toEqual([25, 20, 15, 10, 5])
    expect((await list(`q=${encodeURIComponent('% _')}`)).messages.length).toBe(5)
    expect((await list(`q=${encodeURIComponent('#7')}`)).messages.map((m) => m.number)).toEqual([7])
    expect((await list('state=working')).messages.length).toBe(25)
    expect((await list('state=waiting')).messages).toEqual([])
    for (const query of ['cursor=nonsense', 'limit=0', 'limit=101', 'state=other', 'other=1']) expect((await s.call(s.P.viewer, 'GET', s.path(ws, id, `/messages?${query}`))).status).toBe(400)
    expect((await s.messages(ws, id)).filter((m) => m.content !== null).map((m) => m.number)).toEqual([16, 17, 18, 19, 20, 21, 22, 23, 24, 25])
    const old = (await s.messages(ws, id))[0]!
    expect(TaskMessageContent.parse((await s.call(s.P.viewer, 'GET', s.path(ws, id, `/messages/${old.id}`))).body).content).toBeNull()
    expect(codeOf(await s.call(s.P.editor, 'POST', s.path(ws, id, `/messages/${old.id}/again`), {}))).toEqual([409, 'conflict'])
  })
  test('the tasks of a workspace, in pages by their name', async () => {
    const ws = await s.workspace()
    await s.tell(ws, Array.from({ length: 7 }, (_, i) => task(`t${i}`, { name: `${'gfedcba'[i]}${i % 2 ? '' : ' Ünïcode <b> 😀'}` })))
    const names: string[] = []
    for (let cursor: string | null = ''; cursor !== null; ) {
      const page: ReturnType<typeof TaskList.parse> = TaskList.parse((await s.call(s.P.viewer, 'GET', `/api/v1/orgs/${s.A}/workspaces/${ws}/tasks?limit=3${cursor ? `&cursor=${cursor}` : ''}`)).body)
      names.push(...page.tasks.map((t) => t.name[0]!))
      cursor = page.nextCursor
    }
    expect(names).toEqual([...'abcdefg'])
  })
})

describe('Start again', () => {
  test('from what a message held, in the name of who pressed it, once for one press', async () => {
    const { ws, id, url } = await fresh()
    await s.send(url, { title: 'Broken lamp' }, { 'idempotency-key': 'k' })
    await s.jobs()
    const [first] = await s.messages(ws, id)
    const again = (key?: string) => s.call(s.P.editor, 'POST', s.path(ws, id, `/messages/${first!.id}/again`), {}, key ? { 'idempotency-key': key } : {})
    const key = crypto.randomUUID()
    const [one, two] = [await again(key), await again(key)]
    expect([one.status, two.status, one.body.message.id === two.body.message.id]).toEqual([202, 202, true])
    expect(one.body.message).toMatchObject({ number: 2, againOf: 1, againBy: { id: s.P.editor.userId }, state: 'waiting', title: 'Broken lamp' })
    expect(codeOf(await s.call(s.P.editor, 'POST', s.path(ws, id, `/messages/${one.body.message.id}/again`), {}))).toEqual([409, 'conflict'])
    await s.jobs()
    expect(s.spaces.runs.get(ws)!.map((r) => [r.number, r.againBy !== undefined])).toEqual([[1, false], [2, true]])
    expect(s.spaces.runner.calls.filter((c) => c.target.workspaceId === ws && c.channel === 'automations:startTasks').map((c) => c.actingFor)).toEqual([{ userId: s.P.owner.userId }, { userId: s.P.editor.userId }])
    expect((await auditRows(s.w.t.admin, s.A, 'workspace.task_started_again')).filter((r) => r.target_id === ws).map((r) => [r.actor_id, r.details])).toEqual([[s.P.editor.userId, { task_id: id, message_id: one.body.message.id, number: 2, again_of: 1 }]])
    await s.tell(ws, [task(id, { enabled: false })])
    expect(codeOf(await again())).toEqual([409, 'task_off'])
    s.w.clock.now += HOUR
  })
})
