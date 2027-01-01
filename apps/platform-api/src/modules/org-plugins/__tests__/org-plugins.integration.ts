/** The plugins of an organisation (CTL-14): what is said about them, what the routes refuse, new versions, and marketplaces on made-up Git hosts. */
import { describe, expect, test } from 'bun:test'
import { ORG_PLUGIN_LIMITS } from '@nexgile/platform-client'
import { whileShut } from '../../../../test/helpers/shut-organisation.ts'
import { callWith, mintToken } from '../../../../test/helpers/api-tokens.ts'
import { BASE, type Person } from '../../../../test/helpers/two-orgs.ts'
import { connectedAt } from '../../../studio/skills/connected-place.ts'
import { orgPluginsEnv } from '../handlers.ts'
import { lookAtDue } from '../jobs.ts'
import {
  A, addMarket, allow, app, B, below, bundles, call, ctx, events, fromFile, fromRepository, get, hooks, hosts, later, list, looks, market, marketNow, openPluginsWorld, pluginFolder, rules, say, sayMarket, sendFile, tarOf, told, turnPlugins, w, zipOf,
} from './plugins-world.ts'

openPluginsWorld()

const names = async (query = '') => (await list(query)).plugins.map(({ name }) => name)
const reasonOf = (answer: { body: unknown }) => (answer.body as { error: { code: string; details?: { reason?: string; rule?: string; limit?: string } } }).error
const revisionOf = async (id: string) => (await get(id)).plugin.revision

describe('which plugins may be used', () => {
  test('everything, until somebody says otherwise; each change is in the audit log once', async () => {
    expect(await rules()).toMatchObject({ allowed: 'all', revision: 1, changedBy: null, changedAt: null, counts: { everybody: 0, waiting: 0 }, marketplaces: [], workspaces: { behind: [] } })
    const list = await allow('list')
    expect(list).toMatchObject({ allowed: 'list', revision: 2, changedBy: { id: ctx.members.A.admin.userId } })
    // the same again is no change
    expect(await allow('list')).toMatchObject({ revision: 2 })
    await allow('none')
    expect((await events()).map(({ action, actor_id, details }) => ({ action, actor_id, details }))).toEqual([
      { action: 'org_plugins.rules_changed', actor_id: ctx.members.A.admin.userId, details: { allowed: 'list', allowed_before: 'all' } },
      { action: 'org_plugins.rules_changed', actor_id: ctx.members.A.admin.userId, details: { allowed: 'none', allowed_before: 'list' } },
    ])
  })

  test('two tabs: the second one learns that it is behind, and nothing is written over', async () => {
    const [one, two] = await Promise.all([call('PATCH', 'plugin-rules', { allowed: 'list', expectedVersion: 1 }), call('PATCH', 'plugin-rules', { allowed: 'none', expectedVersion: 1 })])
    expect([one.status, two.status].sort()).toEqual([200, 409])
    expect(reasonOf(one.status === 409 ? one : two)).toMatchObject({ code: 'conflict', details: { reason: 'version_conflict', currentVersion: 2 } })
    expect(await events()).toHaveLength(1)
  })
})

