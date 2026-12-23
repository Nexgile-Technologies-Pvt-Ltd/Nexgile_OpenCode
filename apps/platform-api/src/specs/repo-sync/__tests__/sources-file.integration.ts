/**
 * TRC-1.3 on PostgreSQL: the sources of a spec through an export to a repository (the in-memory Git host), an archive
 * and an import, with SPC-02's co-editing service running.
 *
 * - An export writes `sources.json` with ids, versions and SHA-256; the name and the quote of a file only when everyone
 *   who reads the documents may read it. A person without the right sees them nowhere: not in the list, not in the
 *   export, not in the archive.
 * - Importing it back changes nothing, and does not bring back a source that was taken away here.
 * - Another project gets the spec with its sources: a file it has by its bytes or by the organisation, "file not in this
 *   project" for the others (found on a later import, once somebody added the file), invented words left out.
 * - RUL-1: the evidence of the features goes the same way in a file beside them, without the code, and is not checked
 *   yet where it arrives.
 * - RUL-2: why a rule was concluded, which words its lines were named for and who confirmed it go along, and come back
 *   as they were; a confirmation that somebody wrote into the file, or moved in it, is none.
 * - An approved document takes no source; an edited file adds what is new; while the switch is off the file is left alone.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { FeatureRuleList, RequirementSourceList, type RequirementSource } from '@nexgile/platform-client'
import { unzipSync } from 'fflate'
import { addKnowledgeFile } from '../../../../test/helpers/knowledge-file.ts'
import { addMember, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext } from '../../../../test/helpers/two-orgs.ts'
import { createCapturingLogger } from '../../../observability/logger.ts'
import { sourceAnchorsOf } from '@nexgile/spec-model'
import { approvalsEnv } from '../../approvals.ts'
import { applyServerChange, startCollab, type CollabService } from '../../collab/index.ts'
import { createProjectDoc } from '../../project-docs.ts'
import { changeSource, codeSource, conclusionSource, insertSources } from '../../requirement-sources.ts'
import { EVIDENCE_CHECK_JOB } from '../../rule-evidence/jobs.ts'
import { connectRepository, createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../store.ts'
import { buildArchive } from '../archive.ts'
import { runExport, startExport, type ExportEnv } from '../export.ts'
import { applyImport, previewImport, type ImportEnv } from '../import.ts'
import type { SourcesFileEnv } from '../sources-file.ts'
import { followPullRequest } from '../webhook.ts'
import { InMemoryGitHostClient } from './memory-host.ts'

setDefaultTimeout(60_000)

const REQUIREMENTS = `# Requirements Document

## Introduction

Buyers get their money back.

## Requirements

### Requirement 1: Ask for a refund

**User Story:** As a buyer, I want a refund, so that I lose nothing.

#### Acceptance Criteria

1. WHEN a buyer asks within 14 days THEN the system SHALL accept the request
2. WHEN a refund is accepted THEN the system SHALL pay it within 5 working days
3. WHEN the order is a gift THEN the system SHALL pay the giver
`
const DESIGN = '# Design Document\n\n## Overview\n\nA refund form.\n'
const WORDS = { policy: 'Buyers may ask for a refund within 14 days of the purchase.', rules: 'Every refund is paid within 5 working days.', board: 'The board keeps a reserve of two million for refunds.' }
const NAMES = { policy: 'Refund policy.md', rules: 'Company rules.md', board: 'Board minutes.md' }
const sha = (text: string) => new Bun.CryptoHasher('sha256').update(text).digest('hex')

let w: OrgsWorld
let c: TwoOrgContext
let collab: CollabService
let host: InMemoryGitHostClient
let A = ''
let sctx: SpecsContext
let on = true
/** The organisation's own file. */
let rules = ''
const P = {} as Record<'owner' | 'editor' | 'viewer', Person>
const log = createCapturingLogger({ env: 'test', version: 'test' })
/** RUL-2: the key confirmations are sealed with now, and the ones before it. */
let keys: [Uint8Array, ...Uint8Array[]] = [new Uint8Array(32).fill(1)]
let certaintyOn = true
const switchOf: SourcesFileEnv = { flagEnabled: () => on, get confirmations() { return { keys, taken: () => certaintyOn } } }

const exportEnv = (): ExportEnv => ({
  db: w.t.db, events: { audit: w.deps.auditSink }, maxDocumentBytes: 524_288, host: () => host, publicUrl: 'https://app.nexgile.test', now: () => w.clock.now, logger: log.logger, sleep: async () => {}, sources: switchOf,
})
const importEnv = (): ImportEnv => ({
  db: w.t.db, specs: sctx, approvals: { ...approvalsEnv(w.deps), now: () => w.clock.now }, host: () => host, maxDocumentBytes: 524_288, now: () => w.clock.now, logger: log.logger, sources: switchOf,
})
const as = (who: Person) => ({ userId: who.userId, source: 'person' as const })

