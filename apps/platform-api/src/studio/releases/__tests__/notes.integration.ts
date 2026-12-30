/**
 * Notes on the pictures and a release (FLW-8, docs/agents/notes.md): a note changes no digest, makes no report old and no writer, and is in nothing
 * that is signed. Run by `bun run test:platform studio/releases/__tests__/notes`.
 */
import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import { unpackPackage } from '@nexgile/agent-spec/release'
import { StudioComparison, type StudioFileInput } from '@nexgile/platform-client'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { REFUND } from '../../ontology/__tests__/map-world.ts'
import { closePackageReading } from '../../reading/index.ts'
import { changedBy } from '../store.ts'
import { HEAD, releasesWorld, textOf, type ReleasesWorld } from './releases-world.ts'

setDefaultTimeout(120_000)

let r: ReleasesWorld
let A: Record<'owner' | 'admin' | 'editor' | 'viewer', Person>
beforeAll(async () => {
  r = await releasesWorld('notes')
  A = r.m.c.members.A
  await r.haveKey()
}, 120_000)
beforeEach(() => { r.m.w.clock.now += 30_000 })
afterAll(async () => {
  closePackageReading()
  await r?.m.w.close()
})

/** Words that stand in no other text. */
const WORDS = 'plum-7731 asks who pays'
const note = (id: string, more = ''): StudioFileInput => ({ path: `notes/${id}.yaml`, content: `id: ${id}\ntext: ${WORDS}\nat: { workflow: refund, step: read-letter }\nby: Adam Admin\non: 2026-12-28\n${more}` })
let names = 0
const named = () => REFUND.map((file) => (file.path === HEAD ? { ...file, content: file.content.replace('name: refund', `name: notes-${++names}`) } : file))

test('a note makes no report old, and who only wrote notes may approve; no byte of it is in what is signed', async () => {
  const id = await r.ready(named())
  const { digest } = await r.page(id)
  // the one who approves asks and answers, before and after somebody asks for the release
  await r.m.save(id, [note('who-pays')], [], A.admin)
  expect(await r.page(id)).toMatchObject({ digest, editors: { people: [{ person: { id: A.editor.userId } }] } })
  expect(await r.missing(id)).toEqual([])
  const release = await r.ask(id)
  expect(release.digest).toBe(digest!)
  await r.m.save(id, [note('who-pays', 'answers: [{ text: We do., by: Adam Admin, on: 2026-12-29 }]\n'), note('second')], [], A.admin)
  await r.m.save(id, [], ['notes/second.yaml'], A.admin)
  await r.approve(id, release.id)
  await r.sign(id, release.id)

  const archive = await r.file(id, release.id)
  const unpacked = unpackPackage(archive)
  const { files } = await r.files(id)
  expect(unpacked.ok && [...unpacked.files.keys()].sort()).toEqual([...files.keys()].filter((path) => !path.startsWith('notes/')).sort())
  expect([textOf(files, 'notes/who-pays.yaml').includes(WORDS), unpacked.ok && [...unpacked.files.values(), unpacked.release!.statement].some((bytes) => new TextDecoder().decode(bytes).includes(WORDS))]).toEqual([true, false])
  // and it is no news after a release either
  await r.m.save(id, [note('later')], [], A.admin)
  expect(await r.page(id)).toMatchObject({ digest, editors: { people: [] } })
})

test('a note beside a change is a change: this person approves no release with it', async () => {
  const id = await r.ready(named())
  const { files } = await r.files(id)
  await r.m.save(id, [note('who-pays'), { path: HEAD, content: `${textOf(files, HEAD)}# another line\n` }], [], A.admin)
  await r.addReport(id)
  const release = await r.ask(id)
  const { report } = await r.get(id, release.id)
  expect(await r.refused(r.call(A.admin, 'POST', id, `/releases/${release.id}/approve`, { words: 'Fine.', report: report!.id }))).toMatchObject({ status: 403 })
})

test('3,000 versions, of which each tenth has only a note: their writers are found at once, also with the plan that PostgreSQL keeps for all projects', async () => {
  const id = await r.m.project(named())
  const at = r.m.c.orgA.id
  await r.m.w.t.admin`
    insert into studio_versions (org_id, project_id, version, made_by, created_by, file_count, size_bytes, changed_count) select ${at}, ${id}, n, 'person', ${A.editor.userId}, 1, 1, 1 from generate_series(2, 3000) n`
  await r.m.w.t.admin`
    insert into studio_files (org_id, project_id, path, from_version, to_version, content, sha256, size_bytes)
    select ${at}, ${id}, case when n % 10 = 0 then 'notes/n-' || n else 'documents/d-' || n end || '.md', n, n + 10, 'x', ${'c'.repeat(64)}, 1 from generate_series(2, 2980) n`
  const { found, ms } = await r.m.inA(async (tx) => {
    // after some requests a connection takes one plan for every project, which knows nothing of how large this one is
    await tx.named('test.one_plan')`select set_config('plan_cache_mode', 'force_generic_plan', true)`
    const from = performance.now()
    return { found: await changedBy(tx, id, 3_000), ms: performance.now() - from }
  })
  console.log(`who wrote 3,000 versions: ${Math.round(ms)} ms`)
  // in the last one nothing changed at all
  expect(found.map(({ version }) => version)).toEqual(Array.from({ length: 3_000 }, (_, n) => n + 1).filter((n) => n % 10 !== 0 || n === 3_000))
  expect(ms).toBeLessThan(500)
})

test('the comparison says what was done with notes, beside the changes and not among them', async () => {
  const id = await r.m.project(named())
  await r.m.save(id, [note('who-pays'), note('second')], [], A.admin)
  await r.m.save(id, [note('who-pays', 'answers: [{ text: We do., by: Olivia Owner, on: 2026-12-29 }]\nclosed: { by: Olivia Owner, on: 2026-12-29 }\n')], ['notes/second.yaml'], A.editor)
  const between = async (from: number, to: number) => StudioComparison.parse((await r.call(A.viewer, 'GET', id, `/compare?from=${from}&to=${to}`)).body)
  const at = { id: 'who-pays', workflow: 'refund', step: 'read-letter' }
  expect(await between(1, 2)).toMatchObject({ changes: [], form: [], unreadable: [], notes: { total: 2, changes: [{ what: 'written', id: 'second' }, { ...at, what: 'written', by: 'Adam Admin', text: WORDS }] } })
  expect((await between(2, 3)).notes).toEqual({
    total: 3, changes: [{ ...at, what: 'answered', by: 'Olivia Owner', text: 'We do.' }, { ...at, what: 'closed', by: 'Olivia Owner', text: WORDS }, { ...at, id: 'second', what: 'deleted', by: null, text: WORDS }],
  })
  expect((await between(1, 1)).notes).toBeUndefined()
})
