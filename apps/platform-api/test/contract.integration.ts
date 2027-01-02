/**
 * Contract test (PLT-13 step 9): for each route of ROUTES, a request built by `@nexgile/platform-client` against the
 * real server process gets a response that passes the route's schema (the client validates every response). A route
 * without a fixture here is listed as skipped with its id; later issues add their fixtures to `FIXTURES`. Redirect
 * routes are not JSON (`call()` refuses them) and are listed with the test that covers them.
 * Signed-in fixtures use people signed in through a fake OIDC server (PLT-03, test/helpers/sign-in.ts).
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { createPlatformClient, isPlatformApiError, ROUTES, type PlatformClient, type RouteId, type Spec, type SpecProjectDetail } from '@nexgile/platform-client'
import { startTcpProxy, type TcpProxy } from '@nexgile/db/src/testing.ts'
import { createHmac } from 'node:crypto'
import { startFakeGitHub, type FakeGitHub } from '../../../infra/dev/fake-github/server.ts'
import { startFakeOidcServer, type FakeOidcServer } from '../../../packages/server-core/src/account/__tests__/fake-oidc-server.ts'
import type { PlatformProcess } from './helpers/process.ts'
import { platformTestDb, spawnOnDb, within, type PlatformTestDb } from './helpers/platform-db.ts'
import { githubEnvOf } from './helpers/github.ts'
import { testFixtures } from './helpers/github-world.ts'
import { checkGuardedValues, describeGuard, guardedValue, guardText } from './helpers/secret-guard.ts'
import { signIn, type SignedIn } from './helpers/sign-in.ts'

let t: PlatformTestDb
let proxy: TcpProxy
let p: PlatformProcess
let client: PlatformClient
let oidc: FakeOidcServer
/** OPS-01's fake GitHub (PLT-05): the App the process is configured with. */
let github: FakeGitHub
let baseUrl = ''
/** Every answer of the fixtures, for the log guard. */
const answers: string[] = []
guardText('answers', () => answers)
/** A client of the internal listener (runner and operator routes, the JWKS). */
let internal: PlatformClient
/** PLATFORM_PUBLIC_URL of the process: its origin is the one allowed for cookie requests. */
const PUBLIC_URL = 'http://localhost:5180'

beforeAll(async () => {
  t = await platformTestDb()
  oidc = await startFakeOidcServer({ clientId: 'nexgile-web-contract', clientSecret: 'contract-secret', users: [], license: null })
  github = await startFakeGitHub({ port: 0, fixtures: testFixtures(), lazyRepos: true })
  const target = new URL(t.url)
  proxy = startTcpProxy({ host: target.hostname, port: Number(target.port) })
  const url = new URL(t.url)
  url.port = String(proxy.port)
  p = spawnOnDb(url.toString(), {
    PLATFORM_ROLE: 'api',
    // Every person of the fixtures is a new account from 127.0.0.1, more than the 10 an hour one address may create
    // (ACCOUNTS_PER_IP_HOUR, OPS-13); the limits themselves are tested in identity.integration.ts.
    PLATFORM_RATE_LIMIT_FACTOR: '10',
    PLATFORM_PUBLIC_URL: PUBLIC_URL,
    PLATFORM_OIDC_ISSUER: oidc.issuer,
    PLATFORM_OIDC_CLIENT_ID: 'nexgile-web-contract',
    PLATFORM_OIDC_CLIENT_SECRET: 'contract-secret',
    ...githubEnvOf(github),
  })
  const { publicPort, internalPort } = await p.waitForListening()
  baseUrl = `http://127.0.0.1:${publicPort}`
  client = createPlatformClient({ baseUrl, auth: { type: 'cookie' }, clientName: 'contract-test/1', unknownFields: 'refuse', retryDelaysMs: [] })
  internal = createPlatformClient({ baseUrl: `http://127.0.0.1:${internalPort}`, auth: { type: 'cookie' }, clientName: 'contract-test/1', unknownFields: 'refuse', retryDelaysMs: [] })
}, 120_000)
afterAll(async () => {
  // the log guard (PLT-09): the process's log lines and this database's jobs and audit rows
  const guard = t ? await checkGuardedValues(t.admin) : null
  if (guard) console.info(describeGuard(guard))
  expect(guard?.found ?? []).toEqual([])
  p?.kill('SIGKILL')
  proxy?.stop()
  await oidc?.close()
  await github?.stop()
  await t?.drop()
})

/** A cookie-mode client of a signed-in person: the cookie and the allowed Origin go with every request, as in a browser. */
function clientOf(person: SignedIn): PlatformClient {
  const browserFetch = ((url: string | URL | Request, init?: RequestInit) => {
    const headers = new Headers(init?.headers)
    headers.set('cookie', person.cookie)
    headers.set('origin', PUBLIC_URL)
    return fetch(url, { ...init, headers })
  }) as typeof fetch
  return createPlatformClient({ baseUrl, auth: { type: 'cookie' }, clientName: 'contract-test/1', unknownFields: 'refuse', retryDelaysMs: [], fetch: browserFetch })
}

const signedIn = async (name: string) => clientOf(await signIn(baseUrl, `${name}-${Date.now().toString(36)}@acme.test`))

