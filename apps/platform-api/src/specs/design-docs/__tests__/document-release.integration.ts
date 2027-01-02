/**
 * RPO-10 on PostgreSQL and OPS-01's fake GitHub: a project document that describes a release has its code links and its
 * coverage read at the branch, tag or commit the release names, not at the default branch.
 *
 * - `main` moved and deleted files of release 5: the links of its document stay found, at the commit of the tag, with no
 *   suggestion and no comment; a push to `main` checks it no more and lists it nowhere as out of date.
 * - A push to the release's branch checks it again; the branch deleted: `release_not_found`, what was found stays, and the
 *   document is read and written as before; the branch made again: found.
 * - What a planned release names is changed, or a release deleted: its documents are checked again. A repository that the
 *   release names nothing in: `release_without_code`, and the other repository's links are checked all the same.
 * - A submodule is read at the commit the release has pinned.
 * - Coverage: a release's documents count for that release only, each release against its own files.
 * - Who may set it: whoever may edit the document. A Viewer 403, another organisation 404, a release of another project
 *   or a deleted one 404, a spec's document 409. The kill switch: 403, nothing is asked of the host, nothing changes.
 * - The release changed while the host was asked: what that check found is not written.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createJobQueue, type JobQueue } from '@nexgile/db'
import { CodeCoverage, CoverageLeftOutFiles, DesignDocumentList, DocumentCodeFiles, DocumentLinkList, DocumentReleaseAnswer, SpecCommentThreadList, SuggestionList, type Release } from '@nexgile/platform-client'
import type { CodeReleaseRefType } from '@nexgile/shared/protocol'
import { startFakeGitHub, type FakeGitHub } from '../../../../../../infra/dev/fake-github/server.ts'
import { FakeGitRepository, type FileContent } from '../../../../test/fakes/git-repository.ts'
import { answeredOrWaiting } from '../../../../test/helpers/at-once.ts'
import { githubConfigOf } from '../../../../test/helpers/github.ts'
import { testFixtures } from '../../../../test/helpers/github-world.ts'
import { switchOff } from '../../../../test/helpers/switched-off.ts'
import { addMember, orgsWorld, twoOrgs, type OrgsWorld, type Person, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { FlagService, staticFlagSource } from '../../../flags/flags.ts'
import { JobRegistry, type JobContext } from '../../../jobs/registry.ts'
import type { GitEvent } from '../../../modules/git/event-bus.ts'
import { createCapturingLogger } from '../../../observability/logger.ts'
import { WebSocketRouteRegistry } from '../../../server.ts'
import { startCollab, type CollabService } from '../../collab/index.ts'
import { materializeInTx, runMaterializedHandlers } from '../../collab/materialize.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../store.ts'
import { startDesignDocs } from '../index.ts'
import { LINK_CHECK_JOB, registerLinkCheckJobs } from '../jobs.ts'
import { checkDocumentLinks, sharedTrees, type LinkCheckEnv } from '../link-check.ts'
import { allCodeLinks, documentsWithCodeLinksByRepository, linksCovering } from '../linking.ts'
import { followMissingLinks } from '../moved-links.ts'
import { documentsLinkingInto, linkRechecksForPush, runLinkRecheck, type LinkRecheckPushOptions } from '../push-rechecks.ts'
import { linkCheckEnv, movedLinksEnv } from '../routes.ts'

setDefaultTimeout(60_000)

const NAMES = ['shop', 'lib', 'app'] as const
type Name = (typeof NAMES)[number]
const full = (name: Name) => `octo-org/${name}`
const PERMISSIONS = { contents: 'write', metadata: 'read', pull_requests: 'write' }

let gh: FakeGitHub
let w: OrgsWorld
let off: WorldApp
let queue: JobQueue
let stopLinks: () => void
let sctx: SpecsContext
let collab: CollabService
let A = ''
const P = {} as Record<'owner' | 'editor' | 'viewer' | 'outsider', Person>
const git = {} as Record<Name, string>
const repo = {} as Record<Name, FakeGitRepository>
const registry = new JobRegistry()
const log = createCapturingLogger({ env: 'test', version: 'test' })
const org = () => `/api/v1/orgs/${A}`
const inTx = <T>(fn: Parameters<typeof w.t.db.withOrg<T>>[1]) => w.t.db.withOrg(A, fn)

const checkEnv = (): LinkCheckEnv => ({ ...linkCheckEnv(w.deps), logger: log.logger, follow: (input) => followMissingLinks({ ...movedLinksEnv(w.deps), logger: log.logger }, input) })

/** Runs the queued link checks now; how many there were. */
async function runChecks(): Promise<number> {
  await w.t.admin`update jobs set run_at = now() where kind = ${LINK_CHECK_JOB} and status in ('queued', 'failed')`
  const def = registry.get(LINK_CHECK_JOB)!
  const jobs = await queue.claim('document-release-test', [LINK_CHECK_JOB], 100, 60)
  for (const job of jobs) {
    const ctx: JobContext = { jobId: job.id, kind: job.kind, orgId: job.orgId, attempt: job.attempt, maxAttempts: job.maxAttempts, log: log.logger, signal: new AbortController().signal, db: w.t.db, queue, now: () => new Date(w.clock.now) }
    await def.handler(job.payload, ctx)
    await queue.complete(job.id, 'document-release-test')
  }
  return jobs.length
}

