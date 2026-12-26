/**
 * #1505: the changes of one sitting are one line of the list of versions, and a project that is full gives up what lies in the middle of
 * old sittings, and nothing that something names. What a merged pull request, a test report and a release name is tested where they are
 * made: studio-git-requests.integration.ts, needs.integration.ts.
 * Run by `bun run test:platform studio-sittings` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createJobQueue, type OrgTx } from '@nexgile/db'
import { STUDIO_PROJECT_LIMITS as L, StudioSaveConflict, StudioSittingList, StudioVersionList, StudioVersionPutTogether, type StudioFileInput, type StudioMadeBy, type StudioSitting } from '@nexgile/platform-client'
import { auditRows } from '../../../../test/helpers/audit-rows.ts'
import { randomOf } from '../../../../test/helpers/random.ts'
import { orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext } from '../../../../test/helpers/two-orgs.ts'
import { ApiError } from '../../../http/errors.ts'
import { createProject, restoreVersion, saveVersion, type StudioActor, type StudioEnv } from '../service.ts'
import { changesSinceRelease } from '../../releases/editors.ts'
import { cameBack, changedBy } from '../../releases/store.ts'
import { listSittings, makeRoom, WAYS_TO_MAKE_ROOM, type WayToMakeRoom } from '../sittings.ts'
import { changesOf, filesOf, listVersions, readFiles } from '../store.ts'

setDefaultTimeout(120_000)
const MINUTE = 60_000
const DAY = 24 * 60 * MINUTE

let w: OrgsWorld
let c: TwoOrgContext
let env: StudioEnv
let A = ''
/** The time of the changes. That of the sessions stands still, so that nobody is signed out. */
let now = Date.now()
beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'sit')
  A = c.orgA.id
  env = { audit: w.deps.auditSink, now: () => now, queue: createJobQueue(w.t.db) }
}, 180_000)
afterAll(() => w?.close(), 60_000)

const as = (person: Person): StudioActor => ({ userId: person.userId, audit: { type: 'user', id: person.userId }, meta: { requestId: 'req-sit', ip: null, userAgent: null } })
const inA = <T>(fn: (tx: OrgTx) => Promise<T>): Promise<T> => w.t.db.withOrg(A, fn, { name: 'test' })
const file = (path: string, content: string): StudioFileInput => ({ path, content })
const NOTE = 'policies/note.cedar'
/** A project that the owner made an hour before anything else happened. */
const project = async (files: StudioFileInput[] = [file(NOTE, '0')]): Promise<string> => {
  const { id } = await inA((tx) => createProject(env, tx, as(c.members.A.owner), { title: 'Sittings', description: '', files, message: '' }))
  now += 60 * MINUTE
  return id
}
interface Save { who?: Person; madeBy?: StudioMadeBy; files?: StudioFileInput[]; deleted?: string[]; base?: number; after?: number }
let turn = 0
/** The next change, `after` milliseconds after the one before. */
const save = async (id: string, { who = c.members.A.editor, madeBy = 'person', files = [file(NOTE, `turn ${++turn}`)], deleted = [], base, after = 2_000 }: Save = {}): Promise<number> => {
  now += after
  return inA(async (tx) => {
    const at = base ?? (await listVersions(tx, id, null, 1))[0]!.version
    return (await saveVersion(env, tx, as(who), id, { base: at, files, deleted, message: '' }, madeBy)).version.version
  })
}
const several = async (id: string, count: number, options: Save = {}): Promise<number[]> => {
  const made: number[] = []
  for (let n = 0; n < count; n++) made.push(await save(id, options))
  return made
}
const sittings = (id: string): Promise<StudioSitting[]> => inA((tx) => listSittings(tx, id, null, 100))
/** Each line as "first-last", the newest first, with what names its last version. */
const lines = async (id: string): Promise<string[]> => (await sittings(id)).map(({ first, last, marks }) => [first === last.version ? `${first}` : `${first}-${last.version}`, ...marks].join(' '))
const numbers = async (id: string): Promise<number[]> => ((await w.t.admin`select version from studio_versions where project_id = ${id} order by version`) as Array<{ version: number }>).map(({ version }) => version)
const contents = async (id: string, version: number): Promise<Record<string, string>> => Object.fromEntries((await inA((tx) => readFiles(tx, id, version))).map(({ path, content }) => [path, content]))
const refused = async (work: Promise<unknown>): Promise<ApiError> => {
  const error = await work.then(() => null, (e: unknown) => e)
  expect(error).toBeInstanceOf(ApiError)
  return error as ApiError
}
const get = (id: string, rest: string, who: Person = c.members.A.viewer) => w.call(who, 'GET', `/api/v1/orgs/${A}/studio/projects/${id}${rest}`)
const room = (id: string, also: number[] = [], way?: WayToMakeRoom) => inA((tx) => makeRoom(tx, id, new Date(now - DAY), also, way))

const release = (id: string, version: number, state = 'asked') => w.t.admin`
  insert into studio_releases (id, org_id, project_id, project_version, package, version, digest, state, asked_by, asked_at, asked_words)
  values (gen_random_uuid(), ${A}, ${id}, ${version}, ${`p${++turn}`}, '1.0.0', ${'a'.repeat(64)}, ${state}, ${c.members.A.editor.userId}, now(), 'Please')`
const report = (id: string, version: number) => w.t.admin`
  insert into studio_test_reports (id, org_id, project_id, project_version, digest, source, report, added_at) values (gen_random_uuid(), ${A}, ${id}, ${version}, ${'b'.repeat(64)}, 'file', '{}'::bytea, now())`