/** Routes that are not JSON, or that the real process cannot answer yet, with the test that covers them. */
const COVERED_ELSEWHERE: Partial<Record<RouteId, string>> = {
  // PLT-16: these need the fake billing provider, which this process does not run (billing is off here)
  'billing.checkout': 'the fake billing provider: test/billing.integration.ts (every answer checked against its schema)',
  'billing.portal': 'the fake billing provider: test/billing.integration.ts',
  'billing.email.update': 'the fake billing provider: test/billing.integration.ts',
  'billing.webhook': 'signed by the fake billing provider: test/billing-webhooks.integration.ts',
  'auth.signIn': 'redirect route: test/identity.integration.ts',
  'auth.callback': 'redirect route: test/identity.integration.ts',
  'git.callback': 'redirect route: test/github-install.integration.ts',
  'git.peopleCallback': 'redirect route: test/person-git-servers.integration.ts',
  'repositoryRights.mine': 'asks the Git server, which needs a fake one: test/repository-rights.integration.ts (every answer checked against its schema)',
  'repositoryRights.look': 'asks the Git server: test/repository-rights.integration.ts (every answer checked against its schema)',
  'repositoryRights.closed': 'behind cloud.repository_rights: test/repository-rights.integration.ts (every answer checked against its schema)',
  'workspaces.access.allow': 'behind cloud.repository_rights: test/repository-rights.integration.ts (every answer checked against its schema)',
  'git.signIns.save': 'asks the Git server, which needs a fake one: test/person-git-servers.integration.ts (every answer checked against its schema)',
  'git.signing.check': 'pushes to the Git server, which needs a fake one: test/commit-signing.integration.ts (every answer checked against its schema)',
  // PLT-06: they call the Git host, which this process would reach through its own resolver and TLS
  'git.connections.create': 'the fake GitLab and Git servers: test/git-tokens.integration.ts (every answer checked against its schema)',
  'git.connections.rotate': 'the fake GitLab and Git servers: test/git-tokens.integration.ts',
  'git.connections.repositories.add': 'the fake Git server: test/git-tokens.integration.ts',
  'git.connections.repositories.remove': 'test/git-tokens.integration.ts',
  'git.connections.webhook': 'needs a GitLab connection, which needs the fake GitLab: test/gitlab-webhooks.integration.ts (every answer checked against its schema)',
  'webhooks.azure_devops': "signed in with a connection's password: test/azure-webhooks.integration.ts",
  'webhooks.bitbucket': "signed with a connection's secret: test/bitbucket-webhooks.integration.ts",
  'webhooks.gitlab': "signed with a connection's signing token: test/gitlab-webhooks.integration.ts",
  'audit.export': 'stream route: test/audit-api.integration.ts (client.download)',
  'specs.document.markdown': 'stream route: src/specs/__tests__/api.integration.ts (Content-Type, ETag, the text byte for byte)',
  // A runner credential exists only in the provider's runner (only its hash is stored), so the spawned process's
  // runner routes are reached in-process there, with every answer checked against its schema (validateResponses).
  'runner.register': 'runner credential: test/runner-control.integration.ts (and the Docker stub, test/runner-stub.integration.ts)',
  'runner.workspace': 'runner credential: test/runner-control.integration.ts',
  'runner.refresh': 'runner credential: test/runner-control.integration.ts',
  'runner.heartbeat': 'runner credential: test/runner-control.integration.ts (and the Docker stub, test/runner-stub.integration.ts)',
  'runner.gitCredentials': 'runner credential and a fake GitHub: test/runner-control.integration.ts',
  'runner.people': 'runner credential: test/runner-control.integration.ts',
  'runner.protectorKey': 'runner credential: test/runner-control.integration.ts',
  'runner.secrets': 'runner credential: test/runner-control.integration.ts',
  'runner.aiSettings': 'runner credential: test/ai-settings.integration.ts',
  'ai.hostedModel.put': "needs the platform's model key and the specs.hosted_model flag: test/hosted-model.integration.ts (in-process, validateResponses)",
  'runner.librarySkills.list': 'runner credential: src/skills-library/__tests__/skills-library.integration.ts',
  'runner.librarySkills.bundle': 'runner credential: src/skills-library/__tests__/skills-library.integration.ts',
  'runner.events': 'runner credential: test/runner-control.integration.ts',
  'me.notifications.stream': 'Server-Sent Events route: test/notification-stream.integration.ts (every event checked against NotificationStreamEvents)',
  'notifications.unsubscribe': 'raw-body route with a token signed by the process key: test/unsubscribe.integration.ts (in-process, validateResponses)',
  'notifications.unsubscribe.describe': 'needs a token signed with the process key: test/unsubscribe.integration.ts (in-process, validateResponses)',
  'usage.export': 'stream route: test/usage-api.integration.ts (header, rows parsed as CSV, csvCell, paging past 5000 rows)',
  'specs.collab.socket': 'WebSocket route: src/specs/collab/__tests__/collab.integration.ts (upgrade, refusals, sync)',
  'specs.events.stream': 'Server-Sent Events, which the typed client does not read: src/specs/collab/__tests__/collab.integration.ts (events, resume, limit)',
  'specs.agentChats.events': 'Server-Sent Events, which the typed client does not read: src/specs/agent-chat/__tests__/turns.integration.ts (deltas, done, resume, owner only, limit)',
  'mcp.post': 'MCP over streamable HTTP, which the typed client does not speak: src/mcp/__tests__/route.test.ts (the SDK Client)',
  // AUT-1: the switch cloud.task_starts is off here, and a task comes from a runner
  ...Object.fromEntries(['tasks.list', 'tasks.read', 'tasks.address.make', 'tasks.address.update', 'tasks.address.remove', 'tasks.messages.list', 'tasks.messages.read', 'tasks.messages.again', 'starts.receive', 'runner.tasks'].map((id) => [id, 'src/cowork/task-starts/__tests__ (every answer parsed with its schema)'])),
  // DOR-2: the switch cloud.start_outside is off here, and a thread needs a runner
  ...Object.fromEntries(
    ['threads.list', 'threads.start', 'threads.read', 'threads.messages', 'threads.send', 'threads.changes', 'threads.calls', 'threads.stop', 'threads.patch', 'threads.asks', 'threads.answer', 'threads.places', 'orgs.apiTokens.workspaces.read', 'orgs.apiTokens.workspaces.set', 'callbackHosts.list', 'callbackHosts.add', 'callbackHosts.renew', 'callbackHosts.remove', 'threadDoors.list', 'threadDoors.set']
      .map((id) => [id, 'src/cowork/threads/api/__tests__/{api,terminal}.integration.ts (every answer parsed with its schema)']),
  ),
  // MCH-1: cloud.thread_machines is off by default
  ...Object.fromEntries(
    (['list', 'start', 'get', 'update', 'stop', 'end', 'load'] as const).map((of) => [`threadMachines.${of}`, 'the switch cloud.thread_machines is off here: src/modules/runners/threads/__tests__/threads.integration.ts (every answer parsed with its schema)']),
  ),
  // MCH-2: the same switch, and both ends are runners
  ...Object.fromEntries(
    (['threadMachines', 'threadMachineStart', 'threadMachineRest', 'threadMachineCall', 'threadHome'] as const).map((of) => [`runner.${of}`, 'src/modules/runners/threads/__tests__/thread-line.integration.ts (two real runner credentials)']),
  ),
  // TIM-4: specs.full_depth is off by default
  'workspaces.line': 'the switch specs.full_depth is off here: src/modules/runners/line/__tests__/who.integration.ts (every answer parsed with its schema)',
  'workspaces.line.ask': 'src/modules/runners/line/__tests__/who.integration.ts (every answer parsed with its schema)',
  'specs.projects.workspaceLine': 'src/modules/runners/line/__tests__/who.integration.ts (every answer parsed with its schema)',
  'specs.agentChats.changeWaiting': 'src/modules/runners/line/__tests__/who.integration.ts (every answer parsed with its schema)',
  // STU-1: off by default, and this process reads the switches of its own database
  'studio.home.get': 'the switch studio.enabled is off here: src/studio/__tests__/rights.integration.ts (every answer parsed with its schema)',
  'studio.projects.list': 'the switch studio.enabled is off here: src/studio/projects/__tests__/studio-projects.integration.ts (every answer parsed with its schema)',
  'studio.projects.create': 'src/studio/projects/__tests__/studio-projects.integration.ts',
  'studio.access.get': 'src/studio/access/__tests__/project-access.integration.ts (every answer parsed with its schema)',
  'studio.access.open': 'src/studio/access/__tests__/project-access.integration.ts (every answer parsed with its schema)',
  'studio.access.find': 'src/studio/access/__tests__/project-access.integration.ts (every answer parsed with its schema)',
  'studio.access.add': 'src/studio/access/__tests__/project-access.integration.ts (every answer parsed with its schema)',
  'studio.access.change': 'src/studio/access/__tests__/project-access.integration.ts (every answer parsed with its schema)',
  'studio.access.remove': 'src/studio/access/__tests__/project-access.integration.ts (every answer parsed with its schema)',
  'studio.access.settings': 'src/studio/access/__tests__/project-access.integration.ts (every answer parsed with its schema)',
  'studio.access.updateSettings': 'src/studio/access/__tests__/project-access.integration.ts (every answer parsed with its schema)',
  'studio.access.shut': 'src/studio/access/__tests__/project-access.integration.ts (every answer parsed with its schema)',
  'studio.access.people': 'src/studio/access/__tests__/one-person.integration.ts (every answer parsed with its schema)',
  'studio.access.person': 'src/studio/access/__tests__/one-person.integration.ts (every answer parsed with its schema)',
  'studio.access.personProjects': 'src/studio/access/__tests__/one-person.integration.ts (every answer parsed with its schema)',
  'studio.access.letIn': 'src/studio/access/__tests__/project-access.integration.ts (every answer parsed with its schema)',
  'studio.branches.list': 'src/studio/branches/__tests__/branches.integration.ts (every answer parsed with its schema)',
  'studio.branches.make': 'src/studio/branches/__tests__/branches.integration.ts (every answer parsed with its schema)',
  'studio.branches.rename': 'src/studio/branches/__tests__/branches.integration.ts (every answer parsed with its schema)',
  'studio.branches.rules': 'src/studio/branches/__tests__/branches.integration.ts (every answer parsed with its schema)',
  'studio.branches.delete': 'src/studio/branches/__tests__/branches.integration.ts (every answer parsed with its schema)',
  'studio.branches.bringBack': 'src/studio/branches/__tests__/branches.integration.ts (every answer parsed with its schema)',
  'studio.branches.takeIn': 'src/studio/git/__tests__/studio-git-branches.integration.ts',
  'studio.locks.list': 'src/studio/locks/__tests__/locks.integration.ts (every answer parsed with its schema)',
  'studio.locks.lock': 'src/studio/locks/__tests__/locks.integration.ts (every answer parsed with its schema)',
  'studio.locks.unlock': 'src/studio/locks/__tests__/locks.integration.ts (every answer parsed with its schema)',
  'studio.locks.ask': 'src/studio/locks/__tests__/locks.integration.ts (every answer parsed with its schema)',
  'studio.groups.list': 'src/studio/access/__tests__/groups.integration.ts (every answer parsed with its schema)',
  'studio.groups.create': 'src/studio/access/__tests__/groups.integration.ts (every answer parsed with its schema)',
  'studio.groups.get': 'src/studio/access/__tests__/groups.integration.ts (every answer parsed with its schema)',
  'studio.groups.find': 'src/studio/access/__tests__/groups.integration.ts (every answer parsed with its schema)',
  'studio.groups.update': 'src/studio/access/__tests__/groups.integration.ts (every answer parsed with its schema)',
  'studio.groups.delete': 'src/studio/access/__tests__/groups.integration.ts (every answer parsed with its schema)',
  'studio.groups.add': 'src/studio/access/__tests__/groups.integration.ts (every answer parsed with its schema)',
  'studio.groups.remove': 'src/studio/access/__tests__/groups.integration.ts (every answer parsed with its schema)',
  'studio.projects.get': 'src/studio/projects/__tests__/studio-projects.integration.ts',
  'studio.projects.update': 'src/studio/projects/__tests__/studio-projects.integration.ts',
  'studio.projects.delete': 'src/studio/projects/__tests__/studio-projects.integration.ts',
  'studio.projects.bringBack': 'src/studio/projects/__tests__/studio-projects.integration.ts',
  'studio.versions.list': 'src/studio/projects/__tests__/studio-projects.integration.ts',
  'studio.versions.sittings': 'src/studio/projects/__tests__/studio-projects.integration.ts',
  'studio.versions.save': 'src/studio/projects/__tests__/studio-projects.integration.ts',
  'studio.versions.get': 'src/studio/projects/__tests__/studio-projects.integration.ts',
  'studio.versions.files': 'src/studio/projects/__tests__/studio-projects.integration.ts',
  'studio.versions.file': 'src/studio/projects/__tests__/studio-projects.integration.ts',
  'studio.versions.package': 'src/studio/projects/__tests__/studio-projects.integration.ts',
  'studio.versions.restore': 'src/studio/projects/__tests__/studio-projects.integration.ts',
  'studio.versions.compare': 'src/studio/comparison/__tests__/studio-compare.integration.ts',
  'studio.assistant.get': 'src/studio/assistant/__tests__/assistant.integration.ts',
  'studio.assistant.start': 'src/studio/assistant/__tests__/assistant.integration.ts',
  'studio.assistant.addDocument': 'src/studio/assistant/__tests__/documents.integration.ts',
  'studio.assistant.removeDocument': 'src/studio/assistant/__tests__/documents.integration.ts',
  'studio.documents.read': 'src/studio/documents/__tests__/documents-read.integration.ts',
  'studio.assistant.chat': 'src/studio/assistant/__tests__/assistant.integration.ts',
  'studio.assistant.send': 'src/studio/assistant/__tests__/assistant.integration.ts',
  'studio.assistant.events': 'src/studio/assistant/__tests__/assistant.integration.ts',
  'studio.assistant.stop': 'src/studio/assistant/__tests__/assistant.integration.ts',
  'studio.assistant.delete': 'src/studio/assistant/__tests__/assistant.integration.ts',
  'studio.assistant.draft': 'src/studio/assistant/__tests__/assistant.integration.ts',
  'studio.assistant.accept': 'src/studio/assistant/__tests__/assistant.integration.ts',
  'studio.assistant.refuse': 'src/studio/assistant/__tests__/assistant.integration.ts',
  'studio.git.get': 'src/studio/git/__tests__/studio-git.integration.ts (every answer parsed with its schema)',
  'studio.git.connect': 'src/studio/git/__tests__/studio-git.integration.ts',
  'studio.git.disconnect': 'src/studio/git/__tests__/studio-git.integration.ts',
  'studio.git.owners': 'src/studio/git/__tests__/studio-git-make.integration.ts (every answer parsed with its schema)',
  'studio.git.make': 'src/studio/git/__tests__/studio-git-make.integration.ts',
  'studio.git.look': 'src/studio/git/__tests__/studio-git.integration.ts',
  'studio.git.decide': 'src/studio/git/__tests__/studio-git-both.integration.ts',
  'studio.map.list': 'src/studio/ontology/__tests__/studio-map.integration.ts (every answer parsed with its schema)',
  'studio.map.settings': 'src/studio/ontology/__tests__/studio-map.integration.ts',
  'studio.map.reviewers': 'src/studio/ontology/__tests__/studio-map.integration.ts',
  'studio.map.get': 'src/studio/ontology/__tests__/studio-map.integration.ts',
  'studio.map.history': 'src/studio/ontology/__tests__/studio-map.integration.ts (every answer parsed with its schema)',
  'studio.map.decide': 'src/studio/ontology/__tests__/studio-map.integration.ts',
  'studio.map.approve': 'src/studio/ontology/__tests__/studio-map-drafts.integration.ts',
  'studio.map.drafts': 'src/studio/ontology/__tests__/studio-map-drafts.integration.ts',
  'studio.map.compare': 'src/studio/ontology/__tests__/studio-map-service.integration.ts',
  'studio.map.source': 'src/studio/ontology/__tests__/studio-map-service.integration.ts',
  'studio.map.serviceFile': 'src/studio/ontology/__tests__/studio-map-service.integration.ts',
  'studio.map.checks': 'src/studio/ontology/__tests__/studio-map-checks.integration.ts',
  'studio.packages.list': 'src/studio/packages/__tests__/studio-packages.integration.ts',
  'studio.packages.get': 'src/studio/packages/__tests__/studio-packages.integration.ts',
  'studio.protect.try': 'src/studio/protect/__tests__/protect-try.integration.ts',
  'studio.systems.places': 'src/studio/systems/__tests__/studio-systems.integration.ts',
  'studio.systems.ask': 'src/studio/systems/__tests__/studio-systems.integration.ts',
  'studio.systems.work': 'src/studio/systems/__tests__/studio-systems.integration.ts',
  'studio.systems.stop': 'src/studio/systems/__tests__/studio-systems.integration.ts',
  'studio.tables.asked': 'src/studio/tables/__tests__/studio-tables.integration.ts',
  'studio.tables.places': 'src/studio/tables/__tests__/studio-tables.integration.ts',
  'studio.tables.ask': 'src/studio/tables/__tests__/studio-tables.integration.ts',
  'studio.tables.work': 'src/studio/tables/__tests__/studio-tables.integration.ts',
  'studio.tables.stop': 'src/studio/tables/__tests__/studio-tables.integration.ts',
  'studio.tests.get': 'src/studio/tests/__tests__/studio-tests.integration.ts (every answer parsed with its schema)',
  'studio.tests.make': 'src/studio/tests/__tests__/studio-tests.integration.ts (every answer parsed with its schema)',
  'studio.tests.files': 'src/studio/tests/__tests__/studio-tests.integration.ts (every answer parsed with its schema)',
  'studio.tests.createSet': 'src/studio/tests/__tests__/studio-tests.integration.ts (every answer parsed with its schema)',
  'studio.tests.updateSet': 'src/studio/tests/__tests__/studio-tests.integration.ts (every answer parsed with its schema)',
  'studio.tests.deleteSet': 'src/studio/tests/__tests__/studio-tests.integration.ts (every answer parsed with its schema)',
  'studio.tests.lookPast': 'src/studio/tests/__tests__/studio-tests.integration.ts (every answer parsed with its schema)',
  'studio.tests.keepPast': 'src/studio/tests/__tests__/studio-tests.integration.ts (every answer parsed with its schema)',
  'studio.tests.cases': 'src/studio/tests/__tests__/studio-tests.integration.ts (every answer parsed with its schema)',
  'studio.tests.decide': 'src/studio/tests/__tests__/studio-tests.integration.ts (every answer parsed with its schema)',
  'studio.tests.lock': 'src/studio/tests/__tests__/studio-tests.integration.ts (every answer parsed with its schema)',
  'studio.tries.list': 'src/studio/tries/__tests__/tries.integration.ts (every answer parsed with its schema)',
  'studio.tries.start': 'src/studio/tries/__tests__/tries.integration.ts (every answer parsed with its schema)',
  'studio.tries.look': 'src/studio/tries/__tests__/tries.integration.ts (every answer parsed with its schema)',
  'studio.tries.chats': 'src/studio/tries/__tests__/try-chats.integration.ts (every answer parsed with its schema)',
  'studio.tries.chat': 'src/studio/tries/__tests__/try-chats.integration.ts (every answer parsed with its schema)',
  'studio.tries.input': 'src/studio/tries/__tests__/tries.integration.ts (every answer parsed with its schema)',
  'studio.tries.say': 'src/studio/tries/__tests__/tries.integration.ts (every answer parsed with its schema)',
  'studio.tries.stop': 'src/studio/tries/__tests__/tries.integration.ts (every answer parsed with its schema)',
  'studio.tryFiles.list': 'src/studio/tries/__tests__/try-files.integration.ts (every answer parsed with its schema)',
  'studio.tryFiles.add': 'src/studio/tries/__tests__/try-files.integration.ts (every answer parsed with its schema)',
  'studio.tryFiles.delete': 'src/studio/tries/__tests__/try-files.integration.ts (every answer parsed with its schema)',
  'studio.tryFiles.text': 'src/studio/tries/__tests__/try-files.integration.ts (every answer parsed with its schema)',
  'studio.answers.ofChat': 'src/studio/answers/__tests__/answers.integration.ts (every answer parsed with its schema)',
  'studio.answers.mark': 'src/studio/answers/__tests__/answers.integration.ts (every answer parsed with its schema)',
  'studio.answers.unmark': 'src/studio/answers/__tests__/answers.integration.ts (every answer parsed with its schema)',
  'studio.answers.notRight': 'src/studio/answers/__tests__/answers.integration.ts (every answer parsed with its schema)',
  'studio.answers.done': 'src/studio/answers/__tests__/answers.integration.ts (every answer parsed with its schema)',
  'studio.examples.list': 'src/studio/answers/__tests__/answers.integration.ts (every answer parsed with its schema)',
  'studio.tryPins.list': 'src/studio/tries/__tests__/pins.integration.ts (every answer parsed with its schema)',
  'studio.tryPins.add': 'src/studio/tries/__tests__/pins.integration.ts (every answer parsed with its schema)',
  'studio.tryPins.delete': 'src/studio/tries/__tests__/pins.integration.ts (every answer parsed with its schema)',
  'studio.contentRules.page': 'src/studio/content-rules/__tests__/steps.integration.ts (every answer parsed with its schema)',
  'studio.contentRules.versions': 'src/studio/content-rules/__tests__/steps.integration.ts (every answer parsed with its schema)',
  'studio.contentRules.version': 'src/studio/content-rules/__tests__/steps.integration.ts (every answer parsed with its schema)',
  'studio.contentRules.file': 'src/studio/content-rules/__tests__/steps.integration.ts (every answer parsed with its schema)',
  'studio.contentRules.save': 'src/studio/content-rules/__tests__/steps.integration.ts (every answer parsed with its schema)',
  'studio.contentRules.goBack': 'src/studio/content-rules/__tests__/steps.integration.ts (every answer parsed with its schema)',
  'studio.contentRules.discard': 'src/studio/content-rules/__tests__/steps.integration.ts (every answer parsed with its schema)',
  'studio.contentRules.ask': 'src/studio/content-rules/__tests__/steps.integration.ts (every answer parsed with its schema)',
  'studio.contentRules.withdraw': 'src/studio/content-rules/__tests__/steps.integration.ts (every answer parsed with its schema)',
  'studio.contentRules.approve': 'src/studio/content-rules/__tests__/steps.integration.ts (every answer parsed with its schema)',
  'studio.contentRules.refuse': 'src/studio/content-rules/__tests__/steps.integration.ts (every answer parsed with its schema)',
  'studio.contentRules.statement': 'src/studio/content-rules/__tests__/steps.integration.ts (every answer parsed with its schema)',
  'studio.contentRules.sign': 'src/studio/content-rules/__tests__/steps.integration.ts (every answer parsed with its schema)',
  'studio.contentRules.try': 'src/studio/content-rules/__tests__/tries.integration.ts (every answer parsed with its schema)',
  'studio.contentRules.tryFile': 'src/studio/content-rules/__tests__/tries.integration.ts (every answer parsed with its schema)',
  'studio.contentRules.tryInRuntime': 'src/studio/content-rules/__tests__/tries-in-a-runtime.integration.ts (every answer parsed with its schema)',
  'studio.contentRules.examples': 'src/studio/content-rules/__tests__/examples.integration.ts (every answer parsed with its schema)',
  'studio.contentRules.addExample': 'src/studio/content-rules/__tests__/examples.integration.ts (every answer parsed with its schema)',
  'studio.contentRules.changeExample': 'src/studio/content-rules/__tests__/examples.integration.ts (every answer parsed with its schema)',
  'studio.contentRules.deleteExample': 'src/studio/content-rules/__tests__/examples.integration.ts (every answer parsed with its schema)',
  'studio.contentRules.runExamples': 'src/studio/content-rules/__tests__/examples.integration.ts (every answer parsed with its schema)',
  'studio.contentRules.measures': 'src/studio/content-rules/__tests__/measures.integration.ts (every answer parsed with its schema)',
  'studio.contentRules.compare': 'src/studio/content-rules/__tests__/tries-in-a-runtime.integration.ts (every answer parsed with its schema)',
  'studio.contentRules.measure': 'src/studio/content-rules/__tests__/measures.integration.ts (every answer parsed with its schema)',
  'studio.contentRules.setsSeen': 'src/studio/content-rules/__tests__/sets.integration.ts (every answer parsed with its schema)',
  'studio.contentRules.setReport': 'src/studio/content-rules/__tests__/sets.integration.ts (every answer parsed with its schema)',
  'studio.contentRules.timeReport': 'src/studio/content-rules/__tests__/period.integration.ts (every answer parsed with its schema)',
  'studio.contentRules.timeFile': 'src/studio/content-rules/__tests__/period.integration.ts (every answer parsed with its schema)',
  'studio.rulePapers.page': 'src/studio/content-rules/__tests__/papers.integration.ts (every answer parsed with its schema)',
  'studio.rulePapers.setState': 'src/studio/content-rules/__tests__/papers.integration.ts (every answer parsed with its schema)',
  'studio.rulePapers.addFile': 'src/studio/content-rules/__tests__/papers.integration.ts (every answer parsed with its schema)',
  'studio.rulePapers.file': 'src/studio/content-rules/__tests__/papers.integration.ts (every answer parsed with its schema)',
  'studio.rulePapers.setPoints': 'src/studio/content-rules/__tests__/papers.integration.ts (every answer parsed with its schema)',
  'studio.rulePapers.delete': 'src/studio/content-rules/__tests__/papers.integration.ts (every answer parsed with its schema)',
  'studio.rulePapers.archive': 'src/studio/content-rules/__tests__/papers.integration.ts (every answer parsed with its schema)',
  'studio.contentRules.begin': 'src/studio/content-rules/__tests__/examples.integration.ts (every answer parsed with its schema)',
  'studio.releases.page': 'src/studio/releases/__tests__/needs.integration.ts (every answer parsed with its schema)',
  'studio.releases.list': 'src/studio/releases/__tests__/review.integration.ts (every answer parsed with its schema)',
  'studio.releases.ask': 'src/studio/releases/__tests__/needs.integration.ts (every answer parsed with its schema)',
  'studio.releases.get': 'src/studio/releases/__tests__/review.integration.ts (every answer parsed with its schema)',
  'studio.releases.signAgain': 'src/studio/releases/__tests__/sign-again.integration.ts (every answer parsed with its schema)',
  'studio.releases.approve': 'src/studio/releases/__tests__/review.integration.ts (every answer parsed with its schema)',
  'studio.releases.refuse': 'src/studio/releases/__tests__/review.integration.ts (every answer parsed with its schema)',
  'studio.releases.withdraw': 'src/studio/releases/__tests__/review.integration.ts (every answer parsed with its schema)',
  'studio.releases.statement': 'src/studio/releases/__tests__/signing.integration.ts (every answer parsed with its schema)',
  'studio.releases.sign': 'src/studio/releases/__tests__/signing.integration.ts (every answer parsed with its schema)',
  'studio.releases.takeBack': 'src/studio/releases/__tests__/signing.integration.ts (every answer parsed with its schema)',
  'studio.releases.file': 'src/studio/releases/__tests__/signing.integration.ts (every answer parsed with its schema)',
  'studio.releases.addReport': 'src/studio/releases/__tests__/needs.integration.ts (every answer parsed with its schema)',
  'studio.releases.runTests': 'src/studio/releases/__tests__/test-runs.integration.ts (every answer parsed with its schema)',
  'studio.releases.stopTests': 'src/studio/releases/__tests__/test-runs.integration.ts (every answer parsed with its schema)',
  'studio.releases.allow': 'src/studio/releases/__tests__/needs.integration.ts (every answer parsed with its schema)',
  'studio.signing.get': 'src/studio/releases/__tests__/signing.integration.ts (every answer parsed with its schema)',
  'studio.signing.setKey': 'src/studio/releases/__tests__/signing.integration.ts (every answer parsed with its schema)',
  'studio.signing.update': 'src/studio/releases/__tests__/needs.integration.ts (every answer parsed with its schema)',
  'studio.runtimes.list': 'src/studio/runtimes/__tests__/runtimes.integration.ts (every answer parsed with its schema)',
  'studio.runtimes.create': 'src/studio/runtimes/__tests__/runtimes.integration.ts (every answer parsed with its schema)',
  'studio.runtimes.get': 'src/studio/runtimes/__tests__/runtimes.integration.ts (every answer parsed with its schema)',
  'studio.runtimes.rename': 'src/studio/runtimes/__tests__/runtimes.integration.ts (every answer parsed with its schema)',
  'studio.runtimes.lookAtDelete': 'src/studio/runtimes/__tests__/runtimes.integration.ts (every answer parsed with its schema)',
  'studio.runtimes.delete': 'src/studio/runtimes/__tests__/runtimes.integration.ts (every answer parsed with its schema)',
  'studio.runtimes.newCode': 'src/studio/runtimes/__tests__/runtimes.integration.ts (every answer parsed with its schema)',
  'studio.runtimes.takeBack': 'src/studio/runtimes/__tests__/runtimes.integration.ts (every answer parsed with its schema)',
  'studio.runtimes.numbers': 'src/studio/runtimes/__tests__/runtimes.integration.ts (every answer parsed with its schema)',
  'studio.trial.get': 'src/studio/hosted/__tests__/hosted.integration.ts (every answer parsed with its schema)',
  'studio.trial.create': 'src/studio/hosted/__tests__/hosted.integration.ts (every answer parsed with its schema)',
  'studio.trial.wake': 'src/studio/hosted/__tests__/hosted.integration.ts (every answer parsed with its schema)',
  'studio.trial.end': 'src/studio/hosted/__tests__/hosted.integration.ts (every answer parsed with its schema)',
  'studio.trial.release': 'src/studio/hosted/__tests__/releases.integration.ts (every answer parsed with its schema)',
  'studio.trial.send': 'src/studio/hosted/__tests__/releases.integration.ts (every answer parsed with its schema)',
  'studio.trial.enter': 'src/studio/hosted/__tests__/door.integration.ts (every answer parsed with its schema)',
  'studio.hosted.get': 'src/studio/hosted/real/__tests__/hosted.integration.ts (every answer parsed with its schema)',
  'studio.hosted.order': 'src/studio/hosted/real/__tests__/hosted.integration.ts (every answer parsed with its schema)',
  'studio.hosted.resize': 'src/studio/hosted/real/__tests__/hosted.integration.ts (every answer parsed with its schema)',
  'studio.hosted.setKey': 'src/studio/hosted/real/__tests__/hosted.integration.ts (every answer parsed with its schema)',
  'studio.hosted.renewKey': 'src/studio/hosted/real/__tests__/hosted.integration.ts (every answer parsed with its schema)',
  'studio.hosted.setSignIn': 'src/studio/hosted/real/__tests__/hosted.integration.ts (every answer parsed with its schema)',
  'studio.hosted.allow': 'src/studio/hosted/real/__tests__/hosted.integration.ts (every answer parsed with its schema)',
  'studio.hosted.disallow': 'src/studio/hosted/real/__tests__/hosted.integration.ts (every answer parsed with its schema)',
  'studio.hosted.setDomain': 'src/studio/hosted/real/__tests__/own-names.integration.ts (every answer parsed with its schema)',
  'studio.hosted.lookAtDomain': 'src/studio/hosted/real/__tests__/own-names.integration.ts (every answer parsed with its schema)',
  'studio.hosted.useDomain': 'src/studio/hosted/real/__tests__/own-names.integration.ts (every answer parsed with its schema)',
  'studio.hosted.settings': 'src/studio/hosted/real/__tests__/hosted.integration.ts (every answer parsed with its schema)',
  'studio.hosted.setSettings': 'src/studio/hosted/real/__tests__/hosted.integration.ts (every answer parsed with its schema)',
  'studio.hosted.leave': 'src/studio/hosted/real/__tests__/hosted.integration.ts (every answer parsed with its schema)',
  'studio.hosted.stay': 'src/studio/hosted/real/__tests__/hosted.integration.ts (every answer parsed with its schema)',
  'studio.hosted.end': 'src/studio/hosted/real/__tests__/hosted.integration.ts (every answer parsed with its schema)',
  'studio.hosted.export': 'src/studio/hosted/real/__tests__/hosted.integration.ts (every answer parsed with its schema)',
  'studio.hosted.exportKeys': 'src/studio/hosted/real/__tests__/hosted.integration.ts (every answer parsed with its schema)',
  'studio.hosted.copies': 'src/studio/hosted/real/copies/__tests__/copies.integration.ts (every answer parsed with its schema)',
  'studio.hosted.copiesHistory': 'src/studio/hosted/real/copies/__tests__/copies.integration.ts (every answer parsed with its schema)',
  'studio.hosted.askRestore': 'src/studio/hosted/real/copies/__tests__/copies.integration.ts (every answer parsed with its schema)',
  'studio.hosted.answerRestore': 'src/studio/hosted/real/copies/__tests__/copies.integration.ts (every answer parsed with its schema)',
  'studio.hosted.useRestore': 'src/studio/hosted/real/copies/__tests__/copies.integration.ts (every answer parsed with its schema)',
  'studio.hosted.dropRestore': 'src/studio/hosted/real/copies/__tests__/copies.integration.ts (every answer parsed with its schema)',
  'studio.hosted.setWindow': 'src/studio/hosted/real/copies/__tests__/updates.integration.ts (every answer parsed with its schema)',
  'studio.hosted.updateNow': 'src/studio/hosted/real/copies/__tests__/updates.integration.ts (every answer parsed with its schema)',
  'studio.hosted.makeExport': 'src/studio/hosted/real/copies/__tests__/copies.integration.ts (every answer parsed with its schema)',
  'studio.hosted.takeExport': 'src/studio/hosted/real/copies/__tests__/copies.integration.ts (every answer parsed with its schema)',
  'studio.hosted.state': 'src/studio/hosted/watch/__tests__/watch.integration.ts (every answer parsed with its schema)',
  'studio.hosted.breaks': 'src/studio/hosted/watch/__tests__/watch.integration.ts (every answer parsed with its schema)',
  'studio.hosted.measurements': 'src/studio/hosted/watch/__tests__/watch.integration.ts (every answer parsed with its schema)',
  'studio.hosted.setTold': 'src/studio/hosted/watch/__tests__/watch.integration.ts (every answer parsed with its schema)',
  'studio.hosted.tryTold': 'src/studio/hosted/watch/__tests__/watch.integration.ts (every answer parsed with its schema)',
  'studio.hosted.doors': 'src/studio/hosted/watch/__tests__/operators.integration.ts (every answer parsed with its schema)',
  'studio.hosted.askHelp': 'src/studio/hosted/watch/__tests__/operators.integration.ts (every answer parsed with its schema)',
  'studio.hosted.endHelp': 'src/studio/hosted/watch/__tests__/operators.integration.ts (every answer parsed with its schema)',
  'me.hosted.list': 'src/studio/hosted/watch/__tests__/operators.integration.ts (every answer parsed with its schema)',
  'me.hosted.get': 'src/studio/hosted/watch/__tests__/operators.integration.ts (every answer parsed with its schema)',
  'me.hosted.explain': 'src/studio/hosted/watch/__tests__/operators.integration.ts (every answer parsed with its schema)',
  'me.hosted.announce': 'src/studio/hosted/watch/__tests__/operators.integration.ts (every answer parsed with its schema)',
  'me.hosted.withdraw': 'src/studio/hosted/watch/__tests__/operators.integration.ts (every answer parsed with its schema)',
  'me.hosted.doors': 'src/studio/hosted/watch/__tests__/operators.integration.ts (every answer parsed with its schema)',
  'me.hosted.look': 'src/studio/hosted/watch/__tests__/operators.integration.ts (every answer parsed with its schema)',
  'me.trials.list': 'src/studio/hosted/__tests__/operators.integration.ts (every answer parsed with its schema)',
  'me.trials.longer': 'src/studio/hosted/__tests__/operators.integration.ts (every answer parsed with its schema)',
  'me.trials.stop': 'src/studio/hosted/__tests__/operators.integration.ts (every answer parsed with its schema)',
  'me.connectionTries.list': 'src/specs/connection-tries/__tests__/connection-tries.integration.ts (every answer parsed with its schema)',
  'me.connectionTries.get': 'src/specs/connection-tries/__tests__/connection-tries.integration.ts (every answer parsed with its schema)',
  'me.connectionTries.start': 'src/specs/connection-tries/__tests__/connection-tries.integration.ts (every answer parsed with its schema)',
  'me.connectionTries.check': 'src/specs/connection-tries/__tests__/connection-tries.integration.ts (every answer parsed with its schema)',
  'me.connectionTries.end': 'src/specs/connection-tries/__tests__/connection-tries.integration.ts (every answer parsed with its schema)',
  'me.connectionTries.switch': 'src/specs/connection-tries/__tests__/connection-tries.integration.ts (every answer parsed with its schema)',
  'studio.given.list': 'src/studio/given/__tests__/given.integration.ts (every answer parsed with its schema)',
  'studio.given.get': 'src/studio/given/__tests__/given.integration.ts (every answer parsed with its schema)',
  'studio.given.compare': 'src/studio/given/__tests__/given.integration.ts (every answer parsed with its schema)',
  'studio.given.package': 'src/studio/given/__tests__/given.integration.ts (every answer parsed with its schema)',
  'studio.given.report': 'src/studio/given/__tests__/given.integration.ts (every answer parsed with its schema)',
  'studio.giving.get': 'src/studio/given/__tests__/given.integration.ts (every answer parsed with its schema)',
  'studio.giving.allow': 'src/studio/given/__tests__/given.integration.ts (every answer parsed with its schema)',
  'studio.giving.send': 'src/studio/given/__tests__/given.integration.ts (every answer parsed with its schema)',
  'studio.giving.takeBack': 'src/studio/given/__tests__/given.integration.ts (every answer parsed with its schema)',
  'me.push.get': 'src/notifications/push/__tests__/devices.integration.ts (every answer parsed with its schema)',
  'me.push.settings.set': 'src/notifications/push/__tests__/devices.integration.ts (every answer parsed with its schema)',
  'me.push.devices.add': 'src/notifications/push/__tests__/devices.integration.ts (every answer parsed with its schema)',
  'me.push.devices.end': 'src/notifications/push/__tests__/devices.integration.ts (every answer parsed with its schema)',
  'me.push.devices.try': 'src/notifications/push/__tests__/devices.integration.ts (every answer parsed with its schema)',
  'push.arrived': 'src/notifications/push/__tests__/devices.integration.ts (every answer parsed with its schema)',
  'orgs.containers.get': 'src/containers/__tests__/containers.integration.ts (every answer parsed with its schema)',
  'orgs.containers.set': 'src/containers/__tests__/containers.integration.ts (every answer parsed with its schema)',
  'orgs.phones.get': 'src/phones/__tests__/phones.integration.ts (every answer parsed with its schema)',
  'orgs.phones.setLicence': 'src/phones/__tests__/phones.integration.ts (every answer parsed with its schema)',
  'usage.containers': 'src/containers/__tests__/containers.integration.ts (every answer parsed with its schema)',
  'orgs.push.get': 'src/notifications/push/__tests__/devices.integration.ts (every answer parsed with its schema)',
  'orgs.push.set': 'src/notifications/push/__tests__/devices.integration.ts (every answer parsed with its schema)',
  'orgs.pushMessages.answer': 'src/notifications/push/__tests__/messages.integration.ts (every answer parsed with its schema)',
  'me.given.list': 'src/studio/given/__tests__/given.integration.ts (every answer parsed with its schema)',
  'me.given.get': 'src/studio/given/__tests__/given.integration.ts (every answer parsed with its schema)',
  'me.given.compare': 'src/studio/given/__tests__/given.integration.ts (every answer parsed with its schema)',
  'me.given.decide': 'src/studio/given/__tests__/given.integration.ts (every answer parsed with its schema)',
  'me.given.takeDown': 'src/studio/given/__tests__/given.integration.ts (every answer parsed with its schema)',
  'me.given.answer': 'src/studio/given/__tests__/given.integration.ts (every answer parsed with its schema)',
  'me.tryPlace.find': 'src/studio/tries/__tests__/try-place.integration.ts (every answer parsed with its schema)',
  // OPS-10: an operator route on the internal listener, with the operator token
  'ops.launchStatus': 'internal listener and the operator token: test/launch-status.integration.ts (every answer parsed with its schema)',
}