/** The files of release 5, and what `main` made of them since. */
const V5: Record<string, FileContent> = {
  'README.md': '# Shop\n',
  'src/session/limits.ts': '// how long a session is valid\n'.repeat(40),
  'src/session/store.ts': 'export const store = 1\n',
  'src/reports/monthly.ts': 'export const monthly = 1\n',
}
const SINCE: Record<string, FileContent | null> = {
  'src/session/limits.ts': null,
  'src/session/store.ts': null,
  'src/reports/monthly.ts': null,
  'src/auth/limits.ts': '// how long a session is valid\n'.repeat(40),
}
const LINKS = '# Sessions\n\n[limits](../../src/session/limits.ts#L12), [reports](../../src/reports), [new](../../src/auth/limits.ts)\n'
const AT = { v5: '', head: '' }

beforeAll(async () => {
  const fixtures = testFixtures()
  fixtures.repositories = NAMES.map((name, i) => ({ fullName: full(name), id: 53_000 + i, private: true, defaultBranch: 'main' }))
  fixtures.installations = [{ id: 42, account: 'octo-org', repositorySelection: 'selected', repositories: NAMES.map(full), users: ['octo-owner'] }]
  gh = await startFakeGitHub({ port: 0, fixtures, lazyRepos: true })
  w = await orgsWorld({ config: { github: githubConfigOf(gh) } })
  const c = await twoOrgs(w, 'drel')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.outsider = c.members.B.owner
  for (const who of ['editor', 'viewer'] as const) {
    P[who] = await w.signIn(`drel-${who}-${Date.now().toString(36)}@a.test`)
    await addMember(w, A, P[who], 'editor')
  }
  const flags = new FlagService({ env: 'test', source: staticFlagSource(new Map([['specs.code_releases', { enabled: false }]])), logger: w.deps.logger })
  await flags.start()
  off = w.app({ deps: { flags } })
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 10_000 }, now: () => w.clock.now }
  queue = createJobQueue(w.t.db)
  registerLinkCheckJobs(registry, { env: checkEnv, enabled: () => true })
  stopLinks = startDesignDocs({ db: w.t.db, logger: log.logger, now: () => w.clock.now })
  const collabConfig = { ...w.deps.config.specsCollab, groupCommitMs: 20, roomUnloadMs: 200, materializeDebounceMs: 50, materializeMaxMs: 300 }
  collab = await startCollab({ db: w.t.db, config: collabConfig, logger: log.logger, authenticator: w.deps.authenticator, audit: w.deps.auditSink, now: () => w.clock.now, webSockets: new WebSocketRouteRegistry() })
  const now = new Date()
  const installation = Bun.randomUUIDv7()
  await w.t.admin`
    insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, installed_by, created_at, updated_at)
    values (${installation}, ${A}, 'github', '42', 'octo-org', 'organization', 'selected', ${PERMISSIONS}::jsonb, ${P.owner.userId}, ${now}, ${now})`
  for (const [i, name] of NAMES.entries()) {
    git[name] = Bun.randomUUIDv7()
    await w.t.admin`
      insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
      values (${git[name]}, ${A}, ${installation}, 'github', ${String(53_000 + i)}, ${full(name)}, 'main', true, ${`${gh.webUrl}/${full(name)}`}, ${`${gh.webUrl}/${full(name)}.git`}, ${now})`
    // asked for once, the fake makes the repository
    gh.state.gitDir(full(name))
    repo[name] = new FakeGitRepository(gh.state.gitDir(full(name)))
  }
  AT.v5 = repo.shop.write('main', V5, { message: 'Release 5' })!
  repo.shop.tag('v5', AT.v5, 'Release 5')
  AT.head = repo.shop.write('main', SINCE, { message: 'Sessions moved, reports left' })!
  repo.lib.write('main', { 'README.md': '# Lib\n', 'src/money.ts': 'export const money = 1\n' })
}, 120_000)

