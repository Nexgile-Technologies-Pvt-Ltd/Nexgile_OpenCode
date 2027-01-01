/**
 * Organisations for integration tests (PLT-04 step 9): an in-process platform-api on a test database with the
 * session authenticator of main.ts, the fake OIDC server (any `login_hint` signs that person in with a verified
 * email), a fake clock, and two organisations with a member of every role.
 *
 *   const w = await orgsWorld()
 *   const ctx = await twoOrgs(w, 'iso')          // orgA, orgB, members.A.owner … members.B.viewer
 *   const res = await w.call(ctx.members.B.owner, 'GET', `/api/v1/orgs/${ctx.orgA.id}`)
 *
 * Later issues reuse `twoOrgs` for the isolation fixtures of their routes (test/isolation-fixtures.ts).
 */
import type { Db, DbObserver } from '@nexgile/db'
import { ORG_ROLES, type OrgRole } from '@nexgile/platform-client'
import { startFakeOidcServer, type FakeOidcServer } from '../../../../packages/server-core/src/account/__tests__/fake-oidc-server.ts'
import { testConfig, type PlatformConfig } from '../../src/config.ts'
import { auditSinkHook } from '../../src/audit/route-hook.ts'
import { createAuditSink } from '../../src/audit/sink.ts'
import { dbAuthorizer } from '../../src/authz/authorize.ts'
import { FlagService } from '../../src/flags/flags.ts'
import { FLAGS, type FlagKey } from '../../src/flags/registry.ts'
import { dbFlagSource } from '../../src/flags/store.ts'
import type { AppDeps } from '../../src/http/deps.ts'
import { MemoryRateLimitStore } from '../../src/http/middleware/rate-limit.ts'
import { createCapturingLogger } from '../../src/observability/logger.ts'
import { platformTestDb, type PlatformTestDb } from './platform-db.ts'
import { authHeaders, signIn, testAppFetch, type FetchLike, type SignedIn } from './sign-in.ts'
import { checkGuardedValues, describeGuard, guardText } from './secret-guard.ts'
import { buildTestApp, type TestApp } from './test-app.ts'
import { authorizeSpecs, registerSpecsResolvers } from '../../src/specs/authz.ts'
import { registerCommentResolvers } from '../../src/specs/comments.ts'
import { registerDepthCheckResolver } from '../../src/specs/depth/check-routes.ts'
import { registerSeveralAnswersResolver } from '../../src/specs/several-answers/routes.ts'
import { registerSuggestionResolver } from '../../src/specs/suggestions.ts'
import { registerAgentJobResolver } from '../../src/specs/agent-jobs/handlers.ts'
import { registerAgentChatResolver } from '../../src/specs/agent-chat/handlers.ts'
import { registerKnowledgeResolvers } from '../../src/knowledge/authz.ts'
import { registerDriftResolver } from '../../src/drift/routes.ts'
import { registerFeedbackResolvers } from '../../src/feedback/authz.ts'
import { registerFindingResolver } from '../../src/specs/finding-access.ts'
import { registerUrgentFixResolver } from '../../src/specs/urgent-fixes/routes.ts'
import { registerTrackerResolver } from '../../src/trackers/routes.ts'
import { registerTestsResolvers } from '../../src/testing/authz.ts'
import { registerReleasesResolvers } from '../../src/specs/releases/authz.ts'
import { registerAutomationResolvers } from '../../src/automations/authz.ts'
import { registerCloudRunResolver } from '../../src/handoff/handlers.ts'
import { registerCodeImportResolver } from '../../src/specs/code-imports/store.ts'
import { guestVisits } from '../../src/specs/guests/visits.ts'
import { registerSpecAttachmentHooks } from '../../src/modules/storage/classes.ts'
import { registerAttachmentResolver, specAttachmentHooks } from '../../src/specs/attachments.ts'
import { registerDrawingResolver } from '../../src/specs/drawings/routes.ts'
import { registerWorkItemResolver } from '../../src/specs/work-items/records.ts'
import { registerVersionResolver } from '../../src/specs/versions/store.ts'
import { registerExportResolver, registerImportResolver } from '../../src/specs/repo-sync/store.ts'
import { serviceFilesNetwork } from './service-files.ts'
import { TestWorkspaces } from './test-workspace-grants.ts'

