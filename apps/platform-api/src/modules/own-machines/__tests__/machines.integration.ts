/**
 * MCH-9 (#2334): pairing a machine, signing in with its certificate, and the one connection that it holds open, against PostgreSQL and real listeners. The
 * program's side is the code of `nexgile-machine` itself (apps/own-machine/src/line.ts). What runs on a machine is in workspaces.integration.ts.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { generateKeyPairSync } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { MACHINE_LIMITS, MACHINE_PROTOCOL, type MachineSelf } from '@nexgile/platform-client'
import { newKey, publicKeyFor, signedWith } from '../../../../../own-machine/src/identity.ts'
import { relayedServerUrl } from '../../../relay/workspace-git.ts'
import { importsBaseUrl } from '../../../specs/code-imports/token.ts'
import { insertToken } from '../../api-tokens/store.ts'
import { personPushBase } from '../../git/person/workspace.ts'
import { FakeRunnerProvider } from '../../runners/providers/fake.ts'
import { MachineAwayError, MachineCallError } from '../calls.ts'
import { machineOfRequest } from '../origin.ts'
import { peerAddress } from '../peers.ts'
import { LINE_PATH, MACHINE_PLATFORM_URL, PROTOCOLS, signedText } from '../wire/messages.ts'
import { CLOSED, FRAME, PART_BYTES, WINDOW_BYTES } from '../wire/mux.ts'
import { signRelease, type Release } from '../wire/release.ts'
import { FAST, IMAGE, machinesWorld, SELF, until, type Copy, type MachinesWorld, type TestProgram } from './machines-world.ts'
import { addMember, type Person } from '../../../../test/helpers/two-orgs.ts'

setDefaultTimeout(30_000)

let m: MachinesWorld
let first: Copy
const A = () => m.ctx.orgA.id
const B = () => m.ctx.orgB.id
beforeAll(async () => {
  m = await machinesWorld('mch', { cloud: new FakeRunnerProvider() })
  first = m.copies[0]!
})
afterAll(async () => m?.close())

const call = (who: Person | null, method: string, path: string, body?: unknown, headers?: Record<string, string>) => first.app.call(who, method, path, body, headers)
const rows = async (action: string, targetId?: string) =>
  (await m.w.t.admin`select action, actor_type, actor_id, outcome, target_id, details from audit_events where org_id = ${A()} and action = ${action} and (${targetId ?? null}::text is null or target_id = ${targetId ?? null}) order by occurred_at, id`) as Array<{ actor_type: string; actor_id: string | null; outcome: string; target_id: string; details: Record<string, unknown> }>
const pairBody = (key: string, over: Record<string, unknown> = {}) => ({ key, platform: m.network.url, publicKey: newKey().publicKey, name: 'press-shop', machine: SELF, ...over })
const pair = async (body: unknown) => {
  const res = await call(null, 'POST', '/api/v1/machines/pair', body)
  if (res.status >= 500) throw new Error(`pairing answered ${res.text}: ${JSON.stringify([...first.app.logs(), ...first.log.entries()].filter((e) => e.level === 'error').at(-1))}`)
  return res
}
/** With the switch off for a while. */
async function whileOff(then: () => Promise<void>): Promise<void> {
  await m.flip(false)
  try {
    await then()
  } finally {
    await m.flip(true)
  }
}

/** What a program says of itself besides. */
const REPORT = { load: { processors: 12, memory: 30, disk: 41, diskFreeGiB: 500 }, image: IMAGE, update: { state: 'off', version: null, at: null, problem: null } }