/** One call per route, with the input it needs. Later endpoint issues add a fixture for each route they add. */
const FIXTURES: Partial<Record<RouteId, (c: PlatformClient) => Promise<unknown>>> = {
  'health.live': (c) => c.call('health.live', {}),
  'health.ready': (c) => c.call('health.ready', {}),
  // PLT-03. The client fetches the CSRF token through me.get on its first unsafe call (403 csrf_invalid, then retry).
  'auth.signOut': async () => (await signedIn('signout')).call('auth.signOut', {}),
  'me.get': async () => (await signedIn('me')).call('me.get', {}),
  'me.broken_page': async () => (await signedIn('broken')).call('me.broken_page', { body: { page: '/o/:orgSlug/studio', error: 'TypeError', at: 'StudioPage-BxK2.js:1:20345', release: 'dev', isGone: true } }),
  'me.sessions.list': async () => (await signedIn('list')).call('me.sessions.list', {}),
  'me.sessions.revoke': async () => {
    const email = `revoke-${Date.now().toString(36)}@acme.test`
    const other = await signIn(baseUrl, email)
    const c = clientOf(await signIn(baseUrl, email))
    const out = await c.call('me.sessions.revoke', { params: { sessionId: other.sessionId } })
    return out ?? 'no content'
  },
  'me.sessions.revokeOthers': async () => (await signedIn('others')).call('me.sessions.revokeOthers', {}),
  'me.update': async () => (await signedIn('named')).call('me.update', { body: { displayName: 'Ada Lovelace' } }),
  // PLT-04. One owner and one shared organisation (sign-in start allows 20 a minute from one address, and a person
  // creates at most 10 organisations an hour); deletion and transfer get organisations of their own.
  'orgs.create': async () => (await shared()).created,
  'orgs.list': async () => (await owner()).c.call('orgs.list', {}),
  'orgs.get': async () => {
    const o = await shared()
    return o.c.call('orgs.get', { params: { orgId: o.orgId } })
  },
  'orgs.update': async () => {
    const o = await shared()
    return o.c.call('orgs.update', { params: { orgId: o.orgId }, body: { name: 'Contract renamed' } })
  },
  'orgs.egress.get': async () => {
    const o = await shared()
    return o.c.call('orgs.egress.get', { params: { orgId: o.orgId } })
  },
  'orgs.egress.set': async () => {
    const o = await shared()
    return o.c.call('orgs.egress.set', { params: { orgId: o.orgId }, body: { allowedHosts: ['api.example.com', '*.example.org'] } })
  },
  'orgs.specsWebSearch.get': async () => {
    const o = await shared()
    return o.c.call('orgs.specsWebSearch.get', { params: { orgId: o.orgId } })
  },
  'orgs.specsWebSearch.set': async () => {
    const o = await shared()
    return o.c.call('orgs.specsWebSearch.set', { params: { orgId: o.orgId }, body: { enabled: true } })
  },
  'orgs.agentHelpers.get': async () => {
    const o = await shared()
    return o.c.call('orgs.agentHelpers.get', { params: { orgId: o.orgId } })
  },
  'orgs.agentHelpers.set': async () => {
    const o = await shared()
    return o.c.call('orgs.agentHelpers.set', { params: { orgId: o.orgId }, body: { atOnce: 2 } })
  },
  'orgs.coworkSpecs.get': async () => {
    const o = await shared()
    return o.c.call('orgs.coworkSpecs.get', { params: { orgId: o.orgId } })
  },
  'orgs.coworkSpecs.set': async () => {
    const o = await shared()
    return o.c.call('orgs.coworkSpecs.set', { params: { orgId: o.orgId }, body: { enabled: true } })
  },
  'orgs.delete': async () => {
    const o = await newOrg('delete')
    return o.c.call('orgs.delete', { params: { orgId: o.orgId }, body: { confirmSlug: o.slug } })
  },
  'orgs.transfer': async () => {
    const o = await newOrg('transfer')
    const m = await addMember(o, 'admin')
    return o.c.call('orgs.transfer', { params: { orgId: o.orgId }, body: { toUserId: m.person.userId } })
  },
  'orgs.members.list': async () => {
    const o = await shared()
    return o.c.call('orgs.members.list', { params: { orgId: o.orgId }, query: { limit: 10 } })
  },
  'orgs.members.update': async () => {
    const o = await shared()
    const m = await addMember(o, 'viewer')
    return o.c.call('orgs.members.update', { params: { orgId: o.orgId, userId: m.person.userId }, body: { role: 'editor' } })
  },
  'orgs.members.remove': async () => {
    const o = await shared()
    const m = await addMember(o, 'viewer')
    return (await o.c.call('orgs.members.remove', { params: { orgId: o.orgId, userId: m.person.userId } })) ?? 'no content'
  },
  'orgs.invitations.create': async () => {
    const o = await shared()
    return o.c.call('orgs.invitations.create', { params: { orgId: o.orgId }, body: { email: uniqueAddress('invited'), role: 'editor' } })
  },
  'orgs.invitations.list': async () => {
    const o = await shared()
    return o.c.call('orgs.invitations.list', { params: { orgId: o.orgId } })
  },
  'orgs.invitations.starts': async () => {
    const o = await shared()
    return o.c.call('orgs.invitations.starts', { params: { orgId: o.orgId } })
  },
  'orgs.invitations.revoke': async () => {
    const o = await shared()
    const inv = await o.c.call('orgs.invitations.create', { params: { orgId: o.orgId }, body: { email: uniqueAddress('revoked'), role: 'viewer' } })
    return (await o.c.call('orgs.invitations.revoke', { params: { orgId: o.orgId, invitationId: inv.invitation.id } })) ?? 'no content'
  },
  'orgs.invitations.resend': async () => {
    const o = await shared()
    const inv = await o.c.call('orgs.invitations.create', { params: { orgId: o.orgId }, body: { email: uniqueAddress('resent'), role: 'viewer' } })
    return o.c.call('orgs.invitations.resend', { params: { orgId: o.orgId, invitationId: inv.invitation.id } })
  },
  'invitations.lookup': async () => {
    const o = await shared()
    const email = uniqueAddress('looker')
    const inv = await o.c.call('orgs.invitations.create', { params: { orgId: o.orgId }, body: { email, role: 'viewer' } })
    const invited = clientOf(await signIn(baseUrl, email))
    return invited.call('invitations.lookup', { body: { token: tokenOf(inv.acceptUrl) } })
  },
  'invitations.sender': async () => {
    const o = await shared()
    const inv = await o.c.call('orgs.invitations.create', { params: { orgId: o.orgId }, body: { email: uniqueAddress('asks'), role: 'viewer' } })
    return createPlatformClient({ baseUrl, auth: { type: 'cookie' }, clientName: 'contract-test/1', unknownFields: 'refuse', retryDelaysMs: [] }).call('invitations.sender', { body: { token: tokenOf(inv.acceptUrl) } })
  },
  'invitations.accept': async () => (await addMember(await shared(), 'editor')).accepted,
  'orgs.setup.handovers.create': async () => {
    const o = await shared()
    return o.c.call('orgs.setup.handovers.create', { params: { orgId: o.orgId }, body: { step: 'limits', email: uniqueAddress('limits') } })
  },
  'orgs.setup.handovers.revoke': async () => {
    const o = await shared()
    const made = await o.c.call('orgs.setup.handovers.create', { params: { orgId: o.orgId }, body: { step: 'limits', email: uniqueAddress('taken-back') } })
    return (await o.c.call('orgs.setup.handovers.revoke', { params: { orgId: o.orgId, handoverId: made.handover.id } })) ?? 'no content'
  },
  'setupHandovers.lookup': async () => {
    const o = await shared()
    const { colleague, token } = await handedOver(o, 'git')
    return colleague.call('setupHandovers.lookup', { body: { token } })
  },
  'setupHandovers.accept': async () => {
    const o = await shared()
    const { colleague, token } = await handedOver(o, 'git')
    return colleague.call('setupHandovers.accept', { body: { token } })
  },
  'setupHandovers.mine': async () => {
    const o = await shared()
    const { colleague, token } = await handedOver(o, 'git')
    await colleague.call('setupHandovers.accept', { body: { token } })
    const mine = await colleague.call('setupHandovers.mine', {})
    expect(mine.items).toHaveLength(1)
    return mine
  },
  'me.currentOrg.set': async () => {
    const o = await shared()
    return o.c.call('me.currentOrg.set', { body: { orgId: o.orgId } })
  },
  'me.personalSpace.create': async () => (await signedIn('personal')).call('me.personalSpace.create', {}),
  // PLT-09
  'secrets.org.put': async () => {
    const o = await shared()
    return o.c.call('secrets.org.put', { params: { orgId: o.orgId, name: 'CONTRACT_PUT' }, body: { value: guardedValue(), kind: 'env' } })
  },
  'secrets.org.list': async () => {
    const o = await shared()
    await o.c.call('secrets.org.put', { params: { orgId: o.orgId, name: 'CONTRACT_LISTED' }, body: { value: guardedValue(), kind: 'env' } })
    return o.c.call('secrets.org.list', { params: { orgId: o.orgId } })
  },
  'secrets.org.delete': async () => {
    const o = await shared()
    await o.c.call('secrets.org.put', { params: { orgId: o.orgId, name: 'CONTRACT_GONE' }, body: { value: guardedValue(), kind: 'env' } })
    return (await o.c.call('secrets.org.delete', { params: { orgId: o.orgId, name: 'CONTRACT_GONE' } })) ?? 'no content'
  },
  // WEB-17: the organisation's shared AI connections and policy.
  'ai.connections.create': async () => {
    const o = await shared()
    return o.c.call('ai.connections.create', { params: { orgId: o.orgId }, body: { slug: 'contract-create', name: 'Contract', presetId: 'deepseek', providerType: 'pi', apiKey: guardedValue(), workspaceScope: 'all' } })
  },
  'ai.connections.list': async () => {
    const o = await shared()
    await o.c.call('ai.connections.create', { params: { orgId: o.orgId }, body: { slug: 'contract-listed', name: 'Listed', presetId: 'openai', providerType: 'pi', models: ['gpt-4.1'], defaultModel: 'gpt-4.1', apiKey: guardedValue(), workspaceScope: 'all' } })
    return o.c.call('ai.connections.list', { params: { orgId: o.orgId } })
  },
  'ai.connections.update': async () => {
    const o = await shared()
    const { connection } = await o.c.call('ai.connections.create', { params: { orgId: o.orgId }, body: { slug: 'contract-update', name: 'Before', presetId: 'deepseek', providerType: 'pi', apiKey: guardedValue(), workspaceScope: 'all' } })
    return o.c.call('ai.connections.update', { params: { orgId: o.orgId, connectionId: connection.id }, body: { expectedVersion: connection.version, name: 'After' } })
  },
  'ai.connections.rotateKey': async () => {
    const o = await shared()
    const { connection } = await o.c.call('ai.connections.create', { params: { orgId: o.orgId }, body: { slug: 'contract-rotate', name: 'Rotate', presetId: 'deepseek', providerType: 'pi', apiKey: guardedValue(), workspaceScope: 'all' } })
    return o.c.call('ai.connections.rotateKey', { params: { orgId: o.orgId, connectionId: connection.id }, body: { apiKey: guardedValue() } })
  },
  // an address that only a workspace reaches: nobody is asked
  'ai.connections.check': async () => {
    const o = await shared()
    const { connection } = await o.c.call('ai.connections.create', { params: { orgId: o.orgId }, body: { slug: 'contract-check', name: 'Check', presetId: 'custom', providerType: 'pi_compat', baseUrl: 'https://llm.contract.example/v1', models: ['house-model'], defaultModel: 'house-model', apiKey: guardedValue(), workspaceScope: 'all' } })
    return o.c.call('ai.connections.check', { params: { orgId: o.orgId, connectionId: connection.id } })
  },
  'ai.connections.delete': async () => {
    const o = await shared()
    const { connection } = await o.c.call('ai.connections.create', { params: { orgId: o.orgId }, body: { slug: 'contract-delete', name: 'Delete', presetId: 'deepseek', providerType: 'pi', apiKey: guardedValue(), workspaceScope: 'all' } })
    return (await o.c.call('ai.connections.delete', { params: { orgId: o.orgId, connectionId: connection.id } })) ?? 'no content'
  },
  'ai.policy.get': async () => {
    const o = await shared()
    return o.c.call('ai.policy.get', { params: { orgId: o.orgId } })
  },
  'ai.policy.put': async () => {
    const o = await newOrg('ai-policy')
    return o.c.call('ai.policy.put', {
      params: { orgId: o.orgId },
      body: { expectedVersion: 0, allowedModels: ['gpt-4.1*'], allowedMcpServers: ['url:https://mcp.example.com/*'], defaultPermissionMode: 'ask', allowBypassPermissions: false, allowWorkspaceConnections: false, defaultConnectionSlug: null },
    })
  },
  // ACC-5: whether Nexgile's own model is offered (here not: the process has no platform key).
  'ai.hostedModel.get': async () => {
    const o = await shared()
    const out = await o.c.call('ai.hostedModel.get', { params: { orgId: o.orgId } })
    expect(out.hostedModel.offered).toBe(false)
    return out
  },
  // PLT-09 workspace secrets, through PLT-07's `workspace` grant resolver: the workspace's owner manages them.
  'secrets.workspace.put': async () => {
    const w = await workspace()
    return w.c.call('secrets.workspace.put', { params: { orgId: w.orgId, workspaceId: w.id, name: 'CONTRACT_WS_PUT' }, body: { value: guardedValue(), kind: 'env' } })
  },
  'secrets.workspace.list': async () => {
    const w = await workspace()
    await w.c.call('secrets.workspace.put', { params: { orgId: w.orgId, workspaceId: w.id, name: 'CONTRACT_WS_LISTED' }, body: { value: guardedValue(), kind: 'env' } })
    const out = await w.c.call('secrets.workspace.list', { params: { orgId: w.orgId, workspaceId: w.id } })
    expect(out.items.map((i) => i.name)).toContain('CONTRACT_WS_LISTED')
    return out
  },
  'secrets.workspace.delete': async () => {
    const w = await workspace()
    await w.c.call('secrets.workspace.put', { params: { orgId: w.orgId, workspaceId: w.id, name: 'CONTRACT_WS_GONE' }, body: { value: guardedValue(), kind: 'env' } })
    return (await w.c.call('secrets.workspace.delete', { params: { orgId: w.orgId, workspaceId: w.id, name: 'CONTRACT_WS_GONE' } })) ?? 'no content'
  },
  // PLT-05. The install callback is a redirect (github-install.integration.ts attaches through it); here the shared
  // organisation gets the fake's installation 42 (3 repositories) and 44 (to detach) as rows, as the callback and the
  // sync job would leave them.
  'git.install': async () => {
    const o = await shared()
    const out = await o.c.call('git.install', { params: { orgId: o.orgId } })
    expect(out.url).toStartWith(`${github.webUrl}/apps/${github.appSlug}/installations/new?state=`)
    return out
  },
  'git.installations.list': async () => {
    const g = await attached()
    const out = await g.c.call('git.installations.list', { params: { orgId: g.orgId } })
    expect(out.items.map((i) => i.accountLogin).sort()).toEqual(['octo-big', 'octo-org'])
    return out
  },
  'git.installations.detach': async () => {
    const g = await attached()
    return g.c.call('git.installations.detach', { params: { orgId: g.orgId, id: g.toDetach }, body: { confirm: 'octo-big' } })
  },
  'webhooks.github': async () => {
    // GitHub signs the raw body; the client sends none for this route, so the "GitHub" fetch sets body and headers
    const body = JSON.stringify({ zen: 'Keep it logically awesome.', hook_id: 1, installation: { id: 42 } })
    const signed = createPlatformClient({
      baseUrl,
      // no cookie goes with it (the fetch below sends none): GitHub is not signed in
      auth: { type: 'cookie' },
      clientName: 'contract-test/1',
      retryDelaysMs: [],
      fetch: ((url: string | URL | Request, init?: RequestInit) => {
        const headers = new Headers(init?.headers)
        headers.set('content-type', 'application/json')
        headers.set('x-github-event', 'ping')
        headers.set('x-github-delivery', `contract-${Date.now().toString(36)}`)
        headers.set('x-hub-signature-256', `sha256=${createHmac('sha256', github.webhookSecret).update(body).digest('hex')}`)
        return fetch(url, { ...init, headers, body })
      }) as typeof fetch,
    })
    return signed.call('webhooks.github', {})
  },
  'repositories.list': async () => {
    const g = await attached()
    const out = await g.c.call('repositories.list', { params: { orgId: g.orgId }, query: { limit: 10 } })
    expect(out.items.map((r) => r.fullName).sort()).toEqual(['octo-org/alpha', 'octo-org/beta', 'octo-org/gamma'])
    return out
  },
  'repositories.branches.list': async () => {
    // live from the fake GitHub, with an installation token the process asks for
    const g = await attached()
    const out = await g.c.call('repositories.branches.list', { params: { orgId: g.orgId, repositoryId: g.alpha }, query: {} })
    expect(out.items.map((b) => b.name)).toEqual(['main'])
    return out
  },
  'repositories.sync': async () => {
    const g = await attached()
    return g.c.call('repositories.sync', { params: { orgId: g.orgId }, body: { installationId: g.installationId } })
  },
  'keys.jwks': async () => {
    const jwks = await internal.call('keys.jwks', {})
    // the process made its first signing key at startup
    expect(jwks.keys.length).toBeGreaterThanOrEqual(1)
    return jwks
  },
  // PLT-10. The owner reads the shared organisation's log (org.created and the invitations above).
  'audit.list': async () => {
    const o = await shared()
    return o.c.call('audit.list', { params: { orgId: o.orgId }, query: { limit: 100 } })
  },
  'audit.follow': async () => {
    const o = await shared()
    return o.c.call('audit.follow', { params: { orgId: o.orgId }, query: { after: 0, limit: 100 } })
  },
  'audit.things': async () => {
    const o = await shared()
    return o.c.call('audit.things', { params: { orgId: o.orgId }, query: { q: '' } })
  },
  'activity.list': async () => {
    const o = await shared()
    return o.c.call('activity.list', { params: { orgId: o.orgId }, query: { limit: 100 } })
  },
  // PLT-07. The process is the api role only, so nothing reconciles: the workspace stays pending (desired running).
  'workspaces.create': async () => (await workspace()).answer,
  'workspaces.list': async () => {
    const w = await workspace()
    const out = await w.c.call('workspaces.list', { params: { orgId: w.orgId }, query: { limit: 10 } })
    expect(out.items.map((i) => i.id)).toContain(w.id)
    return out
  },
  'workspaces.get': async () => {
    const w = await workspace()
    return w.c.call('workspaces.get', { params: { orgId: w.orgId, workspaceId: w.id } })
  },
  'workspaces.update': async () => {
    const w = await workspace()
    return w.c.call('workspaces.update', { params: { orgId: w.orgId, workspaceId: w.id }, body: { idleStopMinutes: 45, timeZone: 'Asia/Kolkata' } })
  },
  'workspaces.start': async () => {
    const w = await workspace()
    return w.c.call('workspaces.start', { params: { orgId: w.orgId, workspaceId: w.id } })
  },
  'workspaces.stop': async () => {
    const w = await workspace()
    const out = await w.c.call('workspaces.stop', { params: { orgId: w.orgId, workspaceId: w.id } })
    expect(out.workspace.desiredState).toBe('stopped')
    return out
  },
  'workspaces.delete': async () => {
    const g = await attached()
    const doomed = await g.c.call('workspaces.create', { body: { name: 'Contract doomed', repositoryIds: [g.alpha] }, params: { orgId: g.orgId } })
    const out = await g.c.call('workspaces.delete', { params: { orgId: g.orgId, workspaceId: doomed.workspace.id }, body: { confirmName: 'Contract doomed' } })
    expect(out.workspace.desiredState).toBe('deleted')
    return out
  },
  'workspaces.events.list': async () => {
    const w = await workspace()
    const out = await w.c.call('workspaces.events.list', { params: { orgId: w.orgId, workspaceId: w.id }, query: { limit: 10 } })
    expect(out.items.map((e) => e.toState)).toContain('pending')
    return out
  },
  // SAG-07: a workspace that is not running answers what platform-api kept (`cached: true`)
  'workspaces.codeIndex.get': async () => {
    const w = await workspace()
    const out = await w.c.call('workspaces.codeIndex.get', { params: { orgId: w.orgId, workspaceId: w.id } })
    expect(out.cached).toBe(true)
    expect(out.repositories.map((r) => r.state)).toEqual(['unknown'])
    return out
  },
  'workspaces.access.list': async () => {
    const w = await workspace()
    const m = await addMember(w, 'viewer')
    await w.c.call('workspaces.access.set', { params: { orgId: w.orgId, workspaceId: w.id, userId: m.person.userId }, body: { role: 'viewer' } })
    const out = await w.c.call('workspaces.access.list', { params: { orgId: w.orgId, workspaceId: w.id } })
    expect(out.items.map((i) => i.role)).toEqual(expect.arrayContaining(['owner', 'viewer']))
    return out
  },
  'workspaces.access.set': async () => {
    const w = await workspace()
    const m = await addMember(w, 'editor')
    const out = await w.c.call('workspaces.access.set', { params: { orgId: w.orgId, workspaceId: w.id, userId: m.person.userId }, body: { role: 'editor' } })
    expect(out.access).toMatchObject({ userId: m.person.userId, role: 'editor', addedBy: w.person.userId })
    return out
  },
  'workspaces.access.remove': async () => {
    const w = await workspace()
    const m = await addMember(w, 'viewer')
    await w.c.call('workspaces.access.set', { params: { orgId: w.orgId, workspaceId: w.id, userId: m.person.userId }, body: { role: 'viewer' } })
    return (await w.c.call('workspaces.access.remove', { params: { orgId: w.orgId, workspaceId: w.id, userId: m.person.userId } })) ?? 'no content'
  },
  'workspaces.transfer': async () => {
    // A workspace whose owner (an editor) left the organisation, given to the organisation's owner.
    const g = await attached()
    const m = await addMember(g, 'editor')
    const leaver = clientOf(m.person)
    const created = await leaver.call('workspaces.create', { params: { orgId: g.orgId }, body: { name: 'Contract orphan', repositoryIds: [g.alpha] } })
    await leaver.call('orgs.members.remove', { params: { orgId: g.orgId, userId: m.person.userId } })
    const out = await g.c.call('workspaces.transfer', { params: { orgId: g.orgId, workspaceId: created.workspace.id }, body: { toUserId: g.person.userId } })
    expect(out.workspace).toMatchObject({ owner: { userId: g.person.userId, left: false }, desiredState: 'stopped' })
    return out
  },
  // SPC-01. The shared organisation's owner makes a project (its owner) with one spec; changes that remove
  // something act on things of their own.
  'specs.projects.list': async () => {
    const s = await specsScene()
    const out = await s.c.call('specs.projects.list', { params: { orgId: s.orgId }, query: { limit: 10 } })
    expect(out.items.map((p) => p.id)).toContain(s.projectId)
    return out
  },
  'specs.projects.create': async () => (await specsScene()).project,
  'specs.projects.getByKey': async () => {
    const s = await specsScene()
    return s.c.call('specs.projects.getByKey', { params: { orgId: s.orgId, key: 'CON' } })
  },
  'specs.projects.get': async () => {
    const s = await specsScene()
    return s.c.call('specs.projects.get', { params: { orgId: s.orgId, projectId: s.projectId } })
  },
  'specs.projects.update': async () => {
    const s = await specsScene()
    return s.c.call('specs.projects.update', { params: { orgId: s.orgId, projectId: s.projectId }, body: { description: 'Contract description' } })
  },
  'specs.projects.delete': async () => {
    const s = await specsScene()
    const doomed = await s.c.call('specs.projects.create', { params: { orgId: s.orgId }, body: { name: 'Contract doomed', key: 'COND', visibility: 'private' } })
    return s.c.call('specs.projects.delete', { params: { orgId: s.orgId, projectId: doomed.id } })
  },
  'specs.members.list': async () => {
    const s = await specsScene()
    return s.c.call('specs.members.list', { params: { orgId: s.orgId, projectId: s.projectId }, query: {} })
  },
  'specs.members.put': async () => {
    const s = await specsScene()
    const m = await addMember(s, 'editor')
    return s.c.call('specs.members.put', { params: { orgId: s.orgId, projectId: s.projectId, userId: m.person.userId }, body: { role: 'commenter' } })
  },
  'specs.members.remove': async () => {
    const s = await specsScene()
    const m = await addMember(s, 'viewer')
    await s.c.call('specs.members.put', { params: { orgId: s.orgId, projectId: s.projectId, userId: m.person.userId }, body: { role: 'viewer' } })
    return (await s.c.call('specs.members.remove', { params: { orgId: s.orgId, projectId: s.projectId, userId: m.person.userId } })) ?? 'no content'
  },
  'specs.repositories.list': async () => {
    const s = await specsScene()
    return s.c.call('specs.repositories.list', { params: { orgId: s.orgId, projectId: s.projectId }, query: {} })
  },
  'specs.repositories.connect': async () => {
    const s = await specsScene()
    const g = await attached()
    return s.c.call('specs.repositories.connect', { params: { orgId: s.orgId, projectId: s.projectId }, body: { gitRepositoryId: g.alpha, specsRoot: 'docs/specs' } })
  },
  'specs.repositories.update': async () => {
    const s = await specsScene()
    const g = await attached()
    const listed = await g.c.call('repositories.list', { params: { orgId: g.orgId }, query: { limit: 10 } })
    const beta = listed.items.find((r) => r.fullName === 'octo-org/beta')?.id as string
    const connected = await s.c.call('specs.repositories.connect', { params: { orgId: s.orgId, projectId: s.projectId }, body: { gitRepositoryId: beta } })
    const params = { orgId: s.orgId, projectId: s.projectId, repositoryId: connected.id }
    const out = await s.c.call('specs.repositories.update', { params, body: { agentReads: 'when_needed' } })
    expect(out).toMatchObject({ id: connected.id, agentReads: 'when_needed' })
    await s.c.call('specs.repositories.disconnect', { params })
    return out
  },
  'specs.codeRepositories.get': async () => {
    const s = await specsScene()
    return s.c.call('specs.codeRepositories.get', { params: { orgId: s.orgId, projectId: s.projectId } })
  },
  'specs.repositories.disconnect': async () => {
    const s = await specsScene()
    const g = await attached()
    const listed = await g.c.call('repositories.list', { params: { orgId: g.orgId }, query: { limit: 10 } })
    const beta = listed.items.find((r) => r.fullName === 'octo-org/beta')?.id as string
    const connected = await s.c.call('specs.repositories.connect', { params: { orgId: s.orgId, projectId: s.projectId }, body: { gitRepositoryId: beta } })
    return (await s.c.call('specs.repositories.disconnect', { params: { orgId: s.orgId, projectId: s.projectId, repositoryId: connected.id } })) ?? 'no content'
  },
  'specs.specs.list': async () => {
    const s = await specsScene()
    const out = await s.c.call('specs.specs.list', { params: { orgId: s.orgId, projectId: s.projectId }, query: { limit: 10 } })
    expect(out.items.map((x) => x.id)).toContain(s.specId)
    return out
  },
  'specs.specs.create': async () => (await specsScene()).spec,
  'specs.specs.getBySlug': async () => {
    const s = await specsScene()
    return s.c.call('specs.specs.getBySlug', { params: { orgId: s.orgId, projectId: s.projectId, slug: 'contract-spec' } })
  },
  'specs.specs.get': async () => {
    const s = await specsScene()
    return s.c.call('specs.specs.get', { params: { orgId: s.orgId, specId: s.specId } })
  },
  'specs.specs.update': async () => {
    const s = await specsScene()
    return s.c.call('specs.specs.update', { params: { orgId: s.orgId, specId: s.specId }, body: { title: 'Contract spec, renamed' } })
  },
  'specs.specs.delete': async () => {
    const s = await specsScene()
    const doomed = await s.c.call('specs.specs.create', { params: { orgId: s.orgId, projectId: s.projectId }, body: { name: 'Contract doomed spec', type: 'bugfix' } })
    return (await s.c.call('specs.specs.delete', { params: { orgId: s.orgId, specId: doomed.id } })) ?? 'no content'
  },
  'specs.specs.restore': async () => {
    const s = await specsScene()
    const back = await s.c.call('specs.specs.create', { params: { orgId: s.orgId, projectId: s.projectId }, body: { name: 'Contract restored spec', type: 'feature', flow: 'design-first', designLevel: 'low-level' } })
    await s.c.call('specs.specs.delete', { params: { orgId: s.orgId, specId: back.id } })
    return s.c.call('specs.specs.restore', { params: { orgId: s.orgId, specId: back.id } })
  },
  'specs.specs.listDeleted': async () => {
    const s = await specsScene()
    const gone = await s.c.call('specs.specs.create', { params: { orgId: s.orgId, projectId: s.projectId }, body: { name: 'Contract deleted spec', type: 'feature' } })
    await s.c.call('specs.specs.delete', { params: { orgId: s.orgId, specId: gone.id } })
    const out = await s.c.call('specs.specs.listDeleted', { params: { orgId: s.orgId, projectId: s.projectId }, query: { limit: 10 } })
    expect(out.items.map((i) => i.id)).toContain(gone.id)
    return out
  },
  'specs.document.get': async () => {
    const s = await specsScene()
    return s.c.call('specs.document.get', { params: { orgId: s.orgId, documentId: s.spec.documents[0]?.id as string } })
  },
  'specs.activity.list': async () => {
    const s = await specsScene()
    const out = await s.c.call('specs.activity.list', { params: { orgId: s.orgId, projectId: s.projectId }, query: { limit: 50 } })
    expect(out.items.map((e) => e.verb)).toContain('specs.project.created')
    return out
  },
  // ACC-3: the owner's home of a project with a spec: no review asked of them, and no "first spec" prompt
  'specs.projects.home': async () => {
    const s = await specsScene()
    const out = await s.c.call('specs.projects.home', { params: { orgId: s.orgId, projectId: s.projectId } })
    expect(out.needsAttention.approvals).toEqual({ count: 0, items: [] })
    expect(out.prompts).not.toContain('first_spec')
    return out
  },
  // SHL-2: the project's spec, as the list behind the number of the requirements has it
  'specs.projects.stage': async () => {
    const s = await specsScene()
    const out = await s.c.call('specs.projects.stage', { params: { orgId: s.orgId, projectId: s.projectId, stage: 'requirements' }, query: { show: 'all', limit: 10 } })
    expect(out.counts.all).toBeGreaterThan(0)
    return out
  },
  // SHL-3: nothing waits for the owner of a new project, which every one of the three says
  'specs.projects.waits': async () => {
    const s = await specsScene()
    return s.c.call('specs.projects.waits', { params: { orgId: s.orgId, projectId: s.projectId }, query: {} })
  },
  // SHL-4: no agent is at work in a new project
  'specs.projects.agentsAtWork': async () => {
    const s = await specsScene()
    return s.c.call('specs.projects.agentsAtWork', { params: { orgId: s.orgId, projectId: s.projectId }, query: {} })
  },
  'specs.projects.opened': async () => {
    const s = await specsScene()
    const out = await s.c.call('specs.projects.opened', { params: { orgId: s.orgId, projectId: s.projectId }, query: { documents: s.projectId } })
    expect(out).toEqual({ documents: [], workItems: [], files: [] })
    return out
  },
  'specs.projects.wait': async () => {
    const s = await specsScene()
    const out = await s.c.call('specs.projects.wait', { params: { orgId: s.orgId, projectId: s.projectId, kind: 'comment', id: s.projectId } })
    expect(out.waits).toBe(false)
    return out
  },
  'specs.projects.putOff': async () => {
    const s = await specsScene()
    return s.c.call('specs.projects.putOff', { params: { orgId: s.orgId, projectId: s.projectId, kind: 'comment', id: s.projectId }, body: { putOff: false, timeZone: 'UTC' } })
  },
  // SHL-1: the numbers in the side menu
  'specs.projects.menuCounts': async () => {
    const s = await specsScene()
    return s.c.call('specs.projects.menuCounts', { params: { orgId: s.orgId, projectId: s.projectId } })
  },
  // HLP-1: the six steps beside every page
  'specs.projects.firstSteps': async () => {
    const s = await specsScene()
    return s.c.call('specs.projects.firstSteps', { params: { orgId: s.orgId, projectId: s.projectId } })
  },
  // RPL-4: a run the agent's chat saved, one of its areas dismissed
  'specs.projects.areaStep': async () => {
    const s = await specsScene()
    await t.admin`
      insert into spec_workflow_runs (org_id, project_id, workflow, state)
      values (${s.orgId}, ${s.projectId}, 'get_started', ${{ step: 'done', product: 'mixed', areas: [{ name: 'Billing', answer: 'stays', paths: ['src/billing'] }, { name: 'Loyalty', answer: 'unknown' }] }}::jsonb)
      on conflict (org_id, project_id, workflow) do nothing`
    const out = await s.c.call('specs.projects.areaStep', { params: { orgId: s.orgId, projectId: s.projectId }, body: { area: 'Billing', answer: 'stays', dismissed: true } })
    expect(out).toEqual({ steps: [], undecided: ['Loyalty'] })
    return out
  },
  // PLT-17. The process's store is its own memory and no consumer route creates an upload yet, so the objects are rows:
  // a pending upload of the owner to complete, a ready one to describe and sign, and the owner's personal export.
  'objects.complete': async () => {
    const o = await shared()
    const id = await objectRow(o, { state: 'pending' })
    const out = await o.c.call('objects.complete', { params: { orgId: o.orgId, objectId: id } })
    expect(out.object).toEqual({ id, state: 'verifying' })
    return out
  },
  'objects.parts': async () => {
    const o = await shared()
    const out = await o.c.call('objects.parts', { params: { orgId: o.orgId, objectId: await objectRow(o, { state: 'pending' }) } })
    expect(out).toEqual({ partBytes: 8 * 1024 * 1024, parts: 1, here: [] })
    return out
  },
  'objects.part': async () => {
    const o = await shared()
    const bytes = new TextEncoder().encode('hello')
    const out = await o.c.call(
      'objects.part',
      { params: { orgId: o.orgId, objectId: await objectRow(o, { state: 'pending' }), part: 1 }, query: { sha256: new Bun.CryptoHasher('sha256').update(bytes).digest('hex') } },
      { rawBody: { contentType: 'application/octet-stream', bytes } },
    )
    expect(out).toEqual({ part: 1, sizeBytes: 5 })
    return out
  },
  'objects.completeMany': async () => {
    const o = await shared()
    const [id, unknown] = [await objectRow(o, { state: 'pending' }), Bun.randomUUIDv7()]
    const out = await o.c.call('objects.completeMany', { params: { orgId: o.orgId }, body: { objectIds: [unknown, id] } })
    expect(out.objects).toEqual([{ id, state: 'verifying' }])
    return out
  },
  'objects.get': async () => {
    const o = await shared()
    const id = await objectRow(o, { state: 'ready' })
    const out = await o.c.call('objects.get', { params: { orgId: o.orgId, objectId: id } })
    expect(out).toMatchObject({ id, class: 'dev_demo', fileName: 'contract.txt', state: 'ready' })
    return out
  },
  'objects.downloadUrl': async () => {
    const o = await shared()
    const id = await objectRow(o, { state: 'ready' })
    const out = await o.c.call('objects.downloadUrl', { params: { orgId: o.orgId, objectId: id } })
    expect(new URL(out.url).pathname.startsWith('/api/v1/dev/objects/')).toBe(true)
    return out
  },
  'me.objects.downloadUrl': async () => {
    const o = await shared()
    const id = await objectRow(o, { state: 'ready', personal: true })
    return o.c.call('me.objects.downloadUrl', { params: { objectId: id } })
  },
  // PLT-12. The owner's own inbox and switches.
  // PLT-11: an owner reads the summary, a day series and the plan of a fresh organisation (the default plan, zeros).
  'openapi.get': async (c) => {
    const doc = await c.call('openapi.get', {})
    expect(doc.openapi).toBe('3.1.0')
    return doc
  },
  // PLT-14. Tokens of the shared organisation's owner (signed in within the last 15 minutes).
  'me.apiTokens.create': async () => {
    const o = await shared()
    const out = await o.c.call('me.apiTokens.create', { params: { orgId: o.orgId }, body: { name: 'contract personal', scopes: ['org:read'] } })
    expect(out.token).toMatch(/^ngp_[A-Za-z0-9_-]{49}$/)
    return out
  },
  'me.apiTokens.list': async () => (await shared()).c.call('me.apiTokens.list', { query: { limit: 10 } }),
  'me.apiTokens.revoke': async () => {
    const o = await shared()
    const made = await o.c.call('me.apiTokens.create', { params: { orgId: o.orgId }, body: { name: 'contract revoked', scopes: ['org:read'], expiresInDays: 7 } })
    return (await o.c.call('me.apiTokens.revoke', { params: { orgId: o.orgId, tokenId: made.apiToken.id } })) ?? 'no content'
  },
  'orgs.apiTokens.create': async () => {
    const o = await shared()
    const out = await o.c.call('orgs.apiTokens.create', { params: { orgId: o.orgId }, body: { name: 'contract service', scopes: ['workspaces:read'], role: 'viewer' } })
    expect(out.token).toMatch(/^ngs_[A-Za-z0-9_-]{49}$/)
    return out
  },
  'orgs.apiTokens.list': async () => {
    const o = await shared()
    return o.c.call('orgs.apiTokens.list', { params: { orgId: o.orgId }, query: { kind: 'service', limit: 10 } })
  },
  'orgs.apiTokens.revoke': async () => {
    const o = await shared()
    const made = await o.c.call('orgs.apiTokens.create', { params: { orgId: o.orgId }, body: { name: 'contract service revoked', scopes: ['org:read'], role: 'viewer' } })
    return (await o.c.call('orgs.apiTokens.revoke', { params: { orgId: o.orgId, tokenId: made.apiToken.id } })) ?? 'no content'
  },
  'usage.summary': async () => {
    const o = await shared()
    const out = await o.c.call('usage.summary', { params: { orgId: o.orgId }, query: { period: 'current' } })
    expect(out.plan.id).toBe('default')
    return out
  },
  'usage.daily': async () => {
    const o = await shared()
    const today = new Date().toISOString().slice(0, 10)
    return o.c.call('usage.daily', { params: { orgId: o.orgId }, query: { meter: 'runner.seconds', from: today, to: today } })
  },
  'usage.threads': async () => {
    const o = await shared()
    const out = await o.c.call('usage.threads', { params: { orgId: o.orgId }, query: { period: 'previous' } })
    expect(out).toMatchObject({ items: [], more: 0, total: { threads: 0, seconds: 0 } })
    return out
  },
  // PLT-16: billing is off in this process (PLATFORM_BILLING_PROVIDER=none): the reads answer with enabled false.
  'billing.get': async () => {
    const o = await shared()
    const out = await o.c.call('billing.get', { params: { orgId: o.orgId } })
    expect(out).toMatchObject({ provider: 'none', enabled: false, status: null })
    return out
  },
  'billing.plans.list': async () => {
    const o = await shared()
    const out = await o.c.call('billing.plans.list', { params: { orgId: o.orgId } })
    expect(out.items.find((p) => p.id === 'default')).toMatchObject({ purchasable: false, current: true })
    return out
  },
  'plan.get': async () => {
    const o = await shared()
    const out = await o.c.call('plan.get', { params: { orgId: o.orgId } })
    expect(out.limits['workspaces.max']).not.toBeUndefined()
    return out
  },
  'me.notifications.list': async () => {
    const o = await shared()
    const id = await notificationRow(o)
    const out = await o.c.call('me.notifications.list', { query: { orgId: o.orgId, limit: 50 } })
    expect(out.items.map((i) => i.id)).toContain(id)
    return out
  },
  'me.notifications.unreadCount': async () => {
    const o = await shared()
    await notificationRow(o)
    const out = await o.c.call('me.notifications.unreadCount', { query: { orgId: o.orgId } })
    expect(out.count).toBeGreaterThanOrEqual(1)
    return out
  },
  'me.notifications.read': async () => {
    const o = await shared()
    const id = await notificationRow(o)
    const out = await o.c.call('me.notifications.read', { body: { ids: [id] } })
    expect(out.updated).toBe(1)
    return out
  },
  'me.notifications.archive': async () => {
    const o = await shared()
    const id = await notificationRow(o)
    return o.c.call('me.notifications.archive', { params: { id } })
  },
  'me.notificationPreferences.get': async () => (await shared()).c.call('me.notificationPreferences.get', {}),
  'me.notificationPreferences.put': async () => {
    const o = await shared()
    const out = await o.c.call('me.notificationPreferences.put', { body: { items: [{ orgId: o.orgId, type: 'thread.finished', channel: 'email', enabled: true }] } })
    expect(out.items).toContainEqual({ orgId: o.orgId, type: 'thread.finished', channel: 'email', enabled: true })
    return out
  },
  'me.notificationPreferences.emailAgain': async () => (await shared()).c.call('me.notificationPreferences.emailAgain', {}),
  'me.notificationPreferences.reset': async () => {
    const o = await shared()
    await o.c.call('me.notificationPreferences.put', { body: { items: [{ orgId: o.orgId, type: 'thread.reminder', channel: 'in_app', enabled: false }] } })
    const out = await o.c.call('me.notificationPreferences.reset', { query: { orgId: o.orgId } })
    expect(out.items.filter((i) => i.orgId === o.orgId)).toEqual([])
    return out
  },
  'storage.usage': async () => {
    const o = await shared()
    const out = await o.c.call('storage.usage', { params: { orgId: o.orgId } })
    expect(out.limit).toBe(10_737_418_240)
    return out
  },
  // SPC-02
  'specs.collab.ticket': async () => {
    const s = await specsScene()
    const t = await s.c.call('specs.collab.ticket', { params: { orgId: s.orgId, documentId: s.spec.documents[0]?.id as string } })
    expect(t).toMatchObject({ access: 'write', offlineMaxDays: 14 })
    expect(t.url).toEndWith(`/api/v1/orgs/${s.orgId}/collab`)
    return t
  },
}

