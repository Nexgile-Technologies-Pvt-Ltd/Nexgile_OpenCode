/**
 * The runner control routes of PLT-15 (step 2) that a runner calls at start and while it runs, under
 * `/internal/v1/runner/`: `register`, `refresh`, `protector-key`, `secrets` and `heartbeat`. RUN-04 added
 * them in PLT-15's shapes before PLT-15's routes exist; PLT-15 serves them from these schemas, and RUN-01's
 * fake platform (`apps/cloud-runner/src/__tests__/helpers/fake-platform.ts`) answers with them.
 *
 * Request bodies are strict (a runner never sends a field the platform does not know), except the heartbeat:
 * during a deploy, and after one is taken back, a runner speaks with a platform that is older than itself, and one
 * whose heartbeats are refused counts as lost. Answers accept extra fields, so the platform can add one without
 * breaking runners already running.
 *
 * Browser-safe: zod only, no Node imports.
 */
import { z } from 'zod'
import { CodePageSchema } from '../schemas/code-index.ts'
import { WORKSPACE_ACCESS_MAX } from '../schemas/workspaces.ts'
import { RunnerSpendState } from './spend.ts'

/** `protocolVersion` of `register`; a breaking change of these routes raises it. */
export const RUNNER_PROTOCOL_VERSION = 1

/**
 * RUN-04's volume lease: a lease whose heartbeat is this old belongs to a runner that is gone, and the next runner takes
 * it over. A runner killed without releasing it (`kill -9`, out of memory, a lost node) holds up its replacement until
 * then, so PLT-07's reconciler gives a crash restart this much more than its start timeout.
 */
export const RUNNER_VOLUME_LEASE_EXPIRY_MS = 90_000

/** A key id, written into the credential file's header (RUN-04): PLT-09's `wk_v<version>_<8 hex>`, at most 64 ASCII characters. */
export const ProtectorKeyId = z.string().regex(/^[A-Za-z0-9_.:-]{1,64}$/)

/** 32 random bytes in standard base64 (44 characters). */
export const DataKeyBase64 = z.string().regex(/^[A-Za-z0-9+/]{43}=$/)

const iso = z.iso.datetime({ offset: true })

export const RunnerRegisterRequest = z.strictObject({
  runnerVersion: z.string().min(1).max(64),
  protocolVersion: z.literal(RUNNER_PROTOCOL_VERSION),
  imageDigest: z.string().max(100).optional(),
})
export type RunnerRegisterRequest = z.infer<typeof RunnerRegisterRequest>

/**
 * One repository of the workspace. `provider` (RUN-19) is absent from platforms before it, which means `github`.
 * GitHub's `fullName` is `owner/name`; GitLab's is the project path with its namespace (`group/sub/project`), a
 * generic server's the repository path without `.git`; Azure DevOps' is `organisation/project/repository` (RPO-3.3), whose
 * parts are written as people see them (spaces, umlauts), while `cloneUrl` is percent-encoded; Bitbucket's is
 * `workspace/repository`, or `PROJECT/repository` on a server of one's own (RPO-4).
 */
export const RunnerRepository = z.object({
  id: z.string().min(1).max(100),
  provider: z.enum(['github', 'gitlab', 'generic', 'azure_devops', 'bitbucket']).optional(),
  fullName: z.string().min(1).max(200),
  cloneUrl: z.string().min(1).max(2048),
  defaultBranch: z.string().min(1).max(255),
  mountPath: z.string().min(1).max(1024),
  /**
   * DBR-1.2: a read-only copy of what the platform keeps itself (an imported database, provider `generic`). When it is no
   * longer in the list the runner deletes its checkout and its index: whoever deleted the import wants it gone. Absent
   * for every other repository, and from platforms before it.
   */
  readOnlyCopy: z.boolean().optional(),
  /**
   * CIX-5: the folders of the repository that a project's setting counts as its code, or leaves out. Absent without any,
   * and from platforms before it.
   */
  codeFolders: z.array(z.object({ folder: z.string().min(1).max(1_000), choice: z.enum(['count', 'leave_out']) })).max(100).optional(),
  /**
   * RPO-6: the folders the code index starts with when it has no room for all files, as a project ordered them, and those
   * a run of the workspace's project works on now, which are added. Absent without any, and from platforms before it.
   */
  codeAreas: z.array(z.string().min(1).max(1_000)).max(50).optional(),
  openAreas: z.array(z.string().min(1).max(1_000)).max(100).optional(),
  /** CIX-9: the EBCDIC code page of the repository's mainframe files. Absent without one, and from platforms before it. */
  codePage: CodePageSchema.optional(),
})
export type RunnerRepository = z.infer<typeof RunnerRepository>

