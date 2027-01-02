/**
 * An organisation leaves and has nothing but its export (OPS-07, STU-2, STU-8). From the files of the export alone, every version of a
 * project is there again byte for byte, each signed release is the same file with the same signature, and the map and the settled cases say
 * what they said. The package here speaks of a token and a password as many business systems do: the words that the export replaces
 * elsewhere, because they could stand before a real secret. Run by `bun run test:platform studio/__tests__/leaving`.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { entryDigest } from '@nexgile/agent-ontology/entry'
import { takeIn } from '@nexgile/agent-spec/as-file'
import { digestPackage, packPackage, verifyRelease } from '@nexgile/agent-spec/release'
import { StudioPackage, StudioProject, StudioTestCases } from '@nexgile/platform-client'
import { strFromU8, unzipSync } from 'fflate'
import type { Person } from '../../../test/helpers/two-orgs.ts'
import { auditMetricsFor } from '../../audit/sink.ts'
import { MetricsRegistry } from '../../observability/metrics.ts'
import { runExport, type ExportDeps } from '../../privacy/export-job.ts'
import { EXPORT_JOB } from '../../privacy/exports.ts'
import { privacyMetricsFor } from '../../privacy/metrics.ts'
import { REFUND } from '../ontology/__tests__/map-world.ts'
import { releasesWorld, type ReleasesWorld } from '../releases/__tests__/releases-world.ts'
import { closePackageReading } from '../reading/index.ts'
import { registerStudioExportPart } from '../privacy.ts'

setDefaultTimeout(60_000)

type Row = Record<string, any>
const INVOICE = 'ontology/objects/invoice.yaml'
/** The invoice of the example, in a system that calls two of its columns by names that sound like secrets. */
const WITH_SUCH_WORDS = REFUND.map((file) => (file.path === INVOICE ? { ...file, content: file.content.replace(/^fields:\n/m, 'fields:\n  # the password: letters are sent with a link\n  access_token: { type: string, title: Token of the link }\n  password: { type: string, title: "Password: sent by letter" }\n') } : file))

let r: ReleasesWorld
let A: Record<'owner' | 'admin' | 'editor' | 'viewer', Person>
let tmp: string
beforeAll(async () => {
  r = await releasesWorld('leaving')
  ;({ A } = r.m.c.members)
  tmp = mkdtempSync(join(tmpdir(), 'leaving-'))
  registerStudioExportPart((tx, about, value) => r.m.w.deps.keys.decryptForOrg(tx, about, value))
})
afterAll(async () => {
  closePackageReading()
  await r?.m.w.close()
  if (tmp) rmSync(tmp, { recursive: true, force: true })
})

/** The export of A as a person gets it: asked for, made by the job, and loaded by its link. */
async function exported(): Promise<Record<string, Uint8Array>> {
  const { w, c } = r.m
  const url = `/api/v1/orgs/${c.orgA.id}/exports`
  const { body: { exportId } } = await w.call(A.admin, 'POST', url)
  const [job] = (await w.t.admin`select payload, max_attempts from jobs where kind = ${EXPORT_JOB} and dedupe_key = ${`${EXPORT_JOB}:${exportId}`}`) as Array<{ payload: Record<string, unknown>; max_attempts: number }>
  const registry = new MetricsRegistry()
  const noRunner = () => { throw new Error('this organisation has no workspace') }
  const deps: ExportDeps = {
    db: w.t.db, config: w.deps.config, logger: w.deps.logger, auditSink: w.deps.auditSink, auditMetrics: auditMetricsFor(registry), now: () => w.clock.now, objects: w.deps.objects,
    runnerCalls: { callRunner: noRunner }, runners: { requestStop: noRunner, kick: noRunner }, metrics: privacyMetricsFor(registry), tmpDir: tmp,
  }
  const { status } = await runExport(deps, job!.payload, { orgId: c.orgA.id, attempt: 1, maxAttempts: job!.max_attempts, log: w.deps.logger, signal: new AbortController().signal })
  expect(status).toBe('ready')
  const { body } = await w.call(A.admin, 'GET', `${url}/${exportId}`)
  return unzipSync(new Uint8Array(await (await w.fetch(body.url as string)).arrayBuffer()))
}