afterAll(async () => {
  stopLinks?.()
  await collab?.close()
  // no path, branch or file text is ever in a log line
  const lines = log.lines.join('\n')
  for (const word of ['src/session', 'release/', 'how long a session']) expect(lines).not.toContain(word)
  await w?.close()
  await gh?.stop()
}, 60_000)

beforeEach(() => {
  gh.clearFaults()
  sharedTrees.clear()
  w.clock.now += 3_601_000
})

let n = 0
interface Made {
  projectId: string
  at: Partial<Record<Name, string>>
}

async function aProject(names: readonly Name[] = ['shop']): Promise<Made> {
  const owner = { userId: P.owner.userId, source: 'person' as const }
  const projectId = await w.t.db.withOrg(
    A,
    async (tx) => {
      const project = await createProject(tx, sctx, owner, { name: 'Releases', key: `DR${++n}`, description: 'RPO-10', visibility: 'private' })
      await putMember(tx, sctx, owner, project.id, P.editor.userId, 'editor')
      await putMember(tx, sctx, owner, project.id, P.viewer.userId, 'viewer')
      return project.id
    },
    { userId: P.owner.userId },
  )
  const at: Made['at'] = {}
  for (const name of names) {
    w.clock.now += 61_000
    const res = await w.call(P.owner, 'POST', `${org()}/spec-projects/${projectId}/repositories`, { gitRepositoryId: git[name] })
    expect(res.status).toBe(201)
    at[name] = res.body.id
  }
  return { projectId, at }
}

type Code = Partial<Record<Name, [CodeReleaseRefType, string]>>
const repositoriesOf = (m: Made, code: Code) => Object.entries(code).map(([name, [refType, ref]]) => ({ repositoryId: m.at[name as Name]!, refType, ref }))

async function aRelease(m: Made, name: string, code: Code): Promise<Release> {
  const res = await w.call(P.owner, 'POST', `${org()}/spec-projects/${m.projectId}/releases`, { name, kind: 'release', repositories: repositoriesOf(m, code) })
  expect(res.status).toBe(201)
  return res.body.release
}

/** Writes a document's Markdown as the co-editing service does, then runs the handlers of a new revision. */
async function write(documentId: string, markdown: string): Promise<void> {
  w.clock.now += 61_000
  const out = await w.t.db.withOrg(A, (tx) => materializeInTx(tx, { audit: w.deps.auditSink }, { documentId, markdown, actorUserId: P.editor.userId, maxBytes: DEFAULT_SPECS_LIMITS.maxDocumentBytes }), { userId: P.editor.userId })
  if (out.status !== 'changed') throw new Error(`not written: ${out.status}`)
  await runMaterializedHandlers(out.event, log.logger)
}

const setRelease = (documentId: string, releaseId: string | null, who: Person = P.editor, via: Pick<OrgsWorld, 'call'> | WorldApp = w) => via.call(who, 'PUT', `${org()}/documents/${documentId}/release`, { releaseId })

async function aDesign(m: Made, markdown: string, releaseId?: string): Promise<string> {
  const res = await w.call(P.editor, 'POST', `${org()}/spec-projects/${m.projectId}/documents`, { kind: 'system_design', name: `design-${++n}`, title: `Design ${n}`, scope: 'service' })
  expect(res.status).toBe(201)
  if (releaseId) expect((await setRelease(res.body.id, releaseId)).status).toBe(200)
  await write(res.body.id, markdown)
  return res.body.id
}

const links = async (documentId: string, via: Pick<OrgsWorld, 'call'> | WorldApp = w) => {
  const out = await via.call(P.viewer, 'GET', `${org()}/documents/${documentId}/links`)
  expect(out.status).toBe(200)
  return DocumentLinkList.parse(out.body)
}
const found = (l: DocumentLinkList) => l.items.map((i) => i.status)