/** PLT-12: an in-app notification of the owner in the shared organisation, as a row (the producer is in-process). */
async function notificationRow(o: { orgId: string; person: SignedIn }): Promise<string> {
  const id = Bun.randomUUIDv7()
  await t.admin`insert into notifications (id, org_id, user_id, type, payload, resource_type, resource_id)
    values (${id}, ${o.orgId}, ${o.person.userId}, 'workspace.failed', ${{ workspaceId: Bun.randomUUIDv7(), workspaceName: 'Contract', reason: 'crash_loop' }}::jsonb, null, null)`
  return id
}

/** An `objects` row of the owner (PLT-17): a dev_demo object of the organisation, or the owner's personal export. */
async function objectRow(o: { orgId: string; person: SignedIn }, opts: { state: 'pending' | 'ready'; personal?: boolean }): Promise<string> {
  const id = Bun.randomUUIDv7()
  const userId = o.person.userId
  if (opts.personal) {
    await t.admin`insert into objects (id, org_id, owner_user_id, class, bucket, key, file_name, content_type, size_bytes, sha256, state, created_by, ready_at)
      values (${id}, null, ${userId}, 'personal_export', 'exports', ${`users/${userId}/personal_export/${id}`}, 'mine.zip', 'application/zip', 6,
        decode(${'0'.repeat(64)}, 'hex'), 'ready', ${userId}, now())`
  } else {
    await t.admin`insert into objects (id, org_id, class, bucket, key, file_name, content_type, size_bytes, sha256, state, created_by, ready_at, expires_at)
      values (${id}, ${o.orgId}, 'dev_demo', 'objects', ${`orgs/${o.orgId}/dev_demo/${id}`}, 'contract.txt', 'text/plain', 5,
        decode(${'0'.repeat(64)}, 'hex'), ${opts.state}, ${userId}, ${opts.state === 'ready' ? new Date() : null}, now() + interval '1 hour')`
  }
  return id
}