describe('the lines of the list', () => {
  test('a sitting of 300 changes is one line, and all of them can be read', async () => {
    const id = await project()
    const started = now + 2_000
    await several(id, 300)
    const [sitting, beginning, ...more] = StudioSittingList.parse((await get(id, '/sittings')).body).sittings
    expect(sitting).toMatchObject({ first: 2, before: 1, versions: 300, changes: 300, startedAt: new Date(started).toISOString(), marks: [], last: { version: 301, madeBy: 'person', author: { id: c.members.A.editor.userId }, at: new Date(now).toISOString(), previous: 300, standsFor: 1 } })
    expect([beginning, more]).toMatchObject([{ first: 1, before: null, versions: 1, last: { version: 1, previous: null } }, []])
    const opened = StudioVersionList.parse((await get(id, `/versions?limit=500&before=${sitting!.last.version + 1}`)).body)
    expect([opened.more, opened.versions.filter(({ version }) => version >= sitting!.first).map(({ version }) => version)]).toEqual([false, Array.from({ length: 300 }, (_, index) => 301 - index)])
  })

  test('two people in turns get lines of their own, in the right order', async () => {
    const id = await project()
    const { editor, admin } = c.members.A
    for (const [who, count] of [[editor, 3], [admin, 1], [editor, 1], [admin, 4], [editor, 2]] as const) await several(id, count, { who })
    expect(await lines(id)).toEqual(['11-12', '7-10', '6', '5', '2-4', '1'])
    expect((await sittings(id)).map(({ last }) => last.author!.id)).toEqual([editor, admin, editor, admin, editor, c.members.A.owner].map((who) => who.userId))
  })

  test('two people at the same moment: what was joined stands with the person who saved it', async () => {
    const id = await project([file('agents/a.yaml', 'id: a\n'), file('agents/b.yaml', 'id: b\n')])
    const { editor, admin } = c.members.A
    await save(id, { who: editor, files: [file('agents/a.yaml', 'id: a\ntitle: A\n')], base: 1 })
    await save(id, { who: admin, files: [file('agents/b.yaml', 'id: b\ntitle: B\n')], base: 1 })
    await save(id, { who: admin, files: [file('agents/b.yaml', 'id: b\ntitle: C\n')] })
    expect(await lines(id)).toEqual(['3-4', '2', '1'])
    expect((await inA((tx) => listVersions(tx, id, 4, 1)))[0]).toMatchObject({ version: 3, joined: true, basedOn: 1, previous: 2 })
  })

  test('a pause of ten minutes goes on, a longer one begins a line, and so does another way of changing', async () => {
    const id = await project()
    await several(id, 2)
    await save(id, { after: 10 * MINUTE })
    await save(id, { after: 10 * MINUTE + 1 })
    await several(id, 2, { madeBy: 'assistant' })
    await several(id, 2, { madeBy: 'review' })
    await save(id)
    expect(await lines(id)).toEqual(['10', '8-9', '6-7', '5', '2-4', '1'])
  })

  test('the pages of the list: each line once, also when somebody saves in between', async () => {
    const id = await project()
    const { editor, admin } = c.members.A
    for (let n = 0; n < 5; n++) for (const who of [editor, admin]) await several(id, 2, { who })
    const page = async (before?: number) => StudioSittingList.parse((await get(id, `/sittings?limit=4${before ? `&before=${before}` : ''}`)).body)
    const seen: string[] = []
    let next: number | undefined
    for (let more = true; more; ) {
      const { sittings: some, more: further } = await page(next)
      seen.push(...some.map(({ first, last }) => `${first}-${last.version}`))
      next = some.at(-1)!.first
      more = further
      await save(id)
    }
    expect(seen).toEqual([...Array.from({ length: 10 }, (_, index) => `${20 - 2 * index}-${21 - 2 * index}`), '1-1'])
  })

  test('a person whose account is gone: nobody knows who it was, and their sitting stays one line', async () => {
    const id = await project()
    await several(id, 3)
    await w.t.admin`update studio_versions set created_by = null where project_id = ${id} and version > 1`
    await several(id, 2)
    expect(await lines(id)).toEqual(['5-6', '2-4', '1'])
    expect((await sittings(id))[1]!.last.author).toBeNull()
  })
})