export const BASE = 'http://localhost:8080'
const CLIENT_SECRET = 'orgs-integration-secret'
/** Off by default until they are finished: a test world has them, because the tests are of what stands behind them. */
const OPEN = FLAGS.map((flag) => (flag.key.startsWith('studio.') || flag.key === 'cloud.findings' || flag.key === 'cloud.weakness_search' || flag.key === 'cloud.public_code_check' || flag.key === 'cloud.repository_rights' || flag.key === 'cloud.company_map' ? { ...flag, defaultOn: true } : flag))

export interface Answer {
  status: number
  /** The parsed JSON body ({} when there is none). */
  body: any
  /** The raw body, for searching. */
  text: string
  headers: Headers
}

export interface Person extends SignedIn {
  email: string
}

export interface WorldApp extends TestApp {
  fetch: FetchLike
  /** A request as `who` (null: no cookie); unsafe methods carry Origin and the CSRF token. */
  call(who: Pick<SignedIn, 'cookie' | 'csrfToken'> | null, method: string, path: string, body?: unknown, headers?: Record<string, string>): Promise<Answer>
  signIn(email: string, options?: { prompt?: 'login' }): Promise<Person>
}

export interface OrgsWorld extends WorldApp {
  t: PlatformTestDb
  oidc: FakeOidcServer
  /** The clock of sessions, invitations and slugs (epoch ms); move it with `clock.now += …`. */
  clock: { now: number }
  /** Workspaces for routes of a workspace grant, until PLT-07 (test-workspace-grants.ts); every app of the world uses them. */
  workspaces: TestWorkspaces
  /** Another app on the same database and clock (another configuration, or more routes). */
  app(options?: { config?: Partial<PlatformConfig>; deps?: Partial<AppDeps>; routes?: Record<string, unknown>; handlers?: Record<string, unknown> }): WorldApp
  close(): Promise<void>
}

let counter = 0
/** A unique address for a test person: `<name>-<n>-<run>@<domain>`. */
export function uniqueEmail(name: string, domain = 'acme.test'): string {
  return `${name}-${++counter}-${Date.now().toString(36)}@${domain}`
}

async function answer(res: Response): Promise<Answer> {
  const text = (res.headers.get('content-type') ?? '').startsWith('text/event-stream') ? await firstEvents(res) : await res.text()
  let body: unknown = {}
  try {
    body = text ? JSON.parse(text) : {}
  } catch {
    body = {}
  }
  return { status: res.status, body, text, headers: res.headers }
}

/** An event stream never ends: its first message (SPC-02's opens with `retry:` and a comment), then the body is cancelled. */
async function firstEvents(res: Response): Promise<string> {
  const reader = (res.body as ReadableStream<Uint8Array>).getReader()
  const decoder = new TextDecoder()
  let text = ''
  try {
    while (!text.includes('\n\n')) {
      const { value, done } = await reader.read()
      if (done) break
      text += decoder.decode(value, { stream: true })
    }
  } finally {
    await reader.cancel().catch(() => undefined)
  }
  return text
}