const pushed = (over: Partial<GitEvent>): GitEvent => ({ provider: 'github', orgId: A, repositoryId: git.shop, event: 'push', action: null, deliveryId: crypto.randomUUID(), payload: null, ...over })
const pushOptions = (over: Partial<LinkRecheckPushOptions> = {}): LinkRecheckPushOptions => ({ bus: w.deps.git.bus, db: w.t.db, logger: log.logger, now: () => w.clock.now, enabled: () => true, releases: () => true, ...over })
const pushTo = (ref: string, after: string | null, over: Partial<LinkRecheckPushOptions> = {}) =>
  linkRechecksForPush(pushOptions(over), pushed({ payload: { ref, after: after ?? '0'.repeat(40), deleted: after === null, repository: { default_branch: 'main' } } }))
const hostCalls = () => gh.requests.filter((r) => r.path.startsWith('/repos/')).length

describe('the links of a document about a release', () => {
  test('are found where the release is although main moved the files, and nobody is told to move them', async () => {
    const m = await aProject()
    const id = await aDesign(m, LINKS)
    await runChecks()
    expect((await links(id)).release).toBeNull()
    expect([found(await links(id)), (await links(id)).check.commitSha]).toEqual([['missing', 'missing', 'ok'], AT.head])

    const release = await aRelease(m, 'Release 5', { shop: ['tag', 'v5'] })
    const set = await setRelease(id, release.id)
    expect([set.status, DocumentReleaseAnswer.parse(set.body)]).toEqual([200, { release: { id: release.id, name: 'Release 5', deleted: false } }])
    // the list of designs tells of it, for whoever reads the list
    const inList = async () => DesignDocumentList.parse((await w.call(P.viewer, 'GET', `${org()}/spec-projects/${m.projectId}/design-documents`)).body).items.find((d) => d.id === id)!.release
    expect(await inList()).toEqual({ id: release.id, name: 'Release 5', deleted: false })
    expect(await runChecks()).toBe(1)
    const now = await links(id)
    expect([now.release, now.check.commitSha, now.check.error, now.check.paused]).toEqual([{ id: release.id, name: 'Release 5', deleted: false }, AT.v5, null, false])
    // the file that came later is not in release 5
    expect(now.items.map((l) => [l.status, l.checkedCommitSha])).toEqual([['ok', AT.v5], ['ok', AT.v5], ['missing', AT.v5]])
    const shop = `${gh.webUrl}/${full('shop')}/blob/${AT.v5}`
    expect(now.items.map((l) => l.url)).toEqual([`${shop}/src/session/limits.ts#L12`, `${shop}/src/reports`, undefined])
    // until the release's code was looked at, a link opens nowhere: the default branch has another code
    const later = await aDesign(m, LINKS, release.id)
    expect((await links(later)).items.map((l) => [l.status, l.url])).toEqual([['unchecked', undefined], ['unchecked', undefined], ['unchecked', undefined]])
    await runChecks()
    expect(SuggestionList.parse((await w.call(P.editor, 'GET', `${org()}/documents/${id}/suggestions`)).body).items).toEqual([])
    expect(SpecCommentThreadList.parse((await w.call(P.editor, 'GET', `${org()}/documents/${id}/comment-threads`)).body).items).toEqual([])
    const [audit] = await w.t.admin`select details from audit_events where org_id = ${A} and target_id = ${id} and action = 'specs.document.release_changed'`
    expect(audit.details).toEqual({ project_id: m.projectId, release_id: release.id, previous_release_id: null })

    // setting the same again changes nothing, and none makes it a document of today
    expect((await setRelease(id, release.id)).status).toBe(200)
    expect(await runChecks()).toBe(0)
    expect((await setRelease(id, null)).body).toEqual({ release: null })
    expect(await inList()).toBeUndefined()
    expect(await runChecks()).toBe(1)
    expect(found(await links(id))).toEqual(['missing', 'missing', 'ok'])
  })

  test('go no way with a push to main: it is not checked again, and no list has it as a document about that code', async () => {
    const m = await aProject()
    const release = await aRelease(m, 'Release 5', { shop: ['commit', AT.v5.slice(0, 12)] })
    const [about, today] = [await aDesign(m, LINKS, release.id), await aDesign(m, LINKS)]
    await runChecks()
    expect(found(await links(about))).toEqual(['ok', 'ok', 'missing'])
    expect(await inTx((tx) => documentsLinkingInto(tx, m.projectId, m.at.shop!))).toEqual([today])
    expect((await inTx((tx) => documentsLinkingInto(tx, m.projectId, m.at.shop!, { ofReleases: true }))).sort()).toEqual([about, today].sort())
    await runLinkRecheck(w.t.db, A, { projectId: m.projectId, repositoryId: m.at.shop!, commit: AT.head }, new Date(w.clock.now), log.logger, crypto.randomUUID())
    expect(await runChecks()).toBe(1)
    // what Detect code drift and list_linked_documents read
    const covering = await inTx((tx) => linksCovering(tx, { projectId: m.projectId, repositoryId: m.at.shop!, paths: ['src/session/limits.ts'] }))
    expect(covering.map((l) => l.documentId)).toEqual([today])
    expect(new Set((await inTx((tx) => allCodeLinks(tx, { projectId: m.projectId, repositoryId: null, limit: 100 }))).map((l) => l.documentId))).toEqual(new Set([today]))
    expect(await inTx((tx) => documentsWithCodeLinksByRepository(tx, { projectId: m.projectId, kinds: ['system_design'] }))).toEqual([{ repositoryId: git.shop, documents: 1 }])
  })

  test('follow the branch of the release; once it is deleted they say so, and the document stays as it was', async () => {
    const m = await aProject()
    repo.shop.setRef('refs/heads/release/5', AT.v5, null)
    const release = await aRelease(m, 'Release 5', { shop: ['branch', 'release/5'] })
    const id = await aDesign(m, LINKS, release.id)
    await runChecks()
    expect(found(await links(id))).toEqual(['ok', 'ok', 'missing'])

    // a fix on the branch brings the file; the push checks the document again, once
    const fix = repo.shop.write('release/5', { 'src/auth/limits.ts': 'export {}\n' }, { message: 'Backport' })!
    expect(await pushTo('refs/heads/release/5', fix)).toEqual([])
    await pushTo('refs/heads/release/5', fix)
    await pushTo('refs/tags/release/5', fix)
    await pushTo('refs/heads/release/50', fix)
    expect(await runChecks()).toBe(1)
    expect([found(await links(id)), (await links(id)).check.commitSha]).toEqual([['ok', 'ok', 'ok'], fix])

    repo.shop.setRef('refs/heads/release/5', null, fix)
    await pushTo('refs/heads/release/5', null, { releases: () => false })
    expect(await runChecks()).toBe(0)
    await pushTo('refs/heads/release/5', null)
    expect(await runChecks()).toBe(1)
    const gone = await links(id)
    expect([gone.check.error, gone.check.nextCheckAt, gone.release?.deleted]).toEqual(['release_not_found', null, false])
    expect([gone.check.commitSha, found(gone)]).toEqual([fix, ['ok', 'ok', 'ok']])
    const read = await w.call(P.viewer, 'GET', `${org()}/documents/${id}`)
    expect([read.status, read.body.markdown]).toEqual([200, LINKS])
    await write(id, `${LINKS}\nStill written to.\n`)

    repo.shop.setRef('refs/heads/release/5', fix, null)
    await pushTo('refs/heads/release/5', fix)
    w.clock.now += 61_000
    expect((await w.call(P.viewer, 'POST', `${org()}/documents/${id}/links/check`)).status).toBe(202)
    await runChecks()
    expect([(await links(id)).check.error, found(await links(id))]).toEqual([null, ['ok', 'ok', 'ok']])
  })

  test('of a project whose system was switched off are not checked when the branch of their release moves, and are again once it is open', async () => {
    const m = await aProject()
    repo.shop.setRef('refs/heads/release/7', AT.v5, null)
    const release = await aRelease(m, 'Release 7', { shop: ['branch', 'release/7'] })
    const id = await aDesign(m, LINKS, release.id)
    await runChecks()
    expect(found(await links(id))).toEqual(['ok', 'ok', 'missing'])
    const open = await switchOff(w.t.admin, A, m.projectId)
    const fix = repo.shop.write('release/7', { 'src/auth/limits.ts': 'export {}\n' }, { message: 'Backport' })!
    await pushTo('refs/heads/release/7', fix)
    expect(await runChecks()).toBe(0)
    expect(found(await links(id))).toEqual(['ok', 'ok', 'missing'])
    await open()
    await pushTo('refs/heads/release/7', repo.shop.write('release/7', { 'README.md': '# Shop 7\n' }, { message: 'Words' })!)
    expect(await runChecks()).toBe(1)
    expect(found(await links(id))).toEqual(['ok', 'ok', 'ok'])
  })

  test('are checked again when the release names something else, and when it is deleted', async () => {
    const m = await aProject()
    const release = await aRelease(m, 'Release 6', { shop: ['branch', 'main'] })
    const id = await aDesign(m, LINKS, release.id)
    await runChecks()
    expect(found(await links(id))).toEqual(['missing', 'missing', 'ok'])
    const path = `${org()}/spec-releases/${release.id}`
    const renamed = await w.call(P.owner, 'PATCH', path, { version: release.version, note: 'The sixth' })
    expect([renamed.status, await runChecks()]).toEqual([200, 0])
    const moved = await w.call(P.owner, 'PATCH', path, { version: renamed.body.release.version, repositories: repositoriesOf(m, { shop: ['tag', 'v5'] }) })
    expect([moved.status, await runChecks()]).toEqual([200, 1])
    expect(found(await links(id))).toEqual(['ok', 'ok', 'missing'])

    expect((await w.call(P.owner, 'DELETE', path, { reason: 'Planned twice' })).status).toBeLessThan(300)
    const calls = hostCalls()
    expect(await runChecks()).toBe(1)
    const gone = await links(id)
    expect([gone.release, gone.check.error, found(gone)]).toEqual([{ id: release.id, name: 'Release 6', deleted: true }, 'release_not_found', ['ok', 'ok', 'missing']])
    expect(hostCalls()).toBe(calls)
    // the same release cannot be chosen again; none can
    const other = await aDesign(m, LINKS)
    expect((await setRelease(other, release.id)).status).toBe(404)
    expect((await setRelease(id, null)).body).toEqual({ release: null })
  })

  test('into two repositories: each at what the release names there, one it names nothing in, and a submodule at the pinned commit', async () => {
    const m = await aProject(['app', 'lib'])
    const old = repo.lib.write('old', { 'src/coins.ts': 'export const coins = 1\n' }, { message: 'Coins', parent: null })!
    repo.lib.setRef('refs/tags/v1', old, null)
    const app = repo.app.write('main', { 'README.md': '# App\n', '.gitmodules': `[submodule "vendor/lib"]\n\tpath = vendor/lib\n\turl = ${gh.webUrl}/${full('lib')}.git\n`, 'vendor/lib': { submodule: old } })!
    repo.app.tag('v1', app)
    repo.app.write('main', { 'vendor/lib': { submodule: repo.lib.head('main')! } })
    const text = '# App\n\n[pinned](../../vendor/lib/src/coins.ts), #[[file:octo-org/lib//src/coins.ts]], [read me](../../README.md)\n'
    const [both, one] = [await aRelease(m, 'One', { app: ['tag', 'v1'], lib: ['tag', 'v1'] }), await aRelease(m, 'Only the app', { app: ['tag', 'v1'] })]
    const id = await aDesign(m, text, both.id)
    await runChecks()
    expect(new Map((await links(id)).items.map((l) => [l.href, [l.status, l.checkedCommitSha]]))).toEqual(
      new Map([
        ['../../vendor/lib/src/coins.ts', ['ok', app]],
        ['../../README.md', ['ok', app]],
        ['#[[file:octo-org/lib//src/coins.ts]]', ['ok', old]],
      ]),
    )
    await setRelease(id, one.id)
    await runChecks()
    const now = await links(id)
    expect([now.check.error, now.check.others?.map((o) => [o.fullName, o.error])]).toEqual([null, [['octo-org/lib', 'release_without_code']]])
    expect(found(now)).toEqual(['ok', 'ok', 'ok'])
    // today neither file is there: the submodule and the repository moved on
    await setRelease(id, null)
    await runChecks()
    expect(found(await links(id))).toEqual(['missing', 'ok', 'missing'])
  })

  test('a check that was asking when the release changed writes nothing', async () => {
    const m = await aProject()
    const release = await aRelease(m, 'Release 5', { shop: ['tag', 'v5'] })
    const id = await aDesign(m, LINKS, release.id)
    const env = checkEnv()
    const late: LinkCheckEnv = {
      ...env,
      host: (orgId, r) =>
        new Proxy(env.host(orgId, r), {
          get(host, key) {
            const own = Reflect.get(host, key) as unknown
            if (key !== 'getReleaseCommit') return typeof own === 'function' ? own.bind(host) : own
            return async (...args: Parameters<typeof host.getReleaseCommit>) => {
              const out = await host.getReleaseCommit(...args)
              await setRelease(id, null)
              return out
            }
          },
        }),
    }
    await checkDocumentLinks(late, A, id)
    expect([(await links(id)).check.checkedAt, found(await links(id))]).toEqual([null, ['unchecked', 'unchecked', 'unchecked']])
    await runChecks()
    expect([(await links(id)).check.commitSha, found(await links(id))]).toEqual([AT.head, ['missing', 'missing', 'ok']])
  })
})

