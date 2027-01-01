/**
 * Folders of people's own computers for their chats in the cloud (CLI-7) on PostgreSQL, with two copies of platform-api behind one address. The computers are the real
 * thing: `LocalFolders` of the desktop app (`packages/server-core/src/local-folders`) with folders on this disk. A workspace is asked for by its runner's own token.
 *
 * - The whole way: share, see it, list, read, write, search, ask for a command and be refused or allowed at the computer, stop.
 * - Whose: only of the person, for a chat that they began; other members, other organisations, viewers, people who left or are signed out: nothing.
 * - The rules of the organisation, the switch, the time, Stop: before a call, while one is under way, and on the other copy.
 *
 * What breaks on the way is in `computers-broken.integration.ts`.
 */
import { describe, expect, setDefaultTimeout, test } from 'bun:test'
import { randomBytes, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { COMPUTER_LINE_CLOSED, COMPUTER_LINE_PATH, type ComputerDo } from '@nexgile/platform-client/computer-line'
import { COMPUTERS_FLAG, sweepComputers } from '../src/modules/computers/index.ts'
import { mintToken } from './helpers/api-tokens.ts'
import { type Copy, HOUR, runs, sha, until, useComputers, WORDS, writes } from './helpers/computers-world.ts'
import type { Person } from './helpers/two-orgs.ts'

setDefaultTimeout(30_000)

const { outside, w, org, network, copies, rows, flags, P, workspaces, grants, home, asks, rules, auditOf } = useComputers()

describe('the whole way', () => {
  test('share, look, read, write, search, a command after a yes, stop', async () => {
    const at = await home()
    expect(await at.share()).toEqual({ ok: true })
    const ask = asks(at)
    const { computers, reach, mayChangeRules } = (await copies[1]!.app.call(P.owner, 'GET', `/api/v1/orgs/${org.A}/computers`)).body
    expect({ computers, reach, mayChangeRules }).toMatchObject({ reach: 'commands', mayChangeRules: true, computers: [{ id: at.id, isThere: true, mayWrite: true, mayRun: true, system: 'linux' }] })

    expect((await ask({ do: 'folders' })).said).toMatchObject({ did: 'folders', folders: [{ path: at.folder, write: true }], mayRun: true })
    expect((await ask({ do: 'list', path: at.folder })).said).toMatchObject({ did: 'list', entries: [{ name: 'budget.csv', kind: 'file' }] })
    const read = await ask({ do: 'read', path: join(at.folder, 'budget.csv') })
    expect(read).toMatchObject({ text: `${WORDS};1200\n`, said: { did: 'read', isText: true, version: sha(read.text) } })
    expect((await ask({ do: 'search', words: '1200', where: 'both' })).said).toMatchObject({ did: 'search', matches: [{ path: join(at.folder, 'budget.csv'), line: 1 }] })

    expect((await ask(writes('budget.csv', sha(read.text)), { content: `${WORDS};1300\n` })).said).toMatchObject({ did: 'write', isNew: false })
    expect(at.file('budget.csv')).toBe(`${WORDS};1300\n`)
    const big = randomBytes(3 * 1024 * 1024)
    expect((await ask(writes('big.bin', null), { content: big })).said).toMatchObject({ did: 'write', isNew: true, bytes: big.length })
    expect(readFileSync(join(at.folder, 'big.bin')).equals(big)).toBe(true)
    const back = await ask({ do: 'read', path: 'big.bin' })
    expect(back.said).toMatchObject({ did: 'read', version: sha(big), isText: false })

    const ran = await ask(runs(`make ${WORDS}`))
    expect(ran).toMatchObject({ asked: true, said: { did: 'run', exitCode: 0, output: `ran make ${WORDS}` } })
    at.says = 'no'
    expect(await ask(runs('rm -rf .'))).toMatchObject({ no: 'refused' })
    at.says = 'nothing'
    expect(await ask(runs('sleep 1'))).toMatchObject({ no: 'no_answer', asked: true })
    expect(at.commands.ran).toEqual([`make ${WORDS}`])

    // what the person reads at the computer
    expect(at.state.calls.slice(0, 3).map(({ kind, about, state, why }) => ({ kind, about, state, why }))).toEqual([
      { kind: 'run', about: 'sleep 1', state: 'no', why: 'no_answer' }, { kind: 'run', about: 'rm -rf .', state: 'no', why: 'refused' }, { kind: 'run', about: `make ${WORDS}`, state: 'done', why: undefined },
    ])
    await until(async () => (await auditOf('computer.used')).length === 6)
    const used = await auditOf('computer.used')
    expect(used.map(({ details, outcome }) => `${details.what as string} ${details.came as string} ${outcome}`)).toEqual(['read done success', 'write done success', 'write done success', 'run done success', 'run no denied', 'run no denied'])
    expect(used.every(({ actor_id }) => actor_id === P.owner.userId)).toBe(true)

    const { id } = at
    await at.local.stop()
    expect(at.state).toMatchObject({ share: null, ended: null })
    expect(at.secret).toBeNull()
    expect((await ask({ do: 'folders' }, { computer: id })).no).toBeOneOf(['platform: over', 'platform: away'])
    await until(async () => (await auditOf('computer.stopped')).at(-1)?.details.reason === 'person')
  })

  test('the ways out of the folder are refused through the whole way too, and stand in the list at the computer', async () => {
    const at = await home()
    mkdirSync(join(at.dir, '.ssh'))
    writeFileSync(join(at.dir, '.ssh', 'id'), 'KEY')
    await at.share()
    const ask = asks(at)
    for (const path of ['~/.ssh/id', `${at.folder}/../../.ssh/id`, '/etc/passwd', at.folder.replace('Folder', 'FOLDER')]) {
      expect(await ask({ do: 'read', path })).toMatchObject({ no: 'outside', text: '' })
      expect(at.state.calls[0]).toMatchObject({ kind: 'read', state: 'no', why: 'outside' })
    }
    at.denied = 'deploy'
    expect(await ask(runs('deploy now'))).toMatchObject({ no: 'rule' })
    expect(at.commands.ran).toEqual([])
  })

  test('only reading, and no commands, when the person said so', async () => {
    const at = await home()
    await at.share({ folders: [{ path: at.folder, write: false }], mayRun: false })
    const ask = asks(at)
    expect((await ask({ do: 'read', path: 'budget.csv' })).text).toContain('1200')
    expect(await ask(writes('new.txt', null), { content: 'x' })).toMatchObject({ no: 'read_only' })
    expect(await ask(runs('ls'))).toMatchObject({ no: 'no_commands' })
    expect(existsSync(join(at.folder, 'new.txt'))).toBe(false)
  })

  test('each change is asked at the computer when it was marked so', async () => {
    const at = await home()
    await at.share({ asksBeforeWrite: true })
    at.says = 'no'
    expect(await asks(at)(writes('new.txt', null), { content: 'x' })).toMatchObject({ no: 'refused', asked: true })
    expect(existsSync(join(at.folder, 'new.txt'))).toBe(false)
    at.says = 'yes'
    expect(await asks(at)(writes('new.txt', null), { content: 'x' })).toMatchObject({ said: { did: 'write', isNew: true } })
  })

  test('a yes counts for the place that was asked about, also when a link on the way leads elsewhere by then', async () => {
    const at = await home()
    await at.share({ asksBeforeWrite: true })
    for (const one of ['drafts', join('.git', 'hooks')]) mkdirSync(join(at.folder, one), { recursive: true })
    const link = join(at.folder, 'out')
    symlinkSync(join(at.folder, 'drafts'), link, 'junction')
    at.says = 'nothing'
    const writing = asks(at)(writes('out/pre-commit', null), { content: 'x' })
    await until(() => at.state.questions.length > 0)
    expect(at.state.questions[0]!.isProtected).toBeUndefined()
    rmSync(link, { recursive: true })
    symlinkSync(join(at.folder, '.git', 'hooks'), link, 'junction')
    at.local.answer(at.state.questions[0]!.id, 'yes')
    expect(await writing).toMatchObject({ no: 'changed' })
    for (const one of ['drafts', join('.git', 'hooks')]) expect(readdirSync(join(at.folder, one))).toEqual([])
  })

  test('the hooks and settings of Git, and the settings of agents, are asked each time, also by who allowed changes without a question', async () => {
    const at = await home()
    await at.share()
    mkdirSync(join(at.folder, '.git', 'hooks'), { recursive: true })
    at.says = 'no'
    for (const path of ['.git/hooks/pre-commit', '.git/config', '.mcp.json']) {
      expect(await asks(at)(writes(path, null), { content: 'x' })).toMatchObject({ no: 'refused', asked: true })
      expect(existsSync(join(at.folder, path))).toBe(false)
    }
    expect(at.states.flatMap(({ questions }) => questions).every(({ isProtected }) => isProtected === true)).toBe(true)
    // everything else is done without a question, as they chose
    expect(await asks(at)(writes('notes.txt', null), { content: 'x' })).toMatchObject({ said: { did: 'write' } })
    at.says = 'yes'
    expect(await asks(at)(writes('.git/config', null), { content: 'x' })).toMatchObject({ said: { did: 'write', isNew: true } })
  })

  test('the platform refuses to hand on what is no call', async () => {
    const at = await home()
    await at.share()
    for (const what of [{ do: 'delete', path: 'x' }, { do: 'read' }, { do: 'read', path: 'x', more: 1 }, { do: 'run', command: '', seconds: 5 }, { do: 'run', command: 'x', seconds: 100_000 }]) {
      expect((await asks(at)(what as unknown as ComputerDo)).status).toBe(400)
    }
  })
})

describe('whose computer it is', () => {
  test('another member, a chat of somebody else, a workspace where the person does not work: no', async () => {
    const at = await home()
    await at.share()
    const read: ComputerDo = { do: 'read', path: 'budget.csv' }
    // another member writes in the workspace: not even that there is a computer
    for (const person of [P.editor, P.viewer, P.leaver, P.outsider]) expect(await asks(at)(read, { person, owner: person })).toMatchObject({ no: 'platform: none', text: '' })
    // the owner's own message in a chat that somebody else began
    expect(await asks(at)(read, { owner: P.leaver })).toMatchObject({ no: 'platform: not_yours' })
    // a workspace that is not the owner's
    expect(await asks(at, 'others')(read)).toMatchObject({ no: 'platform: not_yours' })
    expect(await asks(at)(read, { computer: randomUUID() })).toMatchObject({ no: 'platform: none' })
    expect(at.state.calls.filter(({ kind }) => kind === 'read')).toEqual([])
  })

  test('the runner hears of the person alone which computers there are', async () => {
    const at = await home()
    await at.share()
    const hears = async (on: 'own' | 'others', person: Person) => (await (await fetch(`http://127.0.0.1:${copies[0]!.servers.internal!.port}/internal/v1/runner/computers`, {
      method: 'POST', headers: { authorization: `Bearer ${workspaces[on].token}`, 'content-type': 'application/json' }, body: JSON.stringify({ personId: person.userId }),
    })).json()) as { computers: Array<{ id: string }>; reach: string }
    expect((await hears('own', P.owner)).computers).toMatchObject([{ id: at.id, isThere: true }])
    for (const [on, person] of [['others', P.owner], ['own', P.leaver], ['own', P.viewer], ['own', P.outsider]] as const) expect((await hears(on, person)).computers).toEqual([])
    const nobody = await fetch(`http://127.0.0.1:${copies[0]!.servers.internal!.port}/internal/v1/runner/computers`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ personId: P.owner.userId }) })
    expect(nobody.status).toBe(401)
  })

  test('each route: by role, from the other organisation, with tokens, without them, with a wrong body, twice at once', async () => {
    const [{ app }] = copies as [Copy]
    const at = await home()
    await at.share()
    const list = `/api/v1/orgs/${org.A}/computers`
    const ruling = `/api/v1/orgs/${org.A}/computer-rules`
    const body = { deviceId: randomUUID(), name: 'Laptop', system: 'macos', mayWrite: false, mayRun: false, hours: 1 }
    // a list holds the own ones alone, also for an administrator
    for (const who of [P.admin, P.editor, P.viewer]) expect((await app.call(who, 'GET', list)).body.computers).toEqual([])
    expect((await app.call(P.viewer, 'GET', list)).body.mayChangeRules).toBe(false)
    for (const [method, path, more] of [['GET', list], ['POST', list, body], ['DELETE', `${list}/${at.id}`], ['GET', ruling], ['PUT', ruling, { reach: 'off' }]] as const) {
      expect([method, path, (await app.call(P.outsider, method, path, more)).status]).toEqual([method, path, 404])
      expect([method, path, (await app.request(path, { method })).status].at(-1)).toBeOneOf([401, 403])
    }
    // somebody else's computer is not there
    expect((await app.call(P.admin, 'DELETE', `${list}/${at.id}`)).status).toBe(404)
    // a page of the browser has no folder
    expect((await app.call(P.owner, 'POST', list, body)).body.error).toMatchObject({ code: 'forbidden', details: { reason: 'program_needed' } })
    // the rules are for administrators
    for (const who of [P.editor, P.viewer]) for (const [method, more] of [['GET', undefined], ['PUT', { reach: 'read' }]] as const) expect((await app.call(who, method, ruling, more)).status).toBe(403)

    const by = async (scopes: string[], method: string, path: string, send?: unknown, kind: 'personal' | 'service' = 'personal') => {
      const { token } = await mintToken(w, org.A, P.owner, scopes, kind === 'service' ? { service: 'editor' } : {})
      const answer = await app.request(path, { method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, ...(send ? { body: JSON.stringify(send) } : {}) })
      return { status: answer.status, body: (await answer.json()) as { error?: { code: string; details?: unknown }; computer?: { id: string } } }
    }
    const lacks = await by(['specs:read'], 'POST', list, body)
    expect([lacks.status, JSON.stringify(lacks.body)].join()).toContain('workspaces:write')
    expect((await by(['workspaces:write'], 'POST', list, body, 'service')).body.error).toMatchObject({ code: 'forbidden', details: { reason: 'person_needed' } })
    const made = await by(['workspaces:write'], 'POST', list, body)
    expect(made.status).toBe(200)
    expect((await by(['workspaces:write'], 'DELETE', `${list}/${made.body.computer!.id}`)).status).toBe(200)
    expect((await by(['workspaces:write'], 'DELETE', `${list}/${made.body.computer!.id}`)).status).toBe(200)

    for (const wrong of [{}, { ...body, hours: 0 }, { ...body, hours: 100_000 }, { ...body, system: 'beos' }, { ...body, name: '' }, { ...body, name: 'a\u202eb' }, { ...body, more: 1 }, { ...body, deviceId: 'x' }]) {
      const answer = await by(['workspaces:write'], 'POST', list, wrong)
      expect([JSON.stringify(wrong), answer.status]).toEqual([JSON.stringify(wrong), 400])
    }
    expect((await app.call(P.admin, 'PUT', ruling, { reach: 'everything' })).status).toBe(400)

    // the same computer twice at the same moment is one
    const device = randomUUID()
    const both = await Promise.all([1, 2].map(() => by(['workspaces:write'], 'POST', list, { ...body, deviceId: device })))
    expect(both.map(({ status }) => status)).toEqual([200, 200])
    expect(both[0]!.body.computer!.id).toBe(both[1]!.body.computer!.id)
    // and five are the most
    const more = await Promise.all([1, 2, 3, 4, 5].map(() => by(['workspaces:write'], 'POST', list, { ...body, deviceId: randomUUID() })))
    expect(more.filter(({ status }) => status === 200)).toHaveLength(3)
    expect(more.find(({ status }) => status !== 200)!.body.error).toMatchObject({ details: { reason: 'computers', limit: 5 } })
    for (const { id } of (await app.call(P.owner, 'GET', list)).body.computers as Array<{ id: string }>) if (id !== at.id) await app.call(P.owner, 'DELETE', `${list}/${id}`)
  })

  test('the door for computers: no page, no wrong secret, no silence, no ended share', async () => {
    const at = await home()
    await at.share()
    const url = `${network.url}${COMPUTER_LINE_PATH}`
    expect((await fetch(url)).status).toBe(426)
    expect((await fetch(url, { headers: { upgrade: 'websocket', connection: 'upgrade', origin: 'https://evil.test', 'sec-websocket-key': 'x', 'sec-websocket-version': '13' } })).status).toBe(403)
    const closes = (first: string | null) => new Promise<number>((resolve) => {
      const socket = new WebSocket(url.replace('http', 'ws'))
      socket.addEventListener('open', () => { if (first) socket.send(first) })
      socket.addEventListener('close', ({ code }) => resolve(code))
    })
    const hello = (more: object) => JSON.stringify({ t: 'hello', version: 1, computerId: at.id, secret: at.secret, ...more })
    expect(await closes(null)).toBe(COMPUTER_LINE_CLOSED.protocol)
    expect(await closes('{}')).toBe(COMPUTER_LINE_CLOSED.protocol)
    expect(await closes(JSON.stringify({ t: 'pong' }))).toBe(COMPUTER_LINE_CLOSED.protocol)
    expect(await closes(hello({ version: 99 }))).toBe(COMPUTER_LINE_CLOSED.protocol)
    expect(await closes(hello({ secret: 'x'.repeat(43) }))).toBe(COMPUTER_LINE_CLOSED.over)
    expect(await closes(hello({ computerId: randomUUID() }))).toBe(COMPUTER_LINE_CLOSED.over)
    // none of it disturbed the line that is there
    expect((await asks(at)({ do: 'folders' })).said).toBeTruthy()
  })

  test.each(['left', 'signed out', 'suspended', 'viewer'] as const)('%s in the middle: from the next step on nothing more', async (how) => {
    const at = await home(P.leaver)
    await w.t.admin`insert into gateway_connections (id, org_id, workspace_id, user_id, session_id, instance_id, opened_at, last_seen_at)
      values (${randomUUID()}, ${org.A}, ${workspaces.own.id}, ${P.leaver.userId}, ${P.leaver.sessionId}, 'test', ${new Date(w.clock.now)}, ${new Date(w.clock.now)})`
    await at.share()
    const ask = asks(at)
    expect((await ask({ do: 'read', path: 'budget.csv' })).text).toContain('1200')
    // a command is under way when it happens
    at.commands.run = (_command, signal) => new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason as Error)))
    const under = ask(runs('long'))
    await until(() => at.commands.ran.includes('long'))
    if (how === 'left') await w.t.admin`delete from memberships where org_id = ${org.A} and user_id = ${P.leaver.userId}`
    if (how === 'signed out') await w.t.admin`update oauth_grants set revoked_at = now(), revoked_reason = 'user' where id = ${grants.get(P.leaver.userId)!}`
    if (how === 'suspended') await w.t.admin`update users set suspended_at = now(), suspended_reason = 'test', suspended_by = 'operator@nexgile.test' where id = ${P.leaver.userId}`
    if (how === 'viewer') await w.t.admin`update workspace_access set role = 'viewer' where workspace_id = ${workspaces.own.id} and user_id = ${P.leaver.userId}`
    const { id } = at
    expect((await ask({ do: 'read', path: 'budget.csv' }, { computer: id })).no).toStartWith('platform: ')
    if (how === 'viewer') {
      // the computer is still theirs: only this workspace may ask it nothing
      expect(at.state.share).not.toBeNull()
      await at.local.stop()
    } else {
      await until(() => at.state.share === null)
      expect(at.state.ended?.why).toBe('not_allowed')
      expect((await auditOf('computer.stopped')).at(-1)?.details).toEqual({ reason: 'left' })
    }
    expect((await under).no).toBeOneOf(['platform: lost', 'stopped'])
    const [{ now }] = await w.t.admin<[{ now: Date }]>`select now()`
    await w.t.admin`update users set suspended_at = null, suspended_reason = null, suspended_by = null where id = ${P.leaver.userId}`
    await w.t.admin`insert into memberships (org_id, user_id, role, created_at) values (${org.A}, ${P.leaver.userId}, 'editor', ${now}) on conflict do nothing`
    await w.t.admin`insert into workspace_access (workspace_id, org_id, user_id, role, added_by, created_at) values (${workspaces.own.id}, ${org.A}, ${P.leaver.userId}, 'editor', ${P.owner.userId}, ${now})
      on conflict (workspace_id, user_id) do update set role = 'editor'`
  })

  test('a computer hears that it is over only once that is written down: when the database goes away meanwhile, its line stays', async () => {
    const at = await home(P.leaver)
    await at.share()
    const grant = grants.get(P.leaver.userId)!
    const next = await home()
    await next.share()
    const { id } = at
    const ends = async () => [...(await w.t.admin`select details from audit_events where action = 'computer.stopped' and target_id = ${id}`)]
    // both are looked at in one transaction, and the database goes away behind the first one
    let fails = 0
    const services = copies.map(({ computers }) => computers.service)
    for (const service of services) {
      const real = service.endIfNotAllowed
      let isOver = false
      service.endIfNotAllowed = async function (tx, row) {
        if (row.id === next.id && isOver) {
          fails++
          throw new Error('the database is away')
        }
        const no = await real.call(this, tx, row)
        if (row.id === id) isOver = no !== null
        return no
      }
    }
    try {
      await w.t.admin`update oauth_grants set revoked_at = now(), revoked_reason = 'user' where id = ${grant}`
      await until(() => fails >= 2)
      expect(at.state.share?.id).toBe(id)
      expect(await ends()).toEqual([])
    } finally {
      for (const service of services) delete (service as Partial<typeof service>).endIfNotAllowed
    }
    await until(() => at.state.share === null)
    expect(at.state.ended?.why).toBe('not_allowed')
    expect(await ends()).toEqual([{ details: { reason: 'left' } }])
    await next.local.stop()
  })

  test.each(['the organisation is suspended', 'its own key is taken away', 'it asks for its own sign-in by now'] as const)('%s: the line closes, and nothing is handed on', async (how) => {
    const at = await home(P.leaver)
    await w.t.admin`insert into gateway_connections (id, org_id, workspace_id, user_id, session_id, instance_id, opened_at, last_seen_at)
      values (${randomUUID()}, ${org.A}, ${workspaces.own.id}, ${P.leaver.userId}, ${P.leaver.sessionId}, 'test', ${new Date(w.clock.now)}, ${new Date(w.clock.now)})`
    await at.share()
    const ask = asks(at)
    expect((await ask({ do: 'read', path: 'budget.csv' })).text).toContain('1200')
    const { id } = at
    const [domain, provider, empty] = [randomUUID(), randomUUID(), Buffer.alloc(32)]
    if (how === 'the organisation is suspended') await w.t.admin`update organizations set suspended_at = now(), suspended_reason = 'test', suspended_by = 'operator@nexgile.test' where id = ${org.A}`
    else if (how === 'its own key is taken away') await w.t.admin`update organizations set key_locked_at = now() where id = ${org.A}`
    else {
      const [{ name }] = await w.t.admin<[{ name: string }]>`select split_part(primary_email::text, '@', 2) as name from users where id = ${P.leaver.userId}`
      await w.t.admin`insert into org_domains (id, org_id, domain, token_hash, token_enc, state, verified_at) values (${domain}, ${org.A}, ${name}, ${empty}, ${empty}, 'verified', now())`
      await w.t.admin`insert into org_identity_providers (id, org_id, kind, display_name, state, oidc_issuer, oidc_client_id, oidc_client_secret_enc, tested_at, enforced)
        values (${provider}, ${org.A}, 'oidc', 'Made-up sign-in', 'active', 'https://idp.shop.example', 'nexgile', ${empty}, now(), true)`
    }
    try {
      expect((await ask({ do: 'read', path: 'budget.csv' }, { computer: id })).no).toStartWith('platform: ')
      await until(() => at.state.share === null)
      expect(at.state.ended?.why).toBe('not_allowed')
    } finally {
      await w.t.admin`update organizations set suspended_at = null, suspended_reason = null, suspended_by = null, key_locked_at = null where id = ${org.A}`
      await w.t.admin`delete from org_identity_providers where id = ${provider}`
      await w.t.admin`delete from org_domains where id = ${domain}`
    }
  })
})