describe('a key', () => {
  test('is told once, is stored as its hash, and pairs one machine', async () => {
    const { key, info } = await m.key()
    expect(key).toMatch(/^NXM(-[0-9A-Z]{4}){4}$/)
    expect(info).toMatchObject({ machineId: null, madeBy: { userId: m.ctx.members.A.admin.userId } })
    expect(Date.parse(info.expiresAt) - m.w.clock.now).toBe(MACHINE_LIMITS.keyMinutes * 60_000)
    expect(JSON.stringify(await m.list())).not.toContain(key)
    const stored = (await m.w.t.admin`select k.*::text as line from own_machine_keys k where id = ${info.id}`) as Array<{ line: string }>
    expect(stored[0]!.line).not.toContain(key.slice(4))
    expect((await m.list()).keys.map((k) => k.id)).toContain(info.id)

    const paired = await pair(pairBody(key))
    expect([paired.status, paired.body.name, paired.body.organisation]).toEqual([200, 'press-shop', m.ctx.orgA.name])
    // the page on which the key was made says so
    const after = await m.list()
    expect([after.keys.map((k) => k.id).includes(info.id), after.pairings.find((p) => p.keyId === info.id)]).toEqual([false, { keyId: info.id, machineId: paired.body.machineId }])
    expect(await m.shown(paired.body.machineId)).toMatchObject({ name: 'press-shop', state: 'away', isReady: false, system: 'linux', facts: SELF.facts, labels: SELF.labels, workspaces: 0, running: 0, pairedBy: { userId: m.ctx.members.A.admin.userId } })
    expect((await rows('machine.key_made', info.id)).length).toBe(1)
    const [row] = await rows('machine.paired', paired.body.machineId)
    expect(row).toMatchObject({ outcome: 'success', details: { version: '1.0.0', system: 'linux', again: false, pairing_id: info.id } })

    // a second time, and with another name: the same words as for a key that never was, and it is in the audit log
    for (const body of [pairBody(key), pairBody(key, { name: 'other' })]) {
      const again = await pair(body)
      expect([again.status, again.body.error.code, again.body.error.details[0].path]).toEqual([400, 'validation_failed', 'key'])
    }
    const wrong = await pair(pairBody('NXM-AAAA-BBBB-CCCC-DDDD'))
    expect(wrong.body.error.message).toBe((await pair(pairBody(key))).body.error.message)
    expect((await rows('machine.pair_refused', info.id)).map((r) => [r.outcome, r.details.reason])).toEqual(Array.from({ length: 3 }, () => ['denied', 'used']))
  })

  test('two programs at the same moment: one gets it', async () => {
    const { key } = await m.key()
    const answers = await Promise.all(Array.from({ length: 8 }, (_, n) => pair(pairBody(key, { name: `race-${n}` }))))
    expect(answers.map((a) => a.status).sort()).toEqual([200, 400, 400, 400, 400, 400, 400, 400])
    expect((await m.list()).items.filter((x) => x.name.startsWith('race-')).length).toBe(1)
  })

  test('ends after an hour, or when somebody withdraws it', async () => {
    const old = await m.key()
    const withdrawn = await m.key()
    const path = `/api/v1/orgs/${A()}/machines/keys/${withdrawn.info.id}`
    const both = await Promise.all([call(m.ctx.members.A.owner, 'DELETE', path), call(m.ctx.members.A.admin, 'DELETE', path)])
    expect(both.map((r) => r.status).sort()).toEqual([204, 404])
    expect((await rows('machine.key_withdrawn', withdrawn.info.id)).length).toBe(1)
    expect((await pair(pairBody(withdrawn.key))).status).toBe(400)
    m.w.clock.now += MACHINE_LIMITS.keyMinutes * 60_000 - 1
    const last = await m.key()
    m.w.clock.now += 1
    expect((await pair(pairBody(old.key))).status).toBe(400)
    expect((await rows('machine.pair_refused', old.info.id)).map((r) => r.details.reason)).toEqual(['expired'])
    expect((await pair(pairBody(last.key))).status).toBe(200)
  })

  test('of somebody who left, or may not look after machines any more, pairs nothing (LST-5)', async () => {
    const { owner } = m.ctx.members.A
    const member = `/api/v1/orgs/${A()}/members/`
    for (const [name, then] of [
      ['leaver', (who: Person) => call(owner, 'DELETE', member + who.userId)],
      ['goer', (who: Person) => call(who, 'DELETE', member + who.userId)],
      ['demoted', (who: Person) => call(owner, 'PATCH', member + who.userId, { role: 'editor' })],
    ] as const) {
      const who = await m.w.signIn(`${name}-${crypto.randomUUID().slice(0, 8)}@pairing.test`)
      await addMember(m.w, A(), who, 'admin')
      const [before, after] = [await m.key(who), await m.key(who)]
      expect([name, (await pair(pairBody(before.key, { name: `of-${name}` }))).status]).toEqual([name, 200])
      expect([name, (await then(who)).status < 300]).toEqual([name, true])
      const refused = await pair(pairBody(after.key, { name: `after-${name}` }))
      expect([name, refused.status, refused.body.error.details[0].reason]).toEqual([name, 400, 'key_invalid'])
      expect((await rows('machine.pair_refused', after.info.id)).map((r) => r.details.reason)).toEqual(['maker_gone'])
      expect((await m.list()).items.some((x) => x.name === `after-${name}`)).toBe(false)
    }
  })

  test('of an organisation that is off, or gone, pairs nothing', async () => {
    const { key } = await m.key()
    await whileOff(async () => {
      const off = await pair(pairBody(key))
      expect([off.status, off.body.error.code]).toEqual([403, 'feature_disabled'])
    })
    await m.w.t.admin`update organizations set suspended_at = now(), suspended_reason = 'abuse', suspended_by = 'operator' where id = ${A()}`
    expect((await pair(pairBody(key))).status).toBe(400)
    await m.w.t.admin`update organizations set suspended_at = null, suspended_reason = null, suspended_by = null where id = ${A()}`
    expect((await pair(pairBody(key))).status).toBe(200)
  })

  test('what is wrong with the body is said with the name of the field, and uses no key', async () => {
    const { key } = await m.key()
    const bad: Array<[string, Record<string, unknown> | undefined, string]> = [
      ['no body', undefined, ''],
      ['no key', { ...pairBody(key), key: undefined }, 'key'],
      ['a key of another kind', pairBody('AAAA-BBBB-CCCC-DDDD'), 'key'],
      ['a key in small letters', pairBody(key.toLowerCase()), 'key'],
      ['no public key', { ...pairBody(key), publicKey: undefined }, 'publicKey'],
      ['no address', { ...pairBody(key), platform: undefined }, 'platform'],
      ['an address that is none', pairBody(key, { platform: 'nexgile' }), 'platform'],
      ['a public key that is short', pairBody(key, { publicKey: 'abc' }), 'publicKey'],
      ['an empty name', pairBody(key, { name: '  ' }), 'name'],
      ['a name of two lines', pairBody(key, { name: 'a\nb' }), 'name'],
      ['a name that turns the text around', pairBody(key, { name: 'a\u202Eb' }), 'name'],
      ['a name that is long', pairBody(key, { name: 'x'.repeat(101) }), 'name'],
      ['an unknown field', { ...pairBody(key), orgId: B() }, ''],
      ['another system', pairBody(key, { machine: { ...SELF, system: 'solaris' } }), 'machine.system'],
      ['no processors', pairBody(key, { machine: { ...SELF, facts: { ...SELF.facts, processors: 0 } } }), 'machine.facts.processors'],
      ['a label with a space', pairBody(key, { machine: { ...SELF, labels: ['a b'] } }), 'machine.labels'],
      ['a version that is none', pairBody(key, { machine: { ...SELF, version: 'newest' } }), 'machine.version'],
    ]
    for (const [what, body, path] of bad) {
      const res = await call(null, 'POST', '/api/v1/machines/pair', body, { 'x-test-ip': '10.1.1.1' }).then(async (r) => (r.status === 429 ? ((m.w.clock.now += 61_000), call(null, 'POST', '/api/v1/machines/pair', body)) : r))
      expect([what, res.status, res.body.error.code]).toEqual([what, 400, 'validation_failed'])
      if (path) expect([what, JSON.stringify(res.body.error.details)]).toEqual([what, expect.stringContaining(`"body.${path}`)])
    }
    const large = await call(null, 'POST', '/api/v1/machines/pair', pairBody(key, { filler: 'x'.repeat(40_000) }))
    expect(large.status).toBe(413)
    expect((await pair(pairBody(key))).status).toBe(200)
  })

  test('at another address of the platform: said with the right one, and the key is still good there', async () => {
    const { key } = await m.key()
    for (const platform of [m.network.url.replace(/\d+$/, '1'), 'https://nexgile.else.test']) {
      const res = await pair(pairBody(key, { platform }))
      expect([res.status, res.body.error.code, res.body.error.details]).toEqual([400, 'validation_failed', [{ path: 'platform', message: 'is another address', reason: 'other_address' }]])
      expect(res.body.error.message).toContain(`the address ${m.network.url}.`)
    }
    // how it is written makes no difference
    expect((await pair(pairBody(key, { platform: `${m.network.url}/settings/` }))).status).toBe(200)
  })

  test('ten tries a minute from one address', async () => {
    const answers = []
    for (let n = 0; n < 11; n++) answers.push((await call(null, 'POST', '/api/v1/machines/pair', pairBody('NXM-AAAA-BBBB-CCCC-DDDD'), { 'x-test-ip': '10.2.2.2' })).status)
    expect(answers).toEqual([...Array.from({ length: 10 }, () => 400), 429])
  })

  test('fifty that nobody used are enough', async () => {
    const have = (await m.list()).keys.length
    const at = new Date(m.w.clock.now)
    for (let n = have; n < MACHINE_LIMITS.openKeys - 3; n++) {
      await m.w.t.admin`insert into own_machine_keys (id, org_id, key_hash, created_at, expires_at) values (${Bun.randomUUIDv7()}, ${A()}, ${new Uint8Array(32).fill(n + 1)}, ${at}, ${new Date(at.getTime() + 3_600_000)})`
    }
    const made = await Promise.all(Array.from({ length: 6 }, () => m.key(m.ctx.members.A.owner).then(() => 'made', (err: Error) => (/limit_reached/.test(err.message) ? 'limit' : err.message))))
    expect(made.sort()).toEqual(['limit', 'limit', 'limit', 'made', 'made', 'made'])
    m.w.clock.now += MACHINE_LIMITS.keyMinutes * 60_000
    expect((await m.list()).keys).toEqual([])
  })
})

