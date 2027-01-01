/**
 * STU-2: what a save, a restore and a deletion of a project of Studio do in PostgreSQL, without the routes (studio-projects.integration.ts
 * has those): versions that can be read again byte for byte, changes of several people at the same moment, a place that two people
 * changed, limits, other organisations, the audit rows, the exports' pages and the daily job.
 * Run by `bun run test:platform studio` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { OrgTx } from '@nexgile/db'
import { PACKAGE_LIMITS } from '@nexgile/agent-spec/schema'
import { STUDIO_PROJECT_LIMITS as L, StudioFileProblem, StudioProject, StudioSaveConflict, StudioSaved, StudioVersion, type StudioFileInput } from '@nexgile/platform-client'
import { auditRows } from '../../../../test/helpers/audit-rows.ts'
import { orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext } from '../../../../test/helpers/two-orgs.ts'
import { ApiError } from '../../../http/errors.ts'
import { STUDIO_TABLE_FILES } from '../../../privacy/export-studio-tables.ts'
import type { ExportPartContext } from '../../../privacy/index.ts'
import { studioEnv } from '../../env.ts'
import { studioPersonalPart } from '../../privacy.ts'
import { purgeDeletedProjects } from '../jobs.ts'
import { bringBackProject, createProject, deleteProject, openProject, restoreVersion, saveVersion, updateProject, type StudioActor, type StudioEnv } from '../service.ts'
import { changesOf, filesOf, findProject, listProjects, listVersions, readFiles, versionJson } from '../store.ts'

setDefaultTimeout(60_000)
const DAY = 86_400_000

let w: OrgsWorld
let c: TwoOrgContext
let env: StudioEnv
let A = ''
let B = ''

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'stu2')
  A = c.orgA.id
  B = c.orgB.id
  env = studioEnv(w.deps)
}, 120_000)
afterAll(() => w?.close(), 60_000)

const as = (person: Person): StudioActor => ({ userId: person.userId, audit: { type: 'user', id: person.userId }, meta: { requestId: 'req-stu2', ip: null, userAgent: null } })
/** With a place for large packages, as each request of the routes has one: what is too much for this thread is read on another one meanwhile. */
const inA = <T>(fn: (tx: OrgTx) => Promise<T>): Promise<T> => w.deps.packagePlaces.hold({ orgId: A, userId: null }, () => w.t.db.withOrg(A, fn, { name: 'test' }))
const project = (files: StudioFileInput[] = [], title = 'Invoices') => inA((tx) => createProject(env, tx, as(c.members.A.owner), { title, description: '', files, message: 'The beginning' }))
const save = (id: string, base: number, files: StudioFileInput[], deleted: string[] = [], who: Person = c.members.A.editor, message = '') =>
  inA((tx) => saveVersion(env, tx, as(who), id, { base, files, deleted, message }))
const contents = async (id: string, version: number) => Object.fromEntries((await inA((tx) => readFiles(tx, id, version))).map((file) => [file.path, file.content]))
const refused = async (work: Promise<unknown>): Promise<ApiError> => {
  const error = await work.then(() => null, (e: unknown) => e)
  expect(error).toBeInstanceOf(ApiError)
  return error as ApiError
}
const rows = async (table: 'studio_projects' | 'studio_versions' | 'studio_files', id: string) => {
  const key = table === 'studio_projects' ? w.t.admin`id = ${id}` : w.t.admin`project_id = ${id}`
  return ((await w.t.admin`select count(*)::int as n from ${w.t.admin(table)} where ${key}`) as Array<{ n: number }>)[0]!.n
}

const workflow = (steps: string[]) => `# How an invoice is paid\nid: pay\nsteps:\n${steps.join('')}`
const step = (id: string, title: string) => `  # ${id}\n  - id: ${id}\n    title: ${title}\n    kind: agent\n`