let n = 0
interface Made {
  projectId: string
  repositoryId: string
  gitRepositoryId: string
}
async function newProject(): Promise<Made> {
  const i = ++n
  const now = new Date(w.clock.now)
  const installationId = Bun.randomUUIDv7()
  const gitRepositoryId = Bun.randomUUIDv7()
  await w.t.admin`
    insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, installed_by, created_at, updated_at)
    values (${installationId}, ${A}, 'github', ${String(840_000 + i)}, ${`src-${i}`}, 'organization', 'selected', ${{ contents: 'write', pull_requests: 'write' }}::jsonb, ${P.owner.userId}, ${now}, ${now})`
  await w.t.admin`
    insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, pushed_at, synced_at)
    values (${gitRepositoryId}, ${A}, ${installationId}, 'github', ${String(940_000 + i)}, ${`src-${i}/specs`}, 'main', true, ${`https://github.test/src-${i}/specs`}, ${`https://github.test/src-${i}/specs.git`}, ${now}, ${now})`
  return w.t.db.withOrg(
    A,
    async (tx) => {
      const project = await createProject(tx, sctx, as(P.owner), { name: `Sources ${i}`, key: `SF${i}`, description: '', visibility: 'private' })
      await putMember(tx, sctx, as(P.owner), project.id, P.editor.userId, 'editor')
      await putMember(tx, sctx, as(P.owner), project.id, P.viewer.userId, 'viewer')
      return { projectId: project.id, gitRepositoryId, repositoryId: (await connectRepository(tx, sctx, as(P.owner), project.id, { gitRepositoryId })).id }
    },
    { userId: P.owner.userId },
  )
}

interface MadeSpec {
  specId: string
  slug: string
  docs: Record<string, string>
}
async function docsOf(projectId: string, slug: string): Promise<MadeSpec> {
  const rows = (await w.t.admin`select s.id as "specId", d.kind, d.id from specs s join spec_documents d on d.spec_id = s.id where s.project_id = ${projectId} and s.slug = ${slug} and s.deleted_at is null`) as Array<{ specId: string; kind: string; id: string }>
  return { specId: rows[0]!.specId, slug, docs: Object.fromEntries(rows.map((r) => [r.kind, r.id])) }
}
const newSpec = async (m: Made): Promise<MadeSpec> => {
  const made = await w.t.db.withOrg(A, (tx) => createSpec(tx, sctx, as(P.owner), m.projectId, { name: 'Refunds', type: 'feature', flow: 'requirements-first', markdown: { requirements: REQUIREMENTS, design: DESIGN } }), { userId: P.owner.userId })
  return docsOf(m.projectId, made.spec.slug)
}
const file = (projectId: string | null, key: keyof typeof WORDS, version = 3) =>
  addKnowledgeFile(w.t.admin, { orgId: A, projectId, name: NAMES[key], createdBy: P.owner.userId, chunks: [{ path: ['Money'], text: WORDS[key] }], versions: [{ version, sha256: sha(NAMES[key]) }] })

const sourcesPath = (documentId: string) => `/api/v1/orgs/${A}/documents/${documentId}/sources`
async function name(documentId: string, anchor: string, target: Record<string, unknown>): Promise<RequirementSource> {
  const res = await w.call(P.editor, 'POST', sourcesPath(documentId), { anchor, target })
  expect([res.status, res.body?.error?.code ?? null]).toEqual([201, null])
  return res.body as RequirementSource
}
const list = async (documentId: string, who: Person = P.editor) => RequirementSourceList.parse((await w.call(who, 'GET', sourcesPath(documentId))).body).items
/** What a reader sees of a document's sources, in the order of their places. */
const seen = async (documentId: string, who?: Person): Promise<Array<Record<string, unknown>>> =>
  (await list(documentId, who)).map((s) => ({ anchor: s.anchor, kind: s.kind, name: s.name, version: s.fileVersion, quote: s.quote, state: s.fileState, origin: s.origin, readable: s.readable })).sort((a, b) => (`${a.anchor} ${a.kind} ${a.name}` < `${b.anchor} ${b.kind} ${b.name}` ? -1 : 1))

/** Exports the project, merges the pull request and delivers GitHub's `closed` event, which sets the sync states. */
async function exported(m: Made, body: Record<string, unknown> = {}): Promise<void> {
  const { exportId } = await startExport(exportEnv(), { orgId: A, projectId: m.projectId, actor: as(P.editor), body: { repositoryId: m.repositoryId, ...body } as never })
  await runExport(exportEnv(), A, exportId)
  const [row] = (await w.t.admin`select branch, pr_number as "prNumber", status, error from spec_exports where id = ${exportId}`) as Array<{ branch: string; prNumber: number; status: string; error: string | null }>
  expect([row!.status, row!.error]).toEqual(['opened', null])
  const mergeSha = host.merge(row!.prNumber)
  await followPullRequest(
    { db: w.t.db, logger: log.logger },
    { provider: 'github', orgId: A, repositoryId: m.gitRepositoryId, event: 'pull_request', action: 'closed', deliveryId: Bun.randomUUIDv7(), payload: { number: row!.prNumber, pull_request: { number: row!.prNumber, merged: true, merge_commit_sha: mergeSha, head: { ref: row!.branch } } } } as never,
  )
}
const preview = (m: Made, body: Record<string, unknown> = {}) => previewImport(importEnv(), { orgId: A, projectId: m.projectId, actor: as(P.owner), body: { repositoryId: m.repositoryId, ...body } as never })
const apply = (importId: string) => applyImport(importEnv(), { orgId: A, importId, actor: as(P.owner) })
const planOf = (files: ReadonlyArray<{ path: string; status: string; reason: string | null; sources?: number | undefined }>) => {
  const f = files.find((x) => x.path.endsWith('/sources.json'))
  return f ? [f.reason ? `${f.status}:${f.reason}` : f.status, f.sources ?? null] : null
}
const pathOf = (slug: string) => `.nexgile/specs/${slug}/sources.json`
const fileOf = (slug: string) => host.fileAt('main', pathOf(slug)) as string | undefined

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'srf')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.editor = c.members.A.editor
  P.viewer = c.members.A.viewer
  rules = await file(null, 'rules', 1)
  sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
  const config = { ...w.config.specsCollab, groupCommitMs: 20, materializeDebounceMs: 30, materializeMaxMs: 200 }
  collab = await startCollab({ db: w.t.db, config, logger: w.deps.logger, authenticator: w.deps.authenticator, audit: w.deps.auditSink, now: () => w.clock.now })
}, 120_000)