/** The workspace a runner serves (`register`, and `GET /internal/v1/runner/workspace` for RUN-03). */
export const WorkspaceInfo = z.object({
  id: z.uuid(),
  orgId: z.uuid(),
  name: z.string().min(1).max(200),
  kind: z.string().min(1).max(40),
  repositories: z.array(RunnerRepository).max(100),
  /**
   * RPO-5.1: the project's other repositories, which a Specs agent's runner clones when a chat or a job opens one.
   * Absent without any, and from platforms before it; a runner before it does not read them.
   */
  readingRepositories: z.array(RunnerRepository).max(200).optional(),
  repositoriesVersion: z.string().min(1).max(64),
})
export type WorkspaceInfo = z.infer<typeof WorkspaceInfo>

/** What the organisation lets Docker in its workspaces do (MCH-5). */
export const RunnerContainers = z.object({
  isOn: z.boolean(),
  /** At most, of the workspace's memory and disk. */
  memoryMb: z.number().int().min(1),
  diskGb: z.number().int().min(1),
})
export type RunnerContainers = z.infer<typeof RunnerContainers>

/** Phones for the apps that a workspace builds (MCH-8): whether a person of the organisation accepted the licence of the Android tools. */
export const RunnerPhones = z.object({ licenceAccepted: z.boolean() })
export type RunnerPhones = z.infer<typeof RunnerPhones>

export const RunnerRegisterResponse = z.object({
  sessionToken: z.string().regex(/^nrs_[A-Za-z0-9_-]{43}$/),
  expiresAt: iso,
  runnerInstanceId: z.uuid(),
  workspace: WorkspaceInfo,
  /** What the runner's token verifier checks (RUN-01): PLT-09's issuer and JWKS, and the audience of its workspace. */
  platform: z.object({
    issuer: z.url(),
    jwksUrl: z.url(),
    audience: z.string().startsWith('nexgile-runner:'),
  }),
  settings: z.object({
    heartbeatSeconds: z.number().int().min(5).max(600),
    idleStopMinutes: z.number().int().min(0),
  }),
  /** MCH-5: as in the heartbeat's answer, so that the first command already has it. */
  containers: RunnerContainers.optional(),
  phones: RunnerPhones.optional(),
  /** CTL-6: as in the heartbeat's answer, so that nothing begins before the rules are known. */
  rulesVersion: z.string().min(1).max(64).optional(),
  /** MCH-13: as in the heartbeat's answer, so that the first command can sign in too. */
  cloudSignInsVersion: z.string().min(1).max(64).optional(),
  /** CTL-8: as in the heartbeat's answer, so that the first command and the first terminal have them. */
  personalSecretsVersion: z.string().min(1).max(64).optional(),
})
export type RunnerRegisterResponse = z.infer<typeof RunnerRegisterResponse>

/** `POST /internal/v1/runner/refresh` takes `{}`. */
export const RunnerRefreshRequest = z.strictObject({})

export const RunnerRefreshResponse = z.object({
  sessionToken: z.string().regex(/^nrs_[A-Za-z0-9_-]{43}$/),
  expiresAt: iso,
})
export type RunnerRefreshResponse = z.infer<typeof RunnerRefreshResponse>

/**
 * `GET /internal/v1/runner/protector-key`: PLT-09's `workspaceProtectorKey`. `key` is the current one (the
 * highest version not retired); `previous` holds every retired key, newest first, so a runner can still read
 * a credential file written with one and re-encrypt it.
 */
export const ProtectorKeyResponse = z.object({
  keyId: ProtectorKeyId,
  key: DataKeyBase64,
  previous: z.array(z.object({ keyId: ProtectorKeyId, key: DataKeyBase64 })).max(100),
})
export type ProtectorKeyResponse = z.infer<typeof ProtectorKeyResponse>

const EnvName = z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,127}$/)

