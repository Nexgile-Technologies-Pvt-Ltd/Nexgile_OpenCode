/**
 * What the platform holds itself of the sets of rules (CTL-6, hold.ts), against PostgreSQL: the size of a machine, the secrets that a runner gets, and the
 * models that the platform asks without a workspace. Sharing is tested where it happens (test/previews-sharing.integration.ts), the machine of a thread beside
 * its own tests. Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { describe, expect, test } from 'bun:test'
import type { ResourceClassName } from '@nexgile/platform-client'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { wikiModels } from '../../../wiki/model.ts'
import { mayShareChat } from '../hold.ts'
import { A, app, change, ctx, give, group, make, openRulesWorld, path, provider, repository, runner, start, turn, w, workspace } from './rules-world.ts'

openRulesWorld()

const people = () => ctx.members.A
const create = (who: Person, repositoryIds: string[], resourceClass: ResourceClassName) => {
  w.clock.now += 400_000
  return app.call(who, 'POST', `/api/v1/orgs/${A()}/workspaces`, { name: 'sized', repositoryIds, resourceClass })
}
const resize = (who: Person, id: string, resourceClass: ResourceClassName) => app.call(who, 'PATCH', `/api/v1/orgs/${A()}/workspaces/${id}`, { resourceClass })
const idOf = (answer: { body: Record<string, any> }) => answer.body.workspace.id as string
const refused = (most: string, ...sets: string[]) => ({ status: 403, body: { error: { code: 'forbidden', details: { reason: 'rule_set', rule: 'size', sets, most } } } })
const sizeOf = async (id: string) => (await w.t.admin<{ size: string }[]>`select resource_class as size from workspaces where id = ${id}`)[0]!.size
const lastMachine = async (id: string) => (await w.t.admin<{ size: string }[]>`select resource_class as size from runner_instances where workspace_id = ${id} order by created_at desc, id desc limit 1`)[0]!.size
const stop = async (who: Person, id: string) => {
  expect((await app.call(who, 'POST', `/api/v1/orgs/${A()}/workspaces/${id}/stop`)).status).toBe(200)
  await start(id)
}
const again = async (who: Person, id: string) => {
  w.clock.now += 60_000
  expect((await app.call(who, 'POST', `/api/v1/orgs/${A()}/workspaces/${id}/start`)).status).toBe(200)
  await start(id)
}

describe('the size of a machine', () => {
  test('a larger one is refused with the name of the set: by the repository, by the group of whoever makes it, and by the workspace', async () => {
    const [strict, trying] = [await make('Payments', { size: 'small' }), await make('Trying things', { size: 'medium' })]
    const [paid, free] = [await repository(), await repository()]
    await give(strict, [{ kind: 'repository', id: paid.id }])
    await give(trying, [{ kind: 'group', id: await group('New here', [people().editor]) }])

    const no = await create(people().admin, [free.id, paid.id], 'medium')
    expect(no).toMatchObject(refused('small', 'Payments'))
    expect(no.body.error.message).toBe('The machine may be of the size "small" at most (set of rules: Payments).')
    expect((await create(people().admin, [paid.id], 'small')).status).toBe(201)
    // Only for whoever is in the group, and the strictest counts
    const large = await create(people().admin, [free.id], 'large')
    expect(large.status).toBe(201)
    expect(await create(people().editor, [free.id], 'large')).toMatchObject(refused('medium', 'Trying things'))
    expect(await create(people().editor, [paid.id], 'medium')).toMatchObject(refused('small', 'Payments'))
    // Administrators read who wanted more, and that it was a set of rules (LST-3)
    const denied = await w.t.admin<Array<{ who: string; outcome: string; action: string }>>`select actor_id as who, outcome, details->>'action' as action from audit_events where org_id = ${A()} and action = 'authz.denied' and details->>'reason' = 'rule_set' order by occurred_at, id`
    expect([...denied]).toEqual([people().admin, people().editor, people().editor].map((who) => ({ who: who.userId, outcome: 'denied', action: 'rule_set.size' })))
    const theirs = await create(people().editor, [free.id], 'medium')
    expect(theirs.status).toBe(201)

    expect(await resize(people().editor, idOf(theirs), 'large')).toMatchObject(refused('medium', 'Trying things'))
    expect((await resize(people().editor, idOf(theirs), 'small')).status).toBe(200)
    await give(strict, [{ kind: 'workspace', id: idOf(theirs) }])
    expect(await resize(people().editor, idOf(theirs), 'medium')).toMatchObject(refused('small', 'Payments'))

    await turn(false)
    expect((await resize(people().editor, idOf(theirs), 'large')).status).toBe(200)
    expect((await create(people().admin, [paid.id], 'large')).status).toBe(201)
    await turn(true)
  })

  test('a machine that is larger than a new set allows starts smaller the next time, and the audit log says for which set', async () => {
    const { admin } = people()
    const id = idOf(await create(admin, [(await repository()).id], 'large'))
    await start(id)
    expect([await sizeOf(id), await lastMachine(id)]).toEqual(['large', 'large'])
    const set = await make('Trying things', { size: 'small' })
    await give(set, [{ kind: 'workspace', id }])
    // It works on as it is until then
    await start(id)
    expect([await sizeOf(id), await lastMachine(id)]).toEqual(['large', 'large'])
    await stop(admin, id)
    await again(admin, id)
    expect([await sizeOf(id), await lastMachine(id)]).toEqual(['small', 'small'])
    const rows = await w.t.admin<{ actor_id: string; details: unknown }[]>`select actor_id, details from audit_events where target_id = ${id} and action = 'workspace.updated'`
    expect([...rows]).toEqual([{ actor_id: 'runner.reconcile', details: { fields: ['resource_class'], resource_class: 'small', was: 'large', rule_set_ids: [set.id] } }])
  })

  test('one that crashes comes back smaller, too, and one that fits stays as it is', async () => {
    const { admin } = people()
    const [large, medium] = [idOf(await create(admin, [(await repository()).id], 'large')), idOf(await create(admin, [(await repository()).id], 'medium'))]
    await give(await make('At most medium', { size: 'medium' }), [{ kind: 'workspace', id: large }, { kind: 'workspace', id: medium }])
    for (const id of [large, medium]) {
      await start(id)
      const [ran] = await w.t.admin<{ ref: string }[]>`select provider_ref as ref from runner_instances where workspace_id = ${id} order by created_at desc limit 1`
      provider.kill(ran!.ref)
      await start(id)
      expect([await sizeOf(id), await lastMachine(id)]).toEqual(['medium', 'medium'])
    }
    expect((await w.t.admin`select 1 from audit_events where target_id = ${medium} and action = 'workspace.updated'`).length).toBe(0)
  })
})

describe('the secrets that a runner gets', () => {
  const put = (who: Person, where: string, name: string, more: Record<string, unknown> = {}) => app.call(who, 'PUT', `/api/v1/orgs/${A()}${where}/secrets/${name}`, { value: `value-of-${name}`, kind: 'env', ...more })

  test('are those that the sets of the workspace allow, and it asks again when that changes', async () => {
    const { editor, owner } = people()
    const id = await workspace(editor)
    const names = [`NPM_TOKEN_${Date.now()}`, `STAGING_DB_${Date.now()}`]
    expect((await put(owner, '', names[0]!, { shareWithWorkspaces: true })).status).toBeLessThan(300)
    expect((await put(editor, `/workspaces/${id}`, names[1]!)).status).toBeLessThan(300)
    const machine = await runner(id)
    const got = async () => {
      const { status, body } = await machine.ask('GET', 'secrets')
      expect(status).toBe(200)
      return { names: Object.keys(body.env).filter((name) => names.includes(name)).sort(), version: body.version as string }
    }
    const before = await got()
    expect(before.names).toEqual([...names].sort())

    const set = await make('Outside help', { secrets: ['npm_*'] })
    await give(set, [{ kind: 'workspace', id }])
    const less = await got()
    expect([less.names, less.version === before.version]).toEqual([[names[0]!], false])
    expect((await machine.beat()).secretsVersion).toBe(less.version)
    // The value that is left out stands nowhere in the answer
    expect(JSON.stringify((await machine.ask('GET', 'secrets')).body)).not.toContain(`value-of-${names[1]}`)

    await change(set, { rules: { secrets: [] } })
    expect((await got()).names).toEqual([])
    expect((await app.call(people().admin, 'DELETE', path(`/${set.id}?expectedVersion=2&evenInUse=true`))).status).toBe(204)
    expect(await got()).toEqual(before)
  })

  test('what the group of a person says is held for each of their chats by the runner, so the workspace gets all of them', async () => {
    const { editor } = people()
    const id = await workspace(editor)
    const name = `OF_ALL_${Date.now()}`
    await put(editor, `/workspaces/${id}`, name)
    await give(await make('Outside help', { secrets: [] }), [{ kind: 'group', id: await group('Outside help', [editor]) }])
    const machine = await runner(id)
    expect(Object.keys((await machine.ask('GET', 'secrets')).body.env)).toContain(name)
    const { people: held, sets } = await machine.rules()
    expect(held).toEqual([{ id: editor.userId, sets: [0] }])
    expect(sets[0]!.rules).toEqual({ secrets: [] })
  })
})

describe('the models that the platform asks itself', () => {
  test('are for the Home chat those that the sets of the person allow, and for a wiki those of its repository', async () => {
    const { admin, editor, owner } = people()
    const made = await app.call(admin, 'POST', `/api/v1/orgs/${A()}/ai-connections`, {
      slug: 'for-all', name: 'For all', presetId: 'deepseek', providerType: 'pi', models: ['deepseek-chat', 'deepseek-reasoner'], defaultModel: 'deepseek-reasoner', apiKey: `sk-${'a'.repeat(40)}`, workspaceScope: 'all',
    })
    expect(made.status).toBe(201)
    const offered = async (who: Person) => (await app.call(who, 'GET', `/api/v1/orgs/${A()}/ai/cowork/models`)).body as { models: string[]; defaultModel: string | null }
    const all = await offered(owner)
    expect(all).toMatchObject({ models: ['deepseek-chat', 'deepseek-reasoner'], defaultModel: 'deepseek-reasoner' })
    const [strict, free] = [await repository(), await repository()]
    await give(await make('Cheap ones', { models: { words: [], names: ['*-chat'] } }), [{ kind: 'group', id: await group('New here', [editor]) }, { kind: 'repository', id: strict.id }])

    expect(await offered(editor)).toMatchObject({ models: ['deepseek-chat'], defaultModel: 'deepseek-chat' })
    expect(await offered(owner)).toEqual(all)
    // A page that is still open offers the other one: it is not asked
    const asked = await app.call(editor, 'POST', `/api/v1/orgs/${A()}/ai/cowork`, { message: 'Hello', turns: [], modelId: 'deepseek-reasoner' })
    expect(asked.text).toContain('"error":"no_model"')

    const models = wikiModels({ ...app.deps, config: { ...app.deps.config, directModelFakeUrl: null } })
    const names = (repositoryIds: string[]) => w.t.db.withOrg(A(), (tx) => models.names(tx, { repositoryIds }), { name: 'test' })
    expect([await names([strict.id]), await names([free.id])]).toEqual([['deepseek-chat'], ['deepseek-chat', 'deepseek-reasoner']])
    // One that somebody chose for the wiki before the set was given is not used any more
    expect((await models.of(A(), 'deepseek-reasoner', { repositoryIds: [strict.id] }))?.name).toBe('deepseek-chat')
    expect((await models.of(A(), 'deepseek-reasoner', { repositoryIds: [free.id] }))?.name).toBe('deepseek-reasoner')

    await give(await make('None', { models: { words: [], names: [] } }), [{ kind: 'repository', id: strict.id }])
    expect(await models.of(A(), null, { repositoryIds: [strict.id] })).toBeNull()
  })
})

describe('sharing a chat of Specs', () => {
  test('needs that the sets of whoever shares it let them share at all', async () => {
    const { editor, viewer } = people()
    const share = (who: Person) => w.t.db.withOrg(A(), (tx) => mayShareChat(tx, who.userId), { name: 'test' })
    await share(editor)
    const [nobody, there] = [await make('Strict', { sharing: 'nobody' }), await make('Here only', { sharing: 'workspace' })]
    await give(there, [{ kind: 'group', id: await group('Everybody', [editor, viewer]) }])
    await share(editor)
    await give(nobody, [{ kind: 'group', id: await group('Outside help', [editor]) }])
    await expect(share(editor)).rejects.toThrow('The rules do not let you share this chat (set of rules: Strict).')
    await share(viewer)
  })
})

test('without a given set each of them costs one short question, and none at all while the switch is off', async () => {
  const about = { userId: people().editor.userId }
  const asked = async () => {
    const names: string[] = []
    await w.t.db.withOrg(A(), async (tx) => {
      const { named } = tx
      tx.named = ((name: string) => (names.push(name), named.call(tx, name))) as typeof tx.named
      await mayShareChat(tx, about.userId)
      tx.named = named
    }, { name: 'test' })
    return names
  }
  expect(await asked()).toEqual(['rule_sets.meeting'])
  await turn(false)
  expect(await asked()).toEqual([])
  await turn(true)
})
