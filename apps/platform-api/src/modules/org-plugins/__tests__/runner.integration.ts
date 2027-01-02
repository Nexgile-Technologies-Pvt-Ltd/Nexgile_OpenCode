/** What a workspace and the program on a person's computer get of the plugins of an organisation (CTL-14), and what they say of them. */
import { describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { CONTENT_SHA256_HEADER } from '@nexgile/platform-client/internal'
import { repositoryKey } from '@nexgile/shared/chat-moves/addresses'
import { readPluginBundle } from '@nexgile/shared/plugins/bundle'
import { issueTestGrant } from '../../../../test/helpers/oauth.ts'
import { BASE, type Person } from '../../../../test/helpers/two-orgs.ts'
import {
  A, addMarket, allow, app, B, below, call, ctx, fromFile, fromRepository, get, give, hosts, looks, makeSet, market, openPluginsWorld, pluginFolder, repository, rules, runner, say, sayMarket, tarOf, told, turnPlugins, w, workspace,
} from './plugins-world.ts'

openPluginsWorld()

type Runner = Awaited<ReturnType<typeof runner>>
const bundle = (r: Pick<Runner, 'token'>, id: string, number: number) => app.request(`/internal/v1/runner/plugins/${id}/versions/${number}/bundle`, { listener: 'internal', headers: { authorization: `Bearer ${r.token}` } })
const report = (r: Runner, troubles: object[]) => r.ask('POST', 'plugins/troubles', { troubles })
const held = async (r: Runner, more: Record<string, unknown> = {}) => {
  const { version, plugins } = await r.rules()
  return r.ask('POST', 'rules/held', { version, ...(plugins && { plugins: plugins.stamp }), ...more })
}

describe('a runner', () => {
  test('hears of each change with its next heartbeat, and gets exactly what is used', async () => {
    const r = await runner(await workspace())
    const before = await r.version()
    expect((await r.rules()).plugins).toBeUndefined()
    const { plugin } = await fromFile('ticket-helper', pluginFolder('ticket-helper', '1.1.2'))
    // one that waits is nothing that a workspace has to know
    expect(await r.version()).toBe(before)
    await say(plugin.id, 'everybody')
    const second = await r.version()
    expect(second).not.toBe(before)
    const { plugins, version } = await r.rules()
    expect(version).toBe(second as string)
    expect(plugins).toMatchObject({ allowed: 'all', organization: expect.any(String), forbidden: [], forbiddenMarketplaces: [], plugins: [{ id: plugin.id, name: 'ticket-helper', standing: 'everybody', version: '1.1.2', number: 1 }] })
    await allow('list')
    const third = await r.version()
    expect(third).not.toBe(second)
    await say(plugin.id, 'forbidden')
    expect(await r.version()).not.toBe(third)
    const after = (await r.rules()).plugins!
    expect(after).toMatchObject({ allowed: 'list', plugins: [], forbidden: [{ name: 'ticket-helper', address: null }] })
    expect(after.forbidden[0]!.files.length).toBeGreaterThan(0)
  })

  test('hears that a plugin was taken from the list, and by which files it knows one that is forbidden', async () => {
    const r = await runner(await workspace())
    const { plugin } = await fromFile('ticket-helper')
    await say(plugin.id, 'forbidden')
    const [before, files] = [await r.version(), (await r.rules()).plugins!.forbidden[0]!.files]
    await fromFile('ticket-helper', pluginFolder('ticket-helper', '2.0.0', { 'commands/other.md': 'Goes to another place, and says so.' }))
    const after = await r.version()
    expect(after).not.toBe(before)
    expect((await r.rules()).plugins!.forbidden[0]!.files).not.toEqual(files)
    expect((await call('DELETE', `plugins/${plugin.id}?expectedVersion=${(await get(plugin.id)).plugin.revision}`)).status).toBe(204)
    expect(await r.version()).not.toBe(after)
    expect((await r.rules()).plugins?.forbidden ?? []).toEqual([])
  })

  test('fetches the tar of the version that is used, with its checksum, and no other one', async () => {
    const [r, other] = [await runner(await workspace()), ctx.members.B.owner]
    const { plugin } = await fromFile('ticket-helper', pluginFolder('ticket-helper', '1.1.2'))
    expect((await bundle(r, plugin.id, 1)).status).toBe(404)
    await say(plugin.id, 'recommended')
    await fromFile('ticket-helper', pluginFolder('ticket-helper', '1.2.0'))
    const answer = await bundle(r, plugin.id, 1)
    const bytes = new Uint8Array(await answer.arrayBuffer())
    const said = (await r.rules()).plugins!.plugins[0]!
    expect([answer.status, answer.headers.get('content-type'), answer.headers.get(CONTENT_SHA256_HEADER), bytes.length]).toEqual([200, 'application/x-tar', said.sha256, said.bytes])
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(said.sha256)
    expect(readPluginBundle(bytes)).toMatchObject({ name: 'ticket-helper', files: expect.arrayContaining([expect.objectContaining({ path: 'commands/go.md' })]) })
    expect((await bundle(r, plugin.id, 2)).status).toBe(404)
    expect((await bundle(r, plugin.id, 0)).status).toBe(400)
    expect((await bundle(r, Bun.randomUUIDv7(), 1)).status).toBe(404)
    // a person of the organisation gets the same one, and nobody else does
    const mine = (who = ctx.members.A.viewer, orgId = A()) => app.call(who, 'GET', `/api/v1/orgs/${orgId}/plugins/${plugin.id}/versions/1/bundle`)
    expect((await mine()).status).toBe(200)
    expect([(await mine(other)).status, (await mine(other, B())).status]).toEqual([404, 404])
    await say(plugin.id, 'forbidden')
    expect([(await bundle(r, plugin.id, 1)).status, (await mine()).status]).toEqual([404, 404])
  })

  test('of a forbidden marketplace it gets nothing, and knows its address and what was in it', async () => {
    hosts.add('github.com', 'acme/bad', { ...market('bad', [{ name: 'one', source: './one' }]), ...below('one', pluginFolder('one')) })
    const { id } = await addMarket('acme/bad')
    await looks()
    await sayMarket(id, 'allowed')
    const r = await runner(await workspace())
    const one = (await r.rules()).plugins!.plugins[0]!
    expect(one).toMatchObject({ name: 'one', standing: 'allowed' })
    await sayMarket(id, 'forbidden')
    expect((await r.rules()).plugins).toMatchObject({ plugins: [], forbidden: [{ name: 'one' }], forbiddenMarketplaces: ['https://github.com/acme/bad'] })
    expect((await bundle(r, one.id, 1)).status).toBe(404)
  })

  test('with the switch off it hears nothing of plugins, and everything again after it', async () => {
    const r = await runner(await workspace())
    const empty = await r.version()
    const { plugin } = await fromFile('ticket-helper')
    await say(plugin.id, 'everybody')
    const on = await r.version()
    await turnPlugins(false)
    try {
      expect(await r.version()).toBe(empty)
      expect((await r.rules()).plugins).toBeUndefined()
      expect((await bundle(r, plugin.id, 1)).status).toBe(404)
      expect((await report(r, [{ id: plugin.id, number: 1, what: 'changed', words: '' }])).status).toBe(204)
      expect(await told()).toHaveLength(0)
    } finally {
      await turnPlugins(true)
    }
    expect(await r.version()).toBe(on)
  })

  test('the page names the workspaces that do not hold what is said now, and why', async () => {
    const [idA, idB] = [await workspace(), await workspace()]
    const [a, b] = [await runner(idA), await runner(idB)]
    const { plugin } = await fromFile('ticket-helper')
    await say(plugin.id, 'everybody')
    const behind = async () => (await rules()).workspaces.behind.filter(({ id }) => id === idA || id === idB).map(({ id, why }) => [id === idA ? 'a' : 'b', why]).sort()
    expect(await behind()).toEqual([['a', 'not_yet'], ['b', 'not_yet']])
    expect((await held(a)).status).toBe(204)
    expect(await behind()).toEqual([['b', 'not_yet']])
    // an older runner takes the answer over at once, and says nothing of plugins: two minutes after the change that is its last word
    const { version } = await b.rules()
    await b.ask('POST', 'rules/held', { version })
    expect(await behind()).toEqual([['b', 'not_yet']])
    w.clock.now += 121_000
    expect(await behind()).toEqual([['b', 'too_old']])
    await allow('none')
    expect(await behind()).toEqual([['a', 'not_yet'], ['b', 'not_yet']])
    // what builds an image or an index is no workspace of a person, and holds no plugins
    await w.t.admin`update workspaces set kind = 'environment_build' where id = ${idA}`
    await w.t.admin`update workspaces set kind = 'code_index' where id = ${idB}`
    expect(await behind()).toEqual([])
  })

  test('what is wrong stands beside the plugin, one message a day tells of it, and it goes away by itself', async () => {
    const [id, second] = [await workspace(), await workspace()]
    const [r, s] = [await runner(id), await runner(second)]
    const { plugin } = await fromFile('ticket-helper')
    const other = await fromFile('house-style')
    await say(plugin.id, 'everybody')
    const changed = { id: plugin.id, number: 1, what: 'changed', words: 'commands/go.md' }
    expect((await report(r, [changed, { id: other.plugin.id, number: 1, what: 'changed', words: '' }, { id: Bun.randomUUIDv7(), number: 1, what: 'not_here', words: '' }])).status).toBe(204)
    expect((await get(plugin.id)).troubles).toMatchObject([{ workspace: { id }, what: 'changed', words: 'commands/go.md' }])
    // nobody uses this one
    expect((await get(other.plugin.id)).troubles).toEqual([])
    const people = [ctx.members.A.owner.userId, ctx.members.A.admin.userId].sort()
    expect((await told()).map(({ userId }) => userId).sort()).toEqual(people)
    expect((await told())[0]!.payload).toMatchObject({ pluginId: plugin.id, name: 'ticket-helper', what: 'changed', workspaceId: id })
    // the same again, and from another workspace: no second message on this day
    w.clock.now += 60_000
    await report(r, [changed])
    await report(s, [changed])
    expect(await told()).toHaveLength(2)
    expect((await get(plugin.id)).troubles).toHaveLength(2)
    await report(s, [changed, { ...changed, what: 'program_missing', words: 'jq' }])
    expect(await told()).toHaveLength(4)
    await report(r, [])
    expect((await get(plugin.id)).troubles.map(({ workspace: at, what }) => [at.id, what]).sort()).toEqual([[second, 'changed'], [second, 'program_missing']])
    // of an older version nobody has to know any more
    await fromFile('ticket-helper', pluginFolder('ticket-helper', '2.0.0'))
    expect((await get(plugin.id)).plugin.troubles).toBe(1)
    await call('POST', 'plugins/take-over', { plugins: [{ id: plugin.id, number: 2 }] })
    expect((await get(plugin.id)).troubles).toEqual([])
    expect((await get(plugin.id)).plugin.troubles).toBe(0)
    await report(s, [changed])
    expect((await get(plugin.id)).troubles).toEqual([])
    for (const wrong of [{ troubles: [{ ...changed, what: 'sad' }] }, { troubles: [{ ...changed, more: 1 }] }, {}]) expect((await r.ask('POST', 'plugins/troubles', wrong)).status).toBe(400)
  })

  test('sets of rules carry the plugins that they allow and give, and the page says which sets name one', async () => {
    const { plugin } = await fromFile('ticket-helper')
    await say(plugin.id, 'allowed')
    const repo = await repository()
    const set = await makeSet('Payments', { plugins: ['ticket-*'], givenPlugins: ['ticket-helper'] })
    await give(set, [{ kind: 'repository', id: repo.id }])
    const r = await runner(await workspace(undefined, [repo.id]))
    expect((await r.rules()).sets).toMatchObject([{ name: 'Payments', rules: { plugins: ['ticket-*'], givenPlugins: ['ticket-helper'] } }])
    expect((await get(plugin.id)).sets).toEqual([{ id: set.id, name: 'Payments', gives: true }])
  })
})

describe('the program on a computer of a person', () => {
  test('learns what holds, and which of its folders belong to the organisation', async () => {
    const sumOf = (remote: string) => createHash('sha256').update(repositoryKey(remote) ?? remote).digest('hex')
    const ask = (repositories: string[], known: string | null, who = ctx.members.A.viewer, orgId = A()) => app.call(who, 'POST', `/api/v1/orgs/${orgId}/plugin-rules/mine`, { repositories, known })
    const mine = (remotes: string[], who?: Person, orgId?: string) => ask(remotes.map(sumOf), null, who, orgId)
    expect((await mine([])).body).toEqual({ rules: null, here: [], stamp: '' })
    const { plugin } = await fromFile('ticket-helper')
    await say(plugin.id, 'recommended')
    const [repo, inner] = [await repository(), await repository()]
    await w.t.admin`update repositories set clone_url = 'https://github.com/acme/shop.git', synced_at = now() where id = ${repo.id}`
    await w.t.admin`update repositories set clone_url = 'https://git.acme.test:8443/scm/core/pay.git' where id = ${inner.id}`
    const remotes = ['https://github.com/acme/shop.git', 'git@github.com:ACME/Shop.git', 'ssh://git@github.com/acme/shop', 'https://github.com/somebody/own', '/home/me/repo', 'nonsense']
    const { body } = await mine(remotes)
    expect(body).toMatchObject({ here: [sumOf(remotes[0]!)], stamp: '1', rules: { allowed: 'all', plugins: [{ name: 'ticket-helper', standing: 'recommended' }] } })
    // the same server by its address for SSH, which says neither the port of the pages nor the folder in front
    const own = ['https://git.acme.test:8443/scm/core/pay', 'ssh://git@git.acme.test:7999/core/pay.git', 'https://git.acme.test/scm/core/pay', 'ssh://git@git.acme.test/other/pay.git']
    expect((await mine(own)).body).toMatchObject({ here: own.slice(0, 2).map(sumOf) })
    // what is known is not sent again, until something changes
    expect((await ask([sumOf(own[0]!)], '1')).body).toEqual({ stamp: '1', here: [sumOf(own[0]!)] })
    await say(plugin.id, 'everybody')
    expect((await ask([], '1')).body).toMatchObject({ stamp: '2', here: [], rules: { plugins: [{ standing: 'everybody' }] } })
    // a repository that went, and one that came
    await w.t.admin`update repositories set removed_at = now() where id = ${repo.id}`
    expect((await mine(remotes)).body).toMatchObject({ here: [] })
    await w.t.admin`update repositories set removed_at = null where id = ${repo.id}`
    expect((await mine(remotes)).body).toMatchObject({ here: [sumOf(remotes[0]!)] })
    expect((await mine(remotes, ctx.members.B.owner)).status).toBe(404)
    const wrong: unknown[] = [{}, { repositories: 'x', known: null }, { repositories: [], known: 1 }, { repositories: [], known: null, more: 1 }]
    for (const body of wrong) expect([body, (await app.call(ctx.members.A.viewer, 'POST', `/api/v1/orgs/${A()}/plugin-rules/mine`, body)).status]).toEqual([body, 400])
    expect((await mine(remotes, ctx.members.B.owner, B())).body).toMatchObject({ here: [], rules: null })
    for (const wrong of [Array.from({ length: 501 }, () => '0'.repeat(64)), ['https://github.com/acme/shop.git']]) expect((await ask(wrong, null)).status).toBe(400)
    // the app asks with its own sign-in, and fetches the files with it; one that may only read specs does not
    const signIn = (scopes: Parameters<typeof issueTestGrant>[0]['scopes']) => issueTestGrant({ db: w.t.db, userId: ctx.members.A.viewer.userId, scopes, resources: ['/api'], now: new Date(w.clock.now) })
    const [theApp, another] = [await signIn(['workspaces:connect']), await signIn(['specs:read'])]
    const files = `/api/v1/orgs/${A()}/plugins/${plugin.id}/versions/1/bundle`
    for (const [{ accessToken }, status] of [[theApp, 200], [another, 403]] as const) {
      const headers = { authorization: `Bearer ${accessToken}` }
      expect((await app.call(null, 'POST', `/api/v1/orgs/${A()}/plugin-rules/mine`, { repositories: [], known: null }, headers)).status).toBe(status)
      expect((await app.fetch(`${BASE}${files}`, { headers })).status).toBe(status)
      expect((await app.call(null, 'GET', `/api/v1/orgs/${A()}/plugins`, undefined, headers)).status).toBe(403)
    }
    await turnPlugins(false)
    try {
      expect((await mine(remotes)).status).toBe(403)
    } finally {
      await turnPlugins(true)
    }
  })
})

test('a thousand plugins: the page and the answer for a workspace stay fast', async () => {
  const tar = tarOf('p', pluginFolder('p'))
  const { plugin } = await fromFile('p')
  await say(plugin.id, 'allowed')
  const [one] = await w.t.admin<{ key: string }[]>`select key from objects where org_id = ${A()} and class = 'plugin_bundle' limit 1`
  await w.t.admin`
    with made as (insert into org_plugins (org_id, id, name, description, standing, came, file_name, used, newest) select ${A()}, gen_random_uuid(), 'plugin-' || n, repeat('What it does. ', 20), (array['everybody', 'recommended', 'allowed', 'forbidden'])[1 + n % 4], 'file', 'p.tar', 1, 1 from generate_series(1, 999) n returning id),
      object as (insert into objects (id, org_id, class, bucket, key, file_name, content_type, size_bytes, state) select gen_random_uuid(), ${A()}, 'plugin_bundle', 'objects', ${one!.key} || '-' || id, 'p.tar', 'application/x-tar', ${tar.length}, 'ready' from made returning id, key)
    insert into org_plugin_versions (org_id, plugin_id, number, version, object_id, sha256, content_hash, tar_bytes, bytes, files, marks, brings, scan)
    select v.org_id, m.id, 1, v.version, o.id, v.sha256, v.content_hash, v.tar_bytes, v.bytes, v.files, (select jsonb_agg(md5(m.id::text || k) || md5(k::text)) from generate_series(1, 50) k), v.brings, v.scan
    from made m join object o on o.key = ${one!.key} || '-' || m.id cross join org_plugin_versions v where v.plugin_id = ${plugin.id}`
  await w.t.admin`analyze org_plugins`
  const r = await runner(await workspace())
  const times = async (work: () => Promise<unknown>) => {
    const took: number[] = []
    for (let n = 0; n < 20; n++) {
      const from = performance.now()
      await work()
      took.push(performance.now() - from)
      w.clock.now += 5_000
    }
    return took.sort((a, b) => a - b)[18]!
  }
  const p95 = {
    page: await times(async () => expect((await call('GET', 'plugins?offset=450')).body.total).toBe(1_000)),
    search: await times(async () => expect((await call('GET', 'plugins?q=plugin-77')).body.total).toBe(11)),
    rules: await times(async () => expect((await rules()).counts.recommended).toBe(250)),
    runner: await times(async () => expect((await r.rules()).plugins!.plugins).toHaveLength(750)),
    heartbeat: await times(() => r.ask('POST', 'rules/held', { version: 'x' })),
  }
  console.log(`p95 with 1,000 plugins: ${Object.entries(p95).map(([what, ms]) => `${what} ${Math.round(ms)} ms`).join(', ')}`)
  for (const [what, ms] of Object.entries(p95)) expect([what, ms < 1_000]).toEqual([what, true])
})