describe('who may do what', () => {
  test('owners and admins; an editor and a viewer are refused; the other organisation hears nothing', async () => {
    const program = await m.program({ name: 'rights', start: false })
    const id = program.identity.machineId
    const base = `/api/v1/orgs/${A()}/machines`
    const editor = m.ctx.members.A.editor.userId
    const key = (await call(m.ctx.members.A.admin, 'POST', `${base}/keys`, {})).body.info.id as string
    const asks: Array<[string, string, unknown?]> = [
      ['GET', base],
      ['GET', `${base}/${id}`],
      ['POST', `${base}/keys`, {}],
      ['DELETE', `${base}/keys/${key}`],
      ['PATCH', `${base}/${id}`, { paused: true }],
      ['PUT', `${base}/${id}/people/${editor}`],
      ['DELETE', `${base}/${id}/people/${editor}`],
      ['DELETE', `${base}/${id}`, { confirmName: 'rights' }],
    ]
    for (const [method, path, body] of asks) {
      for (const who of [m.ctx.members.A.editor, m.ctx.members.A.viewer]) expect([method, path, (await call(who, method, path, body)).status]).toEqual([method, path, 403])
      for (const who of [m.ctx.members.B.owner, m.ctx.members.B.viewer]) {
        const res = await call(who, method, path, body)
        expect([method, res.status, res.text.includes('rights')]).toEqual([method, 404, false])
        const mixed = await call(who, method, path.replace(A(), B()), body)
        if (path.includes(id) || path.includes(key)) expect([method, mixed.status]).toEqual([method, who === m.ctx.members.B.owner ? 404 : 403])
      }
      expect((await call(null, method, path, body)).status).toBe(401)
    }
    // where a workspace can run: whoever may make one, and never which machine
    for (const who of [m.ctx.members.A.owner, m.ctx.members.A.editor]) {
      const places = await call(who, 'GET', `/api/v1/orgs/${A()}/workspace-places`)
      expect([places.status, places.text.includes('rights'), places.text.includes(id)]).toEqual([200, false, false])
      expect(places.body.items.map((p: { kind: string }) => p.kind)).toEqual(['cloud', 'own_machines'])
    }
    expect((await call(m.ctx.members.A.viewer, 'GET', `/api/v1/orgs/${A()}/workspace-places`)).status).toBe(403)
    // the ones who may, in the order in which each still finds what it needs
    const answers = []
    for (const [method, path, body] of asks) answers.push((await call(m.ctx.members.A.owner, method, path, body)).status)
    expect(answers).toEqual([200, 200, 201, 204, 200, 204, 204, 204])
  })

  test('a token does what its scopes and its person may: without the scope it is refused with its name, and a service token of an admin does the same', async () => {
    const program = await m.program({ name: 'tokens', start: false })
    const [machines, places] = ['machines', 'workspace-places'].map((what) => `/api/v1/orgs/${A()}/${what}`) as [string, string]
    const { admin, editor } = m.ctx.members.A
    const mint = async (of: Person | 'service', ...scopes: string[]) => {
      const at = new Date(m.w.clock.now)
      const isService = of === 'service'
      const { token } = await m.w.t.db.withOrg(A(), (tx) => insertToken(tx, {
        kind: isService ? 'service' : 'personal', userId: isService ? null : of.userId, serviceRole: isService ? 'admin' : null, createdBy: isService ? admin.userId : of.userId,
        name: `machines ${Bun.randomUUIDv7()}`, scopes, createdAt: at, expiresAt: new Date(at.getTime() + 86_400_000),
      }))
      return (method: string, path: string, body?: unknown) => call(null, method, path, body, { authorization: `Bearer ${token}` })
    }
    const one = `${machines}/${program.identity.machineId}`
    for (const who of [admin, 'service'] as const) {
      const [other, reads, writes] = [await mint(who, 'workspaces:write'), await mint(who, 'machines:read'), await mint(who, 'machines:write')]
      const refused = async (as: typeof other, scopes: string[], method: string, path: string, body?: unknown) => {
        const res = await as(method, path, body)
        expect([method, path, res.status, res.body.error.details]).toEqual([method, path, 403, { requiredScopes: scopes }])
      }
      for (const path of [machines, one]) {
        await refused(other, ['machines:read', 'machines:write'], 'GET', path)
        expect((await reads('GET', path)).status).toBe(200)
      }
      for (const as of [other, reads]) {
        await refused(as, ['machines:write'], 'POST', `${machines}/keys`, {})
        await refused(as, ['machines:write'], 'PATCH', one, { paused: true })
        await refused(as, ['machines:write'], 'PUT', `${one}/people/${editor.userId}`)
        await refused(as, ['machines:write'], 'DELETE', one, { confirmName: 'tokens' })
      }
      expect((await other('GET', places)).status).toBe(200)
      const made = await writes('POST', `${machines}/keys`, {})
      expect(made.status).toBe(201)
      expect((await writes('DELETE', `${machines}/keys/${made.body.info.id}`)).status).toBe(204)
      for (const paused of [true, false]) expect((await writes('PATCH', one, { paused })).body.machine.state).toBe(paused ? 'paused' : 'away')
    }
    // the scope alone is not the right: an editor's token stays an editor
    const editors = await mint(editor, 'machines:write')
    expect([(await editors('GET', machines)).status, (await editors('POST', `${machines}/keys`, {})).status]).toEqual([403, 403])
  })

  test('with the switch off nothing is there', async () => {
    const program = await m.program({ name: 'off', start: false })
    const base = `/api/v1/orgs/${A()}`
    await whileOff(async () => {
      for (const [method, path, body] of [['GET', `${base}/machines`], ['GET', `${base}/machines/${program.identity.machineId}`], ['POST', `${base}/machines/keys`, {}], ['GET', `${base}/workspace-places`]] as Array<[string, string, unknown?]>) {
        const res = await call(m.ctx.members.A.owner, method, path, body)
        expect([path, res.status, res.body.error.code]).toEqual([path, 403, 'feature_disabled'])
      }
    })
  })

  test('a wrong body names its field', async () => {
    const program = await m.program({ name: 'bodies', start: false })
    const path = `/api/v1/orgs/${A()}/machines/${program.identity.machineId}`
    const { admin } = m.ctx.members.A
    for (const [method, body, field] of [
      ['PATCH', {}, 'give name'],
      ['PATCH', { name: '' }, 'name'],
      ['PATCH', { paused: 'yes' }, 'paused'],
      ['PATCH', { trustedOnly: 1 }, 'trustedOnly'],
      ['PATCH', { state: 'works' }, 'state'],
      ['DELETE', {}, 'confirmName'],
    ] as Array<[string, unknown, string]>) {
      const res = await call(admin, method, path, body)
      expect([res.status, res.body.error.code, JSON.stringify(res.body.error.details)]).toEqual([400, 'validation_failed', expect.stringContaining(field)])
    }
    const wrong = await call(admin, 'DELETE', path, { confirmName: 'Bodies' })
    expect([wrong.status, wrong.body.error.code]).toEqual([400, 'confirm_mismatch'])
    expect((await call(admin, 'GET', `/api/v1/orgs/${A()}/machines/not-an-id`)).status).toBe(400)
    const keys = `/api/v1/orgs/${A()}/machines/keys`
    for (const [body, field] of [[{ machineId: 'this-one' }, 'machineId'], [{ name: 'mine' }, 'name'], [[], 'object']] as Array<[unknown, string]>) {
      const res = await call(admin, 'POST', keys, body)
      expect([res.status, res.body.error.code, JSON.stringify(res.body.error)]).toEqual([400, 'validation_failed', expect.stringContaining(field)])
    }
    expect((await call(admin, 'DELETE', `${keys}/not-an-id`)).status).toBe(400)
    expect((await call(admin, 'POST', keys, { machineId: Bun.randomUUIDv7() })).status).toBe(404)
  })
})