describe('who and what', () => {
  test('an editor of the document sets its release; a Viewer, another organisation and what is no release of the project are refused', async () => {
    const [m, other] = [await aProject(), await aProject()]
    const [mine, theirs] = [await aRelease(m, 'Release 5', { shop: ['tag', 'v5'] }), await aRelease(other, 'Release 5', { shop: ['tag', 'v5'] })]
    const id = await aDesign(m, LINKS)
    expect((await setRelease(id, mine.id, P.viewer)).status).toBe(403)
    const outside = await w.call(P.outsider, 'PUT', `${org()}/documents/${id}/release`, { releaseId: mine.id })
    expect([403, 404]).toContain(outside.status)
    expect((await setRelease(id, theirs.id)).status).toBe(404)
    expect((await setRelease(id, Bun.randomUUIDv7())).status).toBe(404)
    expect((await setRelease(id, 'v5' as never)).status).toBe(400)
    expect((await links(id)).release).toBeNull()

    const spec = await w.call(P.editor, 'POST', `${org()}/spec-projects/${m.projectId}/specs`, { type: 'feature', name: 'Sessions' })
    expect(spec.status).toBe(201)
    const [requirements] = await w.t.admin`select id from spec_documents where spec_id = ${spec.body.id} limit 1`
    const refused = await setRelease(requirements.id, mine.id)
    expect([refused.status, refused.body.error?.details?.reason ?? refused.body.details?.reason]).toEqual([409, 'not_project_document'])
    // the other kinds of project documents
    for (const kind of ['product', 'steering', 'feature'] as const) {
      const made = await w.call(P.editor, 'POST', `${org()}/spec-projects/${m.projectId}/documents`, { kind, name: `about-${kind}`, title: `About ${kind}` })
      expect([kind, made.status, (await setRelease(made.body.id, mine.id)).status]).toEqual([kind, 201, 200])
    }
  })

  test('a release is set while somebody deletes it: neither waits for the other, and the document has none', async () => {
    const m = await aProject()
    const release = await aRelease(m, 'Release 5', { shop: ['tag', 'v5'] })
    const id = await aDesign(m, LINKS)
    let sent: ReturnType<typeof setRelease> | undefined
    await w.t.admin.begin(async (theirs) => {
      await theirs`select 1 from spec_releases where id = ${release.id} for update`
      sent = setRelease(id, release.id)
      expect(await answeredOrWaiting(w, sent)).toBe('waiting')
      await theirs`set local lock_timeout = '2s'`
      await theirs`update spec_documents set code_release_id = null where id = ${id}`
      await theirs`update spec_releases set deleted_at = now(), deleted_by = ${P.owner.userId}, delete_reason = 'Made twice' where id = ${release.id}`
    })
    expect((await sent!).status).toBe(404)
    expect((await links(id)).release).toBeNull()
  })

  test('the kill switch: no release is set, the host is not asked, and what was found stays', async () => {
    const m = await aProject()
    const release = await aRelease(m, 'Release 5', { shop: ['tag', 'v5'] })
    const [about, today] = [await aDesign(m, LINKS, release.id), await aDesign(m, LINKS)]
    await runChecks()
    for (const to of [release.id, null]) expect([to, (await setRelease(about, to, P.editor, off)).status]).toEqual([to, 403])
    w.clock.now += 61_000
    expect((await off.call(P.viewer, 'POST', `${org()}/documents/${about}/links/check`)).status).toBe(403)
    expect((await off.call(P.viewer, 'POST', `${org()}/documents/${today}/links/check`)).status).toBe(202)
    const calls = hostCalls()
    expect(await checkDocumentLinks({ ...checkEnv(), releases: () => false }, A, about)).toEqual({ result: 'skipped' })
    expect(hostCalls()).toBe(calls)
    const kept = await links(about, off)
    expect([kept.check.paused, kept.check.commitSha, found(kept), kept.release?.name]).toEqual([true, AT.v5, ['ok', 'ok', 'missing'], 'Release 5'])
    const plain = await links(today, off)
    expect([plain.check.paused, 'release' in plain]).toEqual([false, false])
  })
})

