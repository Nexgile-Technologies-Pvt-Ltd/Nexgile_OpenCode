/**
 * RPO-4 on PostgreSQL and the made-up Bitbucket Cloud with real Git repositories (each connection made by its route with an
 * access token, every call through `safeFetch`): link checks, the path search and code coverage of a repository on Bitbucket,
 * for what is its own. That the same files give the same answers as on the other hosts is in `gitlab-code.integration.ts`.
 *
 * - Links into another repository, with names in other scripts, and a suggestion from there.
 * - A push: the lines of a changed file are counted again, a moved file is suggested, and a changed one that moved too.
 * - The agent's `get_push_changes`: files, a rename, diffs, and why it could not compare.
 * - A large file is never asked for unless its lines are, and then refused by its size.
 * - A repository whose list is too large for one answer is read folder by folder.
 * - A list of files is asked for once for a commit, over Git: of the 1,000 calls an hour of a token none is used for it.
 * - A wait, no answer, a refused token, a removed repository and the kill switch: no link becomes `missing`, and each says its
 *   own reason.
 *
 * Run by `bun run test:platform bitbucket-code` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { createJobQueue, type JobQueue } from '@nexgile/db'
import { CodeCoverage, DocumentLinkList, LinksElsewhere, RepositoryPathList, SuggestionList } from '@nexgile/platform-client'
import { bitbucketWorld, type BitbucketWorld, type ConnectedBitbucketRepository } from '../../../../test/helpers/bitbucket.ts'
import { issueTestGrant } from '../../../../test/helpers/oauth.ts'
import { BASE, orgsWorld, twoOrgs, type OrgsWorld, type Person, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import type { AppDeps } from '../../../http/deps.ts'
import { FlagService, staticFlagSource } from '../../../flags/flags.ts'
import { JobRegistry, type JobContext } from '../../../jobs/registry.ts'
import { createCapturingLogger } from '../../../observability/logger.ts'
import { startCollab, type CollabService } from '../../collab/index.ts'
import { materializeInTx, runMaterializedHandlers } from '../../collab/materialize.ts'
import { bitbucketHost } from '../../repo-sync/hosts.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../store.ts'
import { startDesignDocs } from '../index.ts'
import { LINK_CHECK_JOB, registerLinkCheckJobs } from '../jobs.ts'
import { sharedTrees } from '../link-check.ts'
import { linkCheckEnv, treeReadDeps } from '../routes.ts'
import { registerTreeReadJobs, TREE_READ_JOB } from '../tree-store.ts'

setDefaultTimeout(60_000)

let w: OrgsWorld
let bb: BitbucketWorld
let app: WorldApp
let off: WorldApp
let deps: AppDeps
let queue: JobQueue
let collab: CollabService
let stopLinks: () => void
let sctx: SpecsContext
let A = ''
const P = {} as Record<'owner' | 'editor' | 'viewer' | 'outsider', Person>
const flagRows = staticFlagSource(new Map([['cloud.bitbucket', { enabled: true, percent: 100 }]]))
/** The most bytes of a list of files that one answer may have; undefined as in production. */
const tree: { max?: number } = {}
const log = createCapturingLogger({ env: 'test', version: 'test' })
const org = () => `/api/v1/orgs/${A}`

function jobs(): JobRegistry {
  const registry = new JobRegistry()
  const host = (orgId: string, repo: Parameters<ReturnType<typeof bitbucketHost>>[1]) => bitbucketHost(deps, tree.max ? { maxTreeBytes: tree.max } : {})(orgId, repo)
  registerLinkCheckJobs(registry, { env: () => ({ ...linkCheckEnv(deps), host }), enabled: () => true })
  registerTreeReadJobs(registry, { ...treeReadDeps(deps), host })
  return registry
}

async function run(kind: string): Promise<Array<Error | null>> {
  await w.t.admin`update jobs set run_at = now() where kind = ${kind} and status in ('queued', 'failed')`
  const def = jobs().get(kind)!
  const out: Array<Error | null> = []
  for (const job of await queue.claim('bitbucket-code-test', [kind], 100, 60)) {
    const ctx: JobContext = { jobId: job.id, kind, orgId: job.orgId, attempt: job.attempt, maxAttempts: job.maxAttempts, log: log.logger, signal: new AbortController().signal, db: w.t.db, queue, now: () => new Date() }
    try {
      await def.handler(job.payload, ctx)
      await queue.complete(job.id, 'bitbucket-code-test')
      out.push(null)
    } catch (err) {
      await queue.fail(job.id, 'bitbucket-code-test', err)
      out.push(err as Error)
    }
  }
  return out
}