describe('versions', () => {
  test('the limits of a package are those of its format', () => {
    expect([L.files, L.fileBytes, L.packageBytes]).toEqual([PACKAGE_LIMITS.files, PACKAGE_LIMITS.fileBytes, PACKAGE_LIMITS.packageBytes])
  })

  test('each version can be read again byte for byte, and a save stores only what it changed', async () => {
    const odd = '\uFEFF# Umlaute äöü, 发票, 🧾 and a tab\t\r\nid: a\r\n\r\n\r\ntitle: "a \\u0000 as text"   \r\n'
    const started = await project([{ path: 'agents/a.yaml', content: odd }, { path: 'agents/b.yaml', content: 'id: b\n' }, { path: 'policies/empty.cedar', content: '' }])
    expect(StudioProject.parse(started)).toMatchObject({ version: 1, files: 3, sizeBytes: Buffer.byteLength(odd) + 6, createdBy: { id: c.members.A.owner.userId }, deleted: null })

    const states = [await contents(started.id, 1)]
    expect(states[0]).toEqual({ 'agents/a.yaml': odd, 'agents/b.yaml': 'id: b\n', 'policies/empty.cedar': '' })
    const changes: Array<[StudioFileInput[], string[]]> = [
      [[{ path: 'agents/b.yaml', content: 'id: b\ntitle: Second\n' }], []],
      [[{ path: 'agents/c.yaml', content: 'id: c\n' }], ['agents/a.yaml']],
      // a file that was deleted comes back with another text, then goes again
      [[{ path: 'agents/a.yaml', content: 'id: a\n' }], []],
      [[], ['agents/a.yaml', 'agents/b.yaml', 'agents/c.yaml', 'policies/empty.cedar']],
    ]
    for (const [files, deleted] of changes) {
      const base = states.length
      const saved = StudioSaved.parse(await save(started.id, base, files, deleted))
      expect(saved).toMatchObject({ saved: true, joined: null, version: { version: base + 1, basedOn: base, joined: false, madeBy: 'person', author: { id: c.members.A.editor.userId } } })
      const next = { ...states.at(-1)!, ...Object.fromEntries(files.map((file) => [file.path, file.content])) }
      for (const path of deleted) delete next[path]
      states.push(next)
    }
    for (const [index, state] of states.entries()) expect({ version: index + 1, files: await contents(started.id, index + 1) }).toEqual({ version: index + 1, files: state })
    // 3 + 1 + 1 + 1 contents, and none for a deletion
    expect(await rows('studio_files', started.id)).toBe(6)
    expect(await inA((tx) => changesOf(tx, started.id, 1))).toEqual([{ path: 'agents/a.yaml', change: 'added' }, { path: 'agents/b.yaml', change: 'added' }, { path: 'policies/empty.cedar', change: 'added' }])
    expect(await inA((tx) => changesOf(tx, started.id, 2))).toEqual([{ path: 'agents/b.yaml', change: 'changed' }])
    expect(await inA((tx) => changesOf(tx, started.id, 3))).toEqual([{ path: 'agents/a.yaml', change: 'deleted' }, { path: 'agents/c.yaml', change: 'added' }])
    // an empty package is a package
    expect(await inA((tx) => openProject(tx, started.id))).toMatchObject({ version: 5, fileCount: 0, sizeBytes: 0 })
    const listed = (await inA((tx) => listVersions(tx, started.id, null, 50))).map(versionJson)
    expect(listed.map((v) => [StudioVersion.parse(v).version, v.changedFiles, v.files])).toEqual([[5, 4, 0], [4, 1, 4], [3, 2, 3], [2, 1, 3], [1, 3, 3]])
    expect((await inA((tx) => listVersions(tx, started.id, 4, 2))).map((v) => v.version)).toEqual([3, 2])
  })

  test('a save without a difference makes no version, also when it names files that nobody has', async () => {
    const { id } = await project([{ path: 'agents/a.yaml', content: 'id: a\n' }])
    expect(await save(id, 1, [{ path: 'agents/a.yaml', content: 'id: a\n' }], ['agents/never.yaml'])).toMatchObject({ saved: false, joined: null, version: { version: 1 } })
    await save(id, 1, [{ path: 'agents/a.yaml', content: 'id: a\ntitle: A\n' }])
    // the newest version, whose contents all still stand
    expect(await inA((tx) => changesOf(tx, id, 2))).toEqual([{ path: 'agents/a.yaml', change: 'changed' }])
    // the same save again, on the old base: what a page sends when it never heard the answer
    expect(await save(id, 1, [{ path: 'agents/a.yaml', content: 'id: a\ntitle: A\n' }])).toMatchObject({ saved: false, version: { version: 2 } })
    expect(await rows('studio_versions', id)).toBe(2)
  })

  test('the audit row names whose words came in besides, and how many more there were', async () => {
    const { id } = await project([{ path: 'agents/a.yaml', content: 'id: a\n' }])
    const people = Array.from({ length: 102 }, () => crypto.randomUUID())
    const saveOf = (base: number, title: string, writers: string[]) =>
      inA((tx) => saveVersion(env, tx, as(c.members.A.admin), id, { base, files: [{ path: 'agents/a.yaml', content: `id: a\ntitle: ${title}\n` }], deleted: [], message: '' }, 'review', writers))
    await saveOf(1, 'One', people)
    await saveOf(2, 'Two', people.slice(0, 100))
    await saveOf(3, 'Three', [])
    const found = (await w.t.admin`select details from audit_events where target_id = ${id} and action = 'studio.version.saved' order by seq, occurred_at, id`) as Array<{ details: Record<string, unknown> }>
    const of = (version: number) => found.map(({ details }) => details).find((details) => details.version === version)!
    expect(of(2)).toMatchObject({ madeBy: 'review', writtenBy: people.slice(0, 100), moreWriters: 2 })
    expect([of(3).writtenBy, of(3).moreWriters]).toEqual([people.slice(0, 100), undefined])
    expect(Object.keys(of(4)).sort()).toEqual(['basedOn', 'changedFiles', 'joined', 'madeBy', 'version'])
  })

  test('restoring makes a new version with the old bytes, and nothing is overwritten', async () => {
    const first = { 'agents/a.yaml': 'id: a # old\n', 'agents/b.yaml': 'id: b\n', 'agents/same.yaml': 'id: same\n' }
    const { id } = await project(Object.entries(first).map(([path, content]) => ({ path, content })))
    await save(id, 1, [{ path: 'agents/a.yaml', content: 'id: a # new\n' }, { path: 'agents/c.yaml', content: 'id: c\n' }], ['agents/b.yaml'])
    const second = await contents(id, 2)
    const restore = (from: number, base: number) => inA((tx) => restoreVersion(env, tx, as(c.members.A.admin), id, from, { base, message: 'Back to yesterday' }))
    expect(await restore(1, 2)).toMatchObject({ saved: true, version: { version: 3, restoredFrom: 1, basedOn: 2, changedFiles: 3, files: 3, message: 'Back to yesterday', author: { id: c.members.A.admin.userId } } })
    expect(await contents(id, 3)).toEqual(first)
    expect([await contents(id, 1), await contents(id, 2)]).toEqual([first, second])
    // nothing to do: the newest version is the same already
    expect(await restore(1, 3)).toMatchObject({ saved: false, version: { version: 3 } })
    // somebody saved while the person looked at an old version
    await save(id, 3, [{ path: 'agents/d.yaml', content: 'id: d\n' }])
    const error = await refused(restore(2, 3))
    expect([error.code, StudioSaveConflict.parse(error.details)]).toEqual(['conflict', { reason: 'newer_version', base: 3, currentVersion: 4, conflicts: [], total: 0 }])
    expect((await refused(restore(9, 4))).code).toBe('not_found')
    const back = await auditRows(w.t.admin, A, 'studio.version.restored')
    expect(back.filter((row) => row.target_id === id).map((row) => row.details)).toEqual([{ version: 3, restoredFrom: 1, changedFiles: 3 }])
  })
})