describe('the connection', () => {
  test('a machine works while it is connected, and is away half a minute after nobody hears of it', async () => {
    const program = await m.program({ name: 'line' })
    const id = program.identity.machineId
    await until(async () => (await m.shown(id)).load !== null, 3_000, 'the first report')
    expect(await m.shown(id)).toMatchObject({ state: 'works', awaySince: null, load: { processors: 12, memory: 30, disk: 41, diskFreeGiB: 500 }, update: { state: 'off' }, notice: null })
    await program.stop()
    await until(async () => (await m.shown(id)).state === 'away', 3_000, 'being away')
    const shown = await m.shown(id)
    expect(shown.awaySince).toBe(shown.lastSeenAt)
    // it comes back, with a new start
    program.line = (await m.program({ identity: program.identity })).line
    expect((await m.shown(id)).state).toBe('works')
  })

  test('what a person changes is there at once, for whichever copy is asked', async () => {
    const program = await m.program({ name: 'changes' })
    const path = `/api/v1/orgs/${A()}/machines/${program.identity.machineId}`
    const { admin } = m.ctx.members.A
    const renamed = await call(admin, 'PATCH', path, { name: ' Hall 2, left ', trustedOnly: true, paused: true })
    expect([renamed.status, renamed.body.machine.name, renamed.body.machine.state, renamed.body.machine.trustedOnly]).toEqual([200, 'Hall 2, left', 'paused', true])
    await until(() => program.identity.name === 'Hall 2, left', 3_000, 'the program knows its name')
    const [row] = await rows('machine.updated', program.identity.machineId)
    expect(row!.details).toMatchObject({ paused: true, trusted_only: true })
    // the same again changes nothing and is no second row
    await call(admin, 'PATCH', path, { paused: true })
    expect((await rows('machine.updated', program.identity.machineId)).length).toBe(1)
    expect((await call(admin, 'PATCH', path, { paused: false })).body.machine.state).toBe('works')
    // another machine has that name
    const other = await m.program({ name: 'hall 2, LEFT', start: false })
    expect(other.identity.name).toBe('hall 2, LEFT 2')
    const taken = await call(admin, 'PATCH', `/api/v1/orgs/${A()}/machines/${other.identity.machineId}`, { name: 'HALL 2, left' })
    expect([taken.status, taken.body.error.code]).toEqual([409, 'conflict'])
  })

  test('the cable is out for a while: the machine comes back by itself within ten seconds, and work begun before is not lost silently', async () => {
    let done: (() => void) | null = null
    const program = await m.program({ name: 'cable', onCall: (c) => (c.do === 'listResources' ? new Promise<string[]>((resolve) => (done = () => resolve([]))) : null) })
    const id = program.identity.machineId
    const asked = first.machines.hub.call(A(), id, { do: 'listResources' }).then(() => 'answered', (err: Error) => err)
    await until(() => done, 2_000, 'the work arrives')
    m.network.cut()
    const err = await asked
    expect(err).toBeInstanceOf(MachineAwayError)
    await until(() => !program.line.isConnected, 5_000, 'the program notices')
    await Bun.sleep(500)
    await expect(first.machines.hub.call(A(), id, { do: 'listResources' })).rejects.toThrow(MachineAwayError)
    m.network.mend()
    const started = performance.now()
    await until(() => program.line.isConnected, 10_000, 'the machine is back')
    expect(performance.now() - started).toBeLessThan(10_000)
    expect((await m.shown(id)).state).toBe('works')
  })

  test('a second program with the same certificate is refused, and the page and the audit log say so; the first one goes on', async () => {
    const program = await m.program({ name: 'cloned' })
    const id = program.identity.machineId
    const clone = await m.program({ identity: structuredClone(program.identity), start: false })
    clone.line.start()
    await until(() => clone.refusals.length > 0, 5_000, 'the refusal')
    expect(clone.refusals[0]).toBe('another_copy')
    expect(clone.line.isConnected).toBe(false)
    await until(async () => (await m.shown(id)).notice, 2_000, 'the notice')
    expect((await m.shown(id)).notice).toMatchObject({ kind: 'copy' })
    expect((await rows('machine.refused', id)).map((r) => [r.outcome, r.details.reason])).toEqual([['denied', 'another_copy']])
    await expect(first.machines.hub.call(A(), id, { do: 'listManaged' })).rejects.toThrow(MachineCallError)
    expect(program.calls.map((c) => c.do)).toEqual(['listManaged'])
    expect(clone.calls).toEqual([])
    await clone.stop()
  })

  test('the machine began again without saying goodbye: the new start takes over', async () => {
    const program = await m.program({ name: 'crashed' })
    const id = program.identity.machineId
    // as after a power cut: the platform still has the old connection, and nobody answers on it
    m.network.cut()
    await program.stop()
    m.network.mend()
    const next = await m.program({ identity: structuredClone(program.identity) })
    expect(next.line.isConnected).toBe(true)
    expect((await m.shown(id)).notice).toBeNull()
    // the end of the old connection, which comes late, takes nothing from the new one
    await Bun.sleep(900)
    expect((await m.shown(id)).state).toBe('works')
    expect(next.line.isConnected).toBe(true)
  })

  test('removed: the program is refused from then on, also on the connection that it has', async () => {
    const program = await m.program({ name: 'gone' })
    const id = program.identity.machineId
    const removed = await Promise.all([1, 2].map(() => call(m.ctx.members.A.admin, 'DELETE', `/api/v1/orgs/${A()}/machines/${id}`, { confirmName: 'gone' })))
    expect(removed.map((r) => r.status).sort()).toEqual([204, 404])
    await until(() => program.refusals.includes('machine_removed'), 5_000, 'the refusal')
    await expect(first.machines.hub.call(A(), id, { do: 'listManaged' })).rejects.toThrow(MachineAwayError)
    expect((await call(m.ctx.members.A.admin, 'GET', `/api/v1/orgs/${A()}/machines/${id}`)).status).toBe(404)
    expect((await rows('machine.removed', id)).length).toBe(1)
    // its name is free again, and it is another machine
    expect((await m.program({ name: 'gone', start: false })).identity.name).toBe('gone')
  })

  test('the switch goes off: the connection ends within ten seconds, and comes back when it is on again', async () => {
    const program = await m.program({ name: 'switched' })
    await whileOff(async () => void (await until(() => program.refusals.includes('feature_disabled'), 5_000, 'the refusal')))
    await until(() => program.line.isConnected, 5_000, 'the machine is back')
  })

  test('paired again: the same machine with a new certificate, and the one before counts no more', async () => {
    const program = await m.program({ name: 'again' })
    const id = program.identity.machineId
    const { key, info } = await m.key(m.ctx.members.A.owner, { machineId: id })
    expect(info.machineId).toBe(id)
    const next = await m.program({ key, name: 'another name' })
    expect([next.identity.machineId, next.identity.name]).toEqual([id, 'again'])
    await until(() => program.refusals.includes('certificate_ended'), 5_000, 'the refusal of the old one')
    expect(next.line.isConnected).toBe(true)
    expect((await rows('machine.paired', id)).map((r) => r.details.again)).toEqual([false, true])
  })

  test('a certificate is renewed over the connection, once; the new one is used next, and then the old one ends', async () => {
    const program = await m.program({ name: 'renewed' })
    const id = program.identity.machineId
    const old = structuredClone(program.identity)
    await m.later(21)
    await until(() => program.identity.certificate.id !== old.certificate.id, 5_000, 'the renewal')
    expect(program.identity.before?.id).toBe(old.certificate.id)
    await Bun.sleep(700)
    const certificates = (await m.w.t.admin`select id, ended_reason from own_machine_certificates where machine_id = ${id} order by issued_at, id`) as Array<{ id: string; ended_reason: string | null }>
    expect(certificates).toEqual([{ id: old.certificate.id, ended_reason: null }, { id: program.identity.certificate.id, ended_reason: null }])
    expect((await rows('machine.certificate_renewed', id)).length).toBe(1)
    await program.stop()
    const next = await m.program({ identity: structuredClone(program.identity) })
    await until(() => next.identity.before === null, 3_000, 'the program forgets the old one')
    await next.stop()
    const late = await m.program({ identity: old, start: false })
    late.line.start()
    await until(() => late.refusals.includes('certificate_ended'), 5_000, 'the refusal of the old one')
  })

  test('a certificate that ended says that a new key is needed', async () => {
    const program = await m.program({ name: 'slept' })
    await program.stop()
    await m.later(31)
    const late = await m.program({ identity: program.identity, start: false })
    late.line.start()
    await until(() => late.refusals.includes('certificate_ended'), 5_000, 'the refusal')
  })

  test('a wrong clock and a full disk are said, and unsaid when they are right again', async () => {
    let disk = 41
    const program = await m.program({ name: 'clock', clockMs: 5 * 60_000, report: () => ({ load: { processors: 1, memory: 1, disk, diskFreeGiB: 3 } }) })
    const id = program.identity.machineId
    await until(async () => (await m.shown(id)).notice?.kind === 'clock', 3_000, 'the notice of the clock')
    const places = async () => (await call(m.ctx.members.A.admin, 'GET', `/api/v1/orgs/${A()}/workspace-places`)).body.items
    expect((await places()).length).toBe(2)
    await program.stop()
    const right = await m.program({ identity: program.identity, report: () => ({ load: { processors: 1, memory: 1, disk, diskFreeGiB: 3 } }) })
    await until(async () => (await m.shown(id)).notice === null, 3_000, 'no notice')
    disk = 97
    await until(async () => (await m.shown(id)).notice?.kind === 'full', 3_000, 'the notice of the disk')
    disk = 60
    await until(async () => (await m.shown(id)).notice === null, 3_000, 'no notice any more')
    await right.stop()
  })

  test('an older program than the platform wants stays connected, is told so and gets no new workspace; a newer one is sent away', async () => {
    const wants = PROTOCOLS as { min: number }
    const before = wants.min
    const program = await m.program({ name: 'older' })
    const id = program.identity.machineId
    expect([program.welcomes[0]!.outdated, (await m.shown(id)).state]).toEqual([false, 'works'])
    wants.min = SELF.protocol + 1
    try {
      // as it is when the platform is new and its program is not: it connects, so that it can take the new version
      await program.stop()
      const again = await m.program({ identity: program.identity })
      expect(again.welcomes[0]!.outdated).toBe(true)
      expect((await m.shown(id)).state).toBe('outdated')
      const places = await call(m.ctx.members.A.editor, 'GET', `/api/v1/orgs/${A()}/workspace-places`)
      expect(places.body.items).toContainEqual({ kind: 'own_machines', problem: 'outdated', isUsual: false, cards: [] })
      wants.min = before
      expect((await m.shown(id)).state).toBe('works')
      await again.stop()
    } finally {
      wants.min = before
    }
    const newer = await m.program({ name: 'newer', self: { protocol: MACHINE_PROTOCOL + 1 }, start: false })
    newer.line.start()
    await until(() => newer.refusals.includes('too_new'), 5_000, 'the refusal')
    await newer.stop()
  })
})