afterAll(async () => {
  await collab?.close()
  const audits = JSON.stringify(await w.t.admin`select details from audit_events where org_id = ${A}`)
  for (const text of [...Object.values(WORDS), ...Object.values(NAMES)]) for (const place of [log.lines.join('\n'), audits]) expect(place.includes(text)).toBe(false)
  await w?.close()
}, 60_000)

beforeEach(() => {
  host = new InMemoryGitHostClient('main', { 'README.md': '# Specs\n' })
  on = true
  certaintyOn = true
  keys = [new Uint8Array(32).fill(1)]
  // each test starts with the hourly limits unused
  w.clock.now += 3_700_000
})

/** A project whose spec has a source of every kind: its own file (1.1), the organisation's (1.2), one nobody else may read (1.3), a statement, a page, a comment-less work item. */
async function withSources() {
  const m = await newProject()
  const s = await newSpec(m)
  const files = { policy: await file(m.projectId, 'policy'), rules, board: await file(m.projectId, 'board', 2) }
  const doc = s.docs.requirements!
  const made = {
    policy: await name(doc, '1.1', { kind: 'knowledge', fileId: files.policy, quote: WORDS.policy }),
    rules: await name(doc, '1.2', { kind: 'knowledge', fileId: files.rules, quote: WORDS.rules }),
    board: await name(doc, '1.3', { kind: 'knowledge', fileId: files.board, quote: WORDS.board }),
    said: await name(doc, '1.3', { kind: 'statement', statement: 'Decided by the head of support on 3 March 2026.' }),
    page: await name(s.docs.design!, '#overview', { kind: 'web', url: 'https://rules.example.test/refunds', title: 'Refund rules', quote: 'A refund is free of charge.' }),
  }
  // the board's minutes move to a project that only its owner reads
  const closed = await newProject()
  await w.t.admin`delete from spec_project_members where project_id = ${closed.projectId} and user_id <> ${P.owner.userId}`
  await w.t.admin`update knowledge_files set project_id = ${closed.projectId} where id = ${files.board}`
  return { m, s, files, made, closed }
}

describe('export and archive', () => {
  test('sources.json holds ids, versions and SHA-256; a file with restricted readers has no name and no quote there, whoever exports', async () => {
    const { m, s, files, made } = await withSources()
    await exported(m)
    const json = JSON.parse(fileOf(s.slug)!)
    const quoted = (key: 'policy' | 'rules', version: number) => ({
      id: made[key].id, kind: 'knowledge', file: { id: files[key], version, sha256: sha(NAMES[key]), name: NAMES[key] }, headings: ['Money'], quote: WORDS[key], quoteSha256: sha(WORDS[key]),
    })
    expect(json.documents.requirements).toMatchObject([
      { anchor: '1.1', ...quoted('policy', 3) },
      { anchor: '1.2', ...quoted('rules', 1) },
      { anchor: '1.3', id: made.board.id, kind: 'knowledge', file: { id: files.board, version: 2, sha256: sha(NAMES.board) }, restricted: true },
      { anchor: '1.3', id: made.said.id, kind: 'statement', quote: 'Decided by the head of support on 3 March 2026.' },
    ])
    expect(json.documents.design).toMatchObject([{ anchor: '#overview', kind: 'web', url: 'https://rules.example.test/refunds', label: 'Refund rules', quote: 'A refund is free of charge.' }])
    for (const secret of [NAMES.board, WORDS.board, sha(WORDS.board)]) expect(fileOf(s.slug)).not.toContain(secret)
    // nor does the editor see them in the list, as no reader of the project does (its owner may read the other project)
    expect((await seen(s.docs.requirements!, P.viewer)).find((x) => x.anchor === '1.3' && x.kind === 'knowledge')).toEqual({ anchor: '1.3', kind: 'knowledge', name: null, version: null, quote: null, state: null, origin: null, readable: false })
    expect((await seen(s.docs.requirements!, P.owner)).find((x) => x.anchor === '1.3' && x.kind === 'knowledge')).toMatchObject({ name: NAMES.board, quote: WORDS.board })

    // the archive holds the same bytes, whoever downloads it; for another organisation there is none
    const url = `/api/v1/orgs/${A}/specs/${s.specId}/archive.zip`
    for (const who of [P.viewer, P.owner]) {
      const res = await w.fetch(`http://localhost:8080${url}`, { headers: { cookie: who.cookie } })
      expect(res.status).toBe(200)
      expect(new TextDecoder().decode(unzipSync(new Uint8Array(await res.arrayBuffer()))[pathOf(s.slug)])).toBe(fileOf(s.slug)!)
    }
    expect((await w.call(c.members.B.owner, 'GET', url)).status).toBe(404)
  })

  test('a spec without sources has no file; one whose last source was taken away has an empty one; none while the switch is off', async () => {
    const m = await newProject()
    const s = await newSpec(m)
    await exported(m)
    expect(fileOf(s.slug)).toBeUndefined()
    const said = await name(s.docs.requirements!, '1.1', { kind: 'statement', statement: 'Decided by the owner.' })
    expect((await w.call(P.editor, 'DELETE', `${sourcesPath(s.docs.requirements!)}/${said.id}`)).status).toBe(204)
    await exported(m)
    expect(JSON.parse(fileOf(s.slug)!)).toEqual({ version: 1, documents: {} })
    on = false
    const files = unzipSync((await buildArchive({ db: w.t.db, events: { audit: w.deps.auditSink }, sources: switchOf }, A, as(P.viewer), { specId: s.specId })).bytes)
    expect(Object.keys(files)).not.toContain(pathOf(s.slug))
  })
})