describe('coverage', () => {
  const coverage = async (m: Made, release?: string, via: Pick<OrgsWorld, 'call'> | WorldApp = w) => {
    const res = await via.call(P.viewer, 'GET', `${org()}/spec-projects/${m.projectId}/code-coverage${release ? `?release=${release}` : ''}`)
    return res.status === 200 ? CodeCoverage.parse(res.body) : res.status
  }

  test("a release's documents count against its own files, and not against today's", async () => {
    const m = await aProject(['shop', 'lib'])
    const release = await aRelease(m, 'Release 5', { shop: ['tag', 'v5'] })
    await aDesign(m, LINKS, release.id)
    await aDesign(m, '# Today\n\n[now](../../src/auth)\n')
    await runChecks()

    const today = (await coverage(m)) as CodeCoverage
    expect([today.release, today.repositories.map((r) => [r.fullName, r.files, r.covered, r.documents, r.commitSha])]).toEqual([
      undefined,
      [['octo-org/shop', 2, 1, 1, AT.head], ['octo-org/lib', 2, 0, 0, repo.lib.head('main')]],
    ])
    const then = (await coverage(m, release.id)) as CodeCoverage
    expect(then.release).toEqual({ id: release.id, name: 'Release 5', deleted: false })
    expect(then.repositories.map((r) => [r.fullName, r.release, r.files, r.covered, r.uncovered, r.commitSha, r.error])).toEqual([
      ['octo-org/shop', { type: 'tag', name: 'v5' }, 4, 2, [], AT.v5, null],
      ['octo-org/lib', undefined, null, null, [], null, 'release_without_code'],
    ])
    expect(then.totals).toEqual({ files: 4, covered: 2, documents: 1 })
    expect(CoverageLeftOutFiles.parse((await w.call(P.viewer, 'GET', `${org()}/spec-projects/${m.projectId}/code-coverage/left-out?repositoryId=${m.at.shop}&reason=binary&release=${release.id}`)).body)).toMatchObject({ files: 0, commitSha: AT.v5 })
  })

  test('a branch that is gone, a release of another project or deleted, and the kill switch', async () => {
    const [m, other] = [await aProject(), await aProject()]
    const gone = await aRelease(m, 'Gone', { shop: ['branch', 'release/none'] })
    expect(((await coverage(m, gone.id)) as CodeCoverage).repositories.map((r) => [r.error, r.release])).toEqual([['release_not_found', { type: 'branch', name: 'release/none' }]])
    expect(await coverage(other, gone.id)).toBe(404)
    expect(await coverage(m, gone.id, off)).toBe(403)
    expect(typeof (await coverage(m, undefined, off))).toBe('object')
    await w.call(P.owner, 'DELETE', `${org()}/spec-releases/${gone.id}`, { reason: 'Gone' })
    expect(await coverage(m, gone.id)).toBe(404)
  })

  test('the files of a document, for the evidence of its rules, are those of the release', async () => {
    const m = await aProject(['shop', 'lib'])
    const release = await aRelease(m, 'Release 5', { shop: ['tag', 'v5'] })
    const id = await aDesign(m, `${LINKS}\n#[[file:octo-org/lib//src/money.ts]]\n`)
    await runChecks()
    const files = async (via: Pick<OrgsWorld, 'call'> | WorldApp = w) =>
      DocumentCodeFiles.parse((await via.call(P.viewer, 'GET', `${org()}/documents/${id}/code-files`)).body).repositories.map((r) => [r.fullName, r.files, r.without, r.error])
    expect(await files()).toEqual([['octo-org/shop', 1, ['src/auth/limits.ts'], null], ['octo-org/lib', 1, ['src/money.ts'], null]])
    await setRelease(id, release.id)
    expect(await files()).toEqual([['octo-org/shop', 2, ['src/reports/monthly.ts', 'src/session/limits.ts'], null], ['octo-org/lib', null, [], 'release_without_code']])
    expect((await files(off)).map(([, , , error]) => error)).toEqual(['paused', 'paused'])
    await w.call(P.owner, 'DELETE', `${org()}/spec-releases/${release.id}`, { reason: 'Gone' })
    expect((await files()).map(([, , , error]) => error)).toEqual(['release_not_found', 'release_not_found'])
  })
})
