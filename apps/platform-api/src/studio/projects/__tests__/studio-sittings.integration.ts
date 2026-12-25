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
import { orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext } from '../../../../test/helpers/two-orgs.ts'
import { ApiError } from '../../../http/errors.ts'
import { createProject, restoreVersion, saveVersion, type StudioActor, type StudioEnv } from '../service.ts'
import { listSittings, makeRoom } from '../sittings.ts'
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
const room = (id: string, also: number[] = []) => inA((tx) => makeRoom(tx, id, new Date(now - DAY), also))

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

  /** A project with \`count\` versions: sittings of 100, each of another day, with one changed file in each version. */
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
    await w.t.admin`update studio_versions set kept_for = '{step}' where project_id = ${id}`
    expect((await refused(save(id))).details).toEqual({ limit: 'studio_versions_per_project', max: L.versions })
    expect(await numbers(id)).toHaveLength(L.versions)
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