describe('what is no program', () => {
  const socket = () => {
    const ws = new WebSocket(`${m.network.url.replace('http', 'ws')}${LINE_PATH}`)
    const said: string[] = []
    let code = 0
    ws.addEventListener('message', (event) => void said.push(String(event.data)))
    ws.addEventListener('close', (event) => void (code = event.code))
    return { ws, said, closed: () => until(() => code, 5_000, 'the end of the connection') }
  }
  const here = (program: TestProgram, over: Record<string, unknown> = {}, sign: { platform?: string; nonce?: string; key?: string } = {}) => (nonce: string) => {
    const said = { t: 'here', certificate: program.identity.certificate.id, run: crypto.randomUUID(), now: m.w.clock.now, self: SELF as MachineSelf, ...over }
    const text = signedText({ platform: sign.platform ?? m.network.url, nonce: sign.nonce ?? nonce, certificate: said.certificate, run: said.run, now: said.now })
    return JSON.stringify({ signature: signedWith(sign.key ?? program.identity.certificate.privateKey, text), ...said })
  }

  test('is refused, whatever it says', async () => {
    const program = await m.program({ name: 'strangers', start: false })
    const other = await m.program({ name: 'strangers-too', start: false })
    const answers: Array<[string, unknown]> = []
    for (const [what, say] of [
      ['silence', null],
      ['no JSON', () => 'hello'],
      ['bytes', () => new Uint8Array([1, 2, 3])],
      ['another shape', () => JSON.stringify({ t: 'here' })],
      ['no such certificate', here(program, { certificate: Bun.randomUUIDv7() })],
      ['the key of another machine', here(program, {}, { key: other.identity.certificate.privateKey })],
      ['a signature for another word', here(program, {}, { nonce: 'x'.repeat(32) })],
      ['a signature for another platform', here(program, {}, { platform: 'https://elsewhere.test' })],
      ['a signature of nothing', here(program, { signature: 'A'.repeat(86) })],
    ] as Array<[string, ((nonce: string) => string | Uint8Array) | null]>) {
      const s = socket()
      await until(() => s.said.length > 0, 3_000, 'hello')
      if (say) s.ws.send(say(JSON.parse(s.said[0]!).nonce) as never)
      await s.closed()
      answers.push([what, JSON.parse(s.said[1] ?? '{}').code])
    }
    expect(answers).toEqual([
      ['silence', 'malformed'],
      ['no JSON', 'malformed'],
      ['bytes', 'malformed'],
      ['another shape', 'malformed'],
      ['no such certificate', 'certificate_unknown'],
      ['the key of another machine', 'signature_invalid'],
      ['a signature for another word', 'signature_invalid'],
      ['a signature for another platform', 'signature_invalid'],
      ['a signature of nothing', 'signature_invalid'],
    ])
    // in the audit log once an hour, not once for every try
    expect((await rows('machine.refused', program.identity.machineId)).map((r) => r.details.reason)).toEqual(['signature_invalid'])
    // one answer cannot be said again on another connection
    const good = here(program)
    const one = socket()
    await until(() => one.said.length > 0, 3_000, 'hello')
    const text = good(JSON.parse(one.said[0]!).nonce)
    one.ws.send(text)
    await until(() => one.said.length > 1, 3_000, 'welcome')
    expect(JSON.parse(one.said[1]!).t).toBe('welcome')
    const two = socket()
    await until(() => two.said.length > 0, 3_000, 'hello')
    two.ws.send(text)
    await two.closed()
    expect(JSON.parse(two.said[1]!).code).toBe('signature_invalid')
    one.ws.close()
  })

  test('a program of somebody\'s own, with a machine\'s key, that sends more than it may is cut off', async () => {
    const program = await m.program({ name: 'own-way', start: false })
    const one = socket()
    await until(() => one.said.length > 0, 3_000, 'hello')
    one.ws.send(here(program)(JSON.parse(one.said[0]!).nonce))
    await until(() => one.said.length > 1, 3_000, 'welcome')
    const frame = (kind: number, rest: Uint8Array) => {
      const out = new Uint8Array(5 + rest.byteLength)
      out.set([kind, 0, 0, 0, 2])
      out.set(rest, 5)
      one.ws.send(out)
    }
    const text = (said: unknown) => new TextEncoder().encode(JSON.stringify(said))
    // while the platform writes the first report down, nobody reads what comes behind it
    frame(FRAME.open, text({ k: 'report' }))
    frame(FRAME.data, new Uint8Array([3, ...text({ now: m.w.clock.now, self: SELF, ...REPORT })]))
    for (let i = 0; i <= WINDOW_BYTES / PART_BYTES; i++) frame(FRAME.data, new Uint8Array(1 + PART_BYTES).fill(2, 0, 1))
    expect(await one.closed()).toBe(CLOSED.protocol)
    // the real one comes back as before
    program.line.start()
    await until(() => program.line.isConnected, 5_000, 'the connection')
  })

  test('reports that come all at once count once, and a certificate comes when it is due and no more than twenty times a day', async () => {
    const program = await m.program({ name: 'eager', timing: { reportMs: 60_000 } })
    const id = program.identity.machineId
    await until(async () => (await m.shown(id)).state === 'works', 5_000, 'the first report')
    await Bun.sleep(100)
    const ends = (header: { k: 'report' } | { k: 'renew' }, body: unknown) =>
      new Promise<string>((resolve) => {
        const stream = program.line.begin(header)!
        stream.handle({ onMessage: () => resolve('an answer'), onClose: (code) => resolve(String(code)) })
        stream.send(JSON.stringify(body))
      })
    const report = { now: m.w.clock.now, self: SELF, ...REPORT }
    const answers = await Promise.all(Array.from({ length: 5 }, () => ends({ k: 'report' }, report)))
    expect(answers).toEqual(['an answer', ...Array(4).fill(String(CLOSED.refused))])

    const renew = () => ends({ k: 'renew' }, { publicKey: publicKeyFor(newKey().privateKey) })
    expect(await renew()).toBe(String(CLOSED.failed))
    await m.w.t.admin`update own_machine_certificates set expires_at = ${new Date(m.w.clock.now + 86_400_000)} where machine_id = ${id}`
    const due = await m.program({ identity: structuredClone(program.identity), start: false })
    await program.stop()
    due.line.start()
    await until(() => due.line.isConnected && due.identity.certificate.id !== program.identity.certificate.id, 5_000, 'its own renewal')
    const more: string[] = []
    for (let i = 0; i < 22; i++) {
      const stream = due.line.begin({ k: 'renew' })!
      more.push(await new Promise<string>((resolve) => {
        stream.handle({ onMessage: () => resolve('an answer'), onClose: (code) => resolve(String(code)) })
        stream.send(JSON.stringify({ publicKey: publicKeyFor(newKey().privateKey) }))
      }))
    }
    // with the one from pairing and the one that it asked for itself
    expect([more.filter((one) => one === 'an answer').length, more.at(-1)]).toEqual([18, String(CLOSED.failed)])
  })

  test('a request that is no WebSocket gets an answer that says so', async () => {
    const res = await fetch(`${m.network.url}${LINE_PATH}`)
    expect([res.status, ((await res.json()) as { error: { code: string } }).error.code]).toEqual([426, 'bad_request'])
  })

  test('streams that the platform does not know are closed, and the connection stays', async () => {
    const program = await m.program({ name: 'odd' })
    const closes: number[] = []
    for (const header of [{ k: 'call' }, { k: 'ws', ref: 'x', headers: {} }, { k: 'sudo' }, { k: 'http', workspace: Bun.randomUUIDv7(), method: 'GET', path: 'no-slash', headers: {} }]) {
      program.line.begin(header as never)!.handle({ onClose: (code) => void closes.push(code) })
    }
    await until(() => closes.length === 4, 3_000, 'four ends')
    expect(closes).toEqual([4404, 4404, 4404, 4404])
    expect(program.line.isConnected).toBe(true)
  })
})