describe('several people at once', () => {
  const ids = Array.from({ length: 20 }, (_, i) => `step-${String(i).padStart(2, '0')}`)

  test('20 people save different entries of one file at the same moment: every change is in the last version', async () => {
    const { id } = await project([{ path: 'workflows/pay.yaml', content: workflow(ids.map((s) => step(s, 'before'))) }])
    const saves = await Promise.all(ids.map((s, i) => save(id, 1, [{ path: 'workflows/pay.yaml', content: workflow(ids.map((other) => step(other, other === s ? `after ${i}` : 'before'))) }])))
    expect(saves.map((saved) => saved.version.version).sort((a, b) => a - b)).toEqual(Array.from({ length: 20 }, (_, i) => i + 2))
    // all but the first one joined their change with those before
    expect(saves.filter((saved) => saved.joined).length).toBe(19)
    for (const saved of saves) if (saved.joined) expect(saved.joined).toEqual({ from: 2, to: saved.version.version - 1, files: ['workflows/pay.yaml'] })
    expect((await contents(id, 21))['workflows/pay.yaml']).toBe(workflow(ids.map((s, i) => step(s, `after ${i}`))))
    // and no version between lost what an earlier one had
    for (let version = 2; version <= 21; version++) expect((await contents(id, version))['workflows/pay.yaml']!.match(/after/g)?.length).toBe(version - 1)
  })

  test('20 people save different files at the same moment', async () => {
    const { id } = await project([])
    await Promise.all(ids.map((s) => save(id, 1, [{ path: `agents/${s}.yaml`, content: `id: ${s}\n` }])))
    expect(await contents(id, 21)).toEqual(Object.fromEntries(ids.map((s) => [`agents/${s}.yaml`, `id: ${s}\n`])))
  })

  test('two people change the same field: the second gets both values, and nothing is written', async () => {
    const before = workflow([step('read', 'Read'), step('book', 'Book')])
    const { id } = await project([{ path: 'workflows/pay.yaml', content: before }, { path: 'agents/a.yaml', content: 'id: a\n' }])
    const first = before.replace('title: Book', 'title: Book it')
    await save(id, 1, [{ path: 'workflows/pay.yaml', content: first }])
    // the second one changed another file too: that change is not saved alone
    const error = await refused(save(id, 1, [{ path: 'workflows/pay.yaml', content: before.replace('title: Book', 'title: Post') }, { path: 'agents/a.yaml', content: 'id: a\ntitle: A\n' }]))
    expect(error.code).toBe('conflict')
    expect(StudioSaveConflict.parse(error.details)).toEqual({
      reason: 'same_place_changed', base: 1, currentVersion: 2, total: 1, conflicts: [{ file: 'workflows/pay.yaml', path: ['steps', 'book', 'title'], what: 'value', base: 'Book', theirs: 'Book it', mine: 'Post' }],
    })
    expect(await contents(id, 2)).toEqual({ 'workflows/pay.yaml': first, 'agents/a.yaml': 'id: a\n' })
    expect([await rows('studio_versions', id), await rows('studio_files', id)]).toEqual([2, 3])
    // the person saw the newest version and decided
    expect(await save(id, 2, [{ path: 'workflows/pay.yaml', content: before.replace('title: Book', 'title: Post') }, { path: 'agents/a.yaml', content: 'id: a\ntitle: A\n' }])).toMatchObject({ saved: true, version: { version: 3 } })
  })

  test('one person deletes a step, a file, or everything of it, and another changes it', async () => {
    const before = workflow([step('read', 'Read'), step('book', 'Book')])
    const { id } = await project([{ path: 'workflows/pay.yaml', content: before }, { path: 'agents/a.yaml', content: 'id: a\n' }, { path: 'agents/b.yaml', content: 'id: b\n' }])
    await save(id, 1, [{ path: 'workflows/pay.yaml', content: workflow([step('read', 'Read')]) }, { path: 'agents/b.yaml', content: 'id: b\ntitle: B\n' }], ['agents/a.yaml'])
    const error = await refused(save(id, 1, [{ path: 'workflows/pay.yaml', content: before.replace('title: Book', 'title: Post') }, { path: 'agents/a.yaml', content: 'id: a\ntitle: A\n' }], ['agents/b.yaml']))
    const { conflicts, total } = StudioSaveConflict.parse(error.details)
    expect(total).toBe(3)
    expect(conflicts.map(({ file, path, what }) => ({ file, path, what }))).toEqual([
      { file: 'agents/a.yaml', path: [], what: 'deleted_by_them' },
      { file: 'agents/b.yaml', path: [], what: 'deleted_by_me' },
      { file: 'workflows/pay.yaml', path: ['steps', 'book'], what: 'deleted_by_them' },
    ])
    // both deleted the same
    expect(await save(id, 1, [], ['agents/a.yaml'])).toMatchObject({ saved: false })
  })

  test('many places, and a very long value, are said in an answer that a page can read', async () => {
    const fields = (value: string) => Array.from({ length: 150 }, (_, i) => `f${i}: ${value}\n`).join('')
    const { id } = await project([{ path: 'agents/a.yaml', content: fields('one') }, { path: 'agents/b.yaml', content: 'title: one\n' }])
    await save(id, 1, [{ path: 'agents/a.yaml', content: fields('two') }, { path: 'agents/b.yaml', content: `title: ${'x'.repeat(5_000)}\n` }])
    const many = await refused(save(id, 1, [{ path: 'agents/a.yaml', content: fields('three') }]))
    expect([StudioSaveConflict.parse(many.details).conflicts.length, StudioSaveConflict.parse(many.details).total]).toEqual([100, 150])
    const long = await refused(save(id, 1, [{ path: 'agents/b.yaml', content: 'title: two\n' }]))
    expect(StudioSaveConflict.parse(long.details).conflicts).toEqual([{ file: 'agents/b.yaml', path: ['title'], what: 'value', long: true }])
  })
})

