/**
 * The runner control schemas and routes of PLT-15 (`@nexgile/platform-client/internal`): every request and response
 * of `register`, `workspace`, `refresh`, `heartbeat` (M1) and of the deliveries `git-credentials`, `protector-key`,
 * `secrets` and `events` (M2), and the route definitions RUN-01's client calls.
 */
import { describe, expect, test } from 'bun:test'
import { ROUTES } from '../../src/routes.ts'
import {
  RUNNER_AUTH_REFUSALS,
  RUNNER_MAX_BODY_BYTES,
  RUNNER_BROWSER_SIGN_INS_LIMITS,
  RUNNER_MESSAGE_CHECK_LIMITS,
  RUNNER_PUBLIC_CODE_LIMITS,
  COMPUTER_CALL_BYTES,
  THREAD_LINE_MAX_BYTES,
  RUNNER_PROTOCOL_VERSION,
  RUNNER_ROUTES,
  GitCredentialsRequest,
  GitCredentialsResponse,
  ProtectorKeyResponse,
  RunnerAuthRefusalDetails,
  RunnerEventsBody,
  RunnerEventsResponse,
  WorkspaceSecretsResponse,
  RunnerHeartbeat,
  RunnerHeartbeatResponse,
  RunnerRefreshRequest,
  RunnerRefreshResponse,
  RunnerRegisterRequest,
  RunnerRegisterResponse,
  WorkspaceInfo,
} from '../../src/internal/index.ts'

const WS = '0193a000-0000-7000-8000-000000000003'
const ORG = '0193a000-0000-7000-8000-000000000002'
const INSTANCE = '0193a000-0000-7000-8000-000000000004'
const SESSION = `nrs_${'a'.repeat(43)}`

const workspace = {
  id: WS,
  orgId: ORG,
  name: 'manual',
  kind: 'interactive',
  repositories: [{ id: '0193a000-0000-7000-8000-000000000005', fullName: 'acme-dev/hello-world', cloneUrl: 'http://host.docker.internal:4110/acme-dev/hello-world.git', defaultBranch: 'main', mountPath: '/data/workspace/acme-dev/hello-world' }],
  repositoriesVersion: 'rv_0123456789abcdefghijkl',
}

const heartbeat = {
  state: 'ready',
  busy: false,
  busyReasons: [],
  idleSince: '2026-11-29T10:00:00.000Z',
  activeClients: 0,
  busySessions: 0,
  lastActivityAt: null,
  uptimeSeconds: 30,
  nextWakeAt: null,
  watchedPullRequests: [{ repo: 'acme-dev/hello-world', number: 7 }],
  githubTriggers: [{ repo: 'acme-dev/hello-world', event: 'push' }],
  diskFull: false,
  credentialKeyId: 'wk_v1_0f4e7d1c',
  version: '1.4.0',
}

describe('register', () => {
  test('the request is strict: runnerVersion 1 to 64, protocolVersion 1, imageDigest at most 100', () => {
    expect(RunnerRegisterRequest.safeParse({ runnerVersion: 'stub', protocolVersion: 1 }).success).toBe(true)
    expect(RunnerRegisterRequest.safeParse({ runnerVersion: 'v', protocolVersion: 1, imageDigest: `sha256:${'0'.repeat(64)}` }).success).toBe(true)
    expect(RUNNER_PROTOCOL_VERSION).toBe(1)
    for (const bad of [
      {},
      { runnerVersion: '', protocolVersion: 1 },
      { runnerVersion: 'x'.repeat(65), protocolVersion: 1 },
      { runnerVersion: 'v', protocolVersion: 2 },
      { runnerVersion: 'v', protocolVersion: '1' },
      { runnerVersion: 'v', protocolVersion: 1, imageDigest: 'x'.repeat(101) },
      { runnerVersion: 'v', protocolVersion: 1, workspaceId: WS },
    ]) {
      expect([JSON.stringify(bad), RunnerRegisterRequest.safeParse(bad).success]).toEqual([JSON.stringify(bad), false])
    }
  })

  test('the answer: an nrs_ session token, the workspace, the platform URLs and the settings; extra fields are accepted', () => {
    const answer = {
      sessionToken: SESSION,
      expiresAt: '2026-11-30T10:00:00.000Z',
      runnerInstanceId: INSTANCE,
      workspace,
      platform: { issuer: 'https://app.example.com', jwksUrl: 'http://host.docker.internal:8081/internal/v1/jwks.json', audience: `nexgile-runner:${WS}` },
      settings: { heartbeatSeconds: 30, idleStopMinutes: 30 },
      later: 'a field a newer platform adds',
    }
    expect(RunnerRegisterResponse.safeParse(answer).success).toBe(true)
    expect(RunnerRegisterResponse.safeParse({ ...answer, sessionToken: `nrb_${'a'.repeat(43)}` }).success).toBe(false)
    expect(RunnerRegisterResponse.safeParse({ ...answer, platform: { ...answer.platform, audience: 'someone-else' } }).success).toBe(false)
    expect(RunnerRegisterResponse.safeParse({ ...answer, settings: { heartbeatSeconds: 1, idleStopMinutes: 30 } }).success).toBe(false)
  })
})

