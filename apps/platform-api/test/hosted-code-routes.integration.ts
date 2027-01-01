/** WIS-1 against PostgreSQL: the addresses of the code index on the platform (`code-index/hosted/handlers.ts`): who sees and may do what, with a session and with tokens. */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { HostedCodeIndex } from '@nexgile/platform-client'
import { callWith, mintToken } from './helpers/api-tokens.ts'
import { graphOf, hostedCodeWorld, type HostedCodeWorld } from './helpers/hosted-code-world.ts'
import type { Person, WorldApp } from './helpers/two-orgs.ts'

// node starts and builds an index in most of these tests: five seconds do not last on a busy machine
setDefaultTimeout(60_000)

let h: HostedCodeWorld
let app: WorldApp
const A = () => h.ctx.orgA.id
const B = () => h.ctx.orgB.id
const P = () => h.ctx.members.A
const at = (orgId = A(), tail = '') => `/api/v1/orgs/${orgId}/code-index${tail}`
const on = (id: string, tail = '', orgId = A()) => at(orgId, `/repositories/${id}${tail}`)
const FILES = { 'src/mail.ts': 'export function sendMail() {}\n' }

beforeAll(async () => {
  h = await hostedCodeWorld('hcr')
})
afterAll(() => h?.close())
beforeEach(async () => {
  app = h.w.app({ deps: h.deps as never })
  await h.w.t.admin`update repositories set removed_at = now() where removed_at is null`
  await h.w.t.admin`update org_git_settings set code_index_scope = 'all', agent_reads_person_access = false`
  await h.w.t.admin`update org_plans set overrides = '{}'`
  await h.sweep(true)
  await h.passes(2)
})

async function indexed(o: { orgId?: string; name?: string; isPublic?: true } = {}) {
  const repo = await h.repository(o.orgId ?? A(), o)
  const commit = await h.code.push(repo.id, FILES)
  await h.sweep()
  await h.settle()
  return { ...repo, commit }
}
const one = async (id: string, who: Person = P().owner): Promise<HostedCodeIndex> => (await app.call(who, 'GET', on(id))).body.index
const audits = async (id: string) => [...((await h.w.t.admin`select action, actor_type, actor_id, details from audit_events where target_id = ${id} and action like 'code_index.%' order by occurred_at, id`) as Array<Record<string, any>>)]
const limit = (n: number) => h.w.t.admin`
  insert into org_plans (org_id, plan_id, overrides, assigned_by) values (${A()}, 'default', ${`{"code_index.repositories.max": ${n}}`}::text::jsonb, 'test') on conflict (org_id) do update set overrides = excluded.overrides`