describe('what is refused', () => {
  const problems = (error: ApiError) => (error.details as { files: Array<{ file: string; code: string }> }).files.map(({ file, code }) => [file, code])

  test('names and texts: every wrong file is named at once, and nothing is written', async () => {
    const { id } = await project([{ path: 'agents/a.yaml', content: 'id: a\n' }])
    const bad = [
      '../a.yaml', '/etc/passwd', 'agents\\a.yaml', 'C:/a.yaml', 'agents//a.yaml', 'agents/./a.yaml', 'agents/a\u202Elmay.exe', 'agents/a\n.yaml', `agents/${'a'.repeat(255)}.yaml`,
      'agents/🧾 rechnung.yaml', 'agents/con.yaml', 'Agents/a.yaml', 'agents/A.yaml', 'README.md', 'src/index.ts',
    ]
    const error = await refused(save(id, 1, [...bad.map((path) => ({ path, content: 'id: a\n' })), { path: 'agents/ok.yaml', content: 'id: ok\n' }], ['agents/a.yaml']))
    expect(error.code).toBe('validation_failed')
    expect(problems(error)).toEqual(bad.map((path) => [path, 'path']))
    for (const problem of (error.details as { files: unknown[] }).files) StudioFileProblem.parse(problem)

    const texts = await refused(save(id, 1, [
      { path: 'policies/a.cedar', content: 'one\ntwo\0' }, { path: 'policies/b.cedar', content: '\udc00' }, { path: 'agents/\ud800.yaml', content: '' },
      { path: 'policies/c.cedar', content: 'ä'.repeat(L.fileBytes / 2 + 1) }, { path: 'policies/d.cedar', content: 'ä'.repeat(L.fileBytes / 2) },
    ]))
    expect(problems(texts)).toEqual([['policies/a.cedar', 'not_text'], ['policies/b.cedar', 'not_text'], ['agents/\ufffd.yaml', 'not_text'], ['policies/c.cedar', 'too_large']])
    expect((texts.details as { files: unknown[] }).files[0]).toMatchObject({ line: 2 })
    const twice = await refused(save(id, 1, [{ path: 'policies/a.cedar', content: '' }, { path: 'policies/a.cedar', content: 'x' }], ['agents/b.yaml', 'agents/b.yaml']))
    expect(problems(twice)).toEqual([['policies/a.cedar', 'twice'], ['agents/b.yaml', 'twice']])
    expect(await rows('studio_versions', id)).toBe(1)
  })

  test('a text that nobody can read is refused with its line; a draft that says something wrong is saved', async () => {
    const { id } = await project([{ path: 'agents/a.yaml', content: 'id: a\n' }])
    const error = await refused(save(id, 1, [
      { path: 'workflows/pay.yaml', content: 'id: pay\nsteps:\n  - id: read\n   title: Read\n' }, { path: 'agents/a.yaml', content: 'id: a\ntitle: &t A\n' }, { path: 'agents/b.yaml', content: 'id: b\nid: c\n' },
      { path: 'skills/pay/SKILL.md', content: '# No head\n' }, { path: 'agents/empty.yaml', content: '# nothing yet\n' },
    ]))
    const { files, total } = error.details as { files: StudioFileProblem[]; total: number }
    expect(files.map(({ file, code, line }) => [file, code, line])).toEqual([
      ['workflows/pay.yaml', 'not_readable', 4], ['agents/a.yaml', 'not_readable', 2], ['agents/b.yaml', 'not_readable', 2], ['skills/pay/SKILL.md', 'not_readable', 1], ['agents/empty.yaml', 'not_readable', 1],
    ])
    expect(total).toBe(5)
    expect(await rows('studio_versions', id)).toBe(1)
    // unknown fields, a step without its kind, an id that is not the name of the file, a policy that is no Cedar, no head of the package
    const drafts = [
      { path: 'workflows/pay.yaml', content: 'id: other\nnobody_knows: 1\nsteps:\n  - id: read\n' }, { path: 'policies/pay.cedar', content: 'permit(' }, { path: 'skills/pay/SKILL.md', content: '---\r\nname: pay\r\n---\r\n# Prüfen 🧾\r\n' },
    ]
    expect(await save(id, 1, drafts)).toMatchObject({ saved: true, version: { version: 2 } })
    expect(await contents(id, 2)).toEqual({ 'agents/a.yaml': 'id: a\n', ...Object.fromEntries(drafts.map((file) => [file.path, file.content])) })
  })

  test('a file that a later format does not know any more can still be deleted', async () => {
    const { id } = await project([{ path: 'agents/a.yaml', content: 'id: a\n' }])
    await w.t.admin`update studio_files set path = 'helpers/🧾 a.yaml' where project_id = ${id}`
    expect(await save(id, 1, [], ['helpers/🧾 a.yaml'])).toMatchObject({ saved: true, version: { files: 0 } })
  })

  test('2,000 files in one save are taken, one more is not; nor are 21 MB', async () => {
    const files = Array.from({ length: L.files }, (_, i) => ({ path: `ontology/rules/rule-${i}.yaml`, content: `id: rule-${i}\n${'# text\n'.repeat(100)}` }))
    const { id } = await project([])
    const started = performance.now()
    expect(await save(id, 1, files)).toMatchObject({ version: { files: L.files, changedFiles: L.files } })
    console.info(`2,000 files saved in ${Math.round(performance.now() - started)} ms`)
    expect((await inA((tx) => filesOf(tx, id, 2))).length).toBe(L.files)
    const error = await refused(save(id, 2, [{ path: 'policies/one-more.cedar', content: '' }]))
    expect([error.code, error.details]).toEqual(['limit_reached', { limit: 'studio_files_per_package', max: L.files }])
    const large = await refused(project(Array.from({ length: 21 }, (_, i) => ({ path: `policies/s${i}.cedar`, content: 'x'.repeat(L.fileBytes) }))))
    expect([large.code, large.details]).toEqual(['limit_reached', { limit: 'studio_package_bytes', max: L.packageBytes }])
  })

  test('the highest number of a version, the bytes of all versions, and the last project', async () => {
    const { id } = await project([])
    const last = L.versionNumber - 1
    await w.t.admin`update studio_versions set version = ${last} where project_id = ${id}`
    await w.t.admin`update studio_files set from_version = ${last} where project_id = ${id}`
    await w.t.admin`update studio_projects set version = ${last} where id = ${id}`
    // a number says nothing about how many versions there are: studio-sittings.integration.ts has a project that is full
    expect(StudioSaved.parse(await save(id, last, [{ path: 'policies/a.cedar', content: '' }]))).toMatchObject({ saved: true, version: { version: L.versionNumber } })
    expect((await refused(save(id, L.versionNumber, [{ path: 'policies/a.cedar', content: 'x' }]))).details).toEqual({ limit: 'studio_versions_per_project', max: L.versions })
    const other = await project([])
    await w.t.admin`update studio_projects set stored_bytes = ${L.storedBytes - 3} where id = ${other.id}`
    expect(await save(other.id, 1, [{ path: 'policies/a.cedar', content: 'abc' }])).toMatchObject({ saved: true })
    expect((await refused(save(other.id, 2, [{ path: 'policies/a.cedar', content: 'x' }]))).details).toEqual({ limit: 'studio_stored_bytes', max: L.storedBytes })
    // deleting costs nothing
    expect(await save(other.id, 2, [], ['policies/a.cedar'])).toMatchObject({ saved: true })

    const free = L.projects - (await inA((tx) => listProjects(tx, null))).rows.length
    await w.t.admin`insert into studio_projects (id, org_id, title, version, file_count, size_bytes, stored_bytes) select gen_random_uuid(), ${A}, 'full', 1, 0, 0, 0 from generate_series(1, ${free - 1})`
    // two people at the same moment, and one place
    const both = await Promise.allSettled([project([], 'one'), project([], 'two')])
    expect(both.map((result) => result.status).sort()).toEqual(['fulfilled', 'rejected'])
    expect((await refused(project([], 'three'))).details).toEqual({ limit: 'studio_projects_per_org', max: L.projects })
    await w.t.admin`delete from studio_projects where org_id = ${A} and title = 'full'`
  })
})