describe('workspace and refresh', () => {
  test('WorkspaceInfo needs uuids and at most 100 repositories', () => {
    expect(WorkspaceInfo.safeParse(workspace).success).toBe(true)
    expect(WorkspaceInfo.safeParse({ ...workspace, id: 'ws-1' }).success).toBe(false)
    expect(WorkspaceInfo.safeParse({ ...workspace, repositories: Array.from({ length: 101 }, () => workspace.repositories[0]) }).success).toBe(false)
    expect(WorkspaceInfo.safeParse({ ...workspace, repositoriesVersion: '' }).success).toBe(false)
  })

  test("a repository's code page is one of the setting's, or absent (CIX-9)", () => {
    const [repository] = workspace.repositories
    const parse = (codePage: unknown) => WorkspaceInfo.safeParse({ ...workspace, repositories: [{ ...repository, codePage }] })
    expect(parse('ibm1141').data?.repositories[0]).toEqual({ ...repository!, codePage: 'ibm1141' })
    for (const bad of ['IBM-1141', 'ibm930', 'windows-1252', '', null, 1141]) expect([bad, parse(bad).success]).toEqual([bad, false])
  })

  test('refresh takes {} only and answers a new session token', () => {
    expect(RunnerRefreshRequest.safeParse({}).success).toBe(true)
    expect(RunnerRefreshRequest.safeParse({ token: SESSION }).success).toBe(false)
    expect(RunnerRefreshResponse.safeParse({ sessionToken: SESSION, expiresAt: '2026-11-30T10:00:00Z' }).success).toBe(true)
    expect(RunnerRefreshResponse.safeParse({ sessionToken: 'nrs_short', expiresAt: '2026-11-30T10:00:00Z' }).success).toBe(false)
  })
})

describe('heartbeat', () => {
  test('a full heartbeat parses; the body is bounded', () => {
    expect(RunnerHeartbeat.safeParse(heartbeat).success).toBe(true)
    for (const [label, bad] of [
      ['unknown state', { ...heartbeat, state: 'sleeping' }],
      ['negative clients', { ...heartbeat, activeClients: -1 }],
      ['fractional sessions', { ...heartbeat, busySessions: 1.5 }],
      ['21 busy reasons', { ...heartbeat, busyReasons: Array.from({ length: 21 }, () => 'turn') }],
      ['long busy reason', { ...heartbeat, busyReasons: ['x'.repeat(41)] }],
      ['501 watched PRs', { ...heartbeat, watchedPullRequests: Array.from({ length: 501 }, (_, i) => ({ repo: 'a/b', number: i })) }],
      ['501 branches of threads', { ...heartbeat, ownBranches: Array.from({ length: 501 }, (_, i) => ({ repo: 'a/b', branch: `f/${i}` })) }],
      ['a long name of a branch', { ...heartbeat, ownBranches: [{ repo: 'a/b', branch: 'x'.repeat(251) }] }],
      ['long trigger event', { ...heartbeat, githubTriggers: [{ repo: 'a/b', event: 'x'.repeat(61) }] }],
      ['not a time', { ...heartbeat, nextWakeAt: 'tomorrow' }],
      ['long version', { ...heartbeat, version: 'x'.repeat(65) }],
      ['missing diskFull', (({ diskFull: _d, ...rest }) => rest)(heartbeat)],
    ] as const) {
      expect([label, RunnerHeartbeat.safeParse(bad).success]).toEqual([label, false])
    }
  })

  test('a field of a later release is left out and refuses nothing: during a deploy, and after one is taken back, a runner is newer than the platform', () => {
    const watched = { ...heartbeat, watchedPullRequests: [{ repo: 'a/b', number: 1 }], githubTriggers: [{ repo: 'a/b', event: 'push' }] }
    const later = { ...watched, watchedPullRequests: [{ repo: 'a/b', number: 1, title: 'x' }], githubTriggers: [{ repo: 'a/b', event: 'push', branch: 'x' }], workspaceId: WS, orgId: ORG, moodOfTheRunner: 'good' }
    expect(RunnerHeartbeat.parse(later)).toEqual(RunnerHeartbeat.parse(watched))
  })

  test('the answer: desiredState and the versions; disabledFeatures and aiSettingsVersion are optional', () => {
    const answer = { desiredState: 'running', secretsVersion: 'sv_0123456789abcdefghijkl', repositoriesVersion: 'rv_0123456789abcdefghijkl', protectorKeyId: 'wk_v1_0f4e7d1c' } // gitleaks:allow: a test value, not a secret (OPS-05)
    expect(RunnerHeartbeatResponse.safeParse(answer).success).toBe(true)
    expect(RunnerHeartbeatResponse.safeParse({ ...answer, desiredState: 'stopped', disabledFeatures: ['cloud.tasks.start'], aiSettingsVersion: 3 }).success).toBe(true)
    expect(RunnerHeartbeatResponse.safeParse({ ...answer, desiredState: 'deleted' }).success).toBe(false)
    expect(RunnerHeartbeatResponse.safeParse({ ...answer, protectorKeyId: 'has spaces' }).success).toBe(false)
    expect(RunnerHeartbeatResponse.safeParse({ ...answer, disabledFeatures: Array.from({ length: 201 }, () => 'f') }).success).toBe(false)
  })
})