describe('the list', () => {
  test('every member sees which repositories have an index, of which commit, how old and how large', async () => {
    const [b, a] = [await indexed({ name: 'acct/zebra' }), await indexed({ name: 'acct/apple' })]
    const empty = await h.repository(A(), { name: 'acct/new' })
    for (const who of [P().owner, P().admin, P().editor, P().viewer]) {
      const res = await app.call(who, 'GET', at())
      expect(res.status).toBe(200)
      expect(res.body.items.map((i: HostedCodeIndex) => [i.fullName, i.state])).toEqual([['acct/apple', 'ready'], ['acct/new', 'waiting'], ['acct/zebra', 'ready']])
      expect(res.body.items[0]).toMatchObject({ repositoryId: a.id, choice: null, step: null, index: { commit: a.commit, commitUrl: `${res.body.items[0].htmlUrl}/commit/${a.commit}`, hasGraph: true, files: 1, filesTotal: 1 }, isBehind: false, error: null, graphError: null, againAt: null })
      expect(res.body.items[0].index.bytes).toBeGreaterThan(100)
      expect(res.body.items[1]).toMatchObject({ repositoryId: empty.id, index: null })
      expect(res.body.settings).toEqual({ scope: 'all', limit: null, counts: { waiting: 1, working: 0, ready: 2, failed: 0, off: 0, over_limit: 0 }, supported: true, mayManage: who === P().owner || who === P().admin })
      expect(res.body).toMatchObject({ nextCursor: null, problem: null })
      expect(res.headers.get('cache-control')).toBe('no-store')
    }
    expect((await one(b.id)).index!.commit).toBe(b.commit)
  })

  test('in pages, by words of the name and by state; a sign that searches for everything is looked for as it is', async () => {
    for (const name of ['acct/one', 'acct/two', 'acct/three', 'acct/100%_sure']) await h.repository(A(), { name })
    const names = async (query: string) => (await app.call(P().viewer, 'GET', at(A(), `?${query}`))).body.items.map((i: HostedCodeIndex) => i.fullName)
    const seen: string[] = []
    let cursor: string | null = null
    do {
      const { body } = await app.call(P().viewer, 'GET', at(A(), `?limit=2${cursor ? `&cursor=${cursor}` : ''}`))
      expect(body.items.length).toBeLessThanOrEqual(2)
      seen.push(...body.items.map((i: HostedCodeIndex) => i.fullName))
      cursor = body.nextCursor
    } while (cursor)
    expect(seen).toEqual(['acct/100%_sure', 'acct/one', 'acct/three', 'acct/two'])
    expect(await names('query=THR')).toEqual(['acct/three'])
    expect(await names('query=%25_')).toEqual(['acct/100%_sure'])
    expect(await names('query=%25')).toEqual(['acct/100%_sure'])
    expect(await names('query=\\')).toEqual([])
    expect(await names('state=ready')).toEqual([])
    expect((await names('state=waiting')).length).toBe(4)
    // `wanted`: every state but off
    expect((await names('state=wanted')).length).toBe(4)
    expect(await names('state=wanted&query=o')).toEqual(['acct/one', 'acct/two'])
    expect((await app.call(P().owner, 'PATCH', at(), { scope: 'picked' })).status).toBe(200)
    expect([await names('state=wanted'), (await names('state=off')).length]).toEqual([[], 4])
    for (const bad of ['cursor=nonsense', `cursor=${Buffer.from('["a"]').toString('base64url')}`, 'state=dancing', 'limit=0', 'query=', 'more=1']) {
      const res = await app.call(P().viewer, 'GET', at(A(), `?${bad}`))
      expect([bad, res.status, res.body.error.code]).toEqual([bad, 400, 'validation_failed'])
      expect(res.body.error.details[0].path).toContain(bad.split('=')[0] === 'more' ? 'query' : bad.split('=')[0]!)
    }
  })

  test('nothing is connected: an empty list with its settings', async () => {
    const res = await app.call(P().viewer, 'GET', at())
    expect(res.body).toMatchObject({ items: [], nextCursor: null, settings: { counts: { ready: 0, waiting: 0 } } })
  })
})