let counter = 0
const uniqueAddress = (name: string) => `${name}-${++counter}-${Date.now().toString(36)}@acme.test`
const tokenOf = (acceptUrl: string) => acceptUrl.split('#token=')[1] as string

let ownerOnce: Promise<{ person: SignedIn; c: PlatformClient }> | null = null
const owner = () =>
  (ownerOnce ??= (async () => {
    const person = await signIn(baseUrl, uniqueAddress('owner'))
    return { person, c: clientOf(person) }
  })())

/** A new organisation of the owner, created through the client. */
async function newOrg(name: string) {
  const { c, person } = await owner()
  const slug = `contract-${name}-${++counter}-${Date.now().toString(36)}`.slice(0, 40).replace(/-+$/, '')
  const created = await c.call('orgs.create', { body: { name: `Contract ${name}`, slug } })
  return { c, person, orgId: created.org.id, slug, created }
}

let sharedOnce: ReturnType<typeof newOrg> | null = null
const shared = () => (sharedOnce ??= newOrg('shared'))

/** The shared organisation with the fake's installations 42 (alpha, beta, gamma) and 44 attached, as rows. */
let attachedOnce: Promise<Awaited<ReturnType<typeof newOrg>> & { installationId: string; toDetach: string; alpha: string }> | null = null
const attached = () =>
  (attachedOnce ??= (async () => {
    const o = await shared()
    const installationId = Bun.randomUUIDv7()
    const toDetach = Bun.randomUUIDv7()
    // an object: Bun's SQL sends it to the jsonb parameter as JSON
    const permissions = { metadata: 'read', contents: 'write', pull_requests: 'write', issues: 'write', checks: 'write', statuses: 'read', actions: 'read' }
    await t.admin`insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, installed_by)
      values (${installationId}, ${o.orgId}, 'github', '42', 'octo-org', 'Organization', 'selected', ${permissions}::jsonb, ${o.person.userId}),
             (${toDetach}, ${o.orgId}, 'github', '44', 'octo-big', 'Organization', 'all', ${permissions}::jsonb, ${o.person.userId})`
    const ids: Record<string, string> = {}
    for (const [name, externalId] of [['alpha', '50001'], ['beta', '50002'], ['gamma', '50003']] as const) {
      ids[name] = Bun.randomUUIDv7()
      await t.admin`insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
        values (${ids[name]}, ${o.orgId}, ${installationId}, 'github', ${externalId}, ${`octo-org/${name}`}, 'main', true, ${`${github.webUrl}/octo-org/${name}`}, ${`${github.webUrl}/octo-org/${name}.git`}, now())`
    }
    return { ...o, installationId, toDetach, alpha: ids.alpha! }
  })())