export async function orgsWorld(options: { config?: Partial<PlatformConfig>; /** Told of every statement: how many a page makes, and how long each takes. */ observer?: DbObserver; /** Switches that are off until a test turns them on, also when everybody has them by now. */ closed?: readonly FlagKey[] } = {}): Promise<OrgsWorld> {
  const t = await platformTestDb(options.observer ? { observer: options.observer } : {})
  const clock = { now: Date.now() }
  const oidc = await startFakeOidcServer({ clientId: 'nexgile-web-orgs', clientSecret: CLIENT_SECRET, users: [], license: null, now: () => clock.now })
  const origin = new URL(BASE).origin
  const workspaces = new TestWorkspaces()
  // SPC-01: the spec_project, spec and spec_document resolvers, as the service registers them in defaultResourceGrants
  registerSpecsResolvers(workspaces.grants)
  // SPC-04: the spec_suggestion resolver
  registerSuggestionResolver(workspaces.grants)
  // SAG-01: the spec_agent_job resolver
  registerAgentJobResolver(workspaces.grants)
  // SAG-09: the spec_agent_chat resolver
  registerAgentChatResolver(workspaces.grants)
  // SAG-02: knowledge files, a project's files and the organisation's files
  registerKnowledgeResolvers(workspaces.grants)
  // SAG-06: the spec_drift_check resolver
  registerDriftResolver(workspaces.grants)
  registerFeedbackResolvers(workspaces.grants)
  // SAG-04: a project's automations, an automation and a run
  registerAutomationResolvers(workspaces.grants)
  // TST-1: a project's tests and a test case
  registerTestsResolvers(workspaces.grants)
  // SCP-4: a project's releases and a release
  registerReleasesResolvers(workspaces.grants)
  // SPC-05: the spec_comment_thread and spec_comment resolvers
  registerCommentResolvers(workspaces.grants)
  registerDepthCheckResolver(workspaces.grants)
  registerSeveralAnswersResolver(workspaces.grants)
  // SPC-10: the spec_work_item resolver
  registerWorkItemResolver(workspaces.grants)
  // SPC-06: the spec_document_version resolver
  registerVersionResolver(workspaces.grants)
  // IMP-10: the security_finding resolver (the people on a finding's list)
  registerFindingResolver(workspaces.grants)
  registerUrgentFixResolver(workspaces.grants)
  registerTrackerResolver(workspaces.grants)
  // SPC-13: the spec_export resolver
  registerExportResolver(workspaces.grants)
  registerImportResolver(workspaces.grants)
  // DBR-1.2: the spec_code_import resolver
  registerCodeImportResolver(workspaces.grants)
  // HND-02: the work_item_run resolver
  registerCloudRunResolver(workspaces.grants)
  // SPC-17: the spec_attachment resolver, and the storage class's rules for its objects (decided through this registry)
  registerAttachmentResolver(workspaces.grants)
  registerDrawingResolver(workspaces.grants)
  registerSpecAttachmentHooks(specAttachmentHooks((tx, actor, action, target) => authorizeSpecs(tx, actor, action, target, workspaces.grants)))
  const auditLog = createCapturingLogger({ env: 'test', version: 'test' })
  // The log guard (PLT-09) searches every log line and answer of the world.
  const answers: string[] = []
  guardText('logs', () => auditLog.lines)
  guardText('answers', () => answers)

  const makeApp = (o: { config?: Partial<PlatformConfig>; deps?: Partial<AppDeps>; routes?: Record<string, unknown>; handlers?: Record<string, unknown> } = {}): WorldApp => {
    const base = testConfig()
    const a = buildTestApp({
      config: {
        publicUrl: BASE,
        publicOrigin: origin,
        allowedOrigins: [origin],
        identity: { ...base.identity, issuer: oidc.issuer, clientId: oidc.clientId, clientSecret: CLIENT_SECRET },
        ...options.config,
        ...o.config,
      },
      sessions: true,
      deps: {
        db: t.db,
        now: () => clock.now,
        rateLimitStore: new MemoryRateLimitStore({ cleanupIntervalMs: 0, now: () => clock.now }),
        // Every switch as it is without a rule, but Studio open with its new parts and the security findings: their flags are off by default (STU-1, plan #1959, SCN-1); and the rights at the Git hosts (CTL-5), which nobody has until an organisation chooses them
        flags: new FlagService({ env: 'test', source: dbFlagSource(t.db), logger: auditLog.logger, now: () => clock.now, definitions: OPEN.map((flag) => (options.closed?.includes(flag.key) ? { ...flag, defaultOn: false } : flag)) }),
        // CNX-12: no test asks a host of the internet
        serviceFiles: serviceFilesNetwork(),
        // AUT-6: nor does the message about an incident leave the test
        incidentWebhooks: { resolve: async () => Promise.reject(new Error('ENOTFOUND')), fetch: async () => Promise.reject(new Error('no network in a test')) },
        // audit_events rows, as main.ts writes them
        audit: auditSinkHook(createAuditSink({ db: t.db, env: 'test' }), auditLog.logger),
        // SGN-2: guests as the service lets them in, by the switch and with the audit row of what they read
        // SRC-6.3: through the app's own database, as in the service, which asks a source before an answer who may read its file
        authorizer: dbAuthorizer(Object.create(t.db, { withOrg: { value: ((...args) => a.deps.db.withOrg(...args)) as Db['withOrg'] } }) as Db, {
          grants: workspaces.grants,
          guestsOn: (orgId, userId) => a.deps.flags.isEnabled('specs.guests', { orgId, userId }),
          projectGuestsOn: (orgId, userId) => a.deps.flags.isEnabled('specs.project_guests', { orgId, userId }),
          onGuest: guestVisits({ db: t.db, now: () => clock.now, audit: createAuditSink({ db: t.db, env: 'test' }) }),
          // CTL-4: the addresses from which an organisation is reached (`x-test-ip` says from where a request comes)
          addresses: { refuses: (...asked) => a.deps.addressLists.refuses(...asked) },
        }),
        ...o.deps,
      },
      ...(o.routes ? { routes: o.routes as never } : {}),
      ...(o.handlers ? { extraHandlers: () => o.handlers as Record<string, unknown> } : {}),
    })
    guardText('logs', () => a.logs().map((e) => JSON.stringify(e)))
    // Each request comes from its own address (`x-test-ip` picks one), so per-address limits of one test stay its own.
    let ips = 0
    const nextIp = () => `10.9.${Math.floor(++ips / 250) % 250}.${(ips % 250) + 1}`
    const f: FetchLike = (url, init = {}) => {
      const headers = new Headers(init.headers)
      const ip = headers.get('x-test-ip') ?? nextIp()
      headers.delete('x-test-ip')
      return testAppFetch(a, ip)(url, { ...init, headers })
    }
    return {
      ...a,
      fetch: f,
      async call(who, method, path, body, headers = {}) {
        const unsafe = method !== 'GET' && method !== 'HEAD'
        const h: Record<string, string> = { ...(who ? (unsafe ? authHeaders(who, origin) : { cookie: who.cookie }) : unsafe ? { origin } : {}), ...headers }
        // a form names its own type, with the boundary in it (OPN-1)
        const isForm = body instanceof FormData
        if (body !== undefined && !isForm) h['content-type'] = 'application/json'
        const out = await answer(await f(`${BASE}${path}`, { method, headers: h, ...(body !== undefined ? { body: isForm ? body : JSON.stringify(body) } : {}) }))
        answers.push(out.text)
        return out
      },
      async signIn(email, opts = {}) {
        const s = await signIn(BASE, email, { fetch: f, ...(opts.prompt ? { prompt: opts.prompt } : {}) })
        return { ...s, email }
      },
    }
  }

  const main = makeApp()
  return {
    ...main,
    t,
    oidc,
    clock,
    workspaces,
    app: makeApp,
    async close() {
      // The log guard: no secret value written in this world is in a log, an answer, a job payload or an audit row.
      const guard = await checkGuardedValues(t.admin).catch((err: unknown) => ({ error: err }))
      await oidc.close()
      await t.drop()
      if ('error' in guard) throw guard.error
      if (guard.values > 0) console.info(describeGuard(guard))
      if (guard.found.length > 0) throw new Error(describeGuard(guard))
    },
  }
}