describe('RUL-1: the evidence of the features', () => {
  const FEATURES = '.nexgile/features/sources.json'
  const RULES = '# Refunds\n\n## Requirements\n\n- REQ-REF-001: Refunds over 500 need approval.\n- REQ-REF-002: Every other refund is paid at once.\n'
  const CODE = 'if (amount > 500) askManager()'
  const commit = 'c'.repeat(40)
  const evidenceOf = async (documentId: string) => (await list(documentId)).map((s) => [s.anchor, s.kind, s.origin, s.code && { ...s.code, repositoryId: s.code.repositoryId !== null, checkedAt: null }])
  const featurePlan = (files: ReadonlyArray<{ path: string; status: string; reason: string | null; sources?: number | undefined }>) => files.filter((f) => f.path === FEATURES).map((f) => [f.reason ? `${f.status}:${f.reason}` : f.status, f.sources ?? null])

  /** A feature with one piece of evidence, checked at a commit, and what a person said. */
  async function aFeature(m: Made, slug: string): Promise<string> {
    const [repo] = (await w.t.admin`select full_name as name from repositories where id = ${m.gitRepositoryId}`) as Array<{ name: string }>
    const id = await w.t.db.withOrg(A, async (tx) => (await createProjectDoc(tx, sctx, as(P.owner), m.projectId, { kind: 'feature', name: slug, title: 'Refunds' })).id, { userId: P.owner.userId })
    await applyServerChange(A, id, { kind: 'api', actorUserId: P.owner.userId }, ({ doc, adapter, kind }) => adapter.applyMarkdown(doc, RULES, kind, 'api'))
    await w.t.db.withOrg(
      A,
      (tx) =>
        insertSources(tx, as(P.owner), { id, projectId: m.projectId }, [
          { anchor: sourceAnchorsOf(RULES, 'feature').find((a) => a.id === 'REQ-REF-001')!, suggestionId: null, checked: codeSource({ repositoryId: m.repositoryId, repository: repo!.name, path: 'src/refund.ts', lineFrom: 3, lineTo: 3, commit, blob: 'b'.repeat(40), routine: 'refund', part: 'the limit', text: CODE, state: 'checked', checkedAt: new Date(w.clock.now) }) },
        ], new Date(w.clock.now)),
      { userId: P.owner.userId },
    )
    await name(id, 'REQ-REF-002', { kind: 'statement', statement: 'Decided by the head of support.' })
    return id
  }

  test('features without a source export as before; with evidence, one file names its lines and commit, never the code', async () => {
    const m = await newProject()
    await w.t.db.withOrg(A, (tx) => createProjectDoc(tx, sctx, as(P.owner), m.projectId, { kind: 'feature', name: 'plain', title: 'Plain' }), { userId: P.owner.userId })
    await exported(m, { includeProjectDocuments: true })
    expect(host.pathsAt('main').filter((p) => p.startsWith('.nexgile/features'))).toEqual(['.nexgile/features/plain.md'])
    await aFeature(m, 'refunds')
    await exported(m, { includeProjectDocuments: true })
    const text = host.fileAt('main', FEATURES)!
    expect(JSON.parse(text)).toMatchObject({
      version: 1,
      features: { refunds: [{ anchor: 'REQ-REF-001', kind: 'code', code: { path: 'src/refund.ts', lines: { from: 3, to: 3 }, commit, routine: 'refund', part: 'the limit' } }, { anchor: 'REQ-REF-002', kind: 'statement' }] },
    })
    expect(Object.keys(JSON.parse(text).features)).toEqual(['refunds'])
    for (const place of [text, log.lines.join('\n')]) expect(place).not.toContain(CODE)
    // what it exported changes nothing here
    expect(featurePlan((await preview(m)).files)).toEqual([['unchanged', 0]])
  })

  test('DBR-3.2: why the code of a rule was changed stays here: the file has nothing of it, and is read back', async () => {
    const m = await newProject()
    const id = await aFeature(m, 'refunds')
    const why = 'The board asked for an approval after the audit.'
    await w.t.db.withOrg(
      A,
      (tx) =>
        insertSources(tx, as(P.owner), { id, projectId: m.projectId }, [
          { anchor: sourceAnchorsOf(RULES, 'feature').find((a) => a.id === 'REQ-REF-001')!, suggestionId: null, checked: changeSource({ connectionId: m.repositoryId, name: 'Pull request 12', date: '2026-03-03', url: null, quote: why }) },
        ], new Date(w.clock.now)),
      { userId: P.owner.userId },
    )
    expect((await list(id)).map((s) => s.kind).sort()).toEqual(['change', 'code', 'statement'])
    await exported(m, { includeProjectDocuments: true })
    const text = host.fileAt('main', FEATURES)!
    expect(JSON.parse(text).features.refunds.map((e: { kind: string } | null) => e?.kind)).toEqual(['code', 'statement'])
    for (const words of [why, 'Pull request 12']) expect(text).not.toContain(words)
    expect(featurePlan((await preview(m)).files)).toEqual([['unchanged', 0]])
  })

  test('another project gets the features with their evidence, not checked yet and with a job that will; a second import adds nothing; the switch off leaves the file alone', async () => {
    const m = await newProject()
    await aFeature(m, 'refunds')
    await exported(m, { includeProjectDocuments: true })
    const other = await newProject()
    const imp = await preview(other)
    expect(featurePlan(imp.files)).toEqual([['fast_forward', 2]])
    await apply(imp.id)
    const [doc] = (await w.t.admin`select id from spec_documents where project_id = ${other.projectId} and kind = 'feature' and name = 'refunds'`) as Array<{ id: string }>
    expect(await evidenceOf(doc!.id)).toEqual([
      // the repository it names is not connected there: its name stays, for the day it is
      ['REQ-REF-001', 'code', 'imported', { repository: expect.stringMatching(/^src-\d+\/specs$/), repositoryId: false, path: 'src/refund.ts', lineFrom: 3, lineTo: 3, commit, routine: 'refund', part: 'the limit', text: null, state: 'unchecked', checkedAt: null, url: null, changedAt: null, commitGone: false, now: null }],
      ['REQ-REF-002', 'statement', 'imported', null],
    ])
    expect((await w.t.admin`select 1 from jobs where kind = ${EVIDENCE_CHECK_JOB} and payload ->> 'documentId' = ${doc!.id}`).length).toBe(1)
    expect(featurePlan((await preview(other)).files)).toEqual([['unchanged', 0]])

    // a file that is none is refused, and the features are still read
    host.push('main', { [FEATURES]: '{"version":1}' })
    const bad = await preview(other)
    expect(featurePlan(bad.files)).toEqual([['refused:invalid_sources', null]])
    expect(bad.files.find((f) => f.path.endsWith('refunds.md'))!.status).toBe('unchanged')
    on = false
    expect(featurePlan((await preview(other)).files)).toEqual([])
  })

  // ── RUL-2 ─────────────────────────────────────────────────────────────────

  const WHY = 'The name of the function, and no comment.'
  const rulesPath = (documentId: string) => `/api/v1/orgs/${A}/documents/${documentId}/rules`
  const rulesOf = async (documentId: string) => FeatureRuleList.parse((await w.call(P.viewer, 'GET', rulesPath(documentId))).body)
  const statesOf = async (documentId: string) =>
    (await rulesOf(documentId)).items.filter((r) => r.inText).map((r) => [r.ref ?? r.text, r.certainty!.state, r.certainty!.reason, r.certainty!.confirmation && [r.certainty!.confirmation.by, r.certainty!.confirmation.at, r.certainty!.confirmation.text, r.certainty!.confirmation.current]])
  const confirm = async (documentId: string, words: string, who = P.editor) => {
    const rule = (await rulesOf(documentId)).items.find((r) => r.text === words)!
    expect((await w.call(who, 'PUT', `${rulesPath(documentId)}/${rule.id}/confirmation`, { text: words })).status).toBe(200)
    return rule.id
  }
  const reword = (documentId: string, markdown: string) => applyServerChange(A, documentId, { kind: 'api', actorUserId: P.owner.userId }, ({ doc, adapter, kind }) => adapter.applyMarkdown(doc, markdown, kind, 'api'))
  const featureId = async (m: Made, slug = 'refunds') => ((await w.t.admin`select id from spec_documents where project_id = ${m.projectId} and kind = 'feature' and name = ${slug} and deleted_at is null`) as Array<{ id: string }>)[0]!.id
  /** The host has answered for the lines a document names (`specs.evidence.check`). */
  const checked = (documentId: string) => w.t.admin`update requirement_source_code x set state = 'checked', checked_at = now(), lines = ${CODE}, blob_sha = ${'b'.repeat(40)} from requirement_sources s where s.id = x.source_id and s.document_id = ${documentId}`
  const LINES = ['- REQ-REF-003: A refund needs the receipt.', '- REQ-REF-004: The limit is 500 because of the bank.', '- A refund is paid in euros.', '- REQ-REF-005: Nobody said where this comes from.']
  const FIVE = `${RULES}${LINES.join('\n')}\n`

  /** A feature with a rule in every state: read, concluded, confirmed (with an id, without one, in an earlier wording), without evidence. */
  async function inEveryState(m: Made): Promise<string> {
    const id = await aFeature(m, 'refunds')
    await reword(id, FIVE)
    await w.t.db.withOrg(A, (tx) => insertSources(tx, as(P.owner), { id, projectId: m.projectId }, [{ anchor: sourceAnchorsOf(FIVE, 'feature').find((a) => a.id === 'REQ-REF-004')!, suggestionId: null, checked: conclusionSource(WHY) }], new Date(w.clock.now)), { userId: P.owner.userId })
    await confirm(id, 'Every other refund is paid at once.')
    await confirm(id, 'A refund is paid in euros.', P.owner)
    await confirm(id, 'A refund needs the receipt.')
    await reword(id, FIVE.replace('needs the receipt', 'needs no receipt'))
    return id
  }

  test('RUL-2: every state survives an export and an import; nothing is taken over twice, and no name is written', async () => {
    const m = await newProject()
    const id = await inEveryState(m)
    const before = await statesOf(id)
    const at = expect.any(String)
    expect(before).toEqual([
      ['REQ-REF-001', 'read', null, null],
      ['REQ-REF-002', 'confirmed', null, [P.editor.userId, at, 'Every other refund is paid at once.', true]],
      ['REQ-REF-003', 'without_evidence', null, [P.editor.userId, at, 'A refund needs the receipt.', false]],
      ['REQ-REF-004', 'concluded', WHY, null],
      ['A refund is paid in euros.', 'confirmed', null, [P.owner.userId, at, 'A refund is paid in euros.', true]],
      ['REQ-REF-005', 'without_evidence', null, null],
    ])
    await exported(m, { includeProjectDocuments: true })
    const text = host.fileAt('main', FEATURES)!
    expect(JSON.parse(text)).toMatchObject({ features: { refunds: [{ kind: 'code', wording: sha('refunds over 500 need approval.') }, { kind: 'statement' }, { kind: 'conclusion', quote: WHY }] }, confirmed: { refunds: [{ rule: 'REQ-REF-002', by: P.editor.userId, seal: at }, { rule: 'REQ-REF-003', text: 'A refund needs the receipt.' }, { text: 'A refund is paid in euros.' }] } })
    for (const who of Object.values(P)) expect(text).not.toContain(who.email)
    expect((await preview(m)).files.find((f) => f.path === FEATURES)).toMatchObject({ status: 'unchanged', sources: 0 })

    const other = await newProject()
    const imp = await preview(other)
    expect(imp.files.find((f) => f.path === FEATURES)).toMatchObject({ status: 'fast_forward', sources: 3, confirmations: 3 })
    await apply(imp.id)
    const there = await featureId(other)
    expect((await statesOf(there)).map((r) => r[1])).toEqual(['without_evidence', 'confirmed', 'without_evidence', 'concluded', 'confirmed', 'without_evidence'])
    await checked(there)
    expect(await statesOf(there)).toEqual(before)
    expect((await rulesOf(there)).certainty).toEqual((await rulesOf(id)).certainty)
    const again = await preview(other)
    expect(again.files.find((f) => f.path === FEATURES)).toMatchObject({ status: 'unchanged' })
    expect(again.files.find((f) => f.path === FEATURES)!.confirmations).toBeUndefined()
    // the import is in the history as what it is, for each rule
    const events = (await w.t.admin`select details from audit_events where action = 'specs.rule.confirmed' and details ->> 'project_id' = ${other.projectId}`) as Array<{ details: { imported?: boolean } }>
    expect(events.map((e) => e.details.imported)).toEqual([true, true, true])
    // and the words of lines go along: the rule says something else by the time they arrive
    const third = await newProject()
    host.push('main', { '.nexgile/features/refunds.md': host.fileAt('main', '.nexgile/features/refunds.md')!.replace('over 500 need', 'over 900 need') })
    await apply((await preview(third)).id)
    const late = await featureId(third)
    await checked(late)
    expect((await rulesOf(late)).items[0]!.certainty).toMatchObject({ state: 'without_evidence', evidence: { pieces: 1, earlierWording: 1 } })
  })

  test('RUL-2: nobody confirms a rule through the repository: other words, another rule, feature or date, a made-up seal, another organisation', async () => {
    const m = await newProject()
    await inEveryState(m)
    await exported(m, { includeProjectDocuments: true })
    const file = JSON.parse(host.fileAt('main', FEATURES)!) as { confirmed: Record<string, Array<Record<string, string>>> }
    const [good] = file.confirmed.refunds!
    const words = 'Nobody said where this comes from.'
    const tried = [
      { ...good, rule: 'REQ-REF-005', text: words },
      { ...good, text: 'Every other refund is paid at night.' },
      { ...good, at: '2030-01-01T00:00:00.000Z' },
      { ...good, by: P.owner.userId },
      { rule: 'REQ-REF-005', text: words, at: good!.at, seal: 'x'.repeat(43) },
      { rule: 'REQ-REF-005', text: words, at: good!.at, seal: '' },
    ]
    for (const entry of tried) {
      host.push('main', { [FEATURES]: JSON.stringify({ ...file, features: {}, confirmed: { refunds: [entry] } }) })
      const other = await newProject()
      const imp = await preview(other)
      expect(imp.files.find((f) => f.path === FEATURES)).toMatchObject({ status: 'unchanged' })
      await apply(imp.id)
      expect((await rulesOf(await featureId(other))).certainty!.confirmed).toBe(0)
    }
    // of another feature of the same words
    host.push('main', { [FEATURES]: JSON.stringify({ ...file, features: {}, confirmed: { payments: [good] } }), '.nexgile/features/payments.md': FIVE })
    const other = await newProject()
    await apply((await preview(other)).id)
    expect((await rulesOf(await featureId(other, 'payments'))).certainty!.confirmed).toBe(0)
    // sealed elsewhere: a key that is neither this installation's nor an earlier one of it
    host.push('main', { [FEATURES]: JSON.stringify({ ...file, features: {} }) })
    keys = [new Uint8Array(32).fill(2)]
    expect((await preview(await newProject())).files.find((f) => f.path === FEATURES)).toMatchObject({ status: 'unchanged' })
    // an earlier key still opens what it sealed, and with the switch off nothing is taken over
    keys = [new Uint8Array(32).fill(2), new Uint8Array(32).fill(1)]
    expect((await preview(await newProject())).files.find((f) => f.path === FEATURES)).toMatchObject({ status: 'fast_forward', confirmations: 3 })
    certaintyOn = false
    expect((await preview(await newProject())).files.find((f) => f.path === FEATURES)).toMatchObject({ status: 'unchanged' })
    // a file that is not one is refused as a whole
    host.push('main', { [FEATURES]: JSON.stringify({ ...file, confirmed: { refunds: [{ text: words }] } }) })
    expect((await preview(await newProject())).files.find((f) => f.path === FEATURES)).toMatchObject({ status: 'refused', reason: 'invalid_sources' })
  })

  test('RUL-2: an old export brings back no confirmation that was taken back, and replaces no newer one; who left the organisation is not named', async () => {
    const m = await newProject()
    const id = await inEveryState(m)
    await exported(m, { includeProjectDocuments: true })
    w.clock.now += 1000
    const taken = (await rulesOf(id)).items.find((r) => r.ref === 'REQ-REF-002')!.id
    expect((await w.call(P.editor, 'DELETE', `${rulesPath(id)}/${taken}/confirmation`)).status).toBe(200)
    await confirm(id, 'A refund needs no receipt.', P.owner)
    const now = await statesOf(id)
    expect(now[2]).toEqual(['REQ-REF-003', 'confirmed', null, [P.owner.userId, expect.any(String), 'A refund needs no receipt.', true]])
    const imp = await preview(m)
    expect(imp.files.find((f) => f.path === FEATURES)).toMatchObject({ status: 'unchanged' })
    await apply(imp.id)
    expect(await statesOf(id)).toEqual(now)

    const gone = await w.signIn(`srf-gone-${Date.now().toString(36)}@a.test`)
    await addMember(w, A, gone, 'editor')
    await w.t.db.withOrg(A, (tx) => putMember(tx, sctx, as(P.owner), m.projectId, gone.userId, 'editor'), { userId: P.owner.userId })
    await confirm(id, 'Nobody said where this comes from.', gone)
    await exported(m, { includeProjectDocuments: true })
    await w.t.admin`delete from memberships where org_id = ${A} and user_id = ${gone.userId}`
    const other = await newProject()
    await apply((await preview(other)).id)
    expect((await statesOf(await featureId(other)))[5]).toEqual(['REQ-REF-005', 'confirmed', null, [null, expect.any(String), 'Nobody said where this comes from.', true]])
  })
})