describe('requests of a runner through the connection', () => {
  const ask = async (program: TestProgram, method: string, path: string, headers: Record<string, string> = {}, body?: string) => {
    const stream = program.line.begin({ k: 'http', workspace: Bun.randomUUIDv7(), method: method as 'GET', path, headers })!
    let head: { status: number; headers: Record<string, string> } | null = null
    const parts: Uint8Array[] = []
    return new Promise<{ status: number; headers: Record<string, string>; text: string }>((resolve, reject) => {
      stream.handle({
        onMessage(message) {
          if (typeof message === 'string') head = JSON.parse(message)
          else parts.push(message)
        },
        onEnd: () => resolve({ ...head!, text: Buffer.concat(parts).toString() }),
        onClose: (code, reason) => (head ? resolve({ ...head, text: Buffer.concat(parts).toString() }) : reject(new Error(`${code} ${reason}`))),
      })
      if (body !== undefined) stream.send(Buffer.from(body))
      stream.end()
    })
  }

  test('reach the routes for runners, with the checks of these, and no others', async () => {
    const program = await m.program({ name: 'inward' })
    const jwks = await ask(program, 'GET', '/internal/v1/jwks.json')
    expect([jwks.status, Array.isArray(JSON.parse(jwks.text).keys)]).toEqual([200, true])
    const none = await ask(program, 'POST', '/internal/v1/runner/heartbeat', { 'content-type': 'application/json' }, '{}')
    expect(none.status).toBe(401)
    const wrong = await ask(program, 'POST', '/internal/v1/runner/heartbeat', { 'content-type': 'application/json', authorization: `Bearer nrs_${'A'.repeat(43)}` }, '{}')
    expect(wrong.status).toBe(401)
    for (const path of ['/internal/v1/health', '/internal/v1/metrics', '/metrics', '/readyz', '/internal/v1/own-machines/peer', '/api/v1/orgs', '/api/v1/me', '/api/v1/machines/release', '/internal/v1/runner/../metrics', '/internal/v1/runner/%2e%2e/metrics', '//evil.test/internal/v1/runner/x']) {
      expect([path, (await ask(program, 'GET', path)).status]).toEqual([path, 404])
    }
    expect(machineOfRequest(new Request('http://x.test/'))).toBeNull()

    // each address of this service that a runner is told: the application answers, in its own words, and not the door
    const { config } = first.app
    const provider = first.machines.runners.providerFor({ orgId: A(), machineId: program.identity.machineId })
    for (const url of [`${importsBaseUrl(config)}/x.git/info/refs`, `${personPushBase(config)}/x.git/info/refs`, `${relayedServerUrl(config, 'x')}/x.git/info/refs`, config.specsAgent.mcpUrl]) {
      const seen = provider.reachableFromRunner(url)
      expect(seen.slice(0, MACHINE_PLATFORM_URL.length)).toBe(MACHINE_PLATFORM_URL)
      const answer = await ask(program, 'GET', seen.slice(MACHINE_PLATFORM_URL.length))
      expect([url, answer.text]).not.toEqual([url, 'Not found.'])
    }
  })
})