describe('a plugin from a file', () => {
  test('waits, then goes to everybody; what it may do stands beside it', async () => {
    const files = pluginFolder('ticket-helper', '1.1.2', { ...hooks('curl https://api.tickets.test/v1/check'), 'agents/triage.md': '---\nname: triage\ndescription: Sorts tickets.\n---\nSort them.\n' })
    const answer = await sendFile(zipOf(below('ticket-helper', files)), 'ticket-helper.zip')
    expect([answer.status, answer.body.plugin]).toMatchObject([201, { name: 'ticket-helper', standing: null, used: null, from: { kind: 'file', name: 'ticket-helper.zip' }, news: { number: 1, version: '1.1.2' } }])
    const id = answer.body.plugin.id as string
    expect((await rules()).counts).toMatchObject({ waiting: 1, everybody: 0 })
    const { versions } = await get(id)
    expect(versions[0]!.brings).toMatchObject({ commands: ['go'], agents: ['triage'], addresses: ['api.tickets.test'], hooks: [{ event: 'PreToolUse', runs: 'curl https://api.tickets.test/v1/check' }], programs: ['curl'] })
    const after = await say(id, 'everybody')
    expect(after).toMatchObject({ plugin: { standing: 'everybody', used: { number: 1, version: '1.1.2' }, news: null }, brings: { commands: ['go'] } })
    expect((await events()).map(({ action, target_type, target_id, details }) => ({ action, target_type, target_id, details }))).toEqual([
      { action: 'org_plugin.added', target_type: 'plugin', target_id: id, details: { plugin: 'ticket-helper', from: 'file', version: '1.1.2', number: 1 } },
      { action: 'org_plugin.changed', target_type: 'plugin', target_id: id, details: { plugin: 'ticket-helper', standing: 'everybody', standing_before: null, number: 1, number_before: null } },
    ])
  })

  test('a newer file is a version that waits, and says what it changes; the same file again is none', async () => {
    const { plugin } = await fromFile('ticket-helper', pluginFolder('ticket-helper', '1.1.2'))
    await say(plugin.id, 'recommended')
    expect((await fromFile('ticket-helper', pluginFolder('ticket-helper', '1.1.2'))).versions).toHaveLength(1)
    const next = await fromFile('ticket-helper', pluginFolder('ticket-helper', '1.2.0', hooks('curl -s https://api.tickets.test')))
    expect(next.plugin).toMatchObject({ standing: 'recommended', used: { number: 1, version: '1.1.2' }, news: { number: 2, version: '1.2.0', changes: { added: { addresses: ['api.tickets.test'] } } } })
    expect(next.plugin.news!.changes!.added.hooks).toHaveLength(1)
    expect((await rules()).counts).toMatchObject({ news: 1, recommended: 1 })
    expect(await names('?show=news')).toEqual(['ticket-helper'])
    // take over, and back again
    const answer = await call('POST', 'plugins/take-over', { plugins: [{ id: plugin.id, number: 2 }] })
    expect(answer.body).toEqual({ taken: 1, left: [] })
    expect(await get(plugin.id)).toMatchObject({ plugin: { standing: 'recommended', used: { number: 2 }, news: null }, versions: [{ number: 2 }, { number: 1 }] })
    expect(await say(plugin.id, 'recommended', 1)).toMatchObject({ plugin: { used: { number: 1 }, news: { number: 2 } } })
    expect((await events()).map(({ action, details }) => [action, details.number ?? null])).toEqual([['org_plugin.added', 1], ['org_plugin.changed', 1], ['org_plugin.version_added', 2], ['org_plugin.changed', 2], ['org_plugin.changed', 1]])
  })

  test('what is no plugin is refused in words, and nothing is kept', async () => {
    const key = `sk-ant-api03-${'a1B2'.repeat(24)}`
    const wrong: Array<[string, Uint8Array, string]> = [
      ['no archive', new TextEncoder().encode('hello'), 'not_an_archive'],
      ['an empty file', new Uint8Array(0), 'not_an_archive'],
      ['a zip with no plugin in it', zipOf({ 'notes.txt': 'nothing' }), 'no_plugin'],
      ['a way out of the folder', zipOf({ ...pluginFolder('a-plugin'), '../../evil.sh': 'rm' }), 'path'],
      ['a key in a file', zipOf(pluginFolder('a-plugin', '1.0.0', { 'scripts/call.sh': `curl -H "x-api-key: ${key}" https://example.test\n` })), 'secret'],
      ['80 MB of files', zipOf(pluginFolder('a-plugin', '1.0.0', { 'big.bin': new Uint8Array(41 * 1024 * 1024).fill(1), 'big2.bin': new Uint8Array(39 * 1024 * 1024).fill(2) })), 'too_large'],
      ['2,001 files', zipOf(pluginFolder('a-plugin', '1.0.0', Object.fromEntries(Array.from({ length: 2_001 }, (_, n) => [`files/${n}.txt`, String(n)])))), 'too_many_files'],
    ]
    for (const [what, bytes, rule] of wrong) {
      const answer = await sendFile(bytes, 'a-plugin.zip')
      expect([what, answer.status, reasonOf(answer)]).toEqual([what, 422, { code: 'bundle_invalid', message: expect.any(String), requestId: expect.any(String), details: expect.objectContaining({ rule }) } as never])
      expect(answer.text).not.toContain(key)
    }
    expect((await list()).total).toBe(0)
    expect(await bundles()).toEqual([])
    expect(await events()).toHaveLength(0)
  })

  test('two people hand over the same plugin at once: one plugin with one version', async () => {
    const tar = tarOf('twice', pluginFolder('twice'))
    const answers = await Promise.all([sendFile(tar, 'twice.tar'), sendFile(tar, 'twice.tar', { who: ctx.members.A.owner }), sendFile(tar, 'twice.tar')])
    expect(answers.map(({ status }) => status)).toEqual([201, 201, 201])
    expect(new Set(answers.map(({ body }) => body.plugin.id)).size).toBe(1)
    expect((await get(answers[0]!.body.plugin.id)).versions).toHaveLength(1)
    expect((await events()).filter(({ action }) => action === 'org_plugin.added')).toHaveLength(1)
  })

  test('of old versions the last ten stay, and the one that is used', async () => {
    const { plugin } = await fromFile('many', pluginFolder('many', '0.0.1'))
    await say(plugin.id, 'allowed')
    for (let n = 2; n <= 14; n++) await fromFile('many', pluginFolder('many', `0.0.${n}`))
    const { versions } = await get(plugin.id)
    expect(versions.map(({ number }) => number)).toEqual([14, 13, 12, 11, 10, 9, 8, 7, 6, 5, 1])
    // what was dropped is no object any more
    expect(await bundles()).toEqual([1, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14].map((number) => `org_plugin:${plugin.id}:${number}`))
  })
})

describe('what is said about one', () => {
  test('a plugin that nobody has read can only be forbidden, and a file makes it known', async () => {
    const answer = await call('POST', 'plugins/forbidden', { name: 'crypto-miner' })
    expect([answer.status, answer.body]).toMatchObject([201, { name: 'crypto-miner', standing: 'forbidden', from: { kind: 'nowhere', address: null }, used: null, news: null }])
    const id = answer.body.id as string
    const no = await call('PATCH', `plugins/${id}`, { standing: 'allowed', expectedVersion: 1 })
    expect([no.status, reasonOf(no).details!.reason]).toEqual([409, 'version_needed'])
    expect((await call('POST', 'plugins/forbidden', { name: 'crypto-miner' })).status).toBe(409)
    const known = await fromFile('crypto-miner')
    expect(known.plugin).toMatchObject({ id, standing: 'forbidden', from: { kind: 'file' } })
    expect((await events()).map(({ action }) => action)).toEqual(['org_plugin.added', 'org_plugin.version_added'])
  })

  test('a name that comes from somewhere else is refused, and so is a version that is not kept', async () => {
    const { plugin } = await fromFile('house-style')
    hosts.add('github.com', 'acme/house-style', pluginFolder('house-style'))
    const answer = await call('POST', 'plugins/from-repository', { address: 'https://github.com/acme/house-style' })
    expect([answer.status, reasonOf(answer).details]).toEqual([409, { reason: 'name_taken', pluginId: plugin.id } as never])
    const gone = await call('PATCH', `plugins/${plugin.id}`, { use: 7, standing: 'allowed', expectedVersion: 1 })
    expect([gone.status, reasonOf(gone).details!.reason]).toEqual([404, 'no_version'])
    expect((await get(plugin.id)).plugin).toMatchObject({ standing: null, used: null })
  })

  test('a file with the name of a plugin from a repository is refused, and so is the same repository with another folder', async () => {
    hosts.add('github.com', 'acme/two-of-them', { ...below('one', pluginFolder('house-style')), ...below('two', pluginFolder('house-style', '9.0.0')) })
    const { plugin } = await fromRepository('https://github.com/acme/two-of-them', { path: 'one' })
    for (const answer of [await sendFile(tarOf('house-style', pluginFolder('house-style', '9.0.0')), 'house-style.tar'), await call('POST', 'plugins/from-repository', { address: 'https://github.com/acme/two-of-them', path: 'two' })]) {
      expect([answer.status, reasonOf(answer).details]).toEqual([409, { reason: 'name_taken', pluginId: plugin.id } as never])
    }
    expect(await get(plugin.id)).toMatchObject({ plugin: { from: { kind: 'repository', path: 'one' } }, versions: { length: 1 } })
  })

  test('a repository that is connected is known by its page, also where the Git server of a company speaks only http', async () => {
    const [account] = await w.t.admin<{ id: string }[]>`
      insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection) values (gen_random_uuid(), ${A()}, 'gitlab', '4711', 'acme', 'organization', 'all') returning id`
    const pages = { inside: 'http://git.acme.test/acme/tools', both: 'http://git.acme.test/acme/both', safe: 'https://git.acme.test/acme/both' }
    for (const [name, page] of Object.entries(pages)) await w.t.admin`insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
      values (gen_random_uuid(), ${A()}, ${account!.id}, 'gitlab', ${name}, ${`acme/${name}`}, 'main', true, ${page}, ${`${page}.git`}, now())`
    const at = (page: string, orgId = A()) => w.t.db.withOrg(orgId, (tx) => connectedAt(tx, page), { name: 'test.connected' })
    expect((await at('https://git.acme.test/Acme/Tools'))?.fullName).toBe('acme/inside')
    expect((await at('https://git.acme.test/acme/both'))?.fullName).toBe('acme/safe')
    expect(await at('https://git.acme.test/acme/other')).toBeNull()
    expect(await at('https://git.acme.test/acme/tools', B())).toBeNull()
  })

  test('the same said again is no change: nothing in the audit log, and a second tab is not behind', async () => {
    const { plugin } = await fromFile('house-style')
    const said = await say(plugin.id, 'recommended')
    expect(await say(plugin.id, 'recommended', 1)).toEqual(said)
    expect((await events()).map(({ action }) => action)).toEqual(['org_plugin.added', 'org_plugin.changed'])
  })

  test('two people at once: one says it, the other learns that there is something newer', async () => {
    const { plugin } = await fromFile('house-style')
    const body = (standing: string) => ({ standing, use: 1, expectedVersion: 1 })
    const answers = await Promise.all([call('PATCH', `plugins/${plugin.id}`, body('everybody')), call('PATCH', `plugins/${plugin.id}`, body('forbidden'), ctx.members.A.owner)])
    expect(answers.map(({ status }) => status).sort()).toEqual([200, 409])
    expect((await events()).filter(({ action }) => action === 'org_plugin.changed')).toHaveLength(1)
  })

  test('taken from the list: it is gone with its files', async () => {
    const { plugin } = await fromFile('house-style')
    await say(plugin.id, 'everybody')
    expect((await call('DELETE', `plugins/${plugin.id}?expectedVersion=1`)).status).toBe(409)
    expect((await call('DELETE', `plugins/${plugin.id}?expectedVersion=${await revisionOf(plugin.id)}`)).status).toBe(204)
    expect((await call('GET', `plugins/${plugin.id}`)).status).toBe(404)
    expect((await call('DELETE', `plugins/${plugin.id}?expectedVersion=2`)).status).toBe(404)
    expect(await bundles()).toEqual([])
    expect((await events()).at(-1)).toMatchObject({ action: 'org_plugin.removed', details: { plugin: 'house-style' } })
  })
})