describe('import', () => {
  test('what this project exported changes nothing here, and does not bring back what was taken away', async () => {
    const { m, s, made } = await withSources()
    await exported(m)
    expect(planOf((await preview(m)).files)).toEqual(['unchanged', 0])
    expect((await w.call(P.editor, 'DELETE', `${sourcesPath(s.docs.requirements!)}/${made.said.id}`)).status).toBe(204)
    const before = (await list(s.docs.requirements!, P.owner)).map((x) => x.id)
    const imp = await preview(m)
    expect(planOf(imp.files)).toEqual(['unchanged', 0])
    await apply(imp.id)
    expect((await list(s.docs.requirements!, P.owner)).map((x) => x.id)).toEqual(before)
  })

  test('another project gets the spec with its sources; a file it does not have is "not in this project", and is found once it is added', async () => {
    const { m, s } = await withSources()
    await exported(m)
    const other = await newProject()
    const imp = await preview(other)
    expect(planOf(imp.files)).toEqual(['new', 5])
    await apply(imp.id)
    const there = await docsOf(other.projectId, s.slug)
    const missing = { kind: 'knowledge', state: 'not_in_project', origin: 'imported', readable: true }
    const expected = [
      { anchor: '1.1', ...missing, name: NAMES.policy, version: 3, quote: WORDS.policy },
      { anchor: '1.2', kind: 'knowledge', name: NAMES.rules, version: 1, quote: WORDS.rules, state: 'here', origin: 'imported', readable: true },
      { anchor: '1.3', ...missing, name: null, version: 2, quote: null },
      { anchor: '1.3', kind: 'statement', name: null, version: null, quote: 'Decided by the head of support on 3 March 2026.', state: null, origin: 'imported', readable: true },
    ]
    expect(await seen(there.docs.requirements!)).toEqual(expected)
    expect(await seen(there.docs.design!)).toMatchObject([{ anchor: '#overview', kind: 'web', name: 'Refund rules', quote: 'A refund is free of charge.', origin: 'imported' }])
    // the version the import wrote lists them, and the import is in the activity with ids and kinds only
    const versions = (await w.t.admin`select kind, jsonb_array_length(requirement_sources) as n from spec_document_versions where document_id = ${there.docs.requirements!} order by id`) as Array<{ kind: string; n: number }>
    expect(versions.map((v) => [v.kind, v.n])).toEqual([['auto', 0], ['import', 4]])
    const events = (await w.t.admin`select data from spec_activity where project_id = ${other.projectId} and verb = 'specs.source.added'`) as Array<{ data: Record<string, unknown> }>
    expect(events.length).toBe(5)

    // again: nothing
    const again = await preview(other)
    expect(planOf(again.files)).toEqual(['unchanged', 0])
    await apply(again.id)
    expect(await seen(there.docs.requirements!)).toEqual(expected)

    // somebody adds the policy (another file id, the same bytes): the next import finds it by its SHA-256
    const added = await file(other.projectId, 'policy', 1)
    const found = await preview(other)
    expect(planOf(found.files)).toEqual(['fast_forward', 1])
    await apply(found.id)
    expect((await list(there.docs.requirements!)).find((x) => x.anchor === '1.1')).toMatchObject({ fileId: added, fileVersion: 1, name: NAMES.policy, quote: WORDS.policy, fileState: 'here' })

    // and out again: the same places and files
    await exported(other)
    expect(JSON.parse(fileOf(s.slug)!).documents.requirements.map((e: { anchor: string; kind: string; file?: { name?: string } }) => [e.anchor, e.kind, e.file?.name ?? null])).toEqual([
      ['1.1', 'knowledge', NAMES.policy],
      ['1.2', 'knowledge', NAMES.rules],
      ['1.3', 'knowledge', null],
      ['1.3', 'statement', null],
    ])
  })

  test('a file edited in the repository: a new entry is added at its place, one for a place that is not there is left out, words the file does not hold are left out', async () => {
    const m = await newProject()
    const s = await newSpec(m)
    const policy = await file(m.projectId, 'policy')
    await name(s.docs.requirements!, '1.1', { kind: 'knowledge', fileId: policy, quote: WORDS.policy })
    await exported(m)
    const json = JSON.parse(fileOf(s.slug)!)
    const [first] = json.documents.requirements
    json.documents.requirements.push(
      { ...first, id: crypto.randomUUID(), anchor: '1.2', anchorText: '', quote: 'Buyers never get anything back.' },
      { ...first, id: crypto.randomUUID(), anchor: '9.9', anchorText: '' },
      { id: crypto.randomUUID(), anchor: '1.3', kind: 'statement', quote: `Decided by ops, key AKIA${'IOSFODNN7EXAMPLE'}` },
    )
    host.push('main', { [pathOf(s.slug)]: JSON.stringify(json) })
    const imp = await preview(m)
    expect(planOf(imp.files)).toEqual(['fast_forward', 2])
    await apply(imp.id)
    const now = await list(s.docs.requirements!)
    expect(now.map((x) => [x.anchor, x.kind, x.fileId]).sort()).toEqual([['1.1', 'knowledge', policy], ['1.2', 'knowledge', policy], ['1.3', 'statement', null]])
    expect(now.find((x) => x.anchor === '1.2')!.quote).toBeNull()
    expect(now.find((x) => x.anchor === '1.3')!.quote).not.toContain('IOSFODNN7EXAMPLE')
    // a file that is not a list of sources is refused, and nothing else of the import is
    host.push('main', { [pathOf(s.slug)]: '{"version": 7}' })
    const bad = await preview(m)
    expect(planOf(bad.files)).toEqual(['refused:invalid_sources', null])
    await apply(bad.id)
    expect((await list(s.docs.requirements!)).length).toBe(3)
  })

  test('a source follows its words when the repository renumbered them; an approved document takes none; the switch off leaves the file alone', async () => {
    const m = await newProject()
    const s = await newSpec(m)
    await name(s.docs.requirements!, '1.3', { kind: 'statement', statement: 'Decided by the owner.' })
    await exported(m)
    const doc = `.nexgile/specs/${s.slug}/requirements.md`
    host.push('main', { [doc]: (host.fileAt('main', doc) as string).replace(/2\. WHEN a refund[^\n]*\n3\./, '2.') })
    const imp = await preview(m)
    expect(planOf(imp.files)).toEqual(['unchanged', 0])
    await apply(imp.id)
    expect((await list(s.docs.requirements!)).map((x) => [x.anchor, x.anchorGone])).toEqual([['1.2', false]])

    const json = JSON.parse(fileOf(s.slug)!)
    json.documents.requirements.push({ id: crypto.randomUUID(), anchor: '1.1', kind: 'statement', quote: 'Decided by nobody.' })
    host.push('main', { [pathOf(s.slug)]: JSON.stringify(json) })
    on = false
    expect(planOf((await preview(m)).files)).toBeNull()
    on = true
    const approved = await preview(m)
    expect(planOf(approved.files)).toEqual(['fast_forward', 1])
    await w.t.admin`update spec_documents set lock = 'approved' where id = ${s.docs.requirements!}`
    expect(planOf((await preview(m)).files)).toEqual(['refused:document_locked', null])
    // approved between the preview and the apply: left out as well
    await apply(approved.id)
    expect((await list(s.docs.requirements!)).length).toBe(1)
  })
})