describe('building and removing', () => {
  test('Build now: at once, by owner and admin, noted once, and a second press changes nothing while it is made', async () => {
    const { id, commit } = await indexed()
    h.code.asked.length = 0
    const pressed = await Promise.all([app.call(P().admin, 'POST', on(id, '/build')), h.w.app({ deps: h.deps as never }).call(P().owner, 'POST', on(id, '/build'))])
    expect(pressed.map((r) => r.status)).toEqual([202, 202])
    await h.pass()
    expect((await one(id))).toMatchObject({ state: 'working', isBehind: true, index: { commit } })
    expect((await app.call(P().admin, 'POST', on(id, '/build'))).body.index.state).toBe('working')
    await h.settle()
    await h.passes(3)
    expect(new Set(h.code.of('pack').filter((a) => a.request.kind === 'index').map((a) => a.request.ask)).size).toBe(1)
    const rows = await audits(id)
    expect(rows.every((r) => r.action === 'code_index.build_requested' && r.actor_type === 'user' && r.details.added === false)).toBe(true)
    // The two came before anything began; the third found it at work
    expect(rows.length).toBe(2)
  })

  test('Remove: the files go, a push makes none again, and Build now brings it back', async () => {
    const { id } = await indexed()
    const res = await app.call(P().admin, 'DELETE', on(id))
    expect([res.status, res.body.index]).toEqual([200, expect.objectContaining({ state: 'off', choice: 'out', index: null })])
    expect(await h.objects(A())).toBe(0)
    expect(await h.files(id)).toEqual([])
    // Once more: it is so already, and nothing is noted
    expect((await app.call(P().admin, 'DELETE', on(id))).status).toBe(200)
    await h.sweep(true)
    await h.passes(3)
    expect((await one(id)).state).toBe('off')
    expect((await app.call(P().owner, 'POST', on(id, '/build'))).body.index).toMatchObject({ state: 'waiting', choice: 'in' })
    await h.settle()
    expect((await one(id))).toMatchObject({ state: 'ready', choice: 'in' })
    expect((await audits(id)).map((r) => [r.action, r.details])).toEqual([['code_index.removed', { files: 2 }], ['code_index.build_requested', { added: true }]])
  })

  test('Remove while it is built: the build stores nothing any more', async () => {
    const { id } = await h.repository(A())
    await h.code.push(id, FILES)
    await h.sweep()
    while (h.code.of('pack').filter((a) => a.request.repositoryId === id).length < 2) await h.pass()
    expect((await app.call(P().admin, 'DELETE', on(id))).status).toBe(200)
    await h.passes(5)
    expect(await h.objects(A())).toBe(0)
    expect((await one(id)).state).toBe('off')
  })

  test('only those that somebody adds: the others go, one that was added by name stays, and all come back', async () => {
    const [kept, gone] = [await indexed(), await indexed()]
    await app.call(P().admin, 'DELETE', on(kept.id))
    await app.call(P().admin, 'POST', on(kept.id, '/build'))
    await h.settle()
    const res = await app.call(P().owner, 'PATCH', at(), { scope: 'picked' })
    expect([res.status, res.body.settings.scope, res.body.settings.counts]).toEqual([200, 'picked', { waiting: 0, working: 0, ready: 1, failed: 0, off: 1, over_limit: 0 }])
    expect((await one(gone.id))).toMatchObject({ state: 'off', choice: null, index: null })
    // One that is connected later has none
    const later = await h.repository(A())
    await h.sweep()
    expect((await one(later.id)).state).toBe('off')
    expect((await app.call(P().owner, 'PATCH', at(), { scope: 'picked' })).status).toBe(200)
    await app.call(P().owner, 'PATCH', at(), { scope: 'all' })
    expect((await one(gone.id)).state).toBe('waiting')
    expect((await audits(A())).slice(-2).map((r) => [r.action, r.details])).toEqual([['code_index.scope_updated', { scope: 'picked', begun: 0, ended: 1 }], ['code_index.scope_updated', { scope: 'all', begun: 2, ended: 0 }]])
  })

  test('the plan has no room: 402 with the limit, nobody loses theirs, and removing one makes room', async () => {
    const [one1, two] = [await indexed({ name: 'acct/p1' }), await indexed({ name: 'acct/p2' })]
    await limit(1)
    await h.sweep(true)
    expect((await one(two.id))).toMatchObject({ state: 'over_limit', index: null })
    const refused = await app.call(P().admin, 'POST', on(two.id, '/build'))
    expect([refused.status, refused.body.error.code, refused.body.error.details]).toEqual([402, 'quota_exceeded', expect.objectContaining({ limitKey: 'code_index.repositories.max', limit: 1, used: 1 })])
    expect((await one(one1.id)).state).toBe('ready')
    expect((await app.call(P().admin, 'GET', at())).body.settings).toMatchObject({ limit: 1, counts: { ready: 1, over_limit: 1 } })
    await app.call(P().admin, 'DELETE', on(one1.id))
    expect((await one(two.id)).state).toBe('waiting')
    await h.settle()
    expect((await one(two.id)).state).toBe('ready')
  })

  test('why one failed, and when it is tried again', async () => {
    const { id } = await h.repository(A())
    h.code.says = (a) => (a.kind === 'pack' ? { state: 'failed', code: 'auth_failed' } : null)
    await h.sweep()
    await h.settle()
    h.code.says = () => null
    const index = await one(id)
    expect(index).toMatchObject({ state: 'failed', error: 'auth_failed', index: null })
    expect(Date.parse(index.againAt!)).toBeGreaterThan(h.w.clock.now)
    await h.code.push(id, FILES)
    expect((await app.call(P().admin, 'POST', on(id, '/build'))).body.index).toMatchObject({ state: 'waiting', error: null })
    await h.settle()
    expect((await one(id)).state).toBe('ready')
  })
})