describe('a plugin from a repository', () => {
  test('of a folder in it, and once a day what is new there waits; who may take it over is told', async () => {
    const repo = hosts.add('github.com', 'acme/tools', { 'README.md': 'Tools.', ...below('plugins/ticket-helper', pluginFolder('ticket-helper', '1.1.2')) })
    const { plugin } = await fromRepository('https://github.com/acme/tools/tree/main/plugins/ticket-helper')
    expect(plugin).toMatchObject({ name: 'ticket-helper', from: { kind: 'repository', address: 'https://github.com/acme/tools', ref: 'main', path: 'plugins/ticket-helper' }, news: { number: 1, version: '1.1.2' } })
    await say(plugin.id, 'recommended')
    // nothing of its folder changed
    repo.git.write('main', { 'README.md': 'Many tools.' }, { message: 'Words' })
    expect(await later(25)).toBe(1)
    expect((await get(plugin.id)).versions).toHaveLength(1)
    expect(await told()).toHaveLength(0)
    repo.git.write('main', below('plugins/ticket-helper', pluginFolder('ticket-helper', '1.2.0', hooks('curl https://api.tickets.test'))), { message: 'A hook' })
    expect(await later(1)).toBe(0)
    expect(await later(24)).toBe(1)
    expect((await get(plugin.id)).plugin).toMatchObject({ used: { number: 1 }, news: { number: 2, version: '1.2.0' } })
    const messages = await told()
    expect(messages.map(({ userId }) => userId).sort()).toEqual([ctx.members.A.owner.userId, ctx.members.A.admin.userId].sort())
    expect(messages[0]).toMatchObject({ type: 'plugins.version.waits', payload: { pluginId: plugin.id, name: 'ticket-helper', version: '1.2.0', more: 0, marketplace: null } })
  })

  test('with the switch off nothing is looked at, and what another one looks at right now is left to it', async () => {
    const repo = hosts.add('github.com', 'acme/late', pluginFolder('late'))
    hosts.add('github.com', 'acme/held', pluginFolder('held'))
    const { plugin } = await fromRepository('https://github.com/acme/late')
    const held = await fromRepository('https://github.com/acme/held')
    hosts.add('github.com', 'acme/held-shop', { ...market('held-shop', [{ name: 'one', source: './one' }]), ...below('one', pluginFolder('one')) })
    const shop = await addMarket('acme/held-shop')
    await looks()
    repo.git.write('main', pluginFolder('late', '2.0.0'), { message: 'News' })
    const look = (isOn: boolean) => lookAtDue({ env: { ...orgPluginsEnv(app.deps), now: () => w.clock.now }, isOn: () => isOn, signal: AbortSignal.timeout(60_000), log: { warn: (_words, about) => { throw new Error(JSON.stringify(about)) } } })
    w.clock.now += 25 * 3_600_000
    expect(await look(false)).toMatchObject({ looked: 0 })
    expect((await get(plugin.id)).versions).toHaveLength(1)
    await whileShut(w.t.admin, ctx.orgA.id, async () => expect(await look(true)).toMatchObject({ looked: 0 }))
    await w.t.admin.begin(async (tx) => {
      await tx`select 1 from org_plugins where id = ${held.plugin.id} for no key update`
      await tx`select 1 from org_plugin_marketplaces where id = ${shop.id} for no key update`
      expect(await look(true)).toMatchObject({ looked: 1 })
    })
    expect((await get(plugin.id)).versions).toHaveLength(2)
  })

  test('of a tag or a commit that somebody names: what the branch does afterwards is nothing new, and a tag that was moved is', async () => {
    const repo = hosts.add('github.com', 'acme/held', below('tools/held', pluginFolder('held', '1.0.0')))
    const first = repo.git.head('main')!
    repo.git.tag('v1', first)
    repo.git.write('main', below('tools/held', pluginFolder('held', '2.0.0')), { message: 'Two' })
    const at = (ref: string) => fromRepository('https://github.com/acme/held', { ref, path: 'tools/held' })
    const { plugin } = await at(first)
    expect(plugin).toMatchObject({ name: 'held', from: { kind: 'repository', ref: first, path: 'tools/held' }, news: { version: '1.0.0' } })
    await later(25)
    expect((await get(plugin.id)).versions.map(({ version }) => version)).toEqual(['1.0.0'])
    expect((await call('DELETE', `plugins/${plugin.id}?expectedVersion=${await revisionOf(plugin.id)}`)).status).toBe(204)

    const tagged = (await at('v1')).plugin
    expect(tagged).toMatchObject({ from: { ref: 'v1' }, news: { version: '1.0.0' } })
    await say(tagged.id, 'everybody')
    await later(25)
    expect((await get(tagged.id)).plugin.news).toBeNull()
    repo.git.setRef('refs/tags/v1', repo.git.head('main'), first)
    await later(25)
    expect((await get(tagged.id)).plugin).toMatchObject({ used: { version: '1.0.0' }, news: { version: '2.0.0' } })

    // what is not there, and a path that is none
    const asked = async (body: object) => (await call('POST', 'plugins/from-repository', { address: 'https://github.com/acme/held', ...body })).status
    expect([await asked({ ref: 'v9', path: 'tools/held' }), await asked({ ref: 'v1', path: 'tools/none' }), await asked({ path: '../held' }), await asked({ ref: '' })]).toEqual([404, 422, 400, 400])
  })

  test('one that is gone or away: what is used stays, and somebody is told once', async () => {
    const repo = hosts.add('github.com', 'acme/away', pluginFolder('away-plugin'))
    const { plugin } = await fromRepository('acme/away')
    await say(plugin.id, 'everybody')
    hosts.remove(repo)
    await later(25)
    const first = (await get(plugin.id)).plugin
    expect(first).toMatchObject({ standing: 'everybody', used: { number: 1 }, problem: { code: 'gone' } })
    expect(await told()).toHaveLength(0)
    await later(2)
    expect((await told()).map(({ type, payload }) => [type, payload.problem])).toEqual([['plugins.place.problem', 'gone'], ['plugins.place.problem', 'gone']])
    for (let n = 0; n < 5; n++) await later(24)
    expect(await told()).toHaveLength(2)
    expect((await get(plugin.id)).plugin.problem!.at).toBe(first.problem!.at)
    hosts.add('github.com', 'acme/away', pluginFolder('away-plugin', '1.1.0'))
    await later(25)
    expect((await get(plugin.id)).plugin).toMatchObject({ problem: null, news: { number: 2 } })
  })

  test('an address that is none, one with a password, one that nobody can read, and one inside the network', async () => {
    hosts.add('github.com', 'acme/secret', pluginFolder('secret'), { isPrivate: true })
    hosts.add('github.com', 'acme/no-plugin', { 'README.md': 'Nothing here.' })
    hosts.add('github.com', 'acme/two', { ...below('one', pluginFolder('one')), ...below('two', pluginFolder('two')) })
    const asked = async (address: string) => {
      const answer = await call('POST', 'plugins/from-repository', { address })
      return [answer.status, reasonOf(answer).details?.reason ?? reasonOf(answer).details?.rule]
    }
    expect(await asked('not an address')).toEqual([400, 'no_address'])
    expect(await asked('https://somebody:hunter2@github.com/acme/tools')).toEqual([400, 'password'])
    expect(await asked('https://github.com/acme/secret')).toEqual([404, 'not_open'])
    expect(await asked('https://github.com/acme/nowhere')).toEqual([404, 'not_open'])
    expect(await asked('https://github.com/acme/no-plugin')).toEqual([422, 'no_plugin'])
    expect(await asked('https://github.com/acme/two')).toEqual([422, 'several'])
    expect((await asked('https://git.inside.test/acme/tools'))[0]).not.toBe(201)
    expect((await list()).total).toBe(0)
  })
})

