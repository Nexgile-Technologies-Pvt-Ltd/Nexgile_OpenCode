/** MCH-12 (#2337): what relays offer, for whom an administrator opens it, and what a workspace's runner hears of it. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { NETWORK_LIMITS, type RelaySystem } from '@nexgile/platform-client'
import { callWith, mintToken } from '../../../../test/helpers/api-tokens.ts'
import { Authority } from '../../../../../relay/src/systems/authority.ts'
import { markFromMachine } from '../../../modules/own-machines/origin.ts'
import { watchRelays } from '../../jobs.ts'
import { addUse } from '../store.ts'
import { A, app, B, call, clearSystems, closeSystemsWorld, DATABASE, first, flip, FLAG, list, log, machineOfThread, offering, ok, open, openSystemsWorld, P, PACKAGES, paired, ruleSet, SETS, tell, w, workspace, workspaceWith } from './systems-world.ts'

beforeAll(() => openSystemsWorld('systems'))
afterAll(closeSystemsWorld)
beforeEach(clearSystems)

const shown = async (name: string) => (await list('?limit=100')).items.find((s: { name: string }) => s.name === name)
const audits = () => w.t.admin<{ action: string; actor_id: string; target_id: string; details: any }[]>`select action, actor_id, target_id, details from audit_events where org_id = ${A} and action like 'network.%' order by id`
const runner = (session: string, method: string, route: string, body?: object) =>
  app.request(`/internal/v1/runner/${route}`, { listener: 'internal', method, headers: { authorization: `Bearer ${session}`, 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) })
const systemsOf = async (session: string) => (await runner(session, 'GET', 'systems')).json() as Promise<any>
const BEAT = { state: 'ready', busy: false, busyReasons: [], idleSince: null, activeClients: 0, busySessions: 0, lastActivityAt: null, uptimeSeconds: 5, nextWakeAt: null, watchedPullRequests: [], githubTriggers: [], diskFull: false, credentialKeyId: null, version: '1.0.0' }
const beat = async (session: string) => ok({ ...(await runner(session, 'POST', 'heartbeat', BEAT).then(async (r) => ({ status: r.status, text: '', body: await r.json() }))) }) as { systemsVersion?: string }

describe('what a relay offers', () => {
  test('is closed for all until somebody opens it, and the page says which relay offers it', async () => {
    const { id } = await offering(PACKAGES, DATABASE)
    const page = await list()
    expect(page.total).toBe(2)
    expect(page.relays).toEqual([{ id, name: expect.any(String), state: 'connected', lastSeenAt: expect.any(String), systems: 2 }])
    expect(page.items.map((s: any) => [s.name, s.kind, s.address, s.hosts, s.port, s.readsOnly, s.signsIn, s.problem, s.relayId])).toEqual([
      ['Package server', 'http', 'http://packages.acme.internal:8081', ['packages.acme.internal'], 8081, true, true, null, id],
      ['orders-db', 'tcp', 'db.acme.internal:5432', ['db.acme.internal', '10.1.2.3'], 5432, false, false, null, id],
    ])
    for (const s of page.items) expect(s.access).toEqual({ openFor: 'nobody', workspaces: [], repositories: [], ruleSets: [], changed: false, by: null, at: null })
    // a relay that has nothing but systems works
    expect((await call('GET', `/knowledge-connections/${id}`)).body.connection.state).toBe('ok')
  })

  test('another address, name or port closes it again; another title does not', async () => {
    const { relay } = await offering(PACKAGES)
    await open('Package server')
    await tell(relay, [{ ...PACKAGES, name: 'Packages <b>für alle</b> 🏭' }])
    expect((await shown('Packages <b>für alle</b> 🏭')).access).toMatchObject({ openFor: 'all', changed: false, by: { id: P.admin.userId } })
    for (const change of [{ address: 'http://other.acme.internal:8081' }, { hosts: ['other.acme.internal'] }, { port: 9000 }, { kind: 'tcp' }] as Partial<RelaySystem>[]) {
      await tell(relay, [PACKAGES])
      await open('Package server')
      expect((await shown('Package server')).access.changed).toBe(false)
      await tell(relay, [{ ...PACKAGES, ...change }])
      expect((await shown('Package server')).access).toMatchObject({ openFor: 'all', changed: true })
    }
  })

  test('taken out of the file it is gone when nobody opened it, and closed when somebody did; the same one again is open again', async () => {
    const { relay } = await offering(PACKAGES, DATABASE)
    await open('Package server')
    await tell(relay, [])
    expect((await list()).items.map((s: any) => [s.name, s.problem])).toEqual([['Package server', 'gone']])
    const s = await shown('Package server')
    const refused = await call('PUT', `/network/systems/${s.id}/access`, { openFor: 'all', version: s.version })
    expect([refused.status, refused.body.error.details.reason]).toEqual([409, 'gone'])
    await tell(relay, [PACKAGES])
    expect(await shown('Package server')).toMatchObject({ problem: null, access: { openFor: 'all', changed: false } })
    expect((await shown('Package server')).version).toBeGreaterThan(s.version)
    // and it can be closed while it is gone
    await tell(relay, [])
    const gone = await shown('Package server')
    ok(await call('PUT', `/network/systems/${gone.id}/access`, { openFor: 'nobody', version: gone.version }))
  })

  test('the same list again changes nothing', async () => {
    const { relay } = await offering(PACKAGES)
    const before = await shown('Package server')
    await Promise.all([tell(relay, [PACKAGES]), tell(relay, [PACKAGES])])
    expect(await shown('Package server')).toEqual(before)
  })

  test('two that are called alike: the first one counts', async () => {
    await offering(PACKAGES, { ...DATABASE, ref: 'packages' })
    expect((await list()).items.map((s: any) => s.name)).toEqual(['Package server'])
  })

  test('is not taken unsigned, from another relay, with the switch off, or of another shape', async () => {
    const { relay } = await offering(PACKAGES)
    const other = await paired()
    expect((await tell(relay, [], {}, { key: other.relay.keys.privateKey })).status).toBe(401)
    expect((await tell(relay, [], {}, { digest: 'a'.repeat(64) })).status).toBe(401)
    for (const wrong of [{ port: 0 }, { hosts: [] }, { hosts: ['Upper.acme.internal'] }, { kind: 'ftp' }, { password: 'x' }, { address: '' }]) {
      const sent = await tell(relay, [{ ...PACKAGES, ...(wrong as object) }])
      expect([sent.status, sent.body.error.code]).toEqual([400, 'validation_failed'])
    }
    const empty = await relay.send('PUT', '/api/v1/relay/systems', '')
    expect(empty.status).toBe(400)
    await flip(FLAG, false)
    const off = await tell(relay, [])
    expect([off.status, off.body.error.code]).toEqual([403, 'feature_disabled'])
    await flip(FLAG, true)
    expect((await list()).total).toBe(1)
  })

  test('a certificate is taken only when it is good for the names of these systems and no other', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'systems-authority-'))
    try {
      const mine = Authority.in(join(folder, 'a'), PACKAGES.hosts).certificate
      const wide = Authority.in(join(folder, 'b'), [...PACKAGES.hosts, 'github.com']).certificate
      const { relay } = await offering()
      const secured: RelaySystem = { ...PACKAGES, kind: 'https', address: 'https://packages.acme.internal:8081' }
      const refused = await tell(relay, [secured], { authority: wide })
      expect([refused.status, refused.body.error.details[0].reason]).toEqual([400, 'other_names'])
      expect((await tell(relay, [secured], { authority: 'no certificate' })).status).toBe(400)
      expect((await tell(relay, [secured], { authority: mine })).status).toBe(200)
      const { session } = await workspace()
      expect((await systemsOf(session)).authorities).toEqual([])
      await open('Package server')
      expect((await systemsOf(session)).authorities).toEqual([mine])
    } finally {
      rmSync(folder, { recursive: true, force: true })
    }
  })
})

describe('an administrator', () => {
  test('opens a system for workspaces and repositories, and closes it; each change is in the audit log', async () => {
    await offering(PACKAGES)
    const { id, repositoryIds } = await workspace(2)
    const opened = await open('Package server', { openFor: 'some', workspaceIds: [id], repositoryIds: [repositoryIds[0]] })
    expect(opened.access).toMatchObject({ openFor: 'some', workspaces: [{ id }], repositories: [{ id: repositoryIds[0] }], by: { id: P.admin.userId } })
    await open('Package server', { openFor: 'some', repositoryIds: [repositoryIds[1]] })
    await open('Package server', { openFor: 'nobody' })
    const rows = (await audits()).slice(-3)
    expect(rows.map((r) => [r.actor_id, r.target_id, r.details.open_for_was, r.details.open_for, r.details.host])).toEqual([
      [P.admin.userId, opened.id, 'nobody', 'some', 'packages.acme.internal'],
      [P.admin.userId, opened.id, 'some', 'some', 'packages.acme.internal'],
      [P.admin.userId, opened.id, 'some', 'nobody', 'packages.acme.internal'],
    ])
    expect([rows[0]!.details.added.sort(), rows[1]!.details.added, rows[1]!.details.removed.sort(), rows[2]!.details.removed]).toEqual([[id, repositoryIds[0]!].sort(), [repositoryIds[1]], [id, repositoryIds[0]!].sort(), [repositoryIds[1]]])
  })

  test('is an Owner or Admin: an editor and a viewer hear 403, another organisation 404, and nobody signed out anything', async () => {
    await offering(PACKAGES)
    const s = await shown('Package server')
    const calls = [
      ['GET', '/network/systems'],
      ['GET', `/network/systems/${s.id}/uses`],
      ['PUT', `/network/systems/${s.id}/access`, { openFor: 'all', version: s.version }],
    ] as const
    for (const [method, path, body] of calls) {
      expect((await call(method, path, body, P.editor)).status).toBe(403)
      expect((await call(method, path, body, P.viewer)).status).toBe(403)
      expect((await call(method, path, body, P.outsider)).status).toBe(404)
      expect((await call(method, path, body, null)).status).toBe(401)
    }
    // the outsider's own organisation knows nothing of it either
    expect((await call('GET', '/network/systems', undefined, P.outsider, B)).body.items ?? []).toEqual([])
    expect((await call('PUT', `/network/systems/${s.id}/access`, { openFor: 'all', version: s.version }, P.outsider, B)).status).toBeGreaterThanOrEqual(403)
    expect((await shown('Package server')).access.openFor).toBe('nobody')
    expect((await call('GET', '/network/systems', undefined, P.owner)).status).toBe(200)
  })

  test('who looked at something older is told, and two at once are one change', async () => {
    await offering(PACKAGES)
    const s = await shown('Package server')
    const answers = await Promise.all([1, 2, 3].map(() => call('PUT', `/network/systems/${s.id}/access`, { openFor: 'all', version: s.version })))
    expect(answers.map((a) => a.status).sort()).toEqual([200, 409, 409])
    const late = answers.find((a) => a.status === 409)!
    expect(late.body.error.details).toMatchObject({ reason: 'changed_meanwhile', system: { id: s.id, access: { openFor: 'all' }, version: s.version + 1 } })
  })

  test('a wrong body names the field', async () => {
    await offering(PACKAGES)
    const { id } = await workspace()
    const s = await shown('Package server')
    const put = (body: unknown) => call('PUT', `/network/systems/${s.id}/access`, body)
    for (const [body, path] of [
      [{ version: s.version }, 'openFor'],
      [{ openFor: 'all' }, 'version'],
      [{ openFor: 'everyone', version: s.version }, 'openFor'],
      [{ openFor: 'some', version: s.version }, 'workspaceIds'],
      [{ openFor: 'all', workspaceIds: [id], version: s.version }, 'openFor'],
      [{ openFor: 'some', workspaceIds: ['x'], version: s.version }, 'workspaceIds'],
      [{ openFor: 'some', workspaceIds: [crypto.randomUUID()], version: s.version }, 'workspaceIds'],
      [{ openFor: 'some', repositoryIds: [crypto.randomUUID()], version: s.version }, 'repositoryIds'],
      [{ openFor: 'some', ruleSetIds: [crypto.randomUUID()], version: s.version }, 'ruleSetIds'],
      [{ openFor: 'nobody', ruleSetIds: [crypto.randomUUID()], version: s.version }, 'openFor'],
      [{ openFor: 'some', workspaceIds: Array.from({ length: NETWORK_LIMITS.openings + 1 }, () => crypto.randomUUID()), version: s.version }, 'workspaceIds'],
    ] as const) {
      const sent = await put(body)
      expect([sent.status, sent.body.error.code]).toEqual([400, 'validation_failed'])
      expect(JSON.stringify(sent.body.error.details)).toContain(path)
    }
    expect((await put({ openFor: 'all', version: s.version, more: 1 })).status).toBe(400)
    expect((await call('PUT', `/network/systems/${crypto.randomUUID()}/access`, { openFor: 'all', version: 1 })).status).toBe(404)
    expect((await call('GET', `/network/systems/${crypto.randomUUID()}/uses`)).status).toBe(404)
    for (const cursor of ['x', Buffer.from('[1]').toString('base64url'), Buffer.from('[1,"a",2,"b"]').toString('base64url')]) expect((await call('GET', `/network/systems?cursor=${cursor}`)).status).toBe(400)
    expect((await call('GET', `/network/systems/${s.id}/uses?cursor=x`)).status).toBe(400)
  })

  test('with the switch off each route answers 403, and what was opened comes back with it', async () => {
    await offering(PACKAGES)
    await open('Package server')
    const { session } = await workspace()
    expect((await beat(session)).systemsVersion).toBeString()
    await flip(FLAG, false)
    expect((await call('GET', '/network/systems')).body.error.code).toBe('feature_disabled')
    expect((await runner(session, 'GET', 'systems')).status).toBe(404)
    expect((await beat(session)).systemsVersion).toBeUndefined()
    await flip(FLAG, true)
    expect((await systemsOf(session)).open).toHaveLength(1)
  })

  test('a thousand of them: page by page, each once, in the order of the file; and what is looked for is found', async () => {
    const many = Array.from({ length: 1000 }, (_, i): RelaySystem => ({ ...DATABASE, ref: `db-${i}`, name: i === 700 ? 'Größe 100 % <b>_x</b>' : `Database ${i}`, address: `db-${i}.acme.internal:5432`, hosts: [`db-${i}.acme.internal`] }))
    const { relay } = await offering(...many.slice(0, 1))
    const began = performance.now()
    expect((await tell(relay, many)).status).toBe(200)
    console.log(`[mch-12] a relay's list of 1000 systems stored in ${Math.round(performance.now() - began)} ms`)
    const seen: string[] = []
    for (let cursor = ''; ; ) {
      const page = await list(`?limit=100${cursor && `&cursor=${cursor}`}`)
      seen.push(...page.items.map((s: any) => s.hosts[0]))
      expect(page.total).toBe(1000)
      if (!page.nextCursor) break
      cursor = page.nextCursor
    }
    expect(seen).toEqual(many.map((s) => s.hosts[0]!))
    expect((await list(`?q=${encodeURIComponent('100 % <b>_')}`)).items.map((s: any) => s.name)).toEqual(['Größe 100 % <b>_x</b>'])
    expect((await list('?q=DB-42.')).total).toBe(1)
    expect((await list('?q=nothing-like-this'))).toMatchObject({ total: 0, items: [], nextCursor: null })
  })
})

describe('a set of rules', () => {
  const names = async (session: string) => (await systemsOf(session)).open.map((s: any) => s.hosts[0])

  test('opens a system for the workspaces that have it, themselves or through a repository that they work in; taken away, it is closed there', async () => {
    await offering(PACKAGES, DATABASE)
    const [one, two, third] = [await workspace(), await workspace(2), await workspace()]
    const thread = await machineOfThread(one.id)
    const set = await ruleSet('Payments', { kind: 'workspace', id: one.id })
    const opened = await open('Package server', { openFor: 'some', ruleSetIds: [set.id] })
    expect(opened.access).toMatchObject({ openFor: 'some', workspaces: [], repositories: [], ruleSets: [{ id: set.id, name: 'Payments' }] })
    expect((await audits()).at(-1)!.details).toMatchObject({ open_for: 'some', added: [set.id], removed: [] })
    const open3 = () => Promise.all([one, two, third].map(({ session }) => names(session)))
    expect(await open3()).toEqual([['packages.acme.internal'], [], []])
    expect(await names(thread.session)).toEqual(['packages.acme.internal'])
    const before = (await beat(two.session)).systemsVersion
    await set.give({ kind: 'repository', id: two.repositoryIds[1]! })
    expect((await beat(two.session)).systemsVersion).not.toBe(before)
    expect(await open3()).toEqual([['packages.acme.internal'], ['packages.acme.internal'], []])
    // one to read in is not one that it works in
    await w.t.admin`update workspace_repositories set reading = true where workspace_id = ${two.id} and repository_id = ${two.repositoryIds[1]!}`
    expect(await names(two.session)).toEqual([])
    await w.t.admin`update workspace_repositories set reading = false where workspace_id = ${two.id}`
    await set.takeAll()
    expect(await open3()).toEqual([[], [], []])
    expect((await shown('Package server')).access.ruleSets).toHaveLength(1)
  })

  test('that holds only for some of the work in a workspace opens nothing there', async () => {
    await offering(PACKAGES)
    const mine = await workspace()
    const group = crypto.randomUUID()
    await w.t.admin`insert into org_groups (org_id, id, name) values (${A}, ${group}, 'Payments people')`
    const set = await ruleSet('Of some', { kind: 'group', id: group }, { kind: 'door', id: 'address' })
    await open('Package server', { openFor: 'some', ruleSetIds: [set.id] })
    await w.t.admin`insert into org_rule_set_places (org_id, id, set_id, workspace_id, task) values (${A}, ${crypto.randomUUID()}, ${set.id}, ${mine.id}, ${crypto.randomUUID()})`
    expect(await names(mine.session)).toEqual([])
  })

  test('that is deleted takes its opening with it, and what was open for it alone is open for nobody', async () => {
    await offering(PACKAGES)
    const mine = await workspace()
    const set = await ruleSet('Short', { kind: 'workspace', id: mine.id })
    await open('Package server', { openFor: 'some', ruleSetIds: [set.id] })
    expect(await names(mine.session)).toHaveLength(1)
    await set.remove()
    expect(await names(mine.session)).toEqual([])
    expect((await shown('Package server')).access).toMatchObject({ openFor: 'some', workspaces: [], repositories: [], ruleSets: [] })
    // a new one of that name is another one
    await ruleSet('Short', { kind: 'workspace', id: mine.id })
    expect(await names(mine.session)).toEqual([])
  })

  test('of another organisation is not known here', async () => {
    await offering(PACKAGES)
    const s = await shown('Package server')
    const theirs = ok(await call('POST', '/rule-sets', { name: 'Theirs', rules: { mergeWhenReady: false } }, P.outsider, B), 201) as { id: string }
    const sent = await call('PUT', `/network/systems/${s.id}/access`, { openFor: 'some', ruleSetIds: [theirs.id], version: s.version })
    expect([sent.status, sent.body.error.details]).toEqual([400, [expect.objectContaining({ path: 'ruleSetIds', reason: 'unknown' })]])
    expect((await shown('Package server')).access.openFor).toBe('nobody')
  })

  test('for which a system is open is given to a repository or workspace only by somebody who may open systems', async () => {
    await offering(PACKAGES)
    const [mine, other] = [await workspace(), await workspace()]
    const set = await ruleSet('Payments')
    const [rules, both] = [await mintToken(w, A, P.admin, ['rules:write']), await mintToken(w, A, P.admin, ['rules:write', 'settings_rules:write'])]
    const give = (token: typeof rules, kind: string, id: string) => callWith(app, token, 'POST', `/api/v1/orgs/${A}/rule-sets/${set.id}/places`, { to: [{ kind, id }] })
    expect((await give(rules, 'workspace', other.id)).status).toBe(200)
    await open('Package server', { openFor: 'some', ruleSetIds: [set.id] })
    for (const [kind, id] of [['workspace', mine.id], ['repository', mine.repositoryIds[0]!]] as const) {
      const refused = await give(rules, kind, id)
      expect([refused.status, refused.body.error.code, refused.body.error.details]).toEqual([403, 'forbidden', { reason: 'right_missing', rights: ['organisation.change'] }])
    }
    expect(await names(mine.session)).toEqual([])
    // a door opens nothing, so the right to manage rules is enough
    expect((await give(rules, 'door', 'address')).status).toBe(200)
    expect((await give(both, 'workspace', mine.id)).status).toBe(200)
    expect(await names(mine.session)).toHaveLength(1)
  })

  test('opens nothing while sets of rules are turned off, and the page names none; whoever saves the system then closes it for the set', async () => {
    await offering(PACKAGES)
    const [mine, other] = [await workspace(), await workspace()]
    const set = await ruleSet('Payments', { kind: 'workspace', id: mine.id })
    await open('Package server', { openFor: 'some', workspaceIds: [other.id], ruleSetIds: [set.id] })
    expect(await names(mine.session)).toHaveLength(1)
    await flip(SETS, false)
    expect([await names(mine.session), await names(other.session)]).toEqual([[], ['packages.acme.internal']])
    const s = await shown('Package server')
    expect(s.access).toMatchObject({ workspaces: [{ id: other.id }], ruleSets: [] })
    const refused = await call('PUT', `/network/systems/${s.id}/access`, { openFor: 'some', ruleSetIds: [set.id], version: s.version })
    expect([refused.status, refused.body.error.details.flag]).toEqual([403, SETS])
    await flip(SETS, true)
    expect(await names(mine.session)).toHaveLength(1)
    await flip(SETS, false)
    await open('Package server', { openFor: 'some', workspaceIds: [other.id] })
    await flip(SETS, true)
    expect([await names(mine.session), (await shown('Package server')).access.ruleSets]).toEqual([[], []])
  })
})

describe("a workspace's runner", () => {
  test('hears what is open for it, what is not, and who can open it', async () => {
    await offering(PACKAGES, DATABASE)
    const mine = await workspace(2)
    const other = await workspace()
    expect(await systemsOf(mine.session)).toMatchObject({ open: [], closed: [{ hosts: ['packages.acme.internal'], port: 8081, kind: 'http' }, { hosts: ['db.acme.internal', '10.1.2.3'], port: 5432, kind: 'tcp' }], authorities: [] })
    expect((await systemsOf(mine.session)).openers).toHaveLength(2)
    await open('Package server', { openFor: 'some', repositoryIds: [mine.repositoryIds[1]] })
    await open('orders-db', { openFor: 'some', workspaceIds: [other.id] })
    const names = async (session: string) => (await systemsOf(session)).open.map((s: any) => s.hosts[0])
    expect([await names(mine.session), await names(other.session)]).toEqual([['packages.acme.internal'], ['db.acme.internal']])
    // another connection lists the same repository: a workspace that has it from there is meant too, and one of another repository is not
    const [twin, installation] = [crypto.randomUUID(), crypto.randomUUID()]
    await w.t.admin`insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection) values (${installation}, ${A}, 'gitlab', '710001', 'plant', 'Organization', 'all')`
    await w.t.admin`insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, clone_url, html_url, private, synced_at)
      select ${twin}, org_id, ${installation}, 'gitlab', '810001', full_name, default_branch, clone_url, html_url, private, now() from repositories where id = ${mine.repositoryIds[1]!}`
    expect([await names((await workspaceWith([twin])).session), await names((await workspace()).session)]).toEqual([['packages.acme.internal'], []])
    // the repository is only one to read in, or is not connected any more
    await w.t.admin`update workspace_repositories set reading = true where workspace_id = ${mine.id} and repository_id = ${mine.repositoryIds[1]!}`
    expect(await names(mine.session)).toEqual([])
    await w.t.admin`update workspace_repositories set reading = false where workspace_id = ${mine.id}`
    await w.t.admin`update repositories set removed_at = now() where id = ${mine.repositoryIds[1]!}`
    expect(await names(mine.session)).toEqual([])
  })

  test('hears on the machine of a thread what its workspace hears', async () => {
    const mine = await workspace()
    const machine = await machineOfThread(mine.id)
    await offering(PACKAGES, DATABASE)
    await open('Package server', { openFor: 'some', repositoryIds: [mine.repositoryIds[0]!] })
    const heard = await systemsOf(machine.session)
    expect(heard).toEqual(await systemsOf(mine.session))
    expect([heard.open.length, heard.closed.length]).toEqual([1, 1])
    expect((await beat(machine.session)).systemsVersion).toBe(heard.version)
  })

  test("hears of none on a machine of the customer, whose own administrator says what is reached there", async () => {
    const { id, session } = await workspace()
    await offering(PACKAGES)
    await open('Package server')
    expect((await beat(session)).systemsVersion).toBeString()
    const machine = crypto.randomUUID()
    await w.t.admin`insert into own_machines (id, org_id, name, system, version, paired_at) values (${machine}, ${A}, ${machine}, 'linux', '1.0.0', now())`
    await w.t.admin`update workspaces set own_machine_id = ${machine} where id = ${id}`
    const request = new Request('http://platform.machine.internal/internal/v1/runner/heartbeat', { method: 'POST', headers: { authorization: `Bearer ${session}`, 'content-type': 'application/json' }, body: JSON.stringify(BEAT) })
    markFromMachine(request, machine)
    const answer = await app.internalApp.app.fetch(request)
    expect([answer.status, ((await answer.json()) as { systemsVersion?: string }).systemsVersion]).toEqual([200, undefined])
  })

  test('hears of a change with its next heartbeat, and of none where nothing is offered', async () => {
    const { session } = await workspace()
    expect((await beat(session)).systemsVersion).toBeUndefined()
    const { relay } = await offering(PACKAGES)
    const closed = (await beat(session)).systemsVersion
    expect(closed).toBe((await systemsOf(session)).version)
    await open('Package server')
    const opened = (await beat(session)).systemsVersion
    expect(opened).not.toBe(closed)
    expect((await beat(session)).systemsVersion).toBe(opened)
    await tell(relay, [{ ...PACKAGES, name: 'Only the title' }])
    expect((await beat(session)).systemsVersion).toBe(opened)
    await tell(relay, [])
    expect((await beat(session)).systemsVersion).toBeUndefined()
  })

  test('never hears of a name that Nexgile or its model needs, whoever opened it', async () => {
    const own = new URL(app.deps.config.publicUrl).hostname
    await offering(...['api.anthropic.com', 'registry.npmjs.org', 'raw.githubusercontent.com', own].map((host, i): RelaySystem => ({ ...PACKAGES, ref: `taken-${i}`, name: host, address: `http://${host}:8081`, hosts: ['fine.acme.internal', host] })))
    const page = await list()
    expect(page.items.map((s: any) => s.problem)).toEqual(['name_taken', 'name_taken', 'name_taken', 'name_taken'])
    const refused = await call('PUT', `/network/systems/${page.items[0].id}/access`, { openFor: 'all', version: page.items[0].version })
    expect([refused.status, refused.body.error.details.reason]).toEqual([409, 'name_taken'])
    await w.t.admin`update relay_systems set open_for = 'all', opened_as = digest`
    expect(await systemsOf((await workspace()).session)).toMatchObject({ open: [], closed: [] })
  })

  test('has to sign in, and hears of its own organisation alone', async () => {
    await offering(PACKAGES)
    expect((await runner('nrs_wrong', 'GET', 'systems')).status).toBe(401)
    expect((await app.request('/internal/v1/runner/systems', { listener: 'internal' })).status).toBe(401)
    // the page and the runner's list are on different listeners
    expect((await app.request('/internal/v1/runner/systems')).status).toBe(404)
  })
})

describe('the record', () => {
  test('is told by the hour, the newest first, and goes after 90 days', async () => {
    await offering(PACKAGES)
    const s = await shown('Package server')
    const { id } = await workspace()
    const by = { systemId: s.id, systemName: 'Package server', relayName: 'Plant', program: { orgId: A, workspaceId: id, runnerInstanceId: id }, programName: 'Payments', person: P.editor.userId }
    const write = (hoursAgo: number, used: object, over: object = {}) => w.t.db.withOrg(A, (tx) => addUse(tx, { ...by, ...over }, used, new Date(w.clock.now - hoursAgo * 3_600_000)))
    await write(0, { connections: 1, bytesDown: 5_000_000_000 })
    await write(0, { connections: 2, requests: 7, bytesUp: 10 })
    await write(30, { refused: 1 }, { person: null })
    await write(24 * 8, { connections: 4, bytesDown: 1 })
    await write(24 * 91, { connections: 9 })
    expect((await shown('Package server')).used).toEqual({ connections: 3, requests: 7, bytes: 5_000_000_010 })
    const { items, nextCursor } = ok(await call('GET', `/network/systems/${s.id}/uses?limit=2`))
    expect(items).toMatchObject([
      { workspace: { id, name: 'Payments' }, person: { id: P.editor.userId }, connections: 3, requests: 7, refused: 0, bytesUp: 10, bytesDown: 5_000_000_000 },
      { person: null, connections: 0, refused: 1 },
    ])
    expect(ok(await call('GET', `/network/systems/${s.id}/uses?cursor=${nextCursor}`)).items.map((u: any) => u.connections)).toEqual([4, 9])
    await watchRelays({ notifier: { notify: async () => ({ created: 0 }) } as never, logger: log.logger, now: () => w.clock.now, enabled: () => true }, w.t.db)
    expect(ok(await call('GET', `/network/systems/${s.id}/uses`)).items).toHaveLength(3)
    // the relay goes, and with it its systems; who used what stays until its time is over
    await w.t.admin`delete from relays`
    expect((await w.t.admin`select 1 from relay_system_uses where org_id = ${A}`)).toHaveLength(3)
  })
  void first
})