beforeAll(async () => {
  w = await orgsWorld()
  const c = await twoOrgs(w, 'bbcode')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.editor = c.members.A.editor
  P.viewer = c.members.A.viewer
  P.outsider = c.members.B.owner
  bb = await bitbucketWorld(w, { auditSink: w.deps.auditSink, logger: log.logger })
  const { gitTokens } = bb
  const on = new FlagService({ env: 'test', source: flagRows, logger: w.deps.logger })
  const without = new FlagService({ env: 'test', source: staticFlagSource(new Map([['cloud.bitbucket', { enabled: false }]])), logger: w.deps.logger })
  await Promise.all([on.start(), without.start()])
  deps = { ...w.deps, gitTokens, flags: on, logger: log.logger, now: () => w.clock.now }
  app = w.app({ deps: { gitTokens, flags: on } })
  off = w.app({ deps: { gitTokens, flags: without } })
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 10_000 }, now: () => w.clock.now }
  queue = createJobQueue(w.t.db)
  stopLinks = startDesignDocs({ db: w.t.db, logger: log.logger, now: () => w.clock.now })
  // it writes the suggestions
  const config = { ...w.deps.config.specsCollab, groupCommitMs: 20, roomUnloadMs: 200, materializeDebounceMs: 50, materializeMaxMs: 300 }
  collab = await startCollab({ db: w.t.db, config, logger: log.logger, authenticator: w.deps.authenticator, audit: w.deps.auditSink, now: () => w.clock.now, flags: w.deps.flags })
}, 120_000)

afterAll(async () => {
  stopLinks?.()
  await collab?.close()
  await bb?.stop()
  if (w) {
    const lines = [...log.lines, ...app.logs().map((e) => JSON.stringify(e))].join('\n')
    for (const word of [...bb.secrets, 'src/orders', 'part-0']) expect(lines.includes(word)).toBe(false)
    await w.close()
  }
}, 60_000)

beforeEach(() => {
  tree.max = undefined
  bb.server.clearFaults()
  sharedTrees.clear()
  w.clock.now += 3_601_000
})

const PRODUCTS = ['Bitbucket Cloud', 'Bitbucket Data Center']
let n = 0
async function aProject(...repositories: Array<Pick<ConnectedBitbucketRepository, 'gitRepositoryId'>>): Promise<{ projectId: string; at: string[] }> {
  const actor = { userId: P.owner.userId, source: 'person' as const }
  const projectId = await w.t.db.withOrg(
    A,
    async (tx) => {
      const project = await createProject(tx, sctx, actor, { name: 'Bitbucket code', key: `BC${++n}`, description: 'RPO-4', visibility: 'private' })
      await putMember(tx, sctx, actor, project.id, P.editor.userId, 'editor')
      await putMember(tx, sctx, actor, project.id, P.viewer.userId, 'viewer')
      return project.id
    },
    { userId: P.owner.userId },
  )
  const at: string[] = []
  for (const { gitRepositoryId } of repositories) {
    w.clock.now += 61_000
    const res = await app.call(P.owner, 'POST', `${org()}/spec-projects/${projectId}/repositories`, { gitRepositoryId })
    expect(res.status).toBe(201)
    at.push(res.body.id)
  }
  return { projectId, at }
}

async function aDesign(projectId: string, markdown: string): Promise<string> {
  const res = await app.call(P.owner, 'POST', `${org()}/spec-projects/${projectId}/documents`, { kind: 'system_design', name: `design-${++n}`, title: `Design ${n}`, scope: 'service' })
  expect(res.status).toBe(201)
  w.clock.now += 61_000
  const out = await w.t.db.withOrg(A, (tx) => materializeInTx(tx, { audit: w.deps.auditSink }, { documentId: res.body.id, markdown, actorUserId: P.editor.userId, maxBytes: DEFAULT_SPECS_LIMITS.maxDocumentBytes }), { userId: P.editor.userId })
  if (out.status !== 'changed') throw new Error(`not written: ${out.status}`)
  await runMaterializedHandlers(out.event, log.logger)
  return res.body.id
}