/**
 * `GET /internal/v1/runner/secrets` (PLT-15 step 4):
 * - `env`: the workspace's secrets for commands (PLT-09's `resolveForWorkspace`: its own and the organisation's
 *   shared ones). They are the customer's, and an agent's commands see them.
 * - `platformEnv`: the platform's own values that are set (PLT-09's `PLATFORM_SECRET_NAMES`, the built-in OAuth
 *   clients of hosted source sign-in, WEB-16), for the runner's engine only. They belong to the platform, not to the
 *   customer, so a runner never hands them to a command or a file. A workspace secret of the same name is the
 *   customer's own and stays in `env`.
 * `version` changes whenever either changes; the heartbeat answer carries the current one.
 */
export const WorkspaceSecretsResponse = z.object({
  env: z.record(EnvName, z.string().max(64 * 1024)),
  platformEnv: z.record(EnvName, z.string().max(64 * 1024)).default({}),
  version: z.string().min(1).max(64),
})
export type WorkspaceSecretsResponse = z.infer<typeof WorkspaceSecretsResponse>

/** People for whom something is done in a workspace, and how many of them a runner asks about. */
export const RUNNER_DONE_FOR_MAX = 100
export const RunnerDoneFor = z.array(z.uuid()).max(RUNNER_DONE_FOR_MAX)
/** What a runner reports every `heartbeatSeconds` (PLT-15 step 2; RUN-08 fills the busy and idle fields). What this release does not know of it is left out. */
export const RunnerHeartbeat = z.object({
  state: z.enum(['ready', 'busy', 'draining', 'stopping']),
  busy: z.boolean(),
  busyReasons: z.array(z.string().max(40)).max(20),
  idleSince: iso.nullable(),
  activeClients: z.number().int().min(0),
  busySessions: z.number().int().min(0),
  lastActivityAt: iso.nullable(),
  uptimeSeconds: z.number().int().min(0),
  nextWakeAt: iso.nullable(),
  watchedPullRequests: z.array(z.object({ repo: z.string().max(200), number: z.number().int() })).max(500),
  githubTriggers: z.array(z.object({ repo: z.string().max(200), event: z.string().max(60) })).max(500),
  /** #2305: the branches of its threads whose name does not say that they are (`threads/branch-names.ts`). Absent: there are none. */
  ownBranches: z.array(z.object({ repo: z.string().max(200), branch: z.string().max(250) })).max(500).optional(),
  diskFull: z.boolean(),
  /** The key id the runner's credential file is encrypted with (RUN-04); PLT-09 retires a key once no runner reports it. */
  credentialKeyId: z.string().max(64).nullable(),
  version: z.string().max(64),
  /** Whom something here was done for lately, and the platform is asked who of them left. Only to a platform whose last answer had `left`. */
  doneFor: RunnerDoneFor.optional(),
})
export type RunnerHeartbeat = z.infer<typeof RunnerHeartbeat>

/** The flags of features that are not for everybody yet and that begin inside the runner. */
export const RUNNER_ROLLOUT_FLAGS = ['cloud.auto_approve', 'cloud.desktop_screen', 'cloud.environments', 'cloud.look_back', 'cloud.person_commits', 'cloud.repository_rights', 'cloud.side_services', 'cloud.signed_commits', 'cloud.stacked_prs', 'cloud.public_code_check', 'cloud.thread_machines', 'cloud.workstream_goal', 'cloud.memory_tidy'] as const
export type RunnerRolloutFlag = (typeof RUNNER_ROLLOUT_FLAGS)[number]