export interface OrgRef {
  id: string
  slug: string
  name: string
}

export interface TwoOrgContext {
  baseUrl: string
  world: OrgsWorld
  orgA: OrgRef
  orgB: OrgRef
  /** A member of every role in each organisation (`<role>-a-<run>@a.test`, `<role>-b-<run>@b.test`). */
  members: { A: Record<OrgRole, Person>; B: Record<OrgRole, Person> }
}

/** Create an organisation as `owner` through the API. */
export async function createOrg(w: WorldApp, owner: Person, name: string, slug: string): Promise<OrgRef> {
  const res = await w.call(owner, 'POST', '/api/v1/orgs', { name, slug })
  if (res.status !== 201) throw new Error(`creating ${slug} answered ${res.status} ${res.text}`)
  return res.body.org as OrgRef
}

/** Give `person` `role` in `orgId` directly (as an accepted invitation would). */
export async function addMember(w: OrgsWorld, orgId: string, person: Pick<Person, 'userId'>, role: OrgRole): Promise<void> {
  await w.t.admin`insert into memberships (org_id, user_id, role) values (${orgId}, ${person.userId}, ${role})`
}

/** Two organisations, A and B, each with an owner (who created it through the API), an admin, an editor and a viewer. */
export async function twoOrgs(w: OrgsWorld, tag = 'two'): Promise<TwoOrgContext> {
  const run = `${tag}-${++counter}-${Date.now().toString(36)}`.slice(0, 30)
  const people = async (side: 'a' | 'b') => {
    const out = {} as Record<OrgRole, Person>
    // The two sides' addresses differ before the @ too, so no value of one is part of a value of the other.
    for (const role of ORG_ROLES) out[role] = await w.signIn(`${role}-${side}-${run}@${side}.test`)
    return out
  }
  const A = await people('a')
  const B = await people('b')
  const orgA = await createOrg(w, A.owner, `Org A ${run}`, `a-${run}`.replace(/[^a-z0-9-]/g, '-').slice(0, 40))
  const orgB = await createOrg(w, B.owner, `Org B ${run}`, `b-${run}`.replace(/[^a-z0-9-]/g, '-').slice(0, 40))
  for (const role of ['admin', 'editor', 'viewer'] as const) {
    await addMember(w, orgA.id, A[role], role)
    await addMember(w, orgB.id, B[role], role)
  }
  return { baseUrl: BASE, world: w, orgA, orgB, members: { A, B } }
}