describe('a version that something names', () => {
  /** A sitting from version 2 to 9. */
  const sitting = async (): Promise<string> => {
    const id = await project()
    await several(id, 8)
    expect(await lines(id)).toEqual(['2-9', '1'])
    return id
  }

  test('has a line of its own: a release that is asked for, one that was refused, and a test report', async () => {
    const id = await sitting()
    await release(id, 4)
    await release(id, 6, 'withdrawn')
    await report(id, 6)
    await report(id, 9)
    expect(await lines(id)).toEqual(['9 tests', '7-8', '6 release tests', '5', '4 release', '2-3', '1'])
  })

  test('has one also when it came from Git, or when an old version was restored with it', async () => {
    const id = await sitting()
    await w.t.admin`insert into studio_git_commits (org_id, project_id, version, read_commit) values (${A}, ${id}, 5, ${'c'.repeat(40)})`
    // each version that Studio wrote is a commit too, and they stay together
    await w.t.admin`insert into studio_git_commits (org_id, project_id, version, written_commit) select ${A}, ${id}, v, ${'d'.repeat(40)} from generate_series(6, 9) v`
    now += 1_000
    await inA((tx) => restoreVersion(env, tx, as(c.members.A.editor), id, 3, { base: 9, message: '' }))
    await several(id, 2)
    expect(await lines(id)).toEqual(['11-12', '10', '6-9', '5 git', '2-4', '1'])
  })

  test('the words that a person wrote end its line, and stay when there is no room; those that the canvas writes do neither', async () => {
    const id = await project()
    const send = async (message: string, named?: boolean) => {
      now += 2_000
      const base = (await numbers(id)).at(-1)!
      const { status } = await w.call(c.members.A.editor, 'POST', `/api/v1/orgs/${A}/studio/projects/${id}/versions`, { base, files: [file(NOTE, `turn ${++turn}`)], message, ...(named !== undefined && { named }) })
      expect(status).toBe(200)
    }
    // each with a different content, so each is a version: 2 to 9
    for (const [message, named] of [['A step was moved'], ['A step was moved', false], ['The board asked for it', true], ['A step was moved'], ['', true], ['A step was moved'], ['A step was moved'], ['A step was moved']] as const) await send(message, named)
    expect(await lines(id)).toEqual(['5-9', '2-4', '1'])
    const [, words] = StudioSittingList.parse((await get(id, '/sittings')).body).sittings
    expect(words!.last).toMatchObject({ version: 4, message: 'The board asked for it' })
    await send('And the auditor too', true)
    // a second one right after it is a line of its own, and a report does not bring the two together
    await send('And the auditor again', true)
    await report(id, 2)
    expect(await lines(id)).toEqual(['11', '5-10', '3-4', '2 tests', '1'])
    now += 2 * DAY
    await room(id)
    expect(await numbers(id)).toEqual([1, 2, 3, 4, 5, 10, 11])
    expect(await lines(id)).toEqual(['11', '5-10', '3-4', '2 tests', '1'])
  })

  test('a comparison ends its lines and writes once; what a single version changed splits nothing, and both stay', async () => {
    const id = await sitting()
    expect((await get(id, '/compare?from=5&to=6')).status).toBe(200)
    expect((await get(id, '/compare?to=1')).status).toBe(200)
    // the same one twice is no comparison either
    expect((await get(id, '/compare?from=5&to=5')).status).toBe(200)
    // nor is going back by one
    expect((await get(id, '/compare?from=6&to=5')).status).toBe(200)
    expect(await lines(id)).toEqual(['2-9', '1'])
    expect((await get(id, '/compare?from=8&to=3')).status).toBe(200)
    expect(await lines(id)).toEqual(['9', '4-8 comparison', '2-3 comparison', '1'])
    const kept = async () => (await w.t.admin`select version, kept_for, xmin::text as written from studio_versions where project_id = ${id} and kept_for <> '{}' order by version`) as Array<{ version: number; kept_for: string[]; written: string }>
    const before = await kept()
    expect(before.map(({ version, kept_for }) => [version, ...kept_for])).toEqual([[1, 'step'], [3, 'comparison'], [5, 'step'], [6, 'step'], [8, 'comparison']])
    for (const query of ['from=8&to=3', 'from=3&to=8', 'from=5&to=6']) expect((await get(id, `/compare?${query}`)).status).toBe(200)
    expect(await kept()).toEqual(before)
    now += 2 * DAY
    expect(await room(id)).toMatchObject({ versions: 1 })
    // 4 and 7 were in the middle; 7 lies between two that stay
    expect(await numbers(id)).toEqual([1, 2, 3, 4, 5, 6, 8, 9])
  })
})