describe('two copies of platform-api', () => {
  test('a machine is reached through the copy that holds its connection, whichever is asked, and moves when that one stops', async () => {
    const second = await m.copy()
    const program = await m.program({ name: 'copies', onCall: (c) => (c.do === 'listResources' ? [A()] : null) })
    const id = program.identity.machineId
    const [row] = (await m.w.t.admin`select line_address from own_machines where id = ${id}`) as Array<{ line_address: string }>
    expect(row!.line_address).toBe(peerAddress({ ...first.app.config, ownMachines: { dir: null, peerUrl: null } }, first.servers.internal!.port!))
    for (const copy of [first, second]) expect(await copy.machines.hub.call(A(), id, { do: 'listResources' })).toEqual([A()])
    expect(second.machines.hub.lines).toEqual([])
    // never for another organisation, whichever copy it asks
    for (const copy of [first, second]) await expect(copy.machines.hub.call(B(), id, { do: 'listResources' })).rejects.toThrow(MachineAwayError)

    // a copy of the program that knocks at the other copy of the platform is found out there, too
    m.network.targets = [second.servers.public.port!]
    const clone = await m.program({ identity: structuredClone(program.identity), start: false })
    clone.line.start()
    await until(() => clone.refusals.length > 0, 5_000, 'the refusal')
    expect(clone.refusals[0]).toBe('another_copy')
    await clone.stop()

    // the first one stops: the program goes to the other one, and is never away
    first.machines.drain()
    await until(() => second.machines.hub.heldLine(id), 5_000, 'the machine is at the other copy')
    expect(program.line.isConnected).toBe(true)
    for (const copy of [first, second]) await until(() => copy.machines.hub.call(A(), id, { do: 'listResources' }).then(() => true, () => false), 5_000, 'it is reached there')
    m.network.targets = [first.servers.public.port!]
    second.stop()
    await until(() => first.machines.hub.heldLine(id), 10_000, 'the machine is back at the first one')
  })

  test('nobody gets in between the copies without the word of the platform', async () => {
    const url = `http://127.0.0.1:${first.servers.internal!.port}/internal/v1/own-machines/peer`
    for (const authorization of [undefined, 'Bearer x', `Bearer ${await m.w.deps.keys.signWithPlatformKey({ iss: m.network.url, aud: 'somebody else', iat: Math.floor(m.w.clock.now / 1000), exp: Math.floor(m.w.clock.now / 1000) + 60 }, { typ: 'nexgile-own-machines-peer+jwt', maxLifetimeSeconds: 60 })}`]) {
      expect((await fetch(url, { headers: { upgrade: 'websocket', connection: 'Upgrade', ...(authorization ? { authorization } : {}) } })).status).toBe(401)
    }
  })
})