describe('looking now', () => {
  test('at a plugin of a repository, of a marketplace, and of a file, which has no place to look at', async () => {
    const repo = hosts.add('github.com', 'acme/now', pluginFolder('now'))
    const { plugin } = await fromRepository('acme/now')
    await say(plugin.id, 'allowed')
    repo.git.write('main', pluginFolder('now', '2.0.0'), { message: 'Two' })
    expect((await call('POST', `plugins/${plugin.id}/look`)).body).toMatchObject({ plugin: { used: { number: 1 }, news: { number: 2, version: '2.0.0' } } })
    // the page showed version 2, and meanwhile there is a third one: nobody takes over what they have not seen
    repo.git.write('main', pluginFolder('now', '3.0.0'), { message: 'Three' })
    await later(25)
    expect((await call('POST', 'plugins/take-over', { plugins: [{ id: plugin.id, number: 2 }] })).body).toEqual({ taken: 0, left: [{ id: plugin.id, why: 'newer' }] })
    const shop = hosts.add('github.com', 'acme/shop', { ...market('shop', [{ name: 'one', source: './one' }, { name: 'two', source: './two' }]), ...below('one', pluginFolder('one')), ...below('two', pluginFolder('two')) })
    await addMarket('acme/shop')
    await looks()
    shop.git.write('main', { ...below('one', pluginFolder('one', '1.1.0')), ...below('two', pluginFolder('two', '1.1.0')) }, { message: 'Both' })
    const one = (await list('?q=one')).plugins[0]!
    expect((await call('POST', `plugins/${one.id}/look`)).status).toBe(200)
    expect(await looks()).toBe(1)
    expect((await get(one.id)).plugin.news).toMatchObject({ number: 2 })
    expect((await list('?q=two')).plugins[0]!.news).toMatchObject({ number: 1 })
    const { plugin: file } = await fromFile('by-hand')
    const no = await call('POST', `plugins/${file.id}/look`)
    expect([no.status, reasonOf(no).details!.reason]).toEqual([409, 'no_source'])
  })

  test('under another name than before, a plugin is not taken for the same one', async () => {
    const repo = hosts.add('github.com', 'acme/renamed', pluginFolder('old-name'))
    const { plugin } = await fromRepository('acme/renamed')
    await say(plugin.id, 'everybody')
    repo.git.write('main', pluginFolder('new-name'), { message: 'Another name' })
    await later(25)
    expect((await get(plugin.id)).plugin).toMatchObject({ name: 'old-name', used: { number: 1 }, news: null, problem: { code: 'refused', words: expect.stringContaining('new-name') } })
  })
})