describe('a project', () => {
  test('is described, deleted, brought back, and gone after 30 days', async () => {
    const { id, updatedAt } = await project([{ path: 'policies/a.cedar', content: 'x' }])
    // Another name is no change of the newest version, which says when and by whom the project changed last
    w.clock.now += 60_000
    expect(await inA((tx) => updateProject(env, tx, as(c.members.A.editor), id, { title: 'Refunds' }))).toMatchObject({ title: 'Refunds', description: '', updatedAt })
    await inA((tx) => updateProject(env, tx, as(c.members.A.editor), id, { title: 'Refunds' }))
    expect((await auditRows(w.t.admin, A, 'studio.project.described')).filter((row) => row.target_id === id).map((row) => row.details)).toEqual([{ changed: ['title'] }])

    await inA((tx) => deleteProject(env, tx, as(c.members.A.editor), id))
    // the other tab still shows it
    const error = await refused(save(id, 1, [{ path: 'policies/a.cedar', content: 'y' }]))
    expect([error.code, error.details]).toEqual(['not_found', { reason: 'project_deleted', deleted: { at: new Date(w.clock.now).toISOString(), by: { id: c.members.A.editor.userId, name: expect.any(String) }, goneAt: new Date(w.clock.now + 30 * DAY).toISOString() } }])
    expect((await refused(inA((tx) => openProject(tx, id)))).code).toBe('not_found')
    expect((await inA((tx) => listProjects(tx, null))).rows.some((p) => p.id === id)).toBe(false)
    expect((await inA((tx) => listProjects(tx, new Date(w.clock.now)))).rows.map((p) => p.id)).toEqual([id])

    expect(await purgeDeletedProjects(w.t.db, w.clock.now + 30 * DAY - 1)).toEqual({ gone: 0, failed: [] })
    expect(await inA((tx) => bringBackProject(env, tx, as(c.members.A.owner), id))).toMatchObject({ id, deleted: null, version: 1 })
    expect(await inA((tx) => bringBackProject(env, tx, as(c.members.A.owner), id))).toMatchObject({ deleted: null })
    expect((await auditRows(w.t.admin, A, 'studio.project.brought_back')).length).toBe(1)
    expect(await save(id, 1, [{ path: 'policies/a.cedar', content: 'y' }])).toMatchObject({ saved: true })

    await inA((tx) => deleteProject(env, tx, as(c.members.A.editor), id))
    expect(await purgeDeletedProjects(w.t.db, w.clock.now + 30 * DAY + 1)).toEqual({ gone: 1, failed: [] })
    expect(await inA((tx) => findProject(tx, id))).toBeNull()
    expect([await rows('studio_projects', id), await rows('studio_versions', id), await rows('studio_files', id)]).toEqual([0, 0, 0])
    expect((await refused(inA((tx) => bringBackProject(env, tx, as(c.members.A.owner), id)))).details).toBeUndefined()
  })

  test('the daily job takes more projects than one page, of several organisations', async () => {
    const before = new Date(w.clock.now - 31 * DAY)
    for (const org of [A, B]) await w.t.admin`insert into studio_projects (id, org_id, title, version, file_count, size_bytes, stored_bytes, deleted_at) select gen_random_uuid(), ${org}, 'old', 1, 0, 0, 0, ${before} from generate_series(1, 25)`
    expect(await purgeDeletedProjects(w.t.db, w.clock.now)).toEqual({ gone: 50, failed: [] })
    expect(((await w.t.admin`select count(*)::int as n from studio_projects where title = 'old'`) as Array<{ n: number }>)[0]!.n).toBe(0)
  })

  test('another organisation sees nothing of it and changes nothing', async () => {
    const { id } = await project([{ path: 'policies/a.cedar', content: 'only for A' }])
    const inB = <T>(fn: (tx: OrgTx) => Promise<T>) => w.t.db.withOrg(B, fn, { name: 'test' })
    const stranger = as(c.members.B.owner)
    expect(await inB((tx) => findProject(tx, id))).toBeNull()
    expect(await inB((tx) => readFiles(tx, id, 1))).toEqual([])
    const works: Array<(tx: OrgTx) => Promise<unknown>> = [
      (tx) => saveVersion(env, tx, stranger, id, { base: 1, files: [{ path: 'policies/a.cedar', content: 'mine' }], deleted: [], message: '' }),
      (tx) => restoreVersion(env, tx, stranger, id, 1, { base: 1, message: '' }),
      (tx) => deleteProject(env, tx, stranger, id),
      (tx) => bringBackProject(env, tx, stranger, id),
    ]
    for (const work of works) expect((await refused(inB(work))).code).toBe('not_found')
    // below the functions: the rows of A are not there for B, whatever a query asks
    const [seen] = await inB((tx) => tx.named('test.any')<Record<string, number>>`
      select (select count(*)::int from studio_projects) as projects, (select count(*)::int from studio_versions) as versions, (select count(*)::int from studio_files) as files`)
    expect(seen).toEqual({ projects: 0, versions: 0, files: 0 })
    const written = await inB((tx) => tx.named('test.write')`update studio_files set content = 'mine' where project_id = ${id} returning path`)
    expect(written.length).toBe(0)
    const added = inB((tx) => tx.named('test.add')`insert into studio_versions (org_id, project_id, version, made_by, file_count, size_bytes, changed_count) values (${A}, ${id}, 2, 'git', 0, 0, 0)`)
    expect(await added.then(() => 'written', (error: { message: string }) => error.message)).toContain('row-level security')
    expect(await contents(id, 1)).toEqual({ 'policies/a.cedar': 'only for A' })
  })

  test('a person who deleted their account: their versions stay, without their name', async () => {
    const guest = await w.signIn('leaver-stu2@a.test')
    await w.t.admin`insert into memberships (org_id, user_id, role) values (${A}, ${guest.userId}, 'editor')`
    const { id } = await project([])
    await save(id, 1, [{ path: 'policies/a.cedar', content: 'x' }], [], guest)
    await w.t.admin`delete from users where id = ${guest.userId}`
    expect(await inA((tx) => findProject(tx, id))).toMatchObject({ version: 2, updatedBy: null, updatedByName: null })
    expect((await inA((tx) => listVersions(tx, id, null, 5))).map((v) => versionJson(v).author?.id ?? null)).toEqual([null, c.members.A.owner.userId])
  })
})