describe('who may what', () => {
  const CHANGES = (id: string) => [['PATCH', at(), { scope: 'picked' }], ['POST', on(id, '/build'), undefined], ['DELETE', on(id), undefined]] as const

  test('editors and viewers read and change nothing; without a session 401; Globex finds nothing of Acme', async () => {
    const { id, fullName } = await indexed()
    for (const [method, path, body] of CHANGES(id)) {
      for (const who of [P().editor, P().viewer]) expect([method, (await app.call(who, method, path, body)).status]).toEqual([method, 403])
      expect([method, (await app.call(null, method, path, body)).status]).toEqual([method, 401])
      // The organisation is not there for them, nor is the repository in their own
      const theirs = await app.call(h.ctx.members.B.owner, method, path, body)
      expect([method, theirs.status]).toEqual([method, 404])
      if (method !== 'PATCH') expect((await app.call(h.ctx.members.B.owner, method, path.replace(A(), B()), body)).status).toBe(404)
    }
    expect((await app.call(h.ctx.members.B.owner, 'GET', on(id, '', B()))).status).toBe(404)
    expect((await app.call(h.ctx.members.B.owner, 'GET', at(B()))).text).not.toContain(fullName)
    expect((await app.call(h.ctx.members.B.owner, 'GET', at())).status).toBe(404)
    expect((await one(id)).state).toBe('ready')
    expect(await audits(id)).toEqual([])
    // Every denied try of a member stands in the audit log as everywhere else
    const [denied] = (await h.w.t.admin`select count(*)::int as n from audit_events where org_id = ${A()} and outcome = 'denied' and actor_id = ${P().viewer.userId}`) as Array<{ n: number }>
    expect(denied!.n).toBeGreaterThan(0)
  })

  test('wrong bodies and addresses: 400 or 404 with the field, and nothing changed', async () => {
    const { id } = await indexed()
    for (const [body, field] of [[undefined, 'body'], [{}, 'scope'], [{ scope: 'some' }, 'scope'], [{ scope: null }, 'scope'], [{ scope: 'all', more: 1 }, 'body'], [[], 'body']] as const) {
      const res = await app.call(P().owner, 'PATCH', at(), body)
      expect([JSON.stringify(body), res.status]).toEqual([JSON.stringify(body), 400])
      expect(JSON.stringify(res.body.error)).toContain(field)
    }
    expect((await app.call(P().owner, 'GET', on('not-an-id'))).status).toBe(400)
    expect((await app.call(P().owner, 'GET', on(crypto.randomUUID()))).status).toBe(404)
    expect((await app.call(P().owner, 'POST', on(crypto.randomUUID(), '/build'))).status).toBe(404)
    await h.removeRepository(id)
    for (const [method, path] of [['GET', on(id)], ['POST', on(id, '/build')], ['DELETE', on(id)]] as const) expect((await app.call(P().owner, method, path)).status).toBe(404)
  })

  test('tokens: reading with code_index:read, changing with code_index:write and the role for it, the scope by its name when it is missing', async () => {
    const { id } = await indexed()
    const reads = await mintToken(h.w, A(), P().owner, ['code_index:read'])
    const writes = await mintToken(h.w, A(), P().owner, ['code_index:write'])
    const viewers = await mintToken(h.w, A(), P().viewer, ['code_index:write', 'code_index:read'])
    const service = await mintToken(h.w, A(), P().owner, ['code_index:read'], { service: 'viewer' })
    const other = await mintToken(h.w, A(), P().owner, ['repos:read', 'settings_git:write'])
    for (const token of [reads, viewers, service]) {
      const res = await callWith(app, token, 'GET', at())
      expect([res.status, res.body.items?.length, res.body.settings?.mayManage]).toEqual([200, 1, false])
      expect((await callWith(app, token, 'GET', on(id))).status).toBe(200)
    }
    for (const [method, path, body] of CHANGES(id)) {
      const refused = await callWith(app, reads, method, path, body)
      expect([method, refused.status]).toEqual([method, 403])
      expect(refused.text).toContain('code_index:write')
      expect([method, (await callWith(app, viewers, method, path, body)).status]).toEqual([method, 403])
    }
    const without = await callWith(app, other, 'GET', at())
    expect(without.status).toBe(403)
    expect(without.text).toContain('code_index:read')
    expect((await callWith(app, reads, 'GET', at(B()))).status).toBe(404)
    // The change of a token is noted as the token's
    expect((await callWith(app, writes, 'POST', on(id, '/build'))).status).toBe(202)
    expect(await audits(id)).toMatchObject([{ action: 'code_index.build_requested', actor_type: 'api_token', actor_id: writes.id }])
  })

  test('where the Git host decides who may read, a closed repository is not there: not in the list, not by its number, not for an owner, not for a service token', async () => {
    const [open, closed] = [await indexed({ isPublic: true }), await indexed()]
    const service = await mintToken(h.w, A(), P().owner, ['code_index:read', 'code_index:write'], { service: 'admin' })
    await h.w.t.admin`insert into org_git_settings (org_id, agent_reads_person_access) values (${A()}, true) on conflict (org_id) do update set agent_reads_person_access = true`
    for (const who of [P().owner, P().viewer]) {
      const res = await app.call(who, 'GET', at())
      expect(res.body.items.map((i: HostedCodeIndex) => i.repositoryId)).toEqual([open.id])
      expect(res.body.problem).toBe('not_linked')
      expect(res.text).not.toContain(closed.fullName)
      expect((await app.call(who, 'GET', on(closed.id))).status).toBe(404)
    }
    for (const [method, tail] of [['POST', '/build'], ['DELETE', '']] as const) expect((await app.call(P().owner, method, on(closed.id, tail))).status).toBe(404)
    expect((await callWith(app, service, 'GET', at())).body.items).toEqual([])
    expect((await callWith(app, service, 'DELETE', on(open.id))).status).toBe(404)
    expect((await h.row(closed.id))!.state).toBe('ready')
  })

  test('somebody who is out of the organisation gets nothing from the next question on', async () => {
    const { id } = await indexed()
    const leaver = P().editor
    expect((await app.call(leaver, 'GET', on(id))).status).toBe(200)
    await h.w.t.admin`delete from memberships where org_id = ${A()} and user_id = ${leaver.userId}`
    try {
      expect((await app.call(leaver, 'GET', on(id))).status).toBe(404)
      expect((await app.call(leaver, 'GET', at())).status).toBe(404)
    } finally {
      await h.w.t.admin`insert into memberships (org_id, user_id, role) values (${A()}, ${leaver.userId}, 'editor')`
    }
  })

  test('the switch: off for everybody, every address answers feature_disabled, and nothing changes', async () => {
    const { id } = await indexed()
    // As it is on the first day: nobody turned it on
    const off = h.w.app({ deps: { ...h.deps, flags: undefined } as never })
    for (const [method, path, body] of [['GET', at(), undefined], ['GET', on(id), undefined], ...CHANGES(id)] as const) {
      const res = await off.call(P().owner, method, path, body)
      expect([method, path.length, res.status, res.body.error?.code]).toEqual([method, path.length, 403, 'feature_disabled'])
    }
    expect((await one(id)).state).toBe('ready')
  })

  test('a service without machines says so, and shows what there is', async () => {
    const { id } = await indexed()
    const without = h.w.app({ deps: { ...h.deps, runners: Object.assign(Object.create(h.deps.runners as object), { provider: null }) } as never })
    expect((await without.call(P().owner, 'GET', at())).body.settings.supported).toBe(false)
    const res = await without.call(P().owner, 'POST', on(id, '/build'))
    expect([res.status, res.body.error.details]).toEqual([503, { reason: 'runner_provider_not_configured' }])
  })
})