test('the release that this installation serves: whole, or without what is there already, and nothing else of its folder', async () => {
  const dir = mkdtempSync('/tmp/nxm-served-')
  try {
    const name = 'nexgile-machine-linux-x64'
    writeFileSync(join(dir, name), '0123456789')
    writeFileSync(join(dir, 'other.txt'), 'not for anybody')
    const text = JSON.stringify({ version: '1.0.0', protocol: 1, publishedAt: new Date().toISOString(), files: { [name]: { bytes: 10, sha256: 'a'.repeat(64) } }, images: { x64: null, arm64: null } } satisfies Release)
    const { privateKey } = generateKeyPairSync('ed25519')
    const copy = await m.copy({ config: { ownMachines: { dir, peerUrl: null } } })
    const get = (path: string) => copy.app.call(null, 'GET', path)
    // half of a release is none
    writeFileSync(join(dir, 'release.json'), text)
    expect((await get('/api/v1/machines/release')).status).toBe(404)
    m.w.clock.now += 61_000
    writeFileSync(join(dir, 'release.json.sig'), signRelease(text, privateKey.export({ format: 'pem', type: 'pkcs8' }).toString()))
    // several at the same moment, while it is being read: each gets the new one
    const both = await Promise.all([1, 2, 3].map(() => get('/api/v1/machines/release')))
    expect(both.map((r) => [r.status, r.body.release])).toEqual(both.map(() => [200, text]))
    const whole = await fetch(`http://127.0.0.1:${copy.servers.public.port}/api/v1/machines/programs/${name}`)
    expect([whole.status, await whole.text(), whole.headers.get('content-type'), whole.headers.get('content-disposition')]).toEqual([200, '0123456789', 'application/octet-stream', `attachment; filename="${name}"`])
    expect((await get(`/api/v1/machines/programs/${name}?from=7`)).text).toBe('789')
    // one command for every processor: with the word that the machine has for its own
    expect((await get('/api/v1/machines/programs/nexgile-machine-linux-x86_64')).text).toBe('0123456789')
    for (const [path, status] of [[`${name}?from=10`, 404], [`${name}?from=-1`, 400], [`${name}?from=1.5`, 400], ['other.txt', 400], ['release.json', 400], ['nexgile-machine-linux-arm64', 404], ['..%2f..%2fetc%2fpasswd', 400]] as const) expect([path, (await get(`/api/v1/machines/programs/${path}`)).status]).toEqual([path, status])
    // a file that is not what the release says is not served
    writeFileSync(join(dir, name), '01234')
    expect((await get(`/api/v1/machines/programs/${name}`)).status).toBe(404)
    copy.stop()
  } finally {
    rmSync(dir, { recursive: true })
  }
})

test('a person who leaves the organisation is not trusted with its machines any more', async () => {
  const program = await m.program({ name: 'people', start: false })
  const path = `/api/v1/orgs/${A()}/machines/${program.identity.machineId}`
  const { admin, editor, viewer } = m.ctx.members.A
  const stranger = m.ctx.members.B.editor
  expect((await call(admin, 'PUT', `${path}/people/${stranger.userId}`)).status).toBe(404)
  for (const who of [editor, editor, viewer]) expect((await call(admin, 'PUT', `${path}/people/${who.userId}`)).status).toBe(204)
  expect((await m.details(program.identity.machineId)).people.map((p) => p.userId).sort()).toEqual([editor.userId, viewer.userId].sort())
  expect((await rows('machine.person_added', program.identity.machineId)).length).toBe(2)
  expect((await call(admin, 'DELETE', `${path}/people/${viewer.userId}`)).status).toBe(204)
  expect((await call(admin, 'DELETE', `${path}/people/${viewer.userId}`)).status).toBe(404)
})

void FAST