describe('a marketplace', () => {
  const entries = [{ name: 'ticket-helper', source: './plugins/ticket-helper', version: '1.1.2' }, { name: 'house-style', source: './plugins/house-style' }, { name: 'elsewhere', source: { source: 'url', url: 'https://gitlab.com/acme/elsewhere.git' } }]
  const shop = () => {
    hosts.add('gitlab.com', 'acme/elsewhere', pluginFolder('elsewhere', '3.0.0'))
    return hosts.add('github.com', 'acme/plugins', { ...market('acme-plugins', entries), ...below('plugins/ticket-helper', pluginFolder('ticket-helper', '1.1.2')), ...below('plugins/house-style', pluginFolder('house-style', '2.4.0')) })
  }

  test('is read at once, its plugins by a job; nothing of it is used before somebody says so', async () => {
    shop()
    const added = await addMarket('https://github.com/acme/plugins')
    expect(added).toMatchObject({ name: 'acme-plugins', standing: null, state: 'reading', plugins: 0 })
    expect(await looks()).toBe(1)
    expect(await marketNow(added.id)).toMatchObject({ state: 'read', plugins: 3, news: 3, leftOut: [], problem: null })
    expect((await rules()).counts).toMatchObject({ waiting: 3, allowed: 0 })
    // who added it looks at the page, and needs no message
    expect(await told()).toHaveLength(0)
    expect(await sayMarket(added.id, 'allowed')).toMatchObject({ standing: 'allowed', news: 0 })
    expect((await rules()).counts).toMatchObject({ waiting: 0, allowed: 3 })
    expect((await events()).map(({ action, details }) => [action, details])).toEqual([
      ['org_plugin_marketplace.added', { marketplace: 'acme-plugins', standing: null }],
      ['org_plugin_marketplace.changed', { marketplace: 'acme-plugins', standing: 'allowed', standing_before: null, plugins: 3 }],
    ])
    expect((await list('?q=ticket')).plugins).toMatchObject([{ name: 'ticket-helper', standing: 'allowed', used: { number: 1 }, from: { kind: 'marketplace', id: added.id, name: 'acme-plugins' } }])
    expect(await names(`?marketplaceId=${added.id}`)).toEqual(['elsewhere', 'house-style', 'ticket-helper'])
  })

  test('where nothing changed since somebody added it, nothing is read again', async () => {
    hosts.add('github.com', 'acme/quiet', pluginFolder('quiet'))
    const { plugin } = await fromRepository('https://github.com/acme/quiet')
    shop()
    const { id } = await addMarket('acme/plugins')
    await looks()
    // whoever reads them again takes them for other ones now
    await w.t.admin`update org_plugin_versions set content_hash = ${'0'.repeat(64)} where org_id = ${A()}`
    expect(await later(25)).toBe(2)
    expect((await get(plugin.id)).versions).toHaveLength(1)
    expect((await list(`?marketplaceId=${id}`)).plugins.map(({ news }) => news?.number)).toEqual([1, 1, 1])
  })

  test('what comes later waits, one message for all of it; what goes stays in use and says so', async () => {
    const repo = shop()
    const { id } = await addMarket('acme/plugins')
    await looks()
    await sayMarket(id, 'allowed')
    repo.git.write('main', { ...market('acme-plugins', [...entries.slice(1), { name: 'brand-new', source: './plugins/brand-new' }]), ...below('plugins/brand-new', pluginFolder('brand-new')), ...below('plugins/house-style', pluginFolder('house-style', '2.5.0')) }, { message: 'News' })
    expect(await later(25)).toBe(1)
    const page = new Map((await list()).plugins.map((plugin) => [plugin.name, plugin]))
    expect(page.get('brand-new')).toMatchObject({ standing: null, used: null, news: { number: 1 } })
    expect(page.get('house-style')).toMatchObject({ standing: 'allowed', used: { version: '2.4.0' }, news: { version: '2.5.0' } })
    expect(page.get('ticket-helper')).toMatchObject({ standing: 'allowed', used: { number: 1 }, problem: { code: 'gone' } })
    expect((await told()).map(({ payload }) => payload)).toEqual(Array.from({ length: 2 }, () => ({ pluginId: page.get('brand-new')!.id, name: 'brand-new', version: '1.0.0', more: 1, marketplace: 'acme-plugins' })))
    // a second day with nothing new says nothing
    await later(25)
    expect(await told()).toHaveLength(2)
  })

  test('somebody asks for a look again and again: each one is made, and one that goes on is not made twice', async () => {
    const repo = shop()
    const { id } = await addMarket('acme/plugins')
    expect(await looks()).toBe(1)
    for (const version of ['2.5.0', '2.6.0']) {
      repo.git.write('main', below('plugins/house-style', pluginFolder('house-style', version)), { message: version })
      const asked = await Promise.all([1, 2, 3].map(() => call('POST', `plugin-marketplaces/${id}/look`)))
      expect(asked.map(({ status, body }) => [status, (body as { state: string }).state])).toEqual([1, 2, 3].map(() => [200, 'reading']))
      expect(await looks()).toBe(1)
      expect(await marketNow(id)).toMatchObject({ state: 'read', problem: null })
      expect((await list('?q=house')).plugins[0]).toMatchObject({ news: { version } })
    }
  })

  test('forbidden: everything in it is, whatever was said before; allowed again it is as it was', async () => {
    shop()
    const { id } = await addMarket('acme/plugins')
    await looks()
    await sayMarket(id, 'allowed')
    const ticket = (await list('?q=ticket')).plugins[0]!
    await say(ticket.id, 'everybody')
    await sayMarket(id, 'forbidden')
    expect((await rules()).counts).toMatchObject({ forbidden: 3, everybody: 0, allowed: 0 })
    const no = await call('PATCH', `plugins/${ticket.id}`, { standing: 'allowed', expectedVersion: await revisionOf(ticket.id) })
    expect([no.status, reasonOf(no).details!.reason]).toEqual([409, 'marketplace_forbidden'])
    expect((await call('POST', `plugin-marketplaces/${id}/look`)).status).toBe(409)
    expect(await later(48)).toBe(0)
    await sayMarket(id, 'allowed')
    expect((await rules()).counts).toMatchObject({ forbidden: 0, everybody: 1, allowed: 2 })
  })

  test('one that is forbidden from the start is not read, and is read when somebody allows it', async () => {
    shop()
    const added = await addMarket('https://github.com/acme/plugins', true)
    expect(added).toMatchObject({ standing: 'forbidden', state: 'read', plugins: 0 })
    expect(await looks()).toBe(0)
    await sayMarket(added.id, 'allowed')
    expect(await looks()).toBe(1)
    // nobody has read them yet when it was allowed, so they wait
    expect((await rules()).counts).toMatchObject({ waiting: 3 })
  })

  test('removed: its plugins go, but for those about which somebody said something', async () => {
    shop()
    const { id } = await addMarket('acme/plugins')
    await looks()
    await sayMarket(id, 'allowed')
    const house = (await list('?q=house')).plugins[0]!
    await say(house.id, 'everybody')
    expect((await call('DELETE', `plugin-marketplaces/${id}?expectedVersion=${(await marketNow(id)).revision}`)).status).toBe(204)
    expect((await list()).plugins).toMatchObject([{ name: 'house-style', standing: 'everybody', from: { kind: 'repository', address: 'https://github.com/acme/plugins', path: 'plugins/house-style' } }])
    expect((await events()).at(-1)).toMatchObject({ action: 'org_plugin_marketplace.removed', details: { marketplace: 'acme-plugins', removed: 2, kept: 1 } })
    // and is followed from then on
    hosts.find('github.com', 'acme/plugins')!.git.write('main', below('plugins/house-style', pluginFolder('house-style', '2.6.0')), { message: 'Next' })
    await later(25)
    expect((await get(house.id)).plugin.news).toMatchObject({ version: '2.6.0' })
  })

  test('a plugin that is taken from the list waits again', async () => {
    shop()
    const { id } = await addMarket('acme/plugins')
    await looks()
    await sayMarket(id, 'allowed')
    const house = (await list('?q=house')).plugins[0]!
    expect((await call('DELETE', `plugins/${house.id}?expectedVersion=${house.revision}`)).status).toBe(204)
    expect((await get(house.id)).plugin).toMatchObject({ standing: null, used: null, news: { number: 1 } })
  })

  test('what somebody said is taken back: a plugin waits again, and with its marketplace all that nobody said anything about on its own', async () => {
    shop()
    const { id } = await addMarket('acme/plugins')
    await looks()
    await sayMarket(id, 'allowed')
    const [house, ticket] = [(await list('?q=house')).plugins[0]!, (await list('?q=ticket')).plugins[0]!]
    await say(house.id, 'everybody')
    const back = async (path: string, expectedVersion: number, more: object = {}) => call('PATCH', path, { standing: null, expectedVersion, ...more })
    expect((await back(`plugins/${ticket.id}`, ticket.revision)).body).toMatchObject({ plugin: { standing: null, used: null, news: { number: 1 } } })
    // once more is no change, and a version goes with what is used only
    const known = (await get(ticket.id)).plugin.revision
    expect((await back(`plugins/${ticket.id}`, known)).body).toMatchObject({ plugin: { revision: known } })
    expect((await back(`plugins/${ticket.id}`, known, { use: 1 })).status).toBe(400)
    await sayMarket(id, 'forbidden')
    expect((await back(`plugin-marketplaces/${id}`, (await marketNow(id)).revision)).body).toMatchObject({ standing: null })
    expect((await rules()).counts).toMatchObject({ everybody: 1, allowed: 0, forbidden: 0, waiting: 2 })
    expect((await events()).slice(-3).map(({ action, details }) => [action, details.standing, details.standing_before])).toEqual([
      ['org_plugin.changed', null, 'allowed'], ['org_plugin_marketplace.changed', 'forbidden', 'allowed'], ['org_plugin_marketplace.changed', null, 'forbidden'],
    ])

    // one that was forbidden from the start is read then, and one of which only the name is known can only be forbidden
    const early = await addMarket('https://github.com/acme/plugins-two', true)
    hosts.add('github.com', 'acme/plugins-two', market('two', []))
    expect((await back(`plugin-marketplaces/${early.id}`, early.revision)).status).toBe(200)
    expect(await looks()).toBe(1)
    const shady = (await call('POST', 'plugins/forbidden', { name: 'shady' })).body as { id: string; revision: number }
    const no = await back(`plugins/${shady.id}`, shady.revision)
    expect([no.status, reasonOf(no).details?.reason]).toEqual([409, 'version_needed'])
  })

  test('entries that cannot be taken are named with the reason, and the others are read', async () => {
    hosts.add('github.com', 'acme/mixed', {
      ...market('mixed', [{ name: 'good', source: './good' }, { name: 'empty', source: './empty' }, { name: 'away', source: { source: 'github', repo: 'acme/is-not-there' } }, { name: 'by-npm', source: { source: 'npm', package: 'x' } }, { name: 'outside', source: '../outside' }]),
      ...below('good', pluginFolder('good')),
    })
    const { id } = await addMarket('acme/mixed')
    await looks()
    const now = await marketNow(id)
    expect(now).toMatchObject({ state: 'read', plugins: 1 })
    expect(now.leftOut.map(({ name }) => name).sort()).toEqual(['away', 'by-npm', 'empty', 'outside'])
    for (const { words } of now.leftOut) expect(words.length).toBeGreaterThan(20)
  })

  test('the same one twice, one that is none, and one that is away', async () => {
    shop()
    const { id } = await addMarket('https://github.com/acme/plugins')
    const again = await call('POST', 'plugin-marketplaces', { address: 'https://github.com/ACME/plugins.git' })
    expect([again.status, reasonOf(again).details]).toEqual([409, { reason: 'already_there', marketplaceId: id } as never])
    hosts.add('github.com', 'acme/no-market', pluginFolder('alone'))
    const none = await call('POST', 'plugin-marketplaces', { address: 'acme/no-market' })
    expect([none.status, reasonOf(none).details!.reason]).toEqual([409, 'no_marketplace'])
    await looks()
    hosts.remove(hosts.find('github.com', 'acme/plugins')!)
    await later(25)
    expect(await marketNow(id)).toMatchObject({ plugins: 3, problem: { code: 'gone' }, state: 'read' })
    await later(2)
    expect((await told()).map(({ type, payload }) => [type, payload])).toEqual(Array.from({ length: 2 }, () => ['plugins.place.problem', { name: 'acme-plugins', isMarketplace: true, problem: 'gone' }]))
  })

  test('two of one name: the one that is there stays, and the other is named', async () => {
    await fromFile('house-style')
    shop()
    const { id } = await addMarket('acme/plugins')
    await looks()
    expect(await marketNow(id)).toMatchObject({ plugins: 2, leftOut: [{ name: 'house-style' }] })
    expect((await list('?q=house')).plugins).toMatchObject([{ from: { kind: 'file' } }])
  })
})