describe('with nothing but the export', () => {
  let id: string
  let release: string
  let archive: Uint8Array
  let files: Record<string, Uint8Array>
  const table = (name: string): Row[] => strFromU8(files[`tables/${name}.jsonl`]!).split('\n').filter(Boolean).map((line) => JSON.parse(line) as Row)
  beforeAll(async () => {
    await r.haveKey()
    id = await r.ready(WITH_SUCH_WORDS)
    release = (await r.ask(id)).id
    await r.approve(id, release)
    await r.sign(id, release)
    archive = await r.file(id, release)
    await r.lockedCases(id)
    // a settled case can have such a column too, and somebody can write a password into a text
    await r.m.w.t.admin`update studio_test_cases set input = (input::jsonb || '{"token": "A-17"}'::jsonb)::json where project_id = ${id}`
    expect((await r.m.w.call(A.editor, 'PATCH', `/api/v1/orgs/${r.m.c.orgA.id}/studio/projects/${id}`, { description: 'The shop, password: hunter-22' })).status).toBe(200)
    // the project goes on after the release
    await r.number(id, '1.1.0')
    await r.m.save(id, [], ['policies/refund.cedar'])
    files = await exported()
  }, 120_000)

  const versionOf = (version: number): Map<string, Uint8Array> =>
    new Map(table('studio_files').filter((file) => file.project_id === id && file.from_version <= version && (file.to_version === null || file.to_version > version)).map((file) => [file.path as string, new TextEncoder().encode(file.content as string)]))

  test('every version is there byte for byte, and each file fits its own sum', async () => {
    const url = `/api/v1/orgs/${r.m.c.orgA.id}/studio/projects/${id}`
    const { version: newest } = StudioProject.parse((await r.m.w.call(A.viewer, 'GET', url)).body)
    expect(table('studio_versions').filter((row) => row.project_id === id).map((row) => row.version)).toEqual(Array.from({ length: newest }, (_, at) => at + 1))
    for (let version = 1; version <= newest; version++) {
      const { files: shown } = StudioPackage.parse((await r.m.w.call(A.viewer, 'GET', `${url}/versions/${version}/package`)).body)
      const kept = versionOf(version)
      expect(Object.fromEntries([...kept].map(([path, bytes]) => [path, strFromU8(bytes)]).sort())).toEqual(Object.fromEntries(shown.map(({ path, content }) => [path, content]).sort()))
    }
    for (const file of table('studio_files')) expect([file.path, createHash('sha256').update(file.content as string).digest('hex')]).toEqual([file.path, file.sha256])
  })

  test('a signed release is the same file again, and its signature holds with the public key of the export', async () => {
    const row = table('studio_releases').find((one) => one.id === release)!
    const signed = versionOf(row.project_version as number)
    expect(await digestPackage(signed)).toMatchObject({ ok: true, digest: row.digest })
    const report = table('studio_test_reports').find((one) => one.id === row.report_id)!
    const bytes = (text: string) => new TextEncoder().encode(text)
    const packed = packPackage(signed, { statement: bytes(row.statement as string), report: bytes(report.report as string) })
    if (!packed.ok) throw new Error(JSON.stringify(packed.problems))
    expect(Buffer.from(packed.archive).equals(Buffer.from(archive))).toBe(true)
    expect(createHash('sha256').update(packed.archive).digest('hex')).toBe(row.file_digest as string)
    const key = table('studio_signing_keys').find((one) => one.id === row.signed_with)!
    const read = await verifyRelease(packed.archive, { keys: [{ name: key.name as string, public_key: key.public_key as string, state: 'active' }], now: new Date(r.m.w.clock.now) })
    expect(read).toMatchObject({ ok: true, statement: { version: '1.0.0', digest: row.digest } })
  })

  test('the files make the same project in another organisation', async () => {
    const first = [...versionOf(1)].map(([path, bytes]) => ({ path, content: strFromU8(bytes) }))
    const made = await r.m.w.call(r.m.c.members.B.owner, 'POST', `/api/v1/orgs/${r.m.c.orgB.id}/studio/projects`, { title: 'Refunds', files: first })
    expect([made.status, made.text.slice(0, 600)]).toEqual([201, expect.any(String)])
  })

  test('its file and its settled cases make the same project in another organisation, and its signed file is the one that Studio gave', async () => {
    const { owner } = r.m.c.members.B
    const url = `/api/v1/orgs/${r.m.c.orgB.id}/studio/projects`
    const { projects } = JSON.parse(strFromU8(files['studio/projects.json']!)) as { projects: Row[] }
    expect(projects).toHaveLength(1)
    const [one] = projects
    expect(structuredClone(one)).toMatchObject({ id, file: expect.stringMatching(/refund-1\.1\.0-v\d+\.zip$/), releases: [{ version: '1.0.0', state: 'published' }], testSets: [{ title: 'Last year', cases: 2 }] })
    expect(Buffer.from(files[`studio/${one!.releases[0].file}`]!).equals(Buffer.from(archive))).toBe(true)
    const verified = await verifyRelease(files[`studio/${one!.releases[0].file}`]!, { keys: [{ name: 'Theirs', public_key: strFromU8(files[`studio/${one!.releases[0].signedWith}`]!), state: 'active' }], now: new Date(r.m.w.clock.now) })
    expect(verified).toMatchObject({ ok: true, statement: { version: '1.0.0' } })

    const taken = takeIn(one!.file, files[`studio/${one!.file}`]!)
    if (!taken.ok || taken.kind !== 'package') throw new Error(JSON.stringify(taken))
    expect(taken.left).toEqual([])
    const made = await r.m.w.call(owner, 'POST', url, { title: one!.title, files: [...taken.files].map(([path, bytes]) => ({ path, content: strFromU8(bytes) })) })
    expect([made.status, made.text.slice(0, 600)]).toEqual([201, expect.any(String)])
    const { version: newest } = StudioProject.parse((await r.m.w.call(A.viewer, 'GET', `/api/v1/orgs/${r.m.c.orgA.id}/studio/projects/${id}`)).body)
    expect(Object.fromEntries([...taken.files].map(([path, bytes]) => [path, strFromU8(bytes)]))).toEqual(Object.fromEntries([...versionOf(newest)].map(([path, bytes]) => [path, strFromU8(bytes)])))

    const { id: there } = StudioProject.parse(made.body)
    const content = Buffer.from(Bun.gzipSync(files[`studio/${one!.testSets[0].file}`]! as Uint8Array<ArrayBuffer>)).toString('base64')
    const looked = (await r.m.w.call(owner, 'POST', `${url}/${there}/tests/saved/look`, { content })).body
    expect(looked).toMatchObject({ added: 2, problems: [], takesMarks: true })
    const kept = await r.m.w.call(owner, 'POST', `${url}/${there}/tests/saved`, { content, seen: looked.seen, title: 'Last year', ownerId: owner.userId })
    expect([kept.status, kept.text.slice(0, 300)]).toEqual([expect.any(Number), expect.stringContaining('"added":2')])
  })

  test('the entries of the map and the settled cases say what they said', async () => {
    for (const row of table('studio_map_entries').filter((one) => one.project_id === id)) {
      const { digest } = await r.m.entry(id, `${row.kind}/${row.entry_id}`)
      expect([row.entry_id, row.digest]).toEqual([row.entry_id, digest])
      expect(await entryDigest({ kind: row.kind, content: row.content })).toBe(row.digest)
    }
    const sets = table('studio_test_sets').filter((one) => one.project_id === id)
    expect(sets).toHaveLength(1)
    const { cases } = StudioTestCases.parse((await r.m.w.call(A.admin, 'GET', `/api/v1/orgs/${r.m.c.orgA.id}/studio/projects/${id}/tests/sets/${sets[0]!.id}/cases`)).body)
    expect(cases.length).toBeGreaterThan(0)
    const kept = table('studio_test_cases').filter((one) => one.project_id === id)
    expect(kept.map((one) => one.case_id).sort()).toEqual(cases.map((one) => one.id).sort())
    const stored = (await r.m.w.t.admin`select case_id, input, start, said, right_answer from studio_test_cases where project_id = ${id}`) as Row[]
    for (const { case_id, input, start, said, right_answer } of kept) expect({ case_id, input, start, said, right_answer }).toEqual(stored.find((one) => one.case_id === case_id)! as never)
    expect(kept[0]!.input.token).toBe('A-17')
  })

  test('a free text is still searched for secrets, and no private key is in the archive', async () => {
    expect(table('studio_projects').find((one) => one.id === id)!.description).toBe('The shop, password: [REDACTED]')
    const all = Object.values(files).map((bytes) => Buffer.from(bytes).toString('latin1')).join('\n')
    expect(all).not.toContain('PRIVATE KEY')
    const [key] = (await r.m.w.t.admin`select encode(private_key_encrypted, 'base64') as text, encode(private_key_encrypted, 'hex') as hex from studio_signing_keys where private_key_encrypted is not null`) as Array<{ text: string; hex: string }>
    for (const text of [key!.text.slice(0, 40), key!.hex.slice(0, 40)]) expect(all).not.toContain(text)
  })
})