describe('secrets', () => {
  test("the platform's own values come apart from the workspace's (platformEnv); an answer without them has none", () => {
    const answer = { env: { DEPLOY_TOKEN: 'x' }, platformEnv: { GOOGLE_OAUTH_CLIENT_ID: 'g' }, version: 'sv_1' }
    expect(WorkspaceSecretsResponse.parse(answer)).toEqual(answer)
    expect(WorkspaceSecretsResponse.parse({ env: {}, version: 'sv_1' })).toEqual({ env: {}, platformEnv: {}, version: 'sv_1' })
    expect(WorkspaceSecretsResponse.safeParse({ env: {}, platformEnv: { 'BAD-NAME': 'x' }, version: 'sv_1' }).success).toBe(false)
    expect(WorkspaceSecretsResponse.safeParse({ env: {}, platformEnv: { A: 'v'.repeat(64 * 1024 + 1) }, version: 'sv_1' }).success).toBe(false)
  })
})

describe('the routes', () => {
  test("the runner routes under /internal/v1/runner/ (PLT-15's eight, WEB-14's five, WEB-16's, WEB-17's, CIX-5's, SAG-03's two, CWK-1's, CWK-5's four and PRQ-6's three, PRQ-7's two, CTL-1's and MCH-12's and AUT-1's and CTL-7's two, MCH-2's five, SHW-9's five, SHW-2's, CLI-5's, SHW-6's and CLI-8's and SCN-7's three, CTL-13's three, MCH-13's and CTL-8's, LST-3's), auth runner, scope none, in ROUTES", () => {
    expect(Object.fromEntries(Object.values(RUNNER_ROUTES).map((r) => [r.id, `${r.method} ${r.path}`]))).toEqual({
      'runner.register': 'POST /internal/v1/runner/register',
      'runner.webEditor.settings': 'POST /internal/v1/runner/editor-settings',
      'runner.workspace': 'GET /internal/v1/runner/workspace',
      'runner.refresh': 'POST /internal/v1/runner/refresh',
      'runner.heartbeat': 'POST /internal/v1/runner/heartbeat',
      'runner.people': 'GET /internal/v1/runner/people',
      'runner.peopleOf': 'POST /internal/v1/runner/people',
      'runner.identityTokens': 'POST /internal/v1/runner/identity-tokens',
      'runner.personalSecrets': 'POST /internal/v1/runner/personal-secrets',
      'runner.gitCredentials': 'POST /internal/v1/runner/git-credentials',
      'runner.protectorKey': 'GET /internal/v1/runner/protector-key',
      'runner.publicCode': 'POST /internal/v1/runner/public-code',
      'runner.publicCodeCheck': 'POST /internal/v1/runner/public-code/check',
      'runner.publicCodeLines': 'POST /internal/v1/runner/public-code/lines',
      'runner.messageService': 'POST /internal/v1/runner/message-rules/service',
      'runner.messageSubjects': 'POST /internal/v1/runner/message-rules/subjects',
      'runner.orgPlugins.bundle': 'GET /internal/v1/runner/plugins/:pluginId/versions/:number/bundle',
      'runner.orgPlugins.troubles': 'POST /internal/v1/runner/plugins/troubles',
      'runner.secrets': 'GET /internal/v1/runner/secrets',
      'runner.events': 'POST /internal/v1/runner/events',
      'runner.fileTransfers.content': 'GET /internal/v1/runner/file-transfers/:transferId/content',
      'runner.fileTransfers.claimed': 'POST /internal/v1/runner/file-transfers/:transferId/claimed',
      'runner.fileTransfers.create': 'POST /internal/v1/runner/file-transfers',
      'runner.fileTransfers.upload': 'PUT /internal/v1/runner/file-transfers/:transferId/parts/:partNumber',
      'runner.fileTransfers.complete': 'POST /internal/v1/runner/file-transfers/:transferId/complete',
      'runner.allWork': 'POST /internal/v1/runner/work',
      'runner.sharedChats.list': 'GET /internal/v1/runner/shared-chats',
      'runner.sharedChats.copy': 'GET /internal/v1/runner/shared-chats/:sharedChatId',
      'runner.sharedChats.tell': 'POST /internal/v1/runner/shared-chats/:sharedChatId',
      'runner.sharedChats.file': 'PUT /internal/v1/runner/shared-chats/:sharedChatId/files/:key',
      'runner.sharedChats.gone': 'POST /internal/v1/runner/shared-chats/:sharedChatId/gone',
      'runner.computers': 'POST /internal/v1/runner/computers',
      'runner.computerCall': 'POST /internal/v1/runner/computers/call',
      'runner.sharedChats.taken': 'POST /internal/v1/runner/shared-chats/words/:wordsId/taken',
      'runner.chatMoves.content': 'GET /internal/v1/runner/chat-moves/:moveId/content',
      'runner.browserSignIns.account': 'POST /internal/v1/runner/browser-sign-ins/account',
      'runner.browserSignIns.held': 'POST /internal/v1/runner/browser-sign-ins/held',
      'runner.browserSignIns.offer': 'POST /internal/v1/runner/browser-sign-ins/offer',
      'runner.browserSignIns.open': 'POST /internal/v1/runner/browser-sign-ins/open',
      'runner.browserSignIns.renewed': 'POST /internal/v1/runner/browser-sign-ins/renewed',
      'runner.chatMoves.begin': 'POST /internal/v1/runner/chat-moves/:moveId/begin',
      'runner.chatMoves.part': 'PUT /internal/v1/runner/chat-moves/:moveId/parts/:part',
      'runner.chatMoves.finish': 'POST /internal/v1/runner/chat-moves/:moveId/finish',
      'runner.sourceSignIns.create': 'POST /internal/v1/runner/source-sign-ins',
      'runner.aiSettings': 'GET /internal/v1/runner/ai-settings',
      'runner.codeIndex.report': 'POST /internal/v1/runner/code-index',
      'runner.librarySkills.list': 'GET /internal/v1/runner/library-skills',
      'runner.librarySkills.bundle': 'GET /internal/v1/runner/library-skills/:name/versions/:version/bundle',
      'runner.specsAccess': 'POST /internal/v1/runner/specs-access',
      'runner.personGit': 'POST /internal/v1/runner/person-git',
      'runner.personGitPush': 'POST /internal/v1/runner/person-git/push',
      'runner.commitSigning': 'POST /internal/v1/runner/commit-signing',
      'runner.commitSigningSign': 'POST /internal/v1/runner/commit-signing/sign',
      'runner.personGitPull': 'POST /internal/v1/runner/person-git/pull',
      'runner.personGitRead': 'POST /internal/v1/runner/person-git/read',
      'runner.personGitBot': 'POST /internal/v1/runner/person-git/bot',
      'runner.spend': 'POST /internal/v1/runner/spend',
      'runner.tasks': 'POST /internal/v1/runner/tasks',
      'runner.threadMachines': 'GET /internal/v1/runner/thread-machines',
      'runner.threadMachineStart': 'POST /internal/v1/runner/thread-machines/start',
      'runner.threadMachineRest': 'POST /internal/v1/runner/thread-machines/rest',
      'runner.threadMachineCall': 'POST /internal/v1/runner/thread-machines/call',
      'runner.threadHome': 'POST /internal/v1/runner/thread-home',
      'runner.systems': 'GET /internal/v1/runner/systems',
      'runner.rules': 'GET /internal/v1/runner/rules',
      'runner.rulesHeld': 'POST /internal/v1/runner/rules/held',
      'runner.personSources': 'POST /internal/v1/runner/person-sources',
      'runner.personSourceStates': 'POST /internal/v1/runner/person-sources/states',
      'runner.repositoryWiki': 'POST /internal/v1/runner/repository-wiki',
      'runner.data': 'POST /internal/v1/runner/data',
      'runner.dataAsk': 'POST /internal/v1/runner/data/ask',
      'runner.dataNote': 'POST /internal/v1/runner/data/note',
      'runner.dataMap': 'POST /internal/v1/runner/data/map',
      'runner.dataMapWords': 'POST /internal/v1/runner/data/map-words',
      'runner.dataMapNumbers': 'POST /internal/v1/runner/data/map-numbers',
      'runner.dataNumber': 'POST /internal/v1/runner/data/number',
      'runner.dataAskAcross': 'POST /internal/v1/runner/data/ask-across',
      'runner.tunnels': 'POST /internal/v1/runner/tunnels',
      'runner.runFilms.begin': 'POST /internal/v1/runner/run-films',
      'runner.runFilms.picture': 'PUT /internal/v1/runner/run-films/:filmId/pictures/:place',
      'runner.runFilms.part': 'PUT /internal/v1/runner/run-films/:filmId/parts/:partNumber',
      'runner.runFilms.complete': 'POST /internal/v1/runner/run-films/:filmId/complete',
      'runner.previews.create': 'POST /internal/v1/runner/previews',
    })
    for (const r of Object.values(RUNNER_ROUTES)) {
      expect([r.id, r.auth, r.scope]).toEqual([r.id, 'runner', 'none'])
      expect(ROUTES[r.id as keyof typeof ROUTES]).toBe(r as never)
      // What a workspace and the machine of a thread say to each other holds files and pieces of a chat (MCH-2)
      const isLine = r.id === 'runner.threadMachineCall' || r.id === 'runner.threadHome'
      // All settings files of a person at once, each character written as \\u0001 (SHW-6)
      const isSettings = r.id === 'runner.webEditor.settings'
      // The fingerprints of all new lines of a branch (SCN-7)
      const isPrints = r.id === 'runner.publicCodeCheck'
      // The cookies and the storage of an environment, up to a megabyte of text (SHW-9)
      const isSignIn = r.id === 'runner.browserSignIns.offer' || r.id === 'runner.browserSignIns.renewed'
      // A text of a megabyte, in signs of six bytes (CTL-13)
      const isText = r.id === 'runner.messageService' || r.id === 'runner.messageSubjects'
      // A file that a chat writes on its person's own computer (CLI-7)
      const isFile = r.id === 'runner.computerCall'
      if (r.method === 'POST') expect([r.id, (r as { maxBodyBytes?: number }).maxBodyBytes]).toEqual([r.id, isFile ? COMPUTER_CALL_BYTES : isLine ? THREAD_LINE_MAX_BYTES : isSignIn ? RUNNER_BROWSER_SIGN_INS_LIMITS.bodyBytes : isText ? RUNNER_MESSAGE_CHECK_LIMITS.bodyBytes : isPrints ? RUNNER_PUBLIC_CODE_LIMITS.bodyBytes : isSettings ? 4 * 1024 * 1024 : RUNNER_MAX_BODY_BYTES])
    }
    expect(RUNNER_MAX_BODY_BYTES).toBe(1024 * 1024)
    expect(RUNNER_ROUTES['runner.heartbeat'].body).toBe(RunnerHeartbeat)
    expect(RUNNER_ROUTES['runner.register'].response).toBe(RunnerRegisterResponse)
    expect(RUNNER_ROUTES['runner.gitCredentials'].body).toBe(GitCredentialsRequest)
    expect(RUNNER_ROUTES['runner.gitCredentials'].response).toBe(GitCredentialsResponse)
    expect(RUNNER_ROUTES['runner.protectorKey'].response).toBe(ProtectorKeyResponse)
    expect(RUNNER_ROUTES['runner.secrets'].response).toBe(WorkspaceSecretsResponse)
    expect(RUNNER_ROUTES['runner.events'].body).toBe(RunnerEventsBody)
    expect(RUNNER_ROUTES['runner.events'].response).toBe(RunnerEventsResponse)
  })

  test("a refused credential's details name one of the five reasons", () => {
    expect([...RUNNER_AUTH_REFUSALS]).toEqual(['token_invalid', 'token_used', 'token_expired', 'token_revoked', 'instance_stopped'])
    for (const reason of RUNNER_AUTH_REFUSALS) expect(RunnerAuthRefusalDetails.parse({ reason })).toEqual({ reason })
    expect(RunnerAuthRefusalDetails.safeParse({ reason: 'expired' }).success).toBe(false)
  })
})