describe('a question', () => {
  const ask = (who: Person, body: unknown, orgId = A()) => app.call(who, 'POST', at(orgId, '/search'), body)
  const CODE = {
    'src/mail.ts': 'export function sendMail(to: string) {\n  return to // the letter goes out\n}\n',
    'src/order.ts': "import { sendMail } from './mail'\nexport function placeOrder() {\n  return sendMail('buyer@shop.test')\n}\n",
  }
  const withCode = async (name: string, files: Record<string, string> = CODE) => {
    const repo = await h.repository(A(), { name })
    const commit = await h.code.push(repo.id, files, undefined, (await graphOf(files)).graph)
    await h.sweep()
    await h.settle()
    return { ...repo, commit }
  }

  test('by words, by a name, and who calls it: every member, with the address of the line at the commit', async () => {
    const [one, two] = [await withCode('acct/shop'), await withCode('acct/office', { 'lib/send.ts': 'export const sendMailLater = 1\n' })]
    for (const who of [P().owner, P().admin, P().editor, P().viewer]) {
      const words = await ask(who, { of: 'words', query: 'letter goes' })
      expect([words.status, words.body.of, words.body.words, words.body.searched, words.body.problem]).toEqual([200, 'words', 2, 2, null])
      expect(words.body.passages).toMatchObject([{ repositoryId: one.id, path: 'src/mail.ts', line: 2, matched: 2, url: `https://github.com/acct/shop/blob/${one.commit}/src/mail.ts#L2` }])
      expect(words.body.passages[0].text).toContain('the letter goes out')
      expect(words.body.repositories).toMatchObject([{ repositoryId: one.id, fullName: 'acct/shop', commit: one.commit, isPartly: false }])
      expect(words.headers.get('cache-control')).toBe('no-store')
    }
    const names = await ask(P().viewer, { of: 'names', query: 'sendmail' })
    expect(names.body.names.map((n: { name: string; repositoryId: string }) => [n.name, n.repositoryId])).toEqual([['sendMail', one.id], ['sendMailLater', two.id]])
    expect(names.body.names[0]).toMatchObject({ kind: 'function', path: 'src/mail.ts', line: 1, of: null, url: `https://github.com/acct/shop/blob/${one.commit}/src/mail.ts#L1` })
  })

  test('who calls it: of the repositories that define it, or of the one that is named; what is like it where nothing has the name', async () => {
    const one = await withCode('acct/shop')
    for (const body of [{ of: 'callers', query: 'sendMail' }, { of: 'callers', query: 'sendMail', repositoryIds: [one.id] }]) {
      const res = await ask(P().viewer, body)
      expect([res.status, res.body.callers?.length, res.body.similar]).toEqual([200, 1, []])
      expect(res.body.callers[0]).toMatchObject({ repositoryId: one.id, answer: { state: 'answered', graph: { commit: one.commit, newer: false }, target: { name: 'sendMail', file: 'src/mail.ts' } } })
      expect(res.body.callers[0].answer.uses).toMatchObject([{ name: 'placeOrder', file: 'src/order.ts', how: 'calls', steps: 1, url: `https://github.com/acct/shop/blob/${one.commit}/src/order.ts#L3` }])
    }
    const like = await ask(P().viewer, { of: 'callers', query: 'sendMai' })
    expect([like.body.callers, like.body.similar.map((n: { name: string }) => n.name)]).toEqual([[], ['sendMail']])
    expect((await ask(P().viewer, { of: 'callers', query: 'nothingLikeThis' })).body).toMatchObject({ callers: [], similar: [], searched: 1 })
  })

  test('a token with `code_index:read` asks; one without it, another organisation and nobody do not; a repository that is not open is not there', async () => {
    const one = await withCode('acct/shop')
    const question = { of: 'words', query: 'letter' }
    const token = await mintToken(h.w, A(), P().viewer, ['code_index:read'])
    expect((await callWith(app, token, 'POST', at(A(), '/search'), question)).body.passages).toHaveLength(1)
    const other = await mintToken(h.w, A(), P().owner, ['repos:read'])
    const refused = await callWith(app, other, 'POST', at(A(), '/search'), question)
    expect([refused.status, JSON.stringify(refused.body)]).toEqual([403, expect.stringContaining('code_index:read')])
    expect((await ask(h.ctx.members.B.owner, question)).status).toBe(404)
    for (const id of [one.id, crypto.randomUUID()]) expect((await ask(h.ctx.members.B.owner, { ...question, repositoryIds: [id] }, B())).status).toBe(404)
    expect((await ask(h.ctx.members.B.owner, question, B())).body).toMatchObject({ passages: [], searched: 0, notSearched: [] })
    await h.w.t.admin`insert into org_git_settings (org_id, agent_reads_person_access) values (${A()}, true) on conflict (org_id) do update set agent_reads_person_access = true`
    expect((await ask(P().owner, question)).body).toMatchObject({ passages: [], searched: 0, notSearched: [], problem: 'not_linked' })
    expect(await audits(one.id)).toEqual([])
  })

  test('a body that says nothing that can be asked is refused with the field', async () => {
    for (const [body, field] of [
      [undefined, 'body'], [{}, 'of'], [{ of: 'smells', query: 'x' }, 'of'], [{ of: 'words' }, 'query'], [{ of: 'words', query: ' ' }, 'query'], [{ of: 'words', query: 'x'.repeat(301) }, 'query'], [{ of: 'words', query: 'a\nb' }, 'query'],
      [{ of: 'names', query: 'a' }, 'query'], [{ of: 'words', query: 7 }, 'query'], [{ of: 'words', query: 'x', limit: 51 }, 'limit'], [{ of: 'words', query: 'x', more: 1 }, 'body'], [{ of: 'words', query: 'x', repositoryIds: [] }, 'repositoryIds'],
      [{ of: 'words', query: 'x', repositoryIds: ['nonsense'] }, 'repositoryIds'], [{ of: 'callers', query: 'abc', repositoryIds: Array.from({ length: 6 }, () => crypto.randomUUID()) }, 'repositoryIds'], [{ of: 'callers', query: 'abc', steps: 6 }, 'steps'],
    ] as const) {
      const res = await ask(P().viewer, body)
      expect([JSON.stringify(body)?.slice(0, 60), res.status, res.body.error.code]).toEqual([JSON.stringify(body)?.slice(0, 60), 400, 'validation_failed'])
      expect(JSON.stringify(res.body.error.details)).toContain(field)
    }
    expect((await ask(P().viewer, { of: 'words', query: 'the' })).body).toMatchObject({ passages: [] })
  })
})