export const RunnerHeartbeatResponse = z.object({
  desiredState: z.enum(['running', 'stopped']),
  stopBy: iso.optional(),
  secretsVersion: z.string().min(1).max(64),
  repositoriesVersion: z.string().min(1).max(64),
  /** LST: another one when a Git connection of the workspace has another token, or works no more; absent: it has none, its repositories are GitHub's. */
  gitTokensVersion: z.string().min(1).max(64).optional(),
  protectorKeyId: ProtectorKeyId,
  aiSettingsVersion: z.number().int().optional(),
  disabledFeatures: z.array(z.string().max(100)).max(200).optional(),
  /** Of `RUNNER_ROLLOUT_FLAGS`, those that are on: a runner newer than its platform must not take silence for a yes. */
  enabledFeatures: z.array(z.string().max(100)).max(50).optional(),
  /** CTL-1: budgets in money; absent while the organisation has none, and from platforms before them. */
  spend: RunnerSpendState.optional(),
  /** MCH-12: of the systems in the company's network (systems.ts); the runner fetches the list again when it differs. Absent: there are none. */
  systemsVersion: z.string().min(1).max(64).optional(),
  /** CTL-7: another one when something else holds for the sources that people sign in to themselves; absent: nothing does, or it is off. */
  personSourcesVersion: z.string().min(1).max(64).optional(),
  /** SHW-9: another one when a sign-in of the browser that holds for the whole organisation changed (browser-sign-ins.ts); absent: the switch is off. */
  browserSignInsVersion: z.string().min(1).max(64).optional(),
  /** CTL-6: another one when other sets of rules hold for some work here (rules.ts), or theirs changed; absent: the switch is off. */
  rulesVersion: z.string().min(1).max(64).optional(),
  /** MCH-13: another one when a sign-in to a cloud account that can count here changed (cloud-sign-ins.ts); absent: the switch is off. */
  cloudSignInsVersion: z.string().min(1).max(64).optional(),
  /** CTL-8: another one when somebody's own secrets that can count here changed (personal-secrets.ts); absent: the switch is off, or the organisation wants none. */
  personalSecretsVersion: z.string().min(1).max(64).optional(),
  /** MCH-5: Docker in the workspace. Absent: the organisation has none, and so from platforms before it. */
  containers: RunnerContainers.optional(),
  phones: RunnerPhones.optional(),
  /**
   * CTL-3: whoever may work in the workspace, for what its agent does in somebody's name: a person who is not here has no right. `rights` stands beside
   * those who do not have all of them. Absent where nothing beside the list of the workspace counts: the organisation has no roles of its own, an
   * agent's own workspace, and platforms before them.
   */
  people: z.array(z.object({ id: z.uuid(), isOwner: z.literal(true).optional(), rights: z.array(z.string().max(60)).max(100).optional() })).max(WORKSPACE_ACCESS_MAX + 1).optional(),
  /**
   * Of the people of `doneFor`, those who do not work in the workspace any more, because they left it or the organisation: nothing that needs a right is done for
   * them (LST-3). It stands here whenever `people` does not, also when it is empty, so that a runner knows that this platform can be asked.
   */
  left: RunnerDoneFor.optional(),
  /** LST-6: of `watchedPullRequests`, those to which something happened since the last answer, with the name of the repository in lower case: the runner reads them now. */
  changedPullRequests: z.array(z.object({ repo: z.string().max(200), number: z.number().int() })).max(500).optional(),
})
export type RunnerHeartbeatResponse = z.infer<typeof RunnerHeartbeatResponse>

/**
 * `GET /internal/v1/runner/people`: the same list at this moment, which the runner asks for before a merge that an agent does for somebody. `POST` names whom it
 * is done for, and the answer says who of them left.
 */
export const RunnerPeopleRequest = z.strictObject({ doneFor: RunnerDoneFor })
export const RunnerPeopleResponse = RunnerHeartbeatResponse.pick({ people: true, left: true })
export type RunnerPeopleResponse = z.infer<typeof RunnerPeopleResponse>

/**
 * `POST /internal/v1/runner/git-credentials` (PLT-15 step 3; RUN-03 uses it). `repositoryIds` asks for a subset of
 * the workspace's repositories (by `RunnerRepository.id`); absent means all of `repositories`, never one that is opened
 * on demand (RPO-5.1). `use` asks for less than a runner may have, of GitHub's installations alone (PRQ-6): tokens that `read`
 * the repositories, or that can also `talk` about them (pull requests, issues) and still not write to them.
 */
export const GitCredentialsRequest = z.strictObject({
  repositoryIds: z.array(z.string().min(1).max(100)).max(100).optional(),
  use: z.enum(['read', 'talk']).optional(),
})
export type GitCredentialsRequest = z.infer<typeof GitCredentialsRequest>

/**
 * One Git host's credential. `host` is the host of `GITHUB_WEB_URL` as the runner reaches it, with its port when it
 * has one (`127.0.0.1:4110` with the fake GitHub), as Git's credential protocol sends it; `apiUrl` is
 * `GITHUB_API_URL`. `repositories` are `owner/name` values the token covers. `botLogin` and `commitIdentity` come
 * from PLT-05's `botIdentity()`. No length is assumed for `token`: GitHub's stateless installation tokens
 * (`ghs_<app id>_<JWT>`) are longer than the classic 40 characters.
 */