/** A spec project of the shared organisation (key CON, owned by its owner) with the feature spec `contract-spec` (SPC-01). */
let specsOnce: Promise<Awaited<ReturnType<typeof newOrg>> & { project: SpecProjectDetail; projectId: string; spec: Spec; specId: string }> | null = null
const specsScene = () =>
  (specsOnce ??= (async () => {
    const o = await shared()
    const project = await o.c.call('specs.projects.create', { params: { orgId: o.orgId }, body: { name: 'Contract specs', key: 'CON', visibility: 'organisation' } })
    expect(project).toMatchObject({ key: 'CON', myRole: 'owner' })
    const spec = await o.c.call('specs.specs.create', { params: { orgId: o.orgId, projectId: project.id }, body: { name: 'Contract spec', type: 'feature' } })
    return { ...o, project, projectId: project.id, spec, specId: spec.id }
  })())

/** A workspace of the shared organisation on its `octo-org/alpha` repository, created through the client. */
let workspaceOnce: Promise<Awaited<ReturnType<typeof attached>> & { id: string; answer: unknown }> | null = null
const workspace = () =>
  (workspaceOnce ??= (async () => {
    const g = await attached()
    const created = await g.c.call('workspaces.create', { params: { orgId: g.orgId }, body: { name: 'Contract workspace', repositoryIds: [g.alpha] } })
    expect(created.workspace).toMatchObject({ state: 'pending', desiredState: 'running', myAccess: 'owner' })
    return { ...g, id: created.workspace.id, answer: created }
  })())

