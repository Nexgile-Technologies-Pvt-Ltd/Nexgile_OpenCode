/**
 * What the integration tests of API contracts (DSI-1) share: two organisations, a project with a connected repository
 * of OPS-01's fake GitHub, the co-editing service, and a small API to write contracts from.
 */
import { expect } from 'bun:test'
import { signAppJwt } from '../../../../../../infra/dev/fake-github/keys.ts'
import { git } from '../../../../../../infra/dev/fake-github/repos.ts'
import { startFakeGitHub } from '../../../../../../infra/dev/fake-github/server.ts'
import { githubConfigOf } from '../../../../test/helpers/github.ts'
import { testFixtures } from '../../../../test/helpers/github-world.ts'
import { orgsWorld, twoOrgs, type OrgsWorld, type Person } from '../../../../test/helpers/two-orgs.ts'
import { changeFlag } from '../../../flags/store.ts'
import { startCollab } from '../../collab/index.ts'
import { connectRepository, createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../store.ts'

export const REPO = 'octo-org/alpha'
const PERMISSIONS = { actions: 'read', checks: 'write', contents: 'write', issues: 'write', metadata: 'read', pull_requests: 'write', statuses: 'read' }

/** A small valid API: a list of orders and one order. */
export const ordersApi = () => `openapi: 3.1.0
info:
  title: Orders
  version: 1.0.0
paths:
  /orders:
    get:
      x-requirements: ["1.1"]
      responses:
        "200":
          description: The orders
          content:
            application/json:
              schema:
                type: array
                items:
                  $ref: "#/components/schemas/Order"
  /orders/{id}:
    get:
      parameters:
        - { name: id, in: path, required: true, schema: { type: string } }
      responses:
        "200":
          description: One order
          content:
            application/json:
              schema:
                $ref: "#/components/schemas/Order"
components:
  schemas:
    Order:
      type: object
      required: [id]
      properties:
        id: { type: string }
        price: { type: number }
`

export interface ContractsWorld {
  w: OrgsWorld
  A: string
  /** The other organisation. */
  B: string
  owner: Person
  editor: Person
  /** The owner of the other organisation. */
  stranger: Person
  ownerActor: { userId: string; source: 'person' }
  sctx: SpecsContext
  projectId: string
  /** `spec_project_repositories.id` of the connected `octo-org/alpha`. */
  repositoryId: string
  call(who: Person | null, method: string, path: string, body?: unknown, headers?: Record<string, string>): ReturnType<OrgsWorld['call']>
  aSpec(name: string, type?: 'feature' | 'bugfix'): Promise<{ specId: string; slug: string; documents: Record<string, string> }>
  /** Commits files to the default branch as a person would; the new head. */
  commit(files: Record<string, string>): Promise<string>
  /** Names the document's text now as a version; its id. */
  nameVersion(documentId: string, name: string): Promise<string>
  flag(key: string, on: boolean): Promise<void>
  until(done: () => Promise<boolean>): Promise<void>
  close(): Promise<void>
}

export async function contractsWorld(prefix: string): Promise<ContractsWorld> {
  const gh = await startFakeGitHub({ port: 0, fixtures: testFixtures(), lazyRepos: true })
  const w = await orgsWorld({ config: { github: githubConfigOf(gh) } })
  const c = await twoOrgs(w, prefix)
  const A = c.orgA.id
  const owner = c.members.A.owner
  const editor = c.members.A.editor
  const ownerActor = { userId: owner.userId, source: 'person' as const }
  const sctx: SpecsContext = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
  const now = new Date()
  const installation = Bun.randomUUIDv7()
  await w.t.admin`
    insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, installed_by, created_at, updated_at)
    values (${installation}, ${A}, 'github', '42', 'octo-org', 'organization', 'selected', ${PERMISSIONS}::jsonb, ${owner.userId}, ${now}, ${now})`
  const gitRepository = Bun.randomUUIDv7()
  await w.t.admin`
    insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
    values (${gitRepository}, ${A}, ${installation}, 'github', '50001', ${REPO}, 'main', true, ${`${gh.webUrl}/${REPO}`}, ${`${gh.webUrl}/${REPO}.git`}, ${now})`
  const config = { ...w.config.specsCollab, groupCommitMs: 20, materializeDebounceMs: 30, materializeMaxMs: 200 }
  const collab = await startCollab({ db: w.t.db, config, logger: w.deps.logger, authenticator: w.deps.authenticator, audit: w.deps.auditSink, now: () => w.clock.now })
  const { projectId, repositoryId } = await w.t.db.withOrg(
    A,
    async (tx) => {
      const p = await createProject(tx, sctx, ownerActor, { name: 'Contracts', key: `C${prefix.toUpperCase()}`, description: 'DSI-1', visibility: 'private' })
      await putMember(tx, sctx, ownerActor, p.id, editor.userId, 'editor')
      return { projectId: p.id, repositoryId: (await connectRepository(tx, sctx, ownerActor, p.id, { gitRepositoryId: gitRepository })).id }
    },
    { userId: owner.userId },
  )

  const call: ContractsWorld['call'] = (who, method, path, body, headers) => w.call(who, method, `/api/v1/orgs/${A}${path}`, body, headers)
  return {
    w,
    A,
    B: c.orgB.id,
    owner,
    editor,
    stranger: c.members.B.owner,
    ownerActor,
    sctx,
    projectId,
    repositoryId,
    call,
    async aSpec(name, type = 'feature') {
      const made = await w.t.db.withOrg(A, (tx) => createSpec(tx, sctx, ownerActor, projectId, { name, type }), { userId: owner.userId })
      return { specId: made.spec.id, slug: made.spec.slug, documents: Object.fromEntries(made.documents.map((d) => [d.kind, d.id])) }
    },
    async commit(files) {
      const jwt = signAppJwt(gh.privateKeyPem, { iss: gh.appId }, Math.floor(Date.now() / 1000))
      const t = await fetch(`${gh.apiUrl}/app/installations/42/access_tokens`, { method: 'POST', headers: { authorization: `Bearer ${jwt}` } })
      const { token } = (await t.json()) as { token: string }
      const api = async (method: string, path: string, body: unknown) => {
        const res = await fetch(`${gh.apiUrl}/repos/${REPO}${path}`, { method, headers: { authorization: `token ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(body) })
        expect(res.status).toBeLessThan(300)
        return (await res.json()) as { sha: string }
      }
      const parent = gh.state.sha(REPO, 'main')!
      const base = git(['rev-parse', `${parent}^{tree}`], { cwd: gh.state.gitDir(REPO) }).stdout.trim()
      const tree = await api('POST', '/git/trees', { base_tree: base, tree: Object.entries(files).map(([path, content]) => ({ path, mode: '100644', type: 'blob', content })) })
      const commit = await api('POST', '/git/commits', { message: 'A person changes files', tree: tree.sha, parents: [parent] })
      await api('PATCH', '/git/refs/heads/main', { sha: commit.sha })
      return commit.sha
    },
    async nameVersion(documentId, name) {
      const res = await call(owner, 'POST', `/documents/${documentId}/versions`, { name })
      expect({ status: res.status, error: res.status === 201 ? null : res.body }).toEqual({ status: 201, error: null })
      return res.body.id as string
    },
    async flag(key, on) {
      await changeFlag(w.t.db, key, () => ({ enabled: on }), { audit: w.deps.auditSink, operator: 'ops@nexgile.test', reason: `DSI-1 test: ${on ? 'on' : 'off'}` })
      await w.deps.flags.refresh()
    },
    async until(done) {
      const end = Date.now() + 5000
      while (!(await done())) {
        if (Date.now() > end) throw new Error('did not happen in 5 seconds')
        await Bun.sleep(20)
      }
    },
    async close() {
      await collab.close()
      await w.close()
      await gh.stop()
    },
  }
}