describe('room for new versions', () => {
  test('whatever a sitting did, each version that stays has the same files, and says what changed since the one before it', async () => {
    const paths = ['agents/a.yaml', 'agents/b.yaml', 'policies/c.cedar', 'policies/d.cedar', 'skills/e/SKILL.md']
    // the same numbers in every run
    let seed = 1505
    const random = (below: number): number => (seed = (seed * 48271) % 2147483647) % below
    const text = (path: string): string => { const n = random(4); return path.endsWith('.yaml') ? `id: ${n}\n` : path.endsWith('.md') ? `---\nname: e\ndescription: ${n}\n---\n` : 'x'.repeat(n * 100) }
    for (let round = 0; round < 6; round++) {
      const id = await project(paths.slice(0, 3).map((path) => file(path, text(path))))
      for (let n = 0; n < 60; n++) {
        const path = paths[random(paths.length)]!
        const isThere = path in (await contents(id, (await numbers(id)).at(-1)!))
        await save(id, { who: random(12) === 0 ? c.members.A.admin : c.members.A.editor, ...(isThere && random(3) === 0 ? { files: [], deleted: [path] } : { files: [file(path, text(path))] }) })
      }
      const before = await numbers(id)
      const states = new Map<number, Record<string, string>>()
      for (const version of before) states.set(version, await contents(id, version))
      const shown = await lines(id)
      const total = (list: StudioSitting[]) => list.map(({ first, last, changes }) => `${first}-${last.version}: ${changes}`)
      const counted = total(await sittings(id))
      const also = before.filter(() => random(10) === 0)
      now += 2 * DAY
      const made = await room(id, also)

      const after = await numbers(id)
      const ends = (await sittings(id)).flatMap(({ first, last }) => [first, last.version])
      expect(after).toEqual(before.filter((version) => ends.includes(version) || also.includes(version)))
      expect([made.versions, made.versions > 20]).toEqual([before.length - after.length, true])
      expect([await lines(id), total(await sittings(id))]).toEqual([shown, counted])
      for (const [index, version] of after.entries()) {
        const [was, is] = [index === 0 ? {} : states.get(after[index - 1]!)!, states.get(version)!]
        expect([version, await contents(id, version)]).toEqual([version, is])
        const changed = [...new Set([...Object.keys(was), ...Object.keys(is)])].filter((path) => was[path] !== is[path]).sort()
        expect([version, (await inA((tx) => changesOf(tx, id, version))).map(({ path, change }) => `${path} ${change}`)]).toEqual([version, changed.map((path) => `${path} ${!(path in was) ? 'added' : !(path in is) ? 'deleted' : 'changed'}`)])
        const [row] = await inA((tx) => listVersions(tx, id, version + 1, 1))
        expect(row).toMatchObject({ version, changedCount: changed.length, previous: after[index - 1] ?? null, basedOn: after[index - 1] ?? null, standsFor: before.indexOf(version) - (index === 0 ? -1 : before.indexOf(after[index - 1]!)) })
      }
      const [sums] = (await w.t.admin`select p.stored_bytes::int as said, (select sum(size_bytes)::int from studio_files where project_id = p.id) as is from studio_projects p where id = ${id}`) as Array<{ said: number; is: number }>
      expect(sums!.said).toBe(sums!.is)
      // nothing is left to take, and the next change is saved as before
      expect(await room(id, also)).toEqual({ versions: 0, bytes: 0 })
      expect(await save(id)).toBe(before.at(-1)! + 1)
    }
  })

  test('nothing goes that anything names: a map, a try, a draft of the assistant, its note, Git, a joined and a restored version', async () => {
    const id = await project()
    await several(id, 20)
    const { userId } = c.members.A.editor
    const chat = Bun.randomUUIDv7()
    await w.t.admin`insert into studio_maps (org_id, project_id, version) values (${A}, ${id}, 0)`
    await w.t.admin`insert into studio_map_decisions (id, org_id, project_id, kind, entry_id, decision, revision, version) values (gen_random_uuid(), ${A}, ${id}, 'rule', 'r', 'approve', 1, 4)`
    await w.t.admin`insert into studio_chats (id, org_id, project_id, user_id, title) values (${chat}, ${A}, ${id}, ${userId}, 'A chat')`
    await w.t.admin`insert into studio_drafts (org_id, chat_id, base_version, revision, files) values (${A}, ${chat}, 6, 1, '[]')`
    await w.t.admin`insert into studio_chat_messages (id, org_id, chat_id, role, note) values (gen_random_uuid(), ${A}, ${chat}, 'note', ${{ kind: 'accepted', version: 8, files: [] }}::jsonb)`
    const runtime = Bun.randomUUIDv7()
    await w.t.admin`insert into studio_runtimes (id, org_id, name, created_at) values (${runtime}, ${A}, ${`Runtime ${++turn}`}, now())`
    await w.t.admin`
      insert into studio_runtime_orders (id, org_id, runtime_id, kind, link, area, project_id, project_version, order_encrypted, created_at, expires_at)
      values (gen_random_uuid(), ${A}, ${runtime}, 'try', 1, 'main', ${id}, 10, '\\x00', now(), now())`
    await w.t.admin`insert into studio_git_commits (org_id, project_id, version, within) values (${A}, ${id}, 2, 12)`
    await w.t.admin`update studio_versions set joined = true, based_on = 14 where project_id = ${id} and version = 21`
    await w.t.admin`update studio_versions set restored_from = 16 where project_id = ${id} and version = 19`
    now += 2 * DAY
    expect(await lines(id)).toEqual(['20-21', '19', '2-18', '1'])
    expect(await room(id)).toMatchObject({ versions: 8 })
    expect(await numbers(id)).toEqual([1, 2, 4, 6, 8, 10, 12, 14, 16, 18, 19, 20, 21])
    expect(await lines(id)).toEqual(['20-21', '19', '2-18', '1'])
  })

  test('a long sitting stays one line when its middle is gone, although its ends are hours apart now', async () => {
    const id = await project()
    await several(id, 12, { after: 9 * MINUTE })
    now += 2 * DAY
    expect(await room(id)).toMatchObject({ versions: 10 })
    expect(await sittings(id)).toMatchObject([{ first: 2, last: { version: 13, standsFor: 11 }, versions: 2, changes: 12 }, { first: 1, versions: 1, changes: 1 }])
    // what comes a day later is another sitting, also of the same person
    await save(id)
    expect(await lines(id)).toEqual(['14', '2-13', '1'])
  })

  test('one that stands for others can go too once nothing names it, and no change is left out of the count', async () => {
    const id = await project()
    await several(id, 11)
    await report(id, 6)
    now += 2 * DAY
    await room(id)
    // the report ends the line before it and has one of its own
    expect((await sittings(id)).map(({ last: { version }, changes }) => [version, changes])).toEqual([[12, 6], [6, 1], [5, 4], [1, 1]])
    expect(await numbers(id)).toEqual([1, 2, 5, 6, 7, 12])
    await w.t.admin`delete from studio_test_reports where project_id = ${id}`
    await room(id)
    expect(await numbers(id)).toEqual([1, 2, 12])
    expect(await sittings(id)).toMatchObject([{ first: 2, last: { version: 12, standsFor: 10 }, versions: 2, changes: 11 }, { changes: 1 }])
  })

  test('whose words came in with a version that went is still known, so none of them approves the release', async () => {
    const id = await project()
    const made = await several(id, 6)
    const [other, third] = [c.members.A.admin.userId, c.members.A.owner.userId]
    await w.t.admin`update studio_versions set written_by = array[${other}, null]::uuid[] where project_id = ${id} and version = ${made[1]!}`
    await w.t.admin`update studio_versions set written_by = array[${other}, ${third}]::uuid[] where project_id = ${id} and version = ${made[2]!}`
    now += 2 * DAY
    await room(id)
    const rows = (await w.t.admin`select version, to_jsonb(written_by) as by from studio_versions where project_id = ${id} order by version`) as Array<{ version: number; by: Array<string | null> }>
    expect(rows.map(({ version }) => version)).toEqual([1, 2, 7])
    expect(rows.map(({ by }) => [...by].sort())).toEqual([[], [], [other, third, null].sort()])
  })

  test('a sitting that ended less than a day ago stays as it is, and so does the one before when it has only two versions', async () => {
    const id = await project()
    await several(id, 2)
    await several(id, 5, { after: 11 * MINUTE })
    await several(id, 5)
    now += DAY - 1
    expect(await room(id)).toEqual({ versions: 0, bytes: 0 })
    now += 2
    expect((await room(id)).versions).toBeGreaterThan(0)
  })

  /** A project with `count` versions: sittings of 100, each of another day, with one changed file in each version. */
  const large = async (count: number): Promise<string> => {
    const id = await project([])
    await w.t.admin`
      insert into studio_versions (org_id, project_id, version, made_by, created_by, created_at, based_on, file_count, size_bytes, changed_count)
      select ${A}, ${id}, v, 'person', ${c.members.A.editor.userId}, ${new Date(now)}::timestamptz - make_interval(days => (${count} - v) / 100 + 2) + make_interval(secs => v % 100), v - 1, 1, 1, 1 from generate_series(2, ${count}) v`
    await w.t.admin`
      insert into studio_files (org_id, project_id, path, from_version, to_version, content, sha256, size_bytes)
      select ${A}, ${id}, ${NOTE}, v, nullif(v + 1, ${count + 1}), (v % 10)::text, encode(sha256((v % 10)::text::bytea), 'hex'), 1 from generate_series(2, ${count}) v`
    await w.t.admin`update studio_projects set version = ${count}, file_count = 1, size_bytes = 1, stored_bytes = ${count - 1} where id = ${id}`
    return id
  }

  test('a project with 5,000 versions takes the next change, says so once in the audit log, and has everything that is named', async () => {
    const id = await large(L.versions)
    // in the middle of the oldest sittings
    await release(id, 50)
    await report(id, 60)
    expect((await get(id, '/compare?from=20&to=30')).status).toBe(200)
    const named = [20, 30, 50, 60]
    const states = new Map(await Promise.all(named.map(async (version) => [version, await contents(id, version)] as const)))
    const before = performance.now()
    expect(await save(id)).toBe(L.versions + 1)
    expect(performance.now() - before).toBeLessThan(5_000)
    const left = await numbers(id)
    expect(left).toHaveLength(L.versions - 500 + 1)
    for (const version of named) expect([version, left.includes(version), await contents(id, version)]).toEqual([version, true, states.get(version)!])
    const rows = (await auditRows(w.t.admin, A, 'studio.versions.put_together')).filter((row) => row.target_id === id)
    expect(rows.map(({ details, actor_type }) => ({ details, actor_type }))).toEqual([{ details: { versions: 500, left: L.versions - 500, freedBytes: 500 }, actor_type: 'system' }])
    // the next ones need no room again
    await several(id, 3)
    expect((await auditRows(w.t.admin, A, 'studio.versions.put_together')).filter((row) => row.target_id === id)).toHaveLength(1)
    // the numbers go on above 5,000, everywhere
    expect((await get(id, `/versions/${L.versions + 4}/package`)).status).toBe(200)
    expect((await get(id, `/compare?from=${L.versions}&to=${L.versions + 4}`)).status).toBe(200)
  })

  test('one that is full of versions that all have to stay refuses the next one, and loses nothing', async () => {
    const id = await large(L.versions)
    await w.t.admin`
      insert into studio_releases (id, org_id, project_id, project_version, package, version, digest, state, asked_by, asked_at, asked_words)
      select gen_random_uuid(), ${A}, ${id}, v, 'many', v || '.0.0', ${'a'.repeat(64)}, 'withdrawn', ${c.members.A.editor.userId}, now(), 'Please' from generate_series(1, ${L.versions}) v`
    const before = performance.now()
    expect((await refused(save(id))).details).toEqual({ limit: 'studio_versions_per_project', max: L.versions })
    expect(performance.now() - before).toBeLessThan(5_000)
    expect(await numbers(id)).toHaveLength(L.versions)
    expect(await contents(id, 77)).toEqual({ [NOTE]: '7' })
  })

  test('one whose versions are all of the last 24 hours refuses the next one, and takes it a day later', async () => {
    const id = await large(L.versions)
    await w.t.admin`update studio_versions set created_at = ${new Date(now)}::timestamptz - make_interval(mins => (${L.versions} - version) / 5) where project_id = ${id}`
    expect((await refused(save(id))).details).toEqual({ limit: 'studio_versions_per_project', max: L.versions })
    expect(await numbers(id)).toHaveLength(L.versions)
    now += DAY
    expect(await save(id)).toBe(L.versions + 1)
  })

  /** What a project is full of that had no version in the middle of a sitting which nothing names, and how it makes room then. */
  const FULL: Array<{ of: string; takes: WayToMakeRoom; make(id: string): Promise<unknown> }> = [
    { of: 'the changes of two people in turns', takes: 'hours', make: (id) => w.t.admin`update studio_versions set created_by = ${c.members.A.admin.userId} where project_id = ${id} and version % 2 = 0` },
    { of: 'approvals of single entries of the map', takes: 'hours', make: async (id) => {
      await w.t.admin`insert into studio_maps (org_id, project_id, version) values (${A}, ${id}, 0)`
      await w.t.admin`
        insert into studio_map_decisions (id, org_id, project_id, kind, entry_id, decision, revision, version)
        select gen_random_uuid(), ${A}, ${id}, 'rule', 'r' || v, 'approve', 1, v from generate_series(1, ${L.versions}) v`
    } },
    { of: 'what came from Git', takes: 'linked_days', make: async (id) => {
      await w.t.admin`update studio_versions set made_by = 'git', created_by = null where project_id = ${id}`
      await w.t.admin`insert into studio_git_commits (org_id, project_id, version, read_commit) select ${A}, ${id}, v, encode(sha256(v::text::bytea), 'hex') from generate_series(2, ${L.versions}) v`
    } },
    { of: 'versions that somebody looked at one by one', takes: 'linked_days', make: (id) => w.t.admin`update studio_versions set kept_for = '{comparison,step}' where project_id = ${id}` },
    { of: 'versions with words of a person', takes: 'months', make: (id) => w.t.admin`update studio_versions set kept_for = '{words}' where project_id = ${id}` },
  ]
  for (const { of, takes, make } of FULL) {
    test(`a project with 5,000 versions that is full of ${of} takes the next change`, async () => {
      const id = await large(L.versions)
      await make(id)
      for (const way of WAYS_TO_MAKE_ROOM.slice(0, WAYS_TO_MAKE_ROOM.indexOf(takes))) expect([way, await room(id, [], way)]).toEqual([way, { versions: 0, bytes: 0 }])
      const before = performance.now()
      expect(await save(id)).toBe(L.versions + 1)
      expect(performance.now() - before).toBeLessThan(5_000)
      expect(await numbers(id)).toHaveLength(L.versions - 500 + 1)
      const [rows] = [(await auditRows(w.t.admin, A, 'studio.versions.put_together')).filter((row) => row.target_id === id)]
      expect(rows.map(({ details }) => details)).toMatchObject([{ versions: 500, left: L.versions - 500 }])
    })
  }

  test('however a project makes room, everybody who wrote something that nobody has released yet is still known, and every file is as it was', async () => {
    const PATHS = [NOTE, 'agents/a.yaml', 'ontology/rules/r.yaml'] as const
    const people = [c.members.A.editor, c.members.A.admin, c.members.A.owner]
    /** Whoever is named here approves no release of that version. */
    const writers = async (id: string, released: number[], upTo: number): Promise<{ who: string[]; only: string[] }> => {
      const [by, back] = await inA((tx) => Promise.all([changedBy(tx, id, upTo), cameBack(tx, id, upTo)]))
      const named = (entries: typeof back): string[] => [...new Set(changesSinceRelease(by, released.filter((version) => version < upTo), upTo, entries).map(({ userId }) => `${userId}`))].sort()
      // `only`: who is known only because an entry of the map came back that somebody had taken out before the last release
      const [who, without] = [named(back), named([])]
      return { who, only: who.filter((one) => !without.includes(one)) }
    }
    let [cameBackAgain, went, others] = [0, 0, 0]
    for (let run = 1; run <= 12; run++) {
      const random = randomOf(run)
      const id = await project()
      await w.t.admin`insert into studio_maps (org_id, project_id, version) values (${A}, ${id}, 0)`
      const released: number[] = []
      let newest = 1
      for (let n = 0; n < 45; n++) {
        now += random.one([MINUTE, 5 * MINUTE, 40 * MINUTE, 5 * 60 * MINUTE, DAY, 9 * DAY])
        const [who, path] = [random.one(people), run % 2 === 0 ? 'ontology/rules/r.yaml' : random.one(PATHS)]
        const isThere = path in (await contents(id, newest))
        const what = random.one([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11])
        if (what === 0 && newest > 3) newest = await inA(async (tx) => (await restoreVersion(env, tx, as(who), id, random.one(await numbers(id)), { base: newest, message: '' })).version.version)
        else if (what === 1 || (run % 2 === 0 && what === 2)) await release(id, newest, 'withdrawn').then(() => released.push(newest))
        else if (isThere && what < 5) newest = await save(id, { who, files: [], deleted: [path] })
        else {
          const isReview = path === 'ontology/rules/r.yaml'
          const words = isReview ? [random.one(people).userId] : []
          const content = path.endsWith('.yaml') ? `id: ${n}\n` : `turn ${n}`
          newest = await inA(async (tx) => (await saveVersion(env, tx, as(who), id, { base: newest, files: [file(path, content)], deleted: [], message: '' }, isReview ? 'review' : 'person', words)).version.version)
          if (isReview) await w.t.admin`insert into studio_map_decisions (id, org_id, project_id, kind, entry_id, decision, revision, version) values (gen_random_uuid(), ${A}, ${id}, 'rule', 'r', 'approve', 1, ${newest})`
        }
      }
      const ends = [...released, newest]
      const before = await Promise.all(ends.map((end) => writers(id, released, end)))
      const states = new Map(await Promise.all((await numbers(id)).map(async (version) => [version, await contents(id, version)] as const)))
      now += 40 * DAY
      for (const way of WAYS_TO_MAKE_ROOM) {
        went += (await room(id, [], way)).versions
        for (const [index, end] of ends.entries()) {
          const [was, is] = [before[index]!, await writers(id, released, end)]
          expect([run, way, end, was.who.filter((one) => !is.who.includes(one))]).toEqual([run, way, end, []])
          // where an entry came back, everybody counts whose change went into the version that had written it: rather one too many than one too few
          if (was.only.length === 0 && is.only.length === 0) expect([run, way, end, is.who]).toEqual([run, way, end, was.who])
          cameBackAgain += was.only.length
        }
        for (const version of await numbers(id)) expect([run, way, version, await contents(id, version)]).toEqual([run, way, version, states.get(version)!])
      }
      for (const row of await inA((tx) => listVersions(tx, id, null, 100))) {
        others += Number(row.withOthers)
        expect([run, row.version, row.basedOn === null || states.has(row.basedOn)]).toEqual([run, row.version, true])
      }
      const [sums] = (await w.t.admin`select p.stored_bytes::int as said, (select sum(size_bytes)::int from studio_files where project_id = p.id) as is from studio_projects p where id = ${id}`) as Array<{ said: number; is: number }>
      expect(sums!.said).toBe(sums!.is)
      expect(await save(id, { files: [file(NOTE, 'the end')] })).toBe(newest + 1)
    }
    // each of these did happen
    expect([went > 150, cameBackAgain > 0, others > 20]).toEqual([true, true, true])
  })

  test('entries of the map that were taken out within the hour: their authors stay known, and the project makes room all the same', async () => {
    const id = await large(L.versions)
    const [ben, mia] = [c.members.A.editor.userId, c.members.A.admin.userId]
    // each even version approves an entry that Ben wrote, and the next one takes it out again
    await w.t.admin`update studio_versions set made_by = 'review', created_by = ${mia}, written_by = array[${ben}]::uuid[] where project_id = ${id} and version > 1 and version % 2 = 0`
    await w.t.admin`
      insert into studio_files (org_id, project_id, path, from_version, to_version, content, sha256, size_bytes)
      select ${A}, ${id}, 'ontology/rules/r' || v || '.yaml', v, v + 1, 'id: r' || v, encode(sha256(v::text::bytea), 'hex'), 1 from generate_series(2, ${L.versions - 2}, 2) v`
    expect(await save(id)).toBe(L.versions + 1)
    expect((await numbers(id)).length).toBeLessThan(L.versions - 240)
    let went = 250
    for (let round = await room(id, [], 'hours'); round.versions > 0; round = await room(id, [], 'hours')) went += round.versions
    const rows = (await w.t.admin`
      select count(*)::int as entries, count(*) filter (where ${ben} = any(v.written_by))::int as known from studio_files f join studio_versions v on v.org_id = f.org_id and v.project_id = f.project_id and v.version = f.from_version
      where f.project_id = ${id} and f.path like 'ontology/%'`) as Array<{ entries: number; known: number }>
    expect(rows).toEqual([{ entries: L.versions / 2 - 1, known: L.versions / 2 - 1 }])
    expect(went).toBeGreaterThan(2_400)
  })

  test('two people in turns: the last version of each hour is left, then of each day and of each month, and links hold until the last ways', async () => {
    const [ben, mia] = [c.members.A.editor, c.members.A.admin]
    now = Date.UTC(new Date(now).getUTCFullYear() + 1, 0, 30, 9)
    const id = await project()
    // 30 and 31 January and 2 February, from 10 until 12 o'clock each day, a change every 15 minutes by one and then the other: 3 × 9 versions
    for (const [day, start] of [[0, 2], [1, 11], [3, 20]] as const) {
      now = Date.UTC(new Date(now).getUTCFullYear(), 0, 30 + day, 9, 45)
      for (let n = 0; n < 9; n++) expect(await save(id, { who: n % 2 === 0 ? ben : mia, after: 15 * MINUTE })).toBe(start + n)
    }
    await w.t.admin`update studio_versions set kept_for = '{comparison}' where project_id = ${id} and version = 4`
    await w.t.admin`update studio_versions set kept_for = '{words}', message = 'The letter is shorter' where project_id = ${id} and version = 13`
    await w.t.admin`update studio_versions set joined = true, based_on = 6 where project_id = ${id} and version = 10`
    await release(id, 12)
    now += 40 * DAY
    expect((await lines(id)).length).toBe(28)
    expect(await room(id)).toEqual({ versions: 0, bytes: 0 })

    // 10:00 to 10:45 are 2 to 5, 11:00 to 11:45 are 6 to 9, 12:00 is 10
    expect(await room(id, [], 'hours')).toMatchObject({ versions: 14 })
    expect(await numbers(id)).toEqual([1, 4, 5, 6, 9, 10, 12, 13, 14, 18, 19, 23, 27, 28])
    const [five] = await inA((tx) => listVersions(tx, id, 6, 1))
    expect(five).toMatchObject({ version: 5, previous: 4, basedOn: 4, standsFor: 1, withOthers: false, joined: false })
    const [nine] = await inA((tx) => listVersions(tx, id, 10, 1))
    expect(nine).toMatchObject({ version: 9, previous: 6, basedOn: 6, standsFor: 3, withOthers: true, createdBy: mia.userId })
    // each of them has its own line now, whoever made it
    expect((await lines(id)).slice(0, 3)).toEqual(['28', '27', '23'])
    expect(await room(id)).toEqual({ versions: 0, bytes: 0 })
    expect(await room(id, [], 'hours')).toEqual({ versions: 0, bytes: 0 })

    await room(id, [], 'days')
    expect(await numbers(id)).toEqual([1, 4, 6, 10, 12, 13, 19, 28])
    await room(id, [], 'linked_days')
    expect(await numbers(id)).toEqual([1, 10, 12, 13, 19, 28])
    // what it was joined with went into itself, so it stands on the one before now
    expect((await inA((tx) => listVersions(tx, id, 11, 1)))[0]).toMatchObject({ version: 10, joined: true, basedOn: 1, previous: 1, standsFor: 9, withOthers: true })
    await room(id, [], 'months')
    expect(await numbers(id)).toEqual([1, 12, 19, 28])
    expect((await inA((tx) => listVersions(tx, id, null, 9))).map(({ version, standsFor, withOthers }) => [version, standsFor, withOthers])).toEqual([[28, 9, true], [19, 7, true], [12, 11, true], [1, 1, false]])
    expect(await lines(id)).toEqual(['28', '19', '12 release', '1'])
    // whoever has a link to one that went hears where its changes are
    const gone = await get(id, '/versions/13')
    expect([gone.status, StudioVersionPutTogether.parse((gone.body as { error: { details: unknown } }).error.details)]).toEqual([404, { reason: 'put_together', into: 19 }])
  })


  test('the bytes of all versions make room too, as much as the change needs', async () => {
    const id = await large(300)
    // no row says so many bytes, so the sum is only a number here: 298 versions less than two sittings of 100 can give up
    await w.t.admin`update studio_projects set stored_bytes = ${L.storedBytes - 2} where id = ${id}`
    expect(await save(id, { files: [file(NOTE, 'abc')] })).toBe(301)
    const [row] = (await w.t.admin`select stored_bytes::int as bytes from studio_projects where id = ${id}`) as Array<{ bytes: number }>
    expect(row!.bytes).toBeLessThan(L.storedBytes - 200)
    // more than all of it: refused, and nothing is gone
    const count = (await numbers(id)).length
    await w.t.admin`update studio_projects set stored_bytes = ${L.storedBytes - 2} where id = ${id}`
    expect((await refused(save(id, { files: [file(NOTE, 'x'.repeat(1_000))] }))).details).toEqual({ limit: 'studio_stored_bytes', max: L.storedBytes })
    expect(await numbers(id)).toHaveLength(count)
  })

  test('the bytes of what two people changed in turns make room too, one way after the other, until the change fits', async () => {
    const id = await large(300)
    await w.t.admin`update studio_versions set created_by = ${c.members.A.admin.userId} where project_id = ${id} and version % 2 = 0`
    expect(await room(id)).toEqual({ versions: 0, bytes: 0 })
    await w.t.admin`update studio_projects set stored_bytes = ${L.storedBytes - 2} where id = ${id}`
    expect(await save(id, { files: [file(NOTE, 'abc')] })).toBe(301)
    // the last one of each of the three days is left, the first one and the new one
    expect(await numbers(id)).toHaveLength(5)
    const [row] = (await w.t.admin`select stored_bytes::int as bytes from studio_projects where id = ${id}`) as Array<{ bytes: number }>
    expect(row!.bytes).toBeLessThan(L.storedBytes - 250)
  })

  test('two saves at the same moment make the room once', async () => {
    const id = await large(L.versions)
    const both = await Promise.all([file('policies/one.cedar', '1'), file('policies/two.cedar', '2')].map((one) => save(id, { files: [one], base: L.versions, after: 0 })))
    expect(both.sort()).toEqual([L.versions + 1, L.versions + 2])
    expect(await contents(id, L.versions + 2)).toMatchObject({ 'policies/one.cedar': '1', 'policies/two.cedar': '2' })
    expect((await auditRows(w.t.admin, A, 'studio.versions.put_together')).filter((row) => row.target_id === id)).toHaveLength(1)
  })

  test('a change on an old version from the middle of a sitting, while the project is full, is joined, and what it was made on stays', async () => {
    const id = await large(L.versions)
    expect(await save(id, { base: 30, files: [file('agents/b.yaml', 'id: b\n')] })).toBe(L.versions + 1)
    const left = await numbers(id)
    expect([left.length, left.includes(29), left.includes(30), left.includes(31)]).toEqual([L.versions - 500 + 1, false, true, false])
    expect((await inA((tx) => listVersions(tx, id, null, 1)))[0]).toMatchObject({ joined: true, basedOn: 30 })
    expect(await contents(id, 30)).toEqual({ [NOTE]: '0' })
    expect(await contents(id, L.versions + 1)).toEqual({ [NOTE]: '0', 'agents/b.yaml': 'id: b\n' })
  })

  test('restoring an old version from the middle of a sitting, while the project is full, brings its files and keeps it', async () => {
    const id = await large(L.versions)
    const was = await contents(id, 77)
    await inA((tx) => restoreVersion(env, tx, as(c.members.A.editor), id, 77, { base: L.versions, message: '' }))
    expect(await contents(id, L.versions + 1)).toEqual(was)
    expect(await contents(id, 77)).toEqual(was)
    expect((await numbers(id)).filter((version) => version > 70 && version < 80)).toEqual([77])
  })
})