/** "Check again" as a person presses it, then its job. */
async function checkAgain(documentId: string): Promise<Array<Error | null>> {
  w.clock.now += 61_000
  expect((await app.call(P.editor, 'POST', `${org()}/documents/${documentId}/links/check`)).status).toBe(202)
  return run(LINK_CHECK_JOB)
}
const links = async (documentId: string) => DocumentLinkList.parse((await app.call(P.viewer, 'GET', `${org()}/documents/${documentId}/links`)).body)
const statuses = (l: DocumentLinkList): Record<string, string> => Object.fromEntries(l.items.filter((i) => i.kind === 'code').map((i) => [i.href.replace(/^#\[\[(?:file|folder):(.*)\]\]$/, '$1'), i.status]))
const suggestions = async (documentId: string) => JSON.stringify(SuggestionList.parse((await app.call(P.viewer, 'GET', `${org()}/documents/${documentId}/suggestions`)).body).items)
async function coverage(projectId: string, via: WorldApp = app): Promise<CodeCoverage> {
  w.clock.now += 61_000
  const res = await via.call(P.viewer, 'GET', `${org()}/spec-projects/${projectId}/code-coverage`)
  expect(res.status).toBe(200)
  return CodeCoverage.parse(res.body)
}
const search = (projectId: string, repositoryId: string, q: string, via: WorldApp = app, who: Person | null = P.viewer) => via.call(who, 'GET', `${org()}/spec-projects/${projectId}/repositories/${repositoryId}/paths?q=${encodeURIComponent(q)}`)

test.each(PRODUCTS)('%s: links into another repository are checked, with names in other scripts, and one that is missing here is found there', async (product) => {
  const connect = product === 'Bitbucket Cloud' ? bb.connect : bb.connectServer
  const [web, mobile] = [await connect(app, P.owner, A, { files: { 'src/orders.ts': 'export {}\n' } }), await connect(app, P.owner, A, { files: { 'src/pay ment/Größe #1.ts': 'one\ntwo\n', 'mobile/pay.ts': 'export {}\n' } })]
  expect(mobile.fullName).toMatch(/^(?:contoso-|P)\d+\/web-shop$/)
  const m = await aProject(web, mobile)
  const doc = await aDesign(m.projectId, `# Both\n\n#[[file:src/orders.ts]] #[[file:${mobile.fullName}//src/pay ment/Größe #1.ts]] #[[folder:${mobile.fullName}//src/none]] #[[file:mobile/pay.ts]]\n`)
  expect(await run(LINK_CHECK_JOB)).toEqual([null])
  expect(statuses(await links(doc))).toEqual({ 'src/orders.ts': 'ok', [`${mobile.fullName}//src/pay ment/Größe #1.ts`]: 'ok', [`${mobile.fullName}//src/none`]: 'missing', 'mobile/pay.ts': 'missing' })
  const res = await app.call(P.editor, 'POST', `${org()}/spec-projects/${m.projectId}/links/elsewhere`)
  expect(LinksElsewhere.parse(res.body)).toMatchObject({ found: 1, notRead: [] })
  expect(await suggestions(doc)).toContain(`${mobile.fullName}//mobile/pay.ts`)
  expect((await coverage(m.projectId)).repositories.map((r) => [r.fullName, r.provider, r.files, r.error])).toEqual([[web.fullName, 'bitbucket', 1, null], [mobile.fullName, 'bitbucket', 2, null]])
})

describe('a push', () => {
  test.each(PRODUCTS)('%s: the lines of a changed file are counted again; a moved file is suggested, and so is one that was changed as it moved', async (product) => {
    const lines = Array.from({ length: 40 }, (_, i) => `export const n${i} = ${i}`)
    const r = await (product === 'Bitbucket Cloud' ? bb.connect : bb.connectServer)(app, P.owner, A, { files: { 'src/a.ts': 'one\n'.repeat(5), 'src/old/name.ts': `${lines.join('\n')}\n`, 'src/old/other.ts': `${lines.join('\n// \n')}\n` } })
    const m = await aProject(r)
    const doc = await aDesign(m.projectId, '# Moves\n\n[lines](../../src/a.ts#L5), #[[file:src/old/name.ts]] and #[[file:src/old/other.ts]].\n')
    expect(await run(LINK_CHECK_JOB)).toEqual([null])
    expect(statuses(await links(doc))).toEqual({ '../../src/a.ts#L5': 'ok', 'src/old/name.ts': 'ok', 'src/old/other.ts': 'ok' })
    r.repository.write('main', { 'src/a.ts': 'one\n'.repeat(3), 'src/old/name.ts': null, 'src/new/name.ts': `${lines.join('\n')}\n`, 'src/old/other.ts': null, 'src/new/other.ts': `${lines.with(3, 'export const changed = 1').join('\n// \n')}\n` })
    expect(await checkAgain(doc)).toEqual([null])
    expect(statuses(await links(doc))).toEqual({ '../../src/a.ts#L5': 'missing', 'src/old/name.ts': 'missing', 'src/old/other.ts': 'missing' })
    const said = await suggestions(doc)
    for (const path of ['src/new/name.ts', 'src/new/other.ts']) expect(said).toContain(path)
  })
})

describe('get_push_changes', () => {
  type ToolResult = { isError?: boolean; content: Array<{ text?: string }>; structuredContent?: Record<string, any> }
  const callAs = async (who: Person, args: Record<string, unknown>, on: WorldApp = app): Promise<ToolResult> => {
    const grant = await issueTestGrant({ db: w.t.db, userId: who.userId, scopes: ['specs:read'], resources: ['/mcp'], now: new Date(w.clock.now) })
    const client = new Client({ name: 'Bitbucket code test', version: '1.0.0' })
    await client.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), { fetch: (url, init) => on.fetch(String(url), init), requestInit: { headers: { Authorization: `Bearer ${grant.accessToken}` } } }))
    try {
      return (await client.callTool({ name: 'get_push_changes', arguments: args })) as ToolResult
    } finally {
      await client.close()
    }
  }
  const why = (r: ToolResult) => [r.structuredContent?.code, r.structuredContent?.details?.reason ?? r.structuredContent?.details?.flag]

  test('the files and diffs of a push, a rename, a picture; a limit, no answer, a refused sign-in and the switch each say their reason', async () => {
    const r = await bb.connect(app, P.owner, A, { files: { 'src/tax.ts': 'export const tax = 1\n', 'src/pay ment/Größe #1.ts': 'one\ntwo\n' } })
    await aProject(r)
    const before = r.repository.git.head('main')!
    r.repository.write('main', { 'src/tax.ts': null, 'src/duty.ts': 'export const tax = 1\n' })
    const after = r.repository.write('main', { 'src/pay ment/Größe #1.ts': 'one\n2\ntwo\n', 'logo.png': new Uint8Array([137, 80, 78, 71, 0, 1, 2]) })
    // by its id, and by its path as a person writes it
    for (const repository of [r.gitRepositoryId, r.fullName]) {
      const said = await callAs(P.viewer, { repository, before, after })
      expect(said.isError).toBeFalsy()
      expect(said.structuredContent).toMatchObject({ repository: { id: r.gitRepositoryId, fullName: r.fullName }, status: 'ahead', commits: 2, complete: true })
      expect((said.structuredContent!.files as Array<Record<string, unknown>>).map((f) => [f.path, f.previousPath, f.status, f.additions, f.deletions, f.patchOmitted])).toEqual([
        ['logo.png', null, 'added', 0, 0, 'not_given'],
        ['src/duty.ts', 'src/tax.ts', 'renamed', 0, 0, 'not_given'],
        ['src/pay ment/Größe #1.ts', null, 'modified', 1, 0, null],
      ])
      const text = said.content.map((c) => c.text ?? '').join('\n')
      expect(text).toContain('- renamed src/tax.ts → src/duty.ts [no diff: not given]')
      expect(text).toContain('+2')
      expect(text).not.toMatch(/GitHub|GitLab/)
    }
    const args = { repository: r.gitRepositoryId, before, after }
    expect(why(await callAs(P.editor, { ...args, after: 'e'.repeat(40) }))[0]).toBe('not_found')
    expect(why(await callAs(P.outsider, args))[0]).toBe('not_found')
    expect(why(await callAs(P.editor, args, off))).toEqual(['feature_disabled', 'cloud.bitbucket'])
    bb.server.fail({ path: /\/diffstat\//, times: 1 }, { kind: 'status', status: 429, headers: { 'Retry-After': '30' } })
    expect((await callAs(P.editor, args)).structuredContent!.code).toBe('rate_limited')
    // nothing is asked until the time that Bitbucket named
    expect((await callAs(P.editor, args)).structuredContent!.code).toBe('rate_limited')
    w.clock.now += 31_000
    bb.server.fail({ path: /\/diffstat\//, times: 1 }, { kind: 'status', status: 500 })
    expect(why(await callAs(P.editor, args))).toEqual(['unavailable', 'bitbucket_unavailable'])
    r.workspace.removeRepository(r.repository.slug)
    expect(why(await callAs(P.editor, args))).toEqual(['unavailable', 'bitbucket_error'])
  })
})

describe('large files and lists', () => {
  test('a file of 100 MB: a link to it, the coverage, the folders and the search never ask for it; a link to its lines is not checked', async () => {
    const film = 'assets/film.ts'
    const r = await bb.connect(app, P.owner, A, { files: { 'src/orders.ts': 'export {}\n', [film]: 'x'.repeat(100 * 1024 * 1024) } })
    const { sha } = r.repository.git.entry(r.repository.git.head('main')!, film)!
    const m = await aProject(r)
    const doc = await aDesign(m.projectId, `# Film\n\n#[[file:${film}]] [a line](../../src/orders.ts#L1)\n`)
    bb.asked()
    expect(await run(LINK_CHECK_JOB)).toEqual([null])
    expect(statuses(await links(doc))).toEqual({ [film]: 'ok', '../../src/orders.ts#L1': 'ok' })
    expect((await coverage(m.projectId)).repositories[0]).toMatchObject({ files: 2, error: null })
    expect(RepositoryPathList.parse((await search(m.projectId, m.at[0]!, 'film')).body).items[0]).toMatchObject({ path: film })
    // a push beside it is compared without it
    r.repository.write('main', { 'src/orders.ts': 'export const a = 1\n' })
    sharedTrees.clear()
    expect(await checkAgain(doc)).toEqual([null])
    expect(bb.asked().join('\n')).not.toContain(sha)
    const lines = await aDesign(m.projectId, `# Lines\n\n[its lines](../../${film}#L3)\n`)
    expect(await run(LINK_CHECK_JOB)).toEqual([null])
    expect(statuses(await links(lines))).toEqual({ [`../../${film}#L3`]: 'unchecked' })
  })

  test('the list of a commit is asked for once, over Git, and costs no call of the API', async () => {
    const r = await bb.connect(app, P.owner, A, { files: { 'src/a.ts': 'a\n', 'src/b.ts': 'b\n' } })
    const m = await aProject(r)
    const doc = await aDesign(m.projectId, '# Calls\n\n#[[file:src/a.ts]] [a line](../../src/b.ts#L1)\n')
    bb.asked()
    expect(await run(LINK_CHECK_JOB)).toEqual([null])
    const first = bb.asked()
    expect(first.filter((one) => one.includes('api.bitbucket.org'))).toEqual([])
    expect(first.length).toBeLessThanOrEqual(6)
    // the page and a second check ask where the branch is, and no more
    await coverage(m.projectId)
    expect(await checkAgain(doc)).toEqual([null])
    expect(bb.asked().filter((one) => / [0-9a-f]{40}/.test(one) && !one.includes(r.repository.git.head('main')!))).toEqual([])
  })

  test('a list that is too large for one answer is read folder by folder: the page says so, then the links are checked', async () => {
    const files = Object.fromEntries(Array.from({ length: 600 }, (_, i) => [`src/part-${Math.floor(i / 50)}/f-${i}.ts`, `export const n = ${i}\n`]))
    const m = await aProject(await bb.connect(app, P.owner, A, { files }))
    const doc = await aDesign(m.projectId, '# Large\n\n#[[file:src/part-11/f-599.ts]] #[[file:src/part-0/none.ts]]\n')
    tree.max = 40_000
    expect(await run(LINK_CHECK_JOB)).toEqual([null])
    for (let i = 0; i < 20 && (await links(doc)).check?.error === 'reading_files'; i++) {
      expect((await run(TREE_READ_JOB)).filter(Boolean)).toEqual([])
      expect((await run(LINK_CHECK_JOB)).filter(Boolean)).toEqual([])
    }
    const l = await links(doc)
    expect(l.check).toMatchObject({ error: null })
    expect(statuses(l)).toEqual({ 'src/part-11/f-599.ts': 'ok', 'src/part-0/none.ts': 'missing' })
    // the kept list serves the page, which never asks for the whole one
    bb.asked()
    expect((await coverage(m.projectId)).repositories[0]).toMatchObject({ files: 600, covered: 1, error: null })
    expect(bb.asked().filter((one) => one.includes('api.bitbucket.org'))).toEqual([])
  })
})

describe('what Bitbucket refuses', () => {
  const DOC = '# Refused\n\n#[[file:src/a.ts]] #[[file:src/none.ts]]\n'
  const KNOWN = { 'src/a.ts': 'ok', 'src/none.ts': 'missing' }

  test('a wait, then no answer: every link keeps its status, the job tries again at the time that was asked', async () => {
    const m = await aProject(await bb.connect(app, P.owner, A, { files: { 'src/a.ts': 'a\n' } }))
    const doc = await aDesign(m.projectId, DOC)
    await run(LINK_CHECK_JOB)
    bb.server.fail({}, { kind: 'status', status: 429, retryAfter: 90 })
    const [limited] = await checkAgain(doc)
    expect(limited).toMatchObject({ name: 'RetryJobAt', retryAt: new Date(w.clock.now + 90_000) })
    let l = await links(doc)
    expect([l.check?.error, statuses(l)]).toEqual(['rate_limited', KNOWN])
    w.clock.now += 91_000
    const undo = bb.server.fail({ times: Number.POSITIVE_INFINITY }, { kind: 'status', status: 500 })
    expect(await run(LINK_CHECK_JOB)).toEqual([expect.any(Error)])
    l = await links(doc)
    expect([l.check?.error, statuses(l)]).toEqual(['host_unavailable', KNOWN])
    undo()
    expect(await run(LINK_CHECK_JOB)).toEqual([null])
    expect((await links(doc)).check).toMatchObject({ error: null })
  })

  test('a token that was revoked, a repository it does not see any more: each its own reason, no retry, no wrong "missing"', async () => {
    const r = await bb.connect(app, P.owner, A, { files: { 'src/a.ts': 'a\n' } })
    const m = await aProject(r)
    const doc = await aDesign(m.projectId, DOC)
    await run(LINK_CHECK_JOB)
    for (const [change, error, status, reason] of [
      [() => bb.fake.revoke(r.token), 'access_refused', 409, 'bitbucket_access_unavailable'],
      [() => bb.fake.token(r.token, { kind: 'workspace', target: 'another', scopes: ['repository'] }), 'repository_removed', 404, undefined],
    ] as const) {
      change()
      sharedTrees.clear()
      expect(await checkAgain(doc)).toEqual([null])
      const l = await links(doc)
      expect([l.check?.error, l.check?.provider, statuses(l)]).toEqual([error, 'bitbucket', KNOWN])
      expect((await coverage(m.projectId)).repositories[0]).toMatchObject({ files: null, error })
      const res = await search(m.projectId, m.at[0]!, 'a')
      expect([res.status, res.body.error.details?.reason]).toEqual([status, reason])
    }
  })

  test('the kill switch off: nothing is asked of Bitbucket, and the page says that it is paused; another organisation and nobody get nothing', async () => {
    const m = await aProject(await bb.connect(app, P.owner, A, { files: { 'src/a.ts': 'a\n' } }))
    const doc = await aDesign(m.projectId, DOC)
    await run(LINK_CHECK_JOB)
    bb.asked()
    expect((await coverage(m.projectId, off)).repositories.map((r) => [r.error, r.files])).toEqual([['paused', null]])
    const refused = await search(m.projectId, m.at[0]!, 'a', off)
    expect([refused.status, refused.body.error.details]).toEqual([409, { reason: 'provider_not_supported' }])
    flagRows.rows.set('cloud.bitbucket', { enabled: false })
    await deps.flags.refresh()
    expect(await checkAgain(doc)).toEqual([null])
    const l = await links(doc)
    expect([l.check?.error, statuses(l)]).toEqual(['not_supported', KNOWN])
    expect(bb.asked()).toEqual([])
    flagRows.rows.set('cloud.bitbucket', { enabled: true, percent: 100 })
    await deps.flags.refresh()
    expect(await checkAgain(doc)).toEqual([null])
    expect((await links(doc)).check).toMatchObject({ error: null })
    expect((await search(m.projectId, m.at[0]!, 'a', app, P.outsider)).status).toBe(404)
    expect((await search(m.projectId, m.at[0]!, 'a', app, null)).status).toBe(401)
  })
})