export const GitHubCredential = z.object({
  provider: z.literal('github'),
  host: z.string().min(1).max(255).regex(/^[A-Za-z0-9.-]+(?::\d{1,5})?$/),
  apiUrl: z.url(),
  username: z.literal('x-access-token'),
  token: z.string().min(1).max(8192).regex(/^[\x21-\x7e]+$/),
  expiresAt: iso,
  repositories: z.array(z.string().min(1).max(200)).max(100),
  botLogin: z.string().min(1).max(100),
  commitIdentity: z.object({ name: z.string().min(1).max(200), email: z.string().min(3).max(320) }),
})
export type GitHubCredential = z.infer<typeof GitHubCredential>

/**
 * A GitLab or generic connection's token (PLT-06): Git over HTTPS takes `username` and `token` as the password, for
 * `host` only (`hostname`, or `hostname:port` when the port is not 443; a bracketed IPv6 address), as the runner
 * reaches it. `repositories` are the workspace's repositories of that connection (GitLab's `group/project`, a generic
 * server's path without `.git`). `expiresAt` is null when the token never expires.
 *
 * RUN-19 adds (absent from platforms before it): `baseUrl`, the connection's URL as the runner reaches it, whose path
 * is the server's sub-path (`https://git.example.com/gitlab`: the token is only for paths under `/gitlab/`, and
 * GitLab's API is `<baseUrl>/api/v4`); and `scopes`, the token's scopes as PLT-06's validation recorded them
 * (`api` lets the runner open and merge merge requests).
 *
 * RPO-3.3: an Azure DevOps connection's entry has `baseUrl` `https://dev.azure.com/<organisation>` and an access token of
 * its service principal, which ends within about an hour, or its personal access token. Git takes either as the password;
 * `authScheme` says how a REST call sends it (`bearer`: `Authorization: Bearer <token>`; `basic`: the token as the
 * password without a user name).
 *
 * RPO-4: a Bitbucket connection's entry has `baseUrl` `https://bitbucket.org/<workspace>` or the server's address, and its
 * access token, which Git takes as the password of `x-token-auth` and the REST API as `Bearer`.
 */
export const GitTokenCredential = z.strictObject({
  provider: z.enum(['gitlab', 'generic', 'azure_devops', 'bitbucket']),
  host: z.string().min(1).max(261).regex(/^([A-Za-z0-9.-]+|\[[0-9A-Fa-f:.]+\])(?::\d{1,5})?$/),
  username: z.string().min(1).max(100),
  token: z.string().min(1).max(8192).regex(/^[\x21-\x7e]+$/),
  expiresAt: iso.nullable(),
  repositories: z.array(z.string().min(1).max(512)).max(100),
  baseUrl: z.url({ protocol: /^https?$/ }).max(2048).optional(),
  /** RPO-9: the address that people use for the server, when `baseUrl` is the platform's own for it (behind a relay). */
  webUrl: z.url({ protocol: /^https?$/ }).max(2048).optional(),
  scopes: z.array(z.string().min(1).max(64)).max(50).optional(),
  authScheme: z.enum(['basic', 'bearer']).optional(),
})
export type GitTokenCredential = z.infer<typeof GitTokenCredential>

export const GitCredential = z.discriminatedUnion('provider', [GitHubCredential, GitTokenCredential])
export type GitCredential = z.infer<typeof GitCredential>

/**
 * A GitLab, generic, Azure DevOps or Bitbucket connection whose token cannot be handed out (RUN-19): PLT-06 marked it invalid
 * or it expired, Microsoft gave the service principal of an Azure DevOps connection none (RPO-3.3), or the host is turned off.
 * Its repositories fail with `message` (PLT-06's text); the other entries of the answer are unaffected. Before RUN-19
 * the whole answer was a 409 `credential_invalid`.
 */
export const GitCredentialUnavailable = z.object({
  provider: z.enum(['gitlab', 'generic', 'azure_devops', 'bitbucket']),
  host: z.string().min(1).max(261),
  repositories: z.array(z.string().min(1).max(512)).max(100),
  reason: z.string().min(1).max(64),
  message: z.string().min(1).max(500),
})
export type GitCredentialUnavailable = z.infer<typeof GitCredentialUnavailable>

export const GitCredentialsResponse = z.object({
  credentials: z.array(GitCredential).max(20),
  unavailable: z.array(GitCredentialUnavailable).max(20).optional(),
})
export type GitCredentialsResponse = z.infer<typeof GitCredentialsResponse>
