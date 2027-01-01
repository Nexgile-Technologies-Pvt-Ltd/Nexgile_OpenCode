/**
 * What the commands of one person get from their own secrets, against PostgreSQL (CTL-8): theirs and nobody else's, only where they work, and nothing once a
 * secret, the person's place or the organisation's word has ended. Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { describe, expect, test } from 'bun:test'
import { SECRET_VALUE_MAX_BYTES } from '@nexgile/platform-client'
import { ownSecretsPart } from '../privacy.ts'
import { A, app, ctx, give, list, log, make, repository, turn, w, workspace } from '../../rule-sets/__tests__/rules-world.ts'
import { choose, connect, events, ofOrganization, openOwnWorld, own, people, put, rules, save, shared, turnOwn } from './own-world.ts'

openOwnWorld()

describe('two people in one workspace', () => {
  test('each gets their own under the same name, and never the other one\'s', async () => {
    const { owner, editor } = people()
    await save(editor, 'DATABASE_PASSWORD', 'of-the-first-person')
    await save(owner, 'DATABASE_PASSWORD', 'of-the-second-person')
    await save(owner, 'ONLY_MINE', 'line one\nline two\n"$(id)`\'\\')
    const its = await shared([[owner, 'editor']])
    const [first, second] = [await its.of(editor), await its.of(owner)]
    expect(first.env).toEqual({ DATABASE_PASSWORD: 'of-the-first-person' })
    expect(second.env).toEqual({ DATABASE_PASSWORD: 'of-the-second-person', ONLY_MINE: 'line one\nline two\n"$(id)`\'\\' })
    expect(first.version).not.toBe(second.version)
    expect(first.nextEnd).toBeNull()
    // the variables that every command of the workspace gets hold none of it
    const all = await its.forAll()
    expect([all.status, JSON.stringify(all.body).includes('of-the-'), JSON.stringify(all.body).includes('ONLY_MINE')]).toEqual([200, false, false])
  })

  test('the runner is told in the record once for each state, with names and never a value', async () => {
    const { editor } = people()
    const { id: secret } = await save(editor, 'MY_KEY', 'the-value-of-this-one')
    const its = await shared([])
    for (let n = 0; n < 3; n++) await its.of(editor)
    const delivered = async () => (await events()).filter(({ action }) => action === 'personal_secret.delivered')
    expect((await delivered()).map(({ target, details }) => [target, details])).toEqual([[its.id, { user_id: editor.userId, count: 1, names: ['MY_KEY'] }]])
    await put(editor, 'MY_KEY', { value: 'another-value-of-it', expectedVersion: 1 })
    expect((await its.of(editor)).env).toEqual({ MY_KEY: 'another-value-of-it' })
    expect(await delivered()).toHaveLength(2)
    expect((await own(editor)).items[0]!.lastUsedAt).toBe(new Date(w.clock.now).toISOString())
    const logs = log.lines.join('\n')
    for (const value of ['the-value-of-this-one', 'another-value-of-it']) expect([value, JSON.stringify(await events()).includes(value), logs.includes(value)]).toEqual([value, false, false])
    expect(secret).toBeTruthy()
  })

  test('for whom they are: every workspace, this one, or one with the repository', async () => {
    const { editor } = people()
    const [here, there] = [await repository(), await repository()]
    const its = await shared([], [here.id])
    const other = await workspace(editor, [there.id])
    await save(editor, 'EVERYWHERE', 'everywhere-value')
    await save(editor, 'THIS_ONE', 'this-one-value-0', { everywhere: false, workspaceIds: [its.id] })
    await save(editor, 'THE_OTHER', 'the-other-value-0', { everywhere: false, workspaceIds: [other] })
    await save(editor, 'THIS_REPOSITORY', 'this-repository-0', { everywhere: false, repositoryIds: [here.id] })
    await save(editor, 'OTHER_REPOSITORY', 'other-repository', { everywhere: false, repositoryIds: [there.id] })
    expect(Object.keys((await its.of(editor)).env).sort()).toEqual(['EVERYWHERE', 'THIS_ONE', 'THIS_REPOSITORY'])
  })

  test('64 KiB with letters of two bytes comes as it was, and one that cannot be opened fails the whole answer', async () => {
    const { editor } = people()
    const large = 'ß'.repeat(SECRET_VALUE_MAX_BYTES / 2)
    await save(editor, 'LARGE', large)
    const its = await shared([])
    expect((await its.of(editor)).env.LARGE === large).toBe(true)
    await save(editor, 'BROKEN', 'will-be-broken-00')
    await w.t.admin`update personal_secrets set value_encrypted = set_byte(value_encrypted, octet_length(value_encrypted) - 1, get_byte(value_encrypted, octet_length(value_encrypted) - 1) # 1) where org_id = ${A()} and name = 'BROKEN'`
    const answer = await its.ask(editor)
    expect([answer.status, JSON.stringify(answer.body).includes('ßß')]).toEqual([503, false])
    // a value of one row under the name of another is not opened either
    await w.t.admin`update personal_secrets a set value_encrypted = b.value_encrypted from personal_secrets b where a.org_id = ${A()} and b.org_id = a.org_id and a.name = 'BROKEN' and b.name = 'LARGE'`
    expect((await its.ask(editor)).status).toBe(503)
  })
})

describe('nobody else', () => {
  test('somebody who only looks on, was never there, left, is locked, or belongs to another organisation gets nothing', async () => {
    const { owner, admin, editor } = people()
    const its = await shared([[owner, 'editor'], [admin, 'viewer']])
    for (const who of [owner, admin, editor]) await save(who, 'MY_KEY', `value-of-${who.userId}`)
    const names = async (who: { userId: string }) => Object.keys((await its.of(who)).env)
    expect(await names(owner)).toEqual(['MY_KEY'])
    expect(await names(admin)).toEqual([])
    expect(await names(ctx.members.B.owner)).toEqual([])
    expect(await names({ userId: crypto.randomUUID() })).toEqual([])
    expect((await its.ask({ userId: 'nobody' })).status).toBe(400)

    // on the list, and not there for a day: a program in the workspace says any person's number, and gets nothing for it
    await connect(its.id, owner, new Date(w.clock.now - 25 * 3_600_000))
    expect(await names(owner)).toEqual([])
    await connect(its.id, owner, new Date(w.clock.now - 3_600_000))
    expect(await names(owner)).toEqual(['MY_KEY'])

    // locked, and let in again
    const was = await its.version()
    await w.t.admin`update users set disabled_at = now() where id = ${owner.userId}`
    expect([await names(owner), (await its.version()) === was]).toEqual([[], false])
    await w.t.admin`update users set disabled_at = null where id = ${owner.userId}`
    expect(await its.version()).toBe(was as string)

    // out of the workspace: gone with the next heartbeat (30 seconds)
    expect((await app.call(editor, 'DELETE', `/api/v1/orgs/${A()}/workspaces/${its.id}/access/${owner.userId}`)).status).toBeLessThan(300)
    expect([await names(owner), (await its.version()) === was]).toEqual([[], false])
    expect(await names(editor)).toEqual(['MY_KEY'])
  })

  test('a browser and an API token do not reach the address of the runners', async () => {
    const { editor } = people()
    await save(editor, 'MY_KEY', 'some-value-0000000')
    const its = await shared([])
    expect((await app.call(editor, 'POST', '/internal/v1/runner/personal-secrets', { person: editor.userId })).status).toBe(404)
    const answer = await app.request('/internal/v1/runner/personal-secrets', { listener: 'internal', method: 'POST', headers: { authorization: 'Bearer nobody', 'content-type': 'application/json' }, body: JSON.stringify({ person: editor.userId }) })
    expect(answer.status).toBe(401)
    expect((await its.of(editor)).env).toEqual({ MY_KEY: 'some-value-0000000' })
  })
})

describe('what a heartbeat says', () => {
  test('another version after each change that somebody\'s commands feel, and the same one without a change', async () => {
    const { owner, admin, editor } = people()
    const its = await shared([[owner, 'editor']])
    const seen = new Set<unknown>()
    const another = async (what: string) => {
      const version = await its.version()
      expect([what, typeof version, seen.has(version)]).toEqual([what, 'string', false])
      seen.add(version)
      expect(await its.version()).toBe(version as string)
    }
    const none = its.registered.personalSecretsVersion
    expect(typeof none).toBe('string')
    seen.add(none)
    expect(await its.version()).toBe(none)
    const mine = await save(owner, 'MY_KEY', 'some-value-0000000')
    await another('a first one')
    await put(owner, 'MY_KEY', { value: 'some-other-value-0', endsAt: new Date(w.clock.now + 600_000).toISOString(), expectedVersion: 1 })
    await another('another value')
    await save(editor, 'MY_KEY', 'of-somebody-else-0')
    await another('of somebody else')
    // of somebody who is not in the workspace, or for another one: nothing here
    const before = await its.version()
    await save(admin, 'MY_KEY', 'of-somebody-outside')
    await save(owner, 'ELSEWHERE', 'for-another-one-00', { everywhere: false, repositoryIds: [(await repository()).id] })
    expect(await its.version()).toBe(before as string)
    await choose({ names: ['NOT_THIS_*'] })
    expect(await its.version()).toBe(none)
    await choose({ names: [] })
    expect(await its.version()).toBe(before as string)
    w.clock.now += 600_000
    await another('one that ended')
    expect((await its.of(owner)).env).toEqual({})
    expect(mine.id).toBeTruthy()
    await choose({ allowed: false })
    expect(await its.version()).toBeUndefined()
    expect((await its.ask(editor)).status).toBe(404)
  })

  test('with the switch off there is nothing: no version, no answer, and the rest of the heartbeat as before', async () => {
    const { editor } = people()
    await save(editor, 'MY_KEY', 'some-value-0000000')
    await turnOwn(false)
    const its = await shared([])
    expect('personalSecretsVersion' in its.registered).toBe(false)
    const off = await its.beat()
    expect('personalSecretsVersion' in off).toBe(false)
    expect((await its.ask(editor)).status).toBe(404)
    await turnOwn(true)
    const { personalSecretsVersion, ...rest } = await its.beat()
    expect(typeof personalSecretsVersion).toBe('string')
    const words = ({ serverTime: _, ...more }: Record<string, unknown>) => Object.keys(more).sort()
    expect(words(rest)).toEqual(words(off))
  })
})

describe('the organisation has the name too', () => {
  test('the person\'s value counts, or the organisation\'s: as it chose', async () => {
    const { editor } = people()
    await ofOrganization('SHARED', 'of-the-organisation')
    await save(editor, 'SHARED', 'of-one-person-00000')
    await save(editor, 'MY_KEY', 'only-of-the-person')
    const its = await shared([])
    expect((await its.of(editor)).env).toEqual({ MY_KEY: 'only-of-the-person', SHARED: 'of-one-person-00000' })
    await choose({ wins: 'organization' })
    expect((await its.of(editor)).env).toEqual({ MY_KEY: 'only-of-the-person' })
    // the name of a secret of this workspace alone counts the same way; one that ended does not
    expect((await app.call(editor, 'PUT', `/api/v1/orgs/${A()}/workspaces/${its.id}/secrets/MY_KEY`, { value: 'of-the-workspace-00', kind: 'env' })).status).toBeLessThan(300)
    expect((await its.of(editor)).env).toEqual({})
    await w.t.admin`update secrets set expires_at = ${new Date(w.clock.now - 1000)} where org_id = ${A()}`
    expect(Object.keys((await its.of(editor)).env).sort()).toEqual(['MY_KEY', 'SHARED'])
  })

  test('what a set of rules leaves out of the workspace is left out of a person\'s too', async () => {
    const { editor } = people()
    await turn(true)
    const repo = await repository()
    const its = await shared([], [repo.id])
    await save(editor, 'TEST_KEY', 'some-value-0000000')
    await save(editor, 'LIVE_KEY', 'other-value-000000')
    expect(Object.keys((await its.of(editor)).env)).toHaveLength(2)
    const before = await its.version()
    const set = await make('Only for tests', { secrets: ['TEST_*'] } as never)
    expect((await give(set, [{ kind: 'repository', id: repo.id }])).status).toBeLessThan(300)
    expect((await its.of(editor)).env).toEqual({ TEST_KEY: 'some-value-0000000' })
    expect(await its.version()).not.toBe(before as string)
    expect((await list()).items.length).toBeGreaterThan(0)
  })
})

describe('beside it', () => {
  test('a person\'s own export has the names, never a value', async () => {
    const { editor } = people()
    await save(editor, 'MY_KEY', 'some-value-0000000')
    const files: Record<string, string> = {}
    let n = 0
    await ownSecretsPart({ db: w.t.db, userId: editor.userId, archive: { addJson: (name: string, content: unknown) => void (files[name] = JSON.stringify(content)) }, count: (_: string, k: number) => void (n += k) } as never)
    expect([Object.keys(files), n]).toEqual([['own-secrets.json'], 1])
    expect(JSON.parse(files['own-secrets.json']!)).toMatchObject([{ orgId: A(), name: 'MY_KEY', everywhere: true }])
    expect(files['own-secrets.json']).not.toContain('some-value')
  })

  test('the rules are a setting that a program reads and writes too, with the version that it saw', async () => {
    const { admin } = people()
    await turnOwn(true, 'cloud.settings_api')
    const at = `/api/v1/orgs/${A()}/config/personal-secrets/org`
    const { body: was } = await app.call(admin, 'GET', at)
    expect(was.value).toEqual({ allowed: true, names: [], wins: 'person' })
    const write = (value: Record<string, unknown>, etag: string) => app.call(admin, 'PATCH', at, { value }, { 'if-match': etag })
    expect((await write({ wins: 'organization' }, was.etag)).status).toBe(200)
    expect((await write({ allowed: false }, was.etag)).status).toBe(412)
    expect((await app.call(admin, 'GET', rules())).body).toMatchObject({ allowed: true, wins: 'organization', version: 1 })
  })
})