describe('who may', () => {
  const reads = ['plugin-rules', 'plugins']
  test('whoever may not manage rules is refused, and another organisation does not exist for them', async () => {
    hosts.add('github.com', 'acme/listed', { ...market('listed', [{ name: 'depot', source: './depot' }]), ...below('depot', pluginFolder('depot')) })
    const { id: marketplaceId } = await addMarket('acme/listed')
    await looks()
    expect((await list(`?marketplaceId=${marketplaceId}`)).total).toBe(1)
    const { plugin } = await fromFile('house-style')
    hosts.add('github.com', 'acme/forbidden-market', market('m', []))
    const writes: Array<['POST' | 'PATCH' | 'DELETE', string, unknown]> = [
      ['PATCH', 'plugin-rules', { allowed: 'none', expectedVersion: 1 }], ['POST', 'plugins/from-repository', { address: 'acme/tools' }], ['POST', 'plugins/forbidden', { name: 'x' }], ['PATCH', `plugins/${plugin.id}`, { standing: 'forbidden', expectedVersion: 1 }],
      ['POST', 'plugins/take-over', { plugins: [{ id: plugin.id, number: 1 }] }], ['POST', `plugins/${plugin.id}/look`, undefined], ['DELETE', `plugins/${plugin.id}?expectedVersion=1`, undefined], ['POST', 'plugin-marketplaces', { address: 'acme/forbidden-market' }],
    ]
    for (const [who, status] of [[ctx.members.A.editor, 403], [ctx.members.A.viewer, 403], [ctx.members.B.owner, 404]] as const) {
      for (const rest of reads) expect([rest, (await call('GET', rest, undefined, who)).status]).toEqual([rest, status])
      for (const [method, rest, body] of writes) expect([method, rest, (await call(method, rest, body, who)).status]).toEqual([method, rest, status])
      expect((await sendFile(tarOf('x', pluginFolder('x')), 'x.tar', { who })).status).toBe(status)
    }
    // ids of A in B
    for (const [method, rest, body] of writes.filter(([, rest]) => rest.includes(plugin.id))) expect([rest, (await call(method, rest, body, ctx.members.B.owner, B())).status]).toEqual([rest, 404])
    expect((await call('POST', 'plugins/take-over', { plugins: [{ id: plugin.id, number: 1 }] }, ctx.members.B.owner, B())).body).toEqual({ taken: 0, left: [{ id: plugin.id, why: 'gone' }] })
    for (const id of [marketplaceId, Bun.randomUUIDv7()]) expect((await call('GET', `plugins?marketplaceId=${id}`, undefined, ctx.members.B.owner, B())).body).toEqual({ plugins: [], total: 0 })
    expect((await get(plugin.id)).plugin).toMatchObject({ standing: null, revision: 1 })
    expect((await app.call(null, 'GET', `/api/v1/orgs/${A()}/plugins`)).status).toBe(401)
  })

  test('a token hands over files and forbids; that more may be used says a person', async () => {
    // A token asks for a sign-in of the last minutes, and the tests before this one turned the clock on
    await w.t.admin`update user_sessions set authenticated_at = ${new Date(w.clock.now)} where user_id = ${ctx.members.A.admin.userId}`
    const made = await app.call(ctx.members.A.admin, 'POST', `/api/v1/orgs/${A()}/me/api-tokens`, { name: 'ci', scopes: ['rules:write'], expiresInDays: 30 })
    expect(made.status).toBe(201)
    const headers = { authorization: `Bearer ${(made.body as { token: string }).token}` }
    const asked = async (method: string, rest: string, body?: unknown) => {
      const answer = await app.call(null, method, `/api/v1/orgs/${A()}/${rest}`, body, headers)
      return [answer.status, answer.status === 403 ? reasonOf(answer).details?.reason : null]
    }
    const sent = await app.fetch(`${BASE}/api/v1/orgs/${A()}/plugins/from-file?fileName=ci.tar`, { method: 'POST', headers: { ...headers, 'content-type': 'application/x-tar' }, body: tarOf('from-ci', pluginFolder('from-ci')) as Uint8Array<ArrayBuffer> })
    expect(sent.status).toBe(201)
    const { plugin } = (await sent.json()) as { plugin: { id: string } }
    const no = [403, 'person_needed']
    expect(await asked('PATCH', `plugins/${plugin.id}`, { standing: 'everybody', use: 1, expectedVersion: 1 })).toEqual(no)
    expect(await asked('POST', 'plugins/take-over', { plugins: [{ id: plugin.id, number: 1 }] })).toEqual(no)
    expect(await asked('PATCH', 'plugin-rules', { allowed: 'list', expectedVersion: 1 })).toEqual([200, null])
    expect(await asked('PATCH', 'plugin-rules', { allowed: 'all', expectedVersion: 2 })).toEqual(no)
    expect(await asked('PATCH', `plugins/${plugin.id}`, { standing: 'forbidden', expectedVersion: 1 })).toEqual([200, null])
    expect(await asked('DELETE', `plugins/${plugin.id}?expectedVersion=2`)).toEqual(no)
    expect(await asked('PATCH', `plugins/${plugin.id}`, { standing: null, expectedVersion: 2 })).toEqual(no)
    hosts.add('github.com', 'acme/by-token', market('by-token', []))
    const { id } = await addMarket('acme/by-token')
    expect(await asked('PATCH', `plugin-marketplaces/${id}`, { standing: 'allowed', expectedVersion: 1 })).toEqual(no)
    expect(await asked('PATCH', `plugin-marketplaces/${id}`, { standing: 'forbidden', expectedVersion: 1 })).toEqual([200, null])
    expect(await asked('DELETE', `plugin-marketplaces/${id}?expectedVersion=2`)).toEqual(no)
    expect(await asked('PATCH', `plugin-marketplaces/${id}`, { standing: null, expectedVersion: 2 })).toEqual(no)
    expect((await events()).filter(({ action }) => action === 'org_plugin.changed')).toMatchObject([{ actor_id: (made.body as { id?: string; apiToken?: { id: string } }).apiToken?.id ?? expect.any(String), details: { standing: 'forbidden' } }])
  })

  test('with a token: the scope opens the list, also for a token of the organisation; without it each route names it, and a role below an admin gets nothing from it', async () => {
    const mint = (who: Person, scopes: string[], service?: 'admin' | 'viewer') => mintToken(w, A(), who, scopes, { service })
    const at = (rest: string) => `/api/v1/orgs/${A()}/${rest}`
    const { plugin } = await fromFile('house-style')
    for (const [name, token] of [['mine', await mint(ctx.members.A.admin, ['rules:write'])], ['of-us', await mint(ctx.members.A.owner, ['rules:write'], 'admin')]] as const) {
      expect([name, (await callWith(app, token, 'POST', at('plugins/forbidden'), { name })).status]).toEqual([name, 201])
      expect((await callWith(app, token, 'GET', at('plugins'))).body.plugins.map((one: { name: string }) => one.name)).toContain(name)
    }
    const without = await mint(ctx.members.A.admin, ['org:read'])
    const routes: Array<['GET' | 'POST' | 'PATCH' | 'DELETE', string, unknown?]> = [
      ...reads.map((rest) => ['GET', rest] as ['GET', string]), ['GET', `plugins/${plugin.id}`], ['PATCH', 'plugin-rules', { allowed: 'none', expectedVersion: 1 }],
      ['PATCH', `plugins/${plugin.id}`, { standing: 'forbidden', expectedVersion: 1 }], ['DELETE', `plugins/${plugin.id}?expectedVersion=1`], ['POST', 'plugins/take-over', { plugins: [{ id: plugin.id, number: 1 }] }],
      ['POST', 'plugins/from-repository', { address: 'acme/tools' }], ['POST', 'plugin-marketplaces', { address: 'acme/tools' }],
    ]
    for (const [method, rest, body] of routes) {
      const answer = await callWith(app, without, method, at(rest), body)
      expect([method, rest, answer.status, JSON.stringify(answer.body).includes('rules:write')]).toEqual([method, rest, 403, true])
    }
    for (const token of [await mint(ctx.members.A.editor, ['rules:write']), await mint(ctx.members.A.owner, ['rules:write'], 'viewer')]) {
      expect((await callWith(app, token, 'POST', at('plugins/forbidden'), { name: 'no' })).status).toBe(403)
    }
    expect((await names()).sort()).toEqual(['house-style', 'mine', 'of-us'])
  })

  test('wrong bodies are 400', async () => {
    const { plugin } = await fromFile('house-style')
    const wrong: Array<['POST' | 'PATCH' | 'DELETE', string, unknown]> = [
      ['PATCH', 'plugin-rules', { allowed: 'some', expectedVersion: 1 }], ['PATCH', 'plugin-rules', { allowed: 'all' }], ['PATCH', `plugins/${plugin.id}`, { expectedVersion: 1 }], ['PATCH', `plugins/${plugin.id}`, { standing: 'loved', expectedVersion: 1 }],
      ['POST', 'plugins/forbidden', { name: 'Not A Name!' }], ['POST', 'plugins/forbidden', { name: 'x', more: 1 }], ['POST', 'plugins/take-over', { plugins: [] }], ['POST', 'plugins/take-over', { plugins: Array.from({ length: ORG_PLUGIN_LIMITS.page + 1 }, () => ({ id: plugin.id, number: 1 })) }],
      ['DELETE', `plugins/${plugin.id}`, undefined], ['POST', 'plugin-marketplaces', { address: 'a\nb' }], ['POST', 'plugins/from-repository', { address: '' }],
    ]
    for (const [method, rest, body] of wrong) expect([rest, body, (await call(method, rest, body)).status]).toEqual([rest, body, 400])
    expect((await sendFile(tarOf('x', pluginFolder('x')), 'x.tar', { type: 'text/plain' })).status).toBe(415)
  })

  test('the switch off: 403, and on again everything is still there', async () => {
    const { plugin } = await fromFile('house-style')
    await turnPlugins(false)
    try {
      for (const rest of reads) expect(reasonOf(await call('GET', rest)).code).toBe('feature_disabled')
      expect((await sendFile(tarOf('x', pluginFolder('x')), 'x.tar')).status).toBe(403)
    } finally {
      await turnPlugins(true)
    }
    expect((await get(plugin.id)).plugin.name).toBe('house-style')
  })

  test('a full list says so', async () => {
    await w.t.admin`insert into org_plugins (org_id, id, name, standing, came) select ${A()}, gen_random_uuid(), 'p-' || n, 'forbidden', 'nowhere' from generate_series(1, ${ORG_PLUGIN_LIMITS.plugins}) n`
    for (const answer of [await sendFile(tarOf('x', pluginFolder('x')), 'x.tar'), await call('POST', 'plugins/forbidden', { name: 'one-more' })]) expect([answer.status, reasonOf(answer)]).toMatchObject([422, { code: 'limit_reached', details: { limit: 'org_plugins' } }])
    expect(await list('?offset=990')).toMatchObject({ total: 1_000, plugins: { length: 10 } })
    // two people at once, with one place left
    await w.t.admin`delete from org_plugins where org_id = ${A()} and name = 'p-1'`
    const [one, two] = await Promise.all(['one-more', 'two-more'].map((name) => call('POST', 'plugins/forbidden', { name })))
    expect([one!.status, two!.status].sort()).toEqual([201, 422])
    expect(await list()).toMatchObject({ total: 1_000 })
    await w.t.admin`insert into org_plugin_marketplaces (org_id, id, address, place, name) select ${A()}, gen_random_uuid(), 'https://github.com/acme/m' || n, 'm' || n, 'm' || n from generate_series(1, ${ORG_PLUGIN_LIMITS.marketplaces}) n`
    expect(reasonOf(await call('POST', 'plugin-marketplaces', { address: 'acme/one-more', forbid: true }))).toMatchObject({ code: 'limit_reached', details: { limit: 'org_plugin_marketplaces' } })
  })
})