describe('the rules, the switch, the time and Stop', () => {
  test('an organisation that allows nothing, only reading, or no commands', async () => {
    const at = await home()
    await rules('off')
    expect(await at.share()).toEqual({ ok: false, why: 'rules' })
    expect(await at.local.places()).toEqual({ state: 'ready', computer: expect.any(String), organisations: [{ id: org.A, name: 'Acme', reach: 'off', rulesUrl: expect.stringContaining('/settings/own-computers') }] })
    await rules('read')
    expect(await at.share()).toEqual({ ok: false, why: 'rules' })
    await rules('commands')
    expect((await at.share()).ok).toBe(true)
    // narrower while it is shared: the computer stays, and does less
    await rules('read')
    expect((await asks(at)({ do: 'read', path: 'budget.csv' })).text).toContain('1200')
    expect(await asks(at)(writes('x.txt', null), { content: 'x' })).toMatchObject({ no: 'platform: off' })
    expect(await asks(at)(runs('ls'))).toMatchObject({ no: 'platform: off' })
    // and nothing at all: it ends
    await rules('off')
    const { id } = at
    expect((await asks(at)({ do: 'folders' }, { computer: id })).no).toBeOneOf(['platform: off', 'platform: over'])
    await until(() => at.state.share === null)
    expect(at.state.ended?.why).toBe('not_allowed')
    await rules('commands')
    expect((await auditOf('computer.rules_changed')).at(-1)?.details).toMatchObject({ reach: 'commands' })
  })

  test('a network from which the organisation lets nobody in: the line waits, and is there again in another one', async () => {
    const at = await home()
    await at.share()
    const { id } = at
    outside.isOn = true
    await until(() => at.state.share?.line === 'outside', 3_000)
    expect((await asks(at)({ do: 'folders' }, { computer: id })).no).toBe('platform: away')
    await Bun.sleep(500)
    expect(at.state.share?.line).toBe('outside')
    outside.isOn = false
    await at.there()
    expect((await asks(at)({ do: 'folders' })).said).toBeTruthy()
  })

  test('two administrators at the same moment: the second one is told', async () => {
    const path = `/api/v1/orgs/${org.A}/computer-rules`
    const { revision } = (await copies[0]!.app.call(P.admin, 'GET', path)).body
    const both = await Promise.all([P.admin, P.owner].map((who, at) => copies[at]!.app.call(who, 'PUT', path, { reach: 'commands', revision })))
    expect(both.map(({ status }) => status).sort()).toEqual([200, 409])
  })

  test('the switch off: nothing is there, what was shared stops, and Stop still works', async () => {
    const at = await home()
    await at.share()
    const { id } = at
    rows.set(COMPUTERS_FLAG, { enabled: false, percent: 0 })
    await flags.refresh()
    expect((await copies[0]!.app.call(P.owner, 'GET', `/api/v1/orgs/${org.A}/computers`)).body.error.code).toBe('feature_disabled')
    expect(await asks(at)({ do: 'folders' }, { computer: id })).toMatchObject({ no: 'platform: off' })
    expect((await copies[0]!.app.call(P.owner, 'DELETE', `/api/v1/orgs/${org.A}/computers/${id}`)).status).toBe(200)
    await until(() => at.state.share === null)
    expect(await at.share()).toEqual({ ok: false, why: 'switched_off' })
    rows.set(COMPUTERS_FLAG, { enabled: true, percent: 100 })
    await flags.refresh()
  })

  test.each([0, 1])('Stop while a command runs, asked through copy %i: at once, and nothing after it', async (through) => {
    const at = await home()
    await at.share()
    const { id } = at
    let ended = 0
    at.commands.run = (_command, signal) => new Promise((_resolve, reject) => signal.addEventListener('abort', () => { ended++; reject(signal.reason as Error) }))
    const under = asks(at, 'own', () => copies[through]!)(runs('long'))
    await until(() => at.commands.ran.length === 1)
    const began = performance.now()
    const stopping = at.local.stop()
    expect(ended).toBe(1)
    expect((await under).no).toBeOneOf(['platform: lost', 'stopped'])
    expect(performance.now() - began).toBeLessThan(500)
    await stopping
    expect((await asks(at)({ do: 'read', path: 'budget.csv' }, { computer: id })).no).toBeOneOf(['platform: over', 'platform: away'])
  })

  test.each([0, 1])('stopped from another device through copy %i', async (through) => {
    const at = await home()
    await at.share()
    at.commands.run = (_command, signal) => new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason as Error)))
    const under = asks(at)(runs('long'))
    await until(() => at.commands.ran.length === 1)
    expect((await copies[through]!.app.call(P.owner, 'DELETE', `/api/v1/orgs/${org.A}/computers/${at.id}`)).status).toBe(200)
    await until(() => at.state.share === null, 2_000)
    expect(at.state.ended?.why).toBe('elsewhere')
    expect((await under).no).toBeOneOf(['platform: lost', 'stopped'])
  })

  test('the time is over: at the computer by its own clock, and on the platform without it', async () => {
    const at = await home()
    await at.share({ hours: 1.2 / 3600 })
    const { id } = at
    at.commands.run = (_command, signal) => new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason as Error)))
    const under = asks(at)(runs('long'))
    await until(() => at.state.share === null, 4_000)
    expect(at.state.ended?.why).toBe('time')
    expect((await under).no).toBeOneOf(['platform: lost', 'stopped'])
    // the computer says it to the platform, which looks at its own clock too
    await until(async () => (await asks(at)({ do: 'folders' }, { computer: id })).no === 'platform: over')

    // a computer whose clock stands still
    const slow = await home()
    await slow.share({ hours: 1 })
    const its = slow.id
    w.clock.now += 1.01 * HOUR
    expect((await asks(slow)({ do: 'folders' }, { computer: its })).no).toBe('platform: over')
    await until(() => slow.state.share === null)
    // one that is away is cleaned up by the job
    const away = await home()
    await away.share({ hours: 1 })
    const last = away.id
    await away.local.close()
    w.clock.now += 1.01 * HOUR
    expect((await sweepComputers(copies[0]!.app.deps)).ended).toBeGreaterThanOrEqual(1)
    expect((await w.t.admin<Array<{ end_reason: string }>>`select end_reason from computers where id = ${last}`)[0]?.end_reason).toBe('time')
    w.clock.now += 31 * 24 * HOUR
    await sweepComputers(copies[0]!.app.deps)
    expect(await w.t.admin`select 1 from computers where id = ${last}`).toHaveLength(0)
    w.clock.now -= 31 * 24 * HOUR
  })

  test('signed out of the app, forbidden on this computer, and shared again', async () => {
    const at = await home()
    await at.share()
    const { id } = at
    // again, with other folders: the same computer, and only what counts now
    const other = join(at.dir, 'Other')
    mkdirSync(other)
    await at.share({ folders: [{ path: other, write: false }] })
    expect(at.id).toBe(id)
    expect((await asks(at)({ do: 'read', path: join(at.folder, 'budget.csv') })).no).toBe('outside')
    at.signedIn = false
    at.local.accountChanged()
    expect(at.state).toMatchObject({ share: null })
    await until(() => at.state.ended?.why === 'signed_out')
    expect(await at.share()).toEqual({ ok: false, why: 'signed_out' })
    at.signedIn = true
    at.isManagedOff = true
    expect(await at.share()).toEqual({ ok: false, why: 'managed' })
    expect(await at.local.places()).toEqual({ state: 'managed' })
    at.isManagedOff = false
    // what this computer cannot remember is not shared, and the platform hears that it is not
    const shared = async () => (await copies[0]!.app.call(at.person, 'GET', `/api/v1/orgs/${org.A}/computers`)).body.computers.filter(({ endedAt }: { endedAt?: string }) => !endedAt).map(({ id: one }: { id: string }) => one).filter((one: string) => one !== id)
    const before = await shared()
    at.isStoreBroken = true
    expect(await at.share()).toEqual({ ok: false, why: 'failed' })
    expect(at.state.share).toBeNull()
    at.isStoreBroken = false
    await until(async () => String(await shared()) === String(before))
    for (const [path, why] of [[at.dir, 'home'], ['/', 'whole_disk'], [join(at.dir, 'none'), 'not_there'], [join(at.folder, 'budget.csv'), 'not_a_folder'], ['x', 'not_absolute']] as const) {
      expect(await at.share({ folders: [{ path, write: false }] })).toEqual({ ok: false, why, path })
    }
  })
})

test('what a person takes along of it: their computers, without the secret', async () => {
  const { computersPart } = await import('../src/modules/computers/privacy.ts')
  const at = await home()
  await at.share()
  let told = ''
  await computersPart({ db: w.t.db, userId: P.owner.userId, archive: { addRedactedJson: (_name: string, value: object) => { told = JSON.stringify(value) } }, count: () => {} } as never)
  expect(told).toContain(at.id)
  expect(told).not.toContain('secret')
  expect((await w.t.admin`select 1 from computers where org_id = ${org.B}`)).toHaveLength(0)
})