describe('exports', () => {
  test("a person's own export lists the versions they made, with their sentence", async () => {
    const { id } = await project([], 'For the export')
    await save(id, 1, [{ path: 'policies/a.cedar', content: 'x' }], [], c.members.A.viewer, 'A smaller limit')
    const parts: Record<string, unknown> = {}
    const counts: Record<string, number> = {}
    await studioPersonalPart({ db: w.t.db, userId: c.members.A.viewer.userId, archive: { addRedactedJson: (name: string, value: unknown) => { parts[name] = value } }, count: (name: string, n: number) => { counts[name] = n } } as unknown as ExportPartContext)
    expect(parts).toEqual({ 'studio-versions.json': [{ orgId: A, projectId: id, project: 'For the export', version: 2, madeBy: 'person', createdAt: new Date(w.clock.now).toISOString(), message: 'A smaller limit' }], 'studio-decisions.json': [], 'studio-test-decisions.json': [], 'studio-case-tests.json': [], 'studio-releases.json': [], 'studio-store.json': [], 'studio-texts.json': [], 'studio-agents.json': [], 'studio-decision-tables.json': [], 'studio-judges.json': [], 'studio-content-rules.json': [], 'studio-locks.json': [], 'studio-promotions.json': [], 'studio-chats.json': [], 'studio-class-cases.json': [], 'studio-given.json': [], 'studio-mail-designs.json': [] })
    expect(counts).toEqual({ studioVersions: 1, studioDecisions: 0, studioTestDecisions: 0, studioCaseTests: 0, studioReleases: 0, studioStore: 0, studioTexts: 0, studioDecisionTables: 0, studioJudges: 0, studioClassCases: 0, studioContentRules: 0, studioAgents: 0, studioLocks: 0, studioPromotions: 0, studioMailDesigns: 0, studioChats: 0, studioGiven: 0 })
  })

  test("the pages of the organisation's export hold every row once", async () => {
    const { id } = await project(Array.from({ length: 7 }, (_, i) => ({ path: `policies/f-${i}.cedar`, content: `${i}` })))
    await save(id, 1, [{ path: 'policies/f-3.cedar', content: 'new' }], ['policies/f-4.cedar'])
    for (const [table, file] of Object.entries(STUDIO_TABLE_FILES)) {
      const seen: string[] = []
      let after: Record<string, unknown> | null = null
      for (;;) {
        const page = await inA((tx) => file.page(tx, after, 3))
        seen.push(...page.map((row) => JSON.stringify([row.id, row.project_id, row.version, row.path, row.from_version])))
        for (const row of page) expect(Object.keys(row).sort()).toEqual([...file.columns].sort())
        if (page.length < 3) break
        after = page.at(-1)!
      }
      const all = ((await w.t.admin`select count(*)::int as n from ${w.t.admin(table)} where org_id = ${A}`) as Array<{ n: number }>)[0]!.n
      expect([table, seen.length, new Set(seen).size]).toEqual([table, all, all])
    }
  })
})