/** A step of the setup of `o` handed over to somebody who is no member, and the token of their link. */
async function handedOver(o: Awaited<ReturnType<typeof newOrg>>, step: 'git' | 'limits') {
  const email = uniqueAddress(step)
  const made = await o.c.call('orgs.setup.handovers.create', { params: { orgId: o.orgId }, body: { step, email } })
  return { colleague: clientOf(await signIn(baseUrl, email)), token: tokenOf(made.url) }
}

/** A member of `o` with `role`, through an invitation the owner makes and the invited person accepts. */
async function addMember(o: Awaited<ReturnType<typeof newOrg>>, role: 'admin' | 'editor' | 'viewer') {
  const email = uniqueAddress(role)
  const inv = await o.c.call('orgs.invitations.create', { params: { orgId: o.orgId }, body: { email, role } })
  const person = await signIn(baseUrl, email)
  const accepted = await clientOf(person).call('invitations.accept', { body: { token: tokenOf(inv.acceptUrl) } })
  return { person, accepted }
}

describe('client against the real server', () => {
  // Every route of ROUTES one after another: past bun's default 5 s once the table grew (WEB-17).
  test('every route with a fixture answers what its schema says; routes without one are listed', async () => {
    const started = performance.now()
    const skipped: string[] = []
    const elsewhere: string[] = []
    for (const id of Object.keys(ROUTES) as RouteId[]) {
      const fixture = FIXTURES[id]
      if (!fixture) {
        if (COVERED_ELSEWHERE[id]) elsewhere.push(`${id} (${COVERED_ELSEWHERE[id]})`)
        else skipped.push(id)
        continue
      }
      // The client validates the response against the route schema and throws invalid_response otherwise, also for a
      // field the schema does not have (`unknownFields: 'refuse'`; the apps leave such a field out).
      const out = await fixture(client)
      expect(out).toBeDefined()
      answers.push(JSON.stringify(out))
    }
    console.log(
      `[contract] ${Object.keys(ROUTES).length - skipped.length - elsewhere.length} routes checked in ${Math.round(performance.now() - started)} ms; covered elsewhere: ${elsewhere.join(', ') || 'none'}; skipped (no fixture yet): ${skipped.length ? skipped.join(', ') : 'none'}`,
    )
  }, 60_000)

  test('health.ready is typed and answers ready with the database ok', async () => {
    const ready = await client.call('health.ready', {})
    expect(ready).toEqual({ status: 'ready', checks: { database: 'ok', object_storage: 'ok' } })
    const live = await client.call('health.live', {})
    expect(live.status).toBe('ok')
  })

  test('with PostgreSQL down, health.ready throws PlatformApiError 503 unavailable (not the not_ready body)', async () => {
    proxy.down()
    try {
      let error: unknown
      const ms = await within(3000, async () => {
        try {
          await client.call('health.ready', {})
          return false
        } catch (e) {
          error = e
          return true
        }
      })
      expect(ms).not.toBeNull()
      expect(isPlatformApiError(error)).toBe(true)
      expect(error).toMatchObject({ status: 503, code: 'unavailable', routeId: 'health.ready' })
    } finally {
      proxy.up()
    }
    expect(await within(5000, async () => (await client.call('health.ready', {}).catch(() => null))?.status === 'ready')).not.toBeNull()
  }, 90_000)
})