describe('a version that was put together with others', () => {
  const thinned = async (): Promise<string> => {
    const id = await project([file('agents/a.yaml', 'id: a\ntitle: A\nmodel: m\n'), file('agents/b.yaml', 'id: b\n')])
    for (const title of ['B', 'C', 'D', 'E']) await save(id, { files: [file('agents/a.yaml', `id: a\ntitle: ${title}\nmodel: m\n`)] })
    now += 2 * DAY
    expect(await room(id)).toMatchObject({ versions: 2 })
    expect(await numbers(id)).toEqual([1, 2, 5])
    return id
  }

  test('is 404 at each route, with the version that has its changes; one that never was is not', async () => {
    const id = await thinned()
    for (const rest of ['/versions/3', '/versions/3/files', '/versions/3/package', '/versions/3/file?path=agents%2Fa.yaml', '/compare?from=3&to=5', '/compare?from=1&to=4', '/compare?to=4']) {
      const { status, body } = await get(id, rest)
      expect([rest, status, StudioVersionPutTogether.parse((body as { error: { details: unknown } }).error.details)]).toEqual([rest, 404, { reason: 'put_together', into: 5 }])
    }
    const never = await get(id, '/versions/6')
    expect([never.status, (never.body as { error: { details?: { reason?: string } } }).error.details?.reason]).toEqual([404, undefined])
    expect((await w.call(c.members.A.editor, 'POST', `/api/v1/orgs/${A}/studio/projects/${id}/versions/3/restore`, { base: 5 })).status).toBe(404)
  })

  test('a page with a change on it is asked to put it onto the newest one, and nothing is taken back without a word', async () => {
    const id = await thinned()
    // the page still says what version 3 said about the title, and changes the model
    const error = await refused(save(id, { base: 3, files: [file('agents/a.yaml', 'id: a\ntitle: C\nmodel: n\n'), file('agents/b.yaml', 'id: b\n')], deleted: ['agents/none.yaml'] }))
    expect([error.code, StudioSaveConflict.parse(error.details)]).toEqual(['conflict', { reason: 'same_place_changed', base: 3, currentVersion: 5, conflicts: [{ file: 'agents/a.yaml', path: [], what: 'file' }], total: 1 }])
    // a file that would go, although the page may not know what it says now
    const deleting = await refused(save(id, { base: 3, files: [], deleted: ['agents/a.yaml'] }))
    expect(StudioSaveConflict.parse(deleting.details)).toMatchObject({ conflicts: [{ file: 'agents/a.yaml', path: [], what: 'file' }], total: 1 })
    // what the newest version says already is no change, and neither is a file less that it does not have
    expect(await inA((tx) => saveVersion(env, tx, as(c.members.A.editor), id, { base: 3, files: [file('agents/a.yaml', 'id: a\ntitle: E\nmodel: m\n')], deleted: ['agents/none.yaml'], message: '' }))).toMatchObject({ saved: false, version: { version: 5 } })
    expect(await numbers(id)).toEqual([1, 2, 5])
  })

  test('its files are those of the version before it for whoever only counts numbers', async () => {
    const id = await thinned()
    expect((await inA((tx) => filesOf(tx, id, 4))).map(({ sha256 }) => sha256)).toEqual((await inA((tx) => filesOf(tx, id, 2))).map(({ sha256 }) => sha256))
  })
})
