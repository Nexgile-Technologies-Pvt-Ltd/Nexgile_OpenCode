/**
 * The web suite's fixtures (WEB-11 step 3). Every journey imports `test` and `expect` from here:
 *
 *   import { expect, test } from './support/fixtures.ts'
 *   test('…', async ({ page, signInAs, org, addMember }) => { … })
 *
 * - `signInAs(page, email, returnTo?)`: the development sign-in with `loginHint` (PLT-03 step 12
 *   signs a listed person in without its page), then waits for `GET /api/v1/me`. The cookies are
 *   kept per person for the run in `apps/web/e2e/.auth/<email>.json` and reused by later tests.
 *   It leaves the page for `about:blank` first, and signs in with no cookies, so the sign-in never
 *   ends the session of the person signed in before (a cached one other tests and workers use).
 *   With `E2E_STORAGE_STATE_DIR` (OPS-03's staging run) it adds the cookies of that folder instead.
 * - `signInNew(page, email)`: someone not in `infra/dev/seed/users.json`, through the provider
 *   page's email field and button.
 * - `org`: a fresh organisation per test (`E2E <worker> <8 hex>`), made by `orgOwner`
 *   (`test.use({ orgOwner })`, default `owner@acme.test`, signed in on `page` first), deleted after
 *   the test; deleting needs a sign-in within 5 minutes, so the teardown signs the owner in again.
 * - `addMember(org, email, role)`: an invitation from the owner, accepted by that person in a
 *   request context of their own; returns their user id.
 * - `fakeGithub`, `fakeModel`, `scriptedModel`: the stack's fakes (see each type below); `fakeGithub.installApp(org)`
 *   installs the fake App for a test organisation through PLT-05's real flow (WEB-04).
 * - `realModel` (`@nightly` tests): a real model (`NEXGILE_E2E_MODEL_PROVIDER`,
 *   `NEXGILE_E2E_MODEL_API_KEY`) reached the same way as `scriptedModel`; skips without the key.
 * - `consoleGuard`, `requestGuard`, `cspGuard`: automatic; they fail a test on a console error, a
 *   request to another origin or a Content-Security-Policy violation of the app (`guards.ts`, WEB-10),
 *   unless the test allows it. `consoleGuard`'s page also loads again by itself when a runner's network
 *   change cut its app short (`rescueCutLoads`, `load.ts`), as each `specsTeam` member's page does.
 *
 * Tests never write to the seeded "Acme Dev" organisation, so the workers never share data.
 */
import { test as base, expect, type APIRequestContext, type Browser, type Page, type Request } from '@playwright/test'
import { isPlatformApiError, type FlagKey, type InvitableRole, type PlatformClient } from '@nexgile/platform-client'
import { composedTyping, withComposedTyping } from '@nexgile/ui/composed-typing'
import { withJumps } from '@nexgile/ui/jumps'
import { lateAnswers, withLateAnswers } from '@nexgile/ui/late-answers'
import { lateDrawing, withLateDrawing } from '@nexgile/ui/late-drawing'
import { withKeptFiles } from '@nexgile/ui/keep-files'
import { withLooksAtEnd } from '@nexgile/ui/looks-at-end'
import { lowWindow, withLowWindow } from '@nexgile/ui/low-window'
import { withOpeningAgain } from '@nexgile/ui/opens-again'
import { withScrollBars } from '@nexgile/ui/scroll-bars'
import { withCloseTargets } from '@nexgile/ui/close-targets'
import { withWideText } from '@nexgile/ui/wide-text'
import { withWritingOn } from '@nexgile/ui/writes-on'
import { withWrongClock, wrongClock } from '@nexgile/ui/wrong-clock'
import { spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { startFakeLlmServer, type FakeResponder, type RecordedRequest } from '../../../electron/e2e/support/fake-llm-server.ts'
import { DEEPSEEK_BASE_URL, startRealModelProxy, type RealModelProxy } from '../../../electron/e2e/support/real-model-proxy.ts'
import { signAppJwt } from '../../../../infra/dev/fake-github/keys.ts'
import type { LoggedRequest } from '../../../../infra/dev/fake-llm-front.ts'
import { enterTest, leaveTest, takeTurn } from './alone.ts'
import { withErrorsInWords, withoutSound, withOwnTypes, withPhones } from './firefox.ts'
import { noteGoneOrg, orgsGoneElsewhere } from './gone-orgs.ts'
import { ConsoleGuard, CspGuard, defaultAllowedOrigins, isOnlyLookedAt, noteTakenAway, RequestGuard } from './guards.ts'
import { leaveWhenLoaded, rescueCutLoads } from './load.ts'
import { withOpenedAnew } from './opened-anew.ts'
import { leaveToTheTest } from './parts.ts'
import { pressAgain, withPressAgain } from './press-again.ts'
import { orgsOfOtherTests, recordOrg, REPO_ROOT, signedInRequestContext, signInAs, signInNew, STAGING_DIR } from './people.ts'
import { platformClient } from './platform.ts'
import { stack } from './stack.ts'
import { withSeenAfter } from './seen-after.ts'
import { withStandsOut } from './stands-out.ts'
import { withBarInReach } from './visitors-bar.ts'
import { withSizeShown } from './window-size.ts'

export { expect }
export { signInAs, signInEnds, signInNew, signedInRequestContext, signInPath, waitForSignedIn } from './people.ts'

export interface TestOrg {
  id: string
  slug: string
  name: string
  owner: { email: string; userId: string }
}

export type AddMember = (org: TestOrg, email: string, role: InvitableRole) => Promise<string>

/** The stack's fake GitHub over its HTTP routes (OPS-01), with an installation token for its API. */
export interface FakeGithubHelpers {
  url: string
  /** `POST /_dev/webhooks/:event`: the fake signs and sends it to platform-api; resolves with its delivery. */
  sendWebhook(event: string, payload?: unknown, options?: { repo?: string; installation?: number; branch?: string; before?: string }): Promise<{ event: string; delivery: string; status: number | null; error?: string | null }>
  /** Branch names of `owner/repo`. */
  branches(repo: string): Promise<string[]>
  /**
   * SPC-18: the text of `path` on `ref` (a branch or a commit) of `owner/repo`, read through SPC-13's Git Data routes
   * (the tree, then the blob); null when the path is not there.
   */
  readFile(repo: string, path: string, ref: string): Promise<string | null>
  /** Every file of `owner/repo` on `ref`, path → text, read the same way. */
  readFiles(repo: string, ref: string): Promise<Record<string, string>>
  /** Open and closed pull requests of `owner/repo`. */
  pullRequests(repo: string): Promise<Array<{ number: number; title: string; body?: string | null; state: string; head: { ref: string; sha: string }; base: { ref: string } }>>
  /**
   * WEB-05's nightly journey, asked as a client asks GitHub: `GET /repos/:owner/:repo/pulls?head=<owner>:<branch>&state=open`,
   * the open pull requests from one branch.
   */
  openPullRequestsFrom(repo: string, branch: string): Promise<Array<{ number: number; state: string; head: { ref: string }; base: { ref: string }; user: { login: string } }>>
  /** `GET /repos/:owner/:repo/commits?sha=<branch>`: the commits of a branch, newest first. */
  commits(repo: string, branch: string): Promise<Array<{ sha: string; commit: { message: string; author: { name: string; email: string }; committer: { name: string; email: string }; verification: { verified: boolean; reason: string } } }>>
  /** `GET /repos/:owner/:repo/pulls/:number/files`: the files a pull request changes. */
  pullRequestFiles(repo: string, number: number): Promise<Array<{ filename: string; status: string; additions: number; deletions: number }>>
  /** The comments beside the lines of a pull request, and the answers under them (PRQ-1). */
  /** The reviews of a pull request: who approved which commit, and what was dismissed (PRQ-9). */
  pullRequestReviews(repo: string, number: number): Promise<Array<{ id: number; user: { login: string; type?: string } | null; state: string; commit_id: string | null; body: string }>>
  reviewComments(repo: string, number: number): Promise<Array<{ id: number; path: string; line: number | null; start_line?: number | null; side?: 'LEFT' | 'RIGHT'; body: string; in_reply_to_id?: number; user: { login: string }; reactions?: { eyes: number } }>>
  /** SPC-12's `POST /_dev/pulls/:owner/:repo`: a new open (or draft) pull request, its webhook sent; resolves with its number. */
  openPullRequest(repo: string, pr: { title: string; head: string; body?: string; base?: string; draft?: boolean; labels?: string[]; files?: Record<string, string | null>; author?: string }): Promise<number>
  /** SPC-12's `POST /_dev/pulls/:owner/:repo/:number/<change>`: the change made and its webhook sent. */
  changePullRequest(repo: string, number: number, change: 'edit' | 'ready' | 'checks' | 'reviews' | 'ask' | 'needs' | 'answer' | 'beside' | 'resolve' | 'close' | 'comment' | 'synchronize', body?: Record<string, unknown>): Promise<void>
  /** SYNC-6's `POST /_dev/repos/:owner/:repo/collaborators`: a person's role on the repository (`none` takes it away). */
  setCollaboratorRole(repo: string, login: string, role: 'admin' | 'maintain' | 'write' | 'triage' | 'read' | 'none'): Promise<void>
  /** QAL-1's `POST /_dev/repos/:owner/:repo/change`: the repository has another name from now on, and its webhook is sent. */
  renameRepository(repo: string, fullName: string): Promise<void>
  /** The same address: another branch is the default one from now on, and its webhook is sent. */
  setDefaultBranch(repo: string, branch: string): Promise<void>
  /** The same address: the default branch has another name from now on, and the earlier one is gone. */
  renameDefaultBranch(repo: string, name: string): Promise<void>
  /** The same address: the repository is put into the archive, so that it can only be read, or taken out of it. */
  archiveRepository(repo: string, isArchived?: boolean): Promise<void>
  /** The same address: the repository is gone. */
  deleteRepository(repo: string): Promise<void>
  /** The same route: how it may be merged, and whether the branch of a merged pull request is deleted (PRQ-10). */
  setMerging(repo: string, how: { merge_methods?: Array<'merge' | 'squash' | 'rebase'>; delete_branch_on_merge?: boolean }): Promise<void>
  /** The id that GitHub gave the repository. */
  repositoryNumber(repo: string): Promise<number>
  /** GitHub's `POST /orgs/{org}/repos` with the App's token: a repository without a commit, in the installation of `beside`. Answers its full name. */
  createEmptyRepository(beside: string, name: string): Promise<string>
  /** SPC-12's `POST /_dev/pulls/:owner/:repo/:number/merge`. */
  mergePullRequest(repo: string, number: number): Promise<void>
  /** `POST /_dev/pulls/:owner/:repo/:number/revert`: what the Revert button makes of a merged pull request; resolves with the new one's number. */
  revertPullRequest(repo: string, number: number): Promise<number>
  /** SAG-06's `POST /_dev/pulls/:owner/:repo/:number/push`: one commit on the head branch (null deletes a path), `synchronize` sent; resolves with the new head. */
  pushToPullRequest(repo: string, number: number, files: Record<string, string | null>, message?: string): Promise<string>
  /** The check runs the fake recorded on a commit (`GET /repos/:owner/:repo/commits/:ref/check-runs`). */
  checkRuns(repo: string, ref: string): Promise<Array<{ id: number; name: string; status: string; conclusion: string | null; external_id?: string | null; details_url?: string | null; output?: { title?: string | null; summary?: string | null } | null }>>
  /** A pull request's issue comments (`GET /repos/:owner/:repo/issues/:number/comments`). */
  issueComments(repo: string, number: number): Promise<Array<{ id: number; body: string; user?: { login?: string } | null; reactions?: { eyes: number } }>>
  /**
   * SAG-07: clones `owner/repo` over the fake's Git smart HTTP with an installation token, writes `files` (path → text;
   * null deletes the file), commits on the default branch and pushes it; resolves with the new commit. Send the `push` webhook after it. With
   * `replace` (BRN-1), the commit removes every file of the branch first, so it holds `files` alone. `submodules`
   * (RPO-11): folder → the commit of another repository that it is; `.gitmodules` is one of `files`. With `branch`
   * (RPO-14), the commit is on that branch, which must be there.
   */
  pushCommit(repo: string, files: Record<string, string | Uint8Array | null>, message: string, options?: { replace?: boolean; submodules?: Record<string, string>; branch?: string }): Promise<string>
  /** Runs `work` in a fresh clone of `repo`, which may push. What `work` puts into `env` is set for each git after it, such as the day of a commit. */
  inClone<T>(repo: string, work: (git: (...args: string[]) => string, dir: string, env: Record<string, string>) => T): Promise<T>
  /** RPO-10: makes a branch or a tag (`refs/heads/release/5`, `refs/tags/v5`) name a commit of `owner/repo`, or deletes it (null). */
  pointRef(repo: string, ref: string, commit: string | null): Promise<void>
  /**
   * WEB-04 step 10: installs the fake App on a new GitHub account for `org` through PLT-05's real flow, as the
   * organisation's owner: `git.install`, the fake install page's Install (copies of the chosen fixture repositories,
   * default `hello-world` and `specs-demo`, on account `e2e-<6 hex>` unless given), then PLT-05's callback. Resolves
   * once `repositories.list` has every chosen repository (PLT-05's sync job).
   */
  installApp(org: TestOrg, options?: { account?: string; repositories?: string[] }): Promise<InstalledApp>
  /** WEB-04 step 10: Git smart HTTP for `owner/repo` answers `status` until `clearFaults`. */
  setFault(repository: string, status: number): Promise<void>
  /** Those that this test set: another test beside it keeps its own. */
  clearFaults(): Promise<void>
}

/** What `fakeGithub.installApp` made. */
export interface InstalledApp {
  account: string
  /** The platform's id of the installation (`git.installations.list`). */
  installationId: string
  /** The fake GitHub's installation id (2001 and up). */
  githubInstallationId: number
  /** `account/name` of each repository, with the platform's repository id. */
  repositories: Array<{ id: string; fullName: string }>
}

/** The stack's shared fake model (fixed reply) and the requests it got during this test. */
export interface FakeModelHelpers {
  /** The base URL the runner uses (`stack.fakeLlmForRunner`). */
  baseUrl: string
  model: string
  /** Requests since this test started, newest last (`GET /_dev/requests?after=…`). */
  requests(): Promise<LoggedRequest[]>
}

export interface ScriptedModel {
  /** The stack's fake model as the runner reaches it: an "OpenAI compatible" connection uses this base URL… */
  baseUrl: string
  /** …and this model id (`scripted-<8 hex>`); the fake model forwards its requests to `respond`. */
  model: string
  /** `model` and the other ids `startScriptedModel`'s `aliases` asked for, each answered by the same `respond`. */
  models: string[]
  /** The requests the test's own model server answered. */
  requests: RecordedRequest[]
  close(): Promise<void>
}

export type StartScriptedModel = (respond: FakeResponder, options?: ScriptedModelOptions) => Promise<ScriptedModel>

export interface ScriptedModelOptions {
  /** The answer when `respond` returns undefined (default: an empty reply). */
  reply?: string
  /** How many more model ids reach the same `respond` (a connection with two models, to switch between them). */
  aliases?: number
}

/**
 * The providers a nightly run can name in `NEXGILE_E2E_MODEL_PROVIDER` (`NEXGILE_E2E_MODEL_ID` picks another model), and how
 * many tokens their models read at once. A long skill needs more than the 131,072 that a model of an own server gets.
 * DeepSeek's is the model as people use it, which thinks first. `deepseek-chat` is a name that DeepSeek retired in July
 * 2026; it still answers, as the same model without thinking, and then a skill leaves out a step of its text more often
 * (29 December 2026: 13 of 20 runs of the built-in skills passed, against 16 of 17 with thinking the night before).
 */
export const REAL_MODEL_PROVIDERS: Readonly<Record<string, { baseUrl: string; model: string; contextWindow: number }>> = {
  deepseek: { baseUrl: DEEPSEEK_BASE_URL, model: 'deepseek-flash', contextWindow: 1_000_000 },
  openai: { baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini', contextWindow: 128_000 },
}

export interface RealModel {
  /** As `ScriptedModel`: the stack's fake model address and a `scripted-<8 hex>` id that stands for the real model. */
  baseUrl: string
  model: string
  /** The provider's own model id the requests go to, and the provider. */
  upstreamModel: string
  provider: string
  /** What an administrator enters for the model of an own server: how many tokens it reads at once. */
  contextWindow: number
  /** The local proxy that adds the key: what it forwarded and what came back. */
  proxy: RealModelProxy
}

interface Fixtures {
  /** Something that only one test can have at a time (`test.use({ hasForItself: GITHUB_ACCOUNTS })`): the tests of the other workers that name it wait. */
  hasForItself: string | null
  /** This test's share of the machine: it waits while another worker times something alone (support/alone.ts). */
  machineShare: void
  consoleGuard: ConsoleGuard
  requestGuard: RequestGuard
  cspGuard: CspGuard
  signInAs: typeof signInAs
  signInNew: typeof signInNew
  orgOwner: string
  /** Parts that have to be off for this test also while every other one is on (support/parts.ts): it says how something is without them. */
  partsOff: readonly FlagKey[]
  org: TestOrg
  addMember: AddMember
  fakeGithub: FakeGithubHelpers
  fakeModel: FakeModelHelpers
  scriptedModel: StartScriptedModel
  realModel: RealModel
}


async function json<T>(response: Response, what: string): Promise<T> {
  if (!response.ok) throw new Error(`${what} answered ${response.status}: ${(await response.text()).slice(0, 300)}`)
  return (await response.json()) as T
}

export async function deleteOrg(org: TestOrg): Promise<void> {
  // Deleting needs a sign-in within the last 5 minutes (PLT-03's requireRecentAuth): a fresh one
  const { request } = await signedInRequestContext(org.owner.email)
  try {
    await platformClient(request).call('orgs.delete', { params: { orgId: org.id }, body: { confirmSlug: org.slug } })
  } catch (error) {
    // A test that deletes its organisation and stops before restoring it (#816): it is deleted already
    if (!isPlatformApiError(error) || error.status !== 404) throw error
  } finally {
    await request.dispose()
  }
}

/**
 * The fake GitHub's helpers (`fakeGithub`), for a fixture of any scope; `dispose` closes the request contexts they
 * opened (a worker-scoped workspace keeps them until the worker ends).
 */
export function fakeGithubHelpers(): { helpers: FakeGithubHelpers; dispose(): Promise<void> } {
  const keyFile = process.env.NEXGILE_E2E_FAKE_GITHUB_APP_KEY_FILE || join(REPO_ROOT, 'infra', '.data', 'fake-github', 'app-key.pem')
  const fixtures = JSON.parse(readFileSync(join(REPO_ROOT, 'infra', 'dev', 'fake-github', 'fixtures.json'), 'utf8')) as { app: { clientId: string }; repositories: Array<{ fullName: string }> }
  const contexts: APIRequestContext[] = []
  const tokens = new Map<string, string>()
  /** An installation token for the installation that holds `repo`. */
  const tokenFor = async (repo: string): Promise<string> => {
    const known = tokens.get(repo)
    if (known) return known
    const jwt = signAppJwt(readFileSync(keyFile, 'utf8'), { iss: fixtures.app.clientId })
    const auth = { authorization: `Bearer ${jwt}`, accept: 'application/vnd.github+json' }
    // The installation on the repository's owner (the fake has no GET /repos/:owner/:repo/installation)
    const owner = repo.split('/')[0]!.toLowerCase()
    // Every page: a stack that has run the suite for a while holds more than one page (GitHub's 30 by default)
    const installations: Array<{ id: number; account: { login: string } }> = []
    for (let page = 1; ; page++) {
      const items = await json<Array<{ id: number; account: { login: string } }>>(await fetch(`${stack.fakeGithub}/app/installations?per_page=100&page=${page}`, { headers: auth }), 'GET /app/installations')
      installations.push(...items)
      if (items.length < 100) break
    }
    const installation = installations.find(i => i.account.login.toLowerCase() === owner)
    if (!installation) throw new Error(`the fake GitHub's App is not installed on ${owner} (installations: ${installations.map(i => i.account.login).join(', ')})`)
    const { token } = await json<{ token: string }>(await fetch(`${stack.fakeGithub}/app/installations/${installation.id}/access_tokens`, { method: 'POST', headers: auth, body: '{}' }), 'an installation token')
    tokens.set(repo, token)
    return token
  }
  const get = async <T>(repo: string, path: string): Promise<T> =>
    json<T>(await fetch(`${stack.fakeGithub}/repos/${repo}${path}`, { headers: { authorization: `token ${await tokenFor(repo)}`, accept: 'application/vnd.github+json' } }), `GET /repos/${repo}${path}`)
  const treeOf = async (repo: string, ref: string) =>
    (await get<{ tree: Array<{ path: string; type: string; sha: string }> }>(repo, `/git/trees/${ref.split('/').map(encodeURIComponent).join('/')}?recursive=1`)).tree.filter(e => e.type === 'blob')
  const blobText = async (repo: string, sha: string) =>
    Buffer.from((await get<{ content: string; encoding: string }>(repo, `/git/blobs/${sha}`)).content.replaceAll('\n', ''), 'base64').toString('utf8')
  /** Runs `work` in a fresh clone of `repo`, which may push. */
  const inClone = async <T>(repo: string, work: (git: (...args: string[]) => string, dir: string, env: Record<string, string>) => T): Promise<T> => {
    const token = await tokenFor(repo)
    const dir = mkdtempSync(join(tmpdir(), 'e2e-push-'))
    const remote = new URL(`${stack.fakeGithub}/${repo}.git`)
    remote.username = 'x-access-token'
    remote.password = token
    // A machine with Git LFS would turn files that `.gitattributes` names into its pointers and send their content
    const NO_LFS = ['clean', 'smudge', 'process'].flatMap(name => ['-c', `filter.lfs.${name}=`]).concat('-c', 'filter.lfs.required=false', '-c', 'core.hooksPath=/dev/null')
    // git tidies up in the background after a commit of many files, and would still write while the folder is deleted
    const env: Record<string, string> = {}
    const git = (...args: string[]): string => {
      const run = spawnSync('git', ['-c', 'user.name=E2E', '-c', 'user.email=e2e@example.test', '-c', 'commit.gpgsign=false', '-c', 'maintenance.auto=false', ...NO_LFS, ...args], { cwd: dir, encoding: 'utf8', timeout: 60_000, env: { ...process.env, ...env } })
      // The token is in the remote's address: never in an error
      if (run.status !== 0) throw new Error(`git ${args[0]} in a clone of ${repo} failed: ${`${run.stderr ?? ''}${run.error?.message ?? ''}`.replaceAll(token, '<token>').slice(0, 500)}`)
      return run.stdout.trim()
    }
    try {
      git('clone', '--quiet', remote.toString(), '.')
      return work(git, dir, env)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }
  const faults = new Set<string>()
  const helpers: FakeGithubHelpers = {
    url: stack.fakeGithub,
    inClone,
    async sendWebhook(event, payload, options = {}) {
      const r = await fetch(`${stack.fakeGithub}/_dev/webhooks/${encodeURIComponent(event)}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ...(payload === undefined ? {} : { payload }), ...options }),
      })
      return json(r, `POST /_dev/webhooks/${event}`)
    },
    async branches(repo) {
      return (await get<Array<{ name: string }>>(repo, '/branches?per_page=100')).map(b => b.name)
    },
    async readFile(repo, path, ref) {
      const entry = (await treeOf(repo, ref)).find(e => e.path === path)
      return entry ? blobText(repo, entry.sha) : null
    },
    async readFiles(repo, ref) {
      const files: Record<string, string> = {}
      for (const entry of await treeOf(repo, ref)) files[entry.path] = await blobText(repo, entry.sha)
      return files
    },
    async pullRequests(repo) {
      return get(repo, '/pulls?state=all&per_page=100')
    },
    async openPullRequestsFrom(repo, branch) {
      return get(repo, `/pulls?state=open&head=${encodeURIComponent(`${repo.split('/')[0]}:${branch}`)}`)
    },
    async commits(repo, branch) {
      return get(repo, `/commits?per_page=100&sha=${encodeURIComponent(branch)}`)
    },
    async pullRequestFiles(repo, number) {
      return get(repo, `/pulls/${number}/files?per_page=100`)
    },
    async pullRequestReviews(repo, number) {
      return get(repo, `/pulls/${number}/reviews?per_page=100`)
    },
    async reviewComments(repo, number) {
      return get(repo, `/pulls/${number}/comments?per_page=100`)
    },
    async openPullRequest(repo, pr) {
      const r = await fetch(`${stack.fakeGithub}/_dev/pulls/${repo}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(pr) })
      return (await json<{ number: number }>(r, `POST /_dev/pulls/${repo}`)).number
    },
    async changePullRequest(repo, number, change, body = {}) {
      const r = await fetch(`${stack.fakeGithub}/_dev/pulls/${repo}/${number}/${change}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
      await json(r, `POST /_dev/pulls/${repo}/${number}/${change}`)
    },
    async setCollaboratorRole(repo, login, role) {
      const r = await fetch(`${stack.fakeGithub}/_dev/repos/${repo}/collaborators`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ login, role }) })
      await json(r, `POST /_dev/repos/${repo}/collaborators`)
    },
    async renameRepository(repo, fullName) {
      const r = await fetch(`${stack.fakeGithub}/_dev/repos/${repo}/change`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ full_name: fullName }) })
      await json(r, `POST /_dev/repos/${repo}/change`)
    },
    async setDefaultBranch(repo, branch) {
      const r = await fetch(`${stack.fakeGithub}/_dev/repos/${repo}/change`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ default_branch: branch }) })
      await json(r, `POST /_dev/repos/${repo}/change`)
    },
    async renameDefaultBranch(repo, name) {
      const r = await fetch(`${stack.fakeGithub}/_dev/repos/${repo}/change`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ rename_default_branch: name }) })
      await json(r, `POST /_dev/repos/${repo}/change`)
    },
    async archiveRepository(repo, isArchived = true) {
      const r = await fetch(`${stack.fakeGithub}/_dev/repos/${repo}/change`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ archived: isArchived }) })
      await json(r, `POST /_dev/repos/${repo}/change`)
    },
    async deleteRepository(repo) {
      const r = await fetch(`${stack.fakeGithub}/_dev/repos/${repo}/change`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ deleted: true }) })
      await json(r, `POST /_dev/repos/${repo}/change`)
    },
    async setMerging(repo, how) {
      const r = await fetch(`${stack.fakeGithub}/_dev/repos/${repo}/change`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(how) })
      await json(r, `POST /_dev/repos/${repo}/change`)
    },
    repositoryNumber: async (repo) => (await get<{ id: number }>(repo, '')).id,
    async createEmptyRepository(beside, name) {
      const [account] = beside.split('/')
      const r = await fetch(`${stack.fakeGithub}/orgs/${account}/repos`, { method: 'POST', headers: { authorization: `token ${await tokenFor(beside)}`, 'content-type': 'application/json' }, body: JSON.stringify({ name, private: true }) })
      return (await json<{ full_name: string }>(r, `POST /orgs/${account}/repos`)).full_name
    },
    async mergePullRequest(repo, number) {
      const r = await fetch(`${stack.fakeGithub}/_dev/pulls/${repo}/${number}/merge`, { method: 'POST' })
      await json(r, `POST /_dev/pulls/${repo}/${number}/merge`)
    },
    async revertPullRequest(repo, number) {
      const r = await fetch(`${stack.fakeGithub}/_dev/pulls/${repo}/${number}/revert`, { method: 'POST' })
      return ((await json(r, `POST /_dev/pulls/${repo}/${number}/revert`)) as { number: number }).number
    },
    async pushToPullRequest(repo, number, files, message) {
      const r = await fetch(`${stack.fakeGithub}/_dev/pulls/${repo}/${number}/push`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ files, ...(message ? { message } : {}) }) })
      await json(r, `POST /_dev/pulls/${repo}/${number}/push`)
      return (await get<{ head: { sha: string } }>(repo, `/pulls/${number}`)).head.sha
    },
    async checkRuns(repo, ref) {
      return (await get<{ check_runs: Awaited<ReturnType<FakeGithubHelpers['checkRuns']>> }>(repo, `/commits/${encodeURIComponent(ref)}/check-runs?per_page=100`)).check_runs
    },
    async issueComments(repo, number) {
      return get(repo, `/issues/${number}/comments?per_page=100`)
    },
    pushCommit: (repo, files, message, options = {}) =>
      inClone(repo, (git, dir) => {
        if (options.branch) git('checkout', '--quiet', options.branch)
        if (options.replace) git('rm', '-r', '--quiet', '--ignore-unmatch', '.')
        for (const [path, text] of Object.entries(files)) {
          if (text === null) {
            rmSync(join(dir, path))
            continue
          }
          mkdirSync(dirname(join(dir, path)), { recursive: true })
          writeFileSync(join(dir, path), text)
        }
        git('add', '-A')
        for (const [path, commit] of Object.entries(options.submodules ?? {})) git('update-index', '--add', '--cacheinfo', `160000,${commit},${path}`)
        git('commit', '--quiet', '-m', message)
        git('push', '--quiet', 'origin', 'HEAD')
        return git('rev-parse', 'HEAD')
      }),
    pointRef: (repo, ref, commit) => inClone(repo, git => void git('push', '--quiet', '--force', 'origin', `${commit ?? ''}:${ref}`)),
    async installApp(org, options = {}) {
      const account = options.account ?? `e2e-${randomBytes(3).toString('hex')}`
      const names = options.repositories ?? ['hello-world', 'specs-demo']
      const own = await signedInRequestContext(org.owner.email)
      contexts.push(own.request)
      const client = platformClient(own.request)
      const { url } = await client.call('git.install', { params: { orgId: org.id } })
      const installUrl = new URL(url)
      const form = new URLSearchParams()
      const state = installUrl.searchParams.get('state')
      if (state) form.set('state', state)
      form.set('account', account)
      for (const name of names) {
        const fixture = fixtures.repositories.find(r => r.fullName.split('/')[1]!.toLowerCase() === name.toLowerCase())
        if (!fixture) throw new Error(`the fake GitHub has no fixture repository named ${name}`)
        form.append('repository', fixture.fullName)
      }
      // The page's form posts back to its own address (the fake GitHub's origin)
      const posted = await fetch(`${stack.fakeGithub}${installUrl.pathname}`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: form.toString(), redirect: 'manual' })
      const location = posted.headers.get('location')
      if (posted.status !== 302 || !location) throw new Error(`the fake install page answered ${posted.status}: ${(await posted.text()).slice(0, 300)}`)
      const callback = new URL(location)
      const githubInstallationId = Number(callback.searchParams.get('installation_id'))
      // PLT-05's callback, with the owner's session (the browser would follow the redirect)
      const back = await own.request.get(`${stack.web}${callback.pathname}${callback.search}`, { maxRedirects: 0, failOnStatusCode: false })
      const landed = back.headers()['location'] ?? ''
      if (back.status() !== 302 || !landed.includes('installed=1')) throw new Error(`PLT-05's callback answered ${back.status()} to ${landed || '(no location)'}`)
      const deadline = Date.now() + 20_000
      for (;;) {
        const installation = (await client.call('git.installations.list', { params: { orgId: org.id } })).items.find(i => i.accountLogin.toLowerCase() === account.toLowerCase())
        if (installation) {
          const listed = (await client.call('repositories.list', { params: { orgId: org.id }, query: { installationId: installation.id, limit: 100 } })).items
          const repositories = names.map(name => listed.find(r => r.fullName.toLowerCase() === `${account}/${name}`.toLowerCase()))
          if (repositories.every(Boolean)) {
            return { account, installationId: installation.id, githubInstallationId, repositories: repositories.map(r => ({ id: r!.id, fullName: r!.fullName })) }
          }
        }
        if (Date.now() > deadline) throw new Error(`the installation on ${account} or its repositories did not appear within 20 s (PLT-05's sync job)`)
        await new Promise(resolve => setTimeout(resolve, 250))
      }
    },
    async setFault(repository, status) {
      faults.add(repository)
      await json(await fetch(`${stack.fakeGithub}/_dev/faults`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'git', repository, status }) }), 'POST /_dev/faults')
    },
    async clearFaults() {
      for (const repository of faults) await json(await fetch(`${stack.fakeGithub}/_dev/faults?repository=${encodeURIComponent(repository)}`, { method: 'DELETE' }), 'DELETE /_dev/faults')
      faults.clear()
    },
  }
  return { helpers, dispose: async () => { for (const c of contexts.splice(0)) await c.dispose().catch(() => {}) } }
}

/**
 * A `scripted-<8 hex>` model id with at least one letter in it: the app names a model by its id made readable and
 * drops an eight-digit end as a date (`humanizeModelId`: "scripted-20907066" reads "Scripted"), so a test could not
 * find it in the model menu.
 */
function scriptedModelId(): string {
  for (;;) {
    const hex = randomBytes(4).toString('hex')
    if (/[a-f]/.test(hex)) return `scripted-${hex}`
  }
}

/** A scripted model (`scriptedModel`) for a fixture of any scope; the caller closes it. */
export async function startScriptedModel(respond: FakeResponder, options: ScriptedModelOptions = {}): Promise<ScriptedModel> {
  const server = await startFakeLlmServer({ reply: options.reply ?? '', respond })
  const models = Array.from({ length: 1 + (options.aliases ?? 0) }, scriptedModelId)
  const forget = async () => {
    for (const model of models) await fetch(`${stack.fakeLlm}/_dev/upstreams/${model}`, { method: 'DELETE' }).catch(() => {})
  }
  for (const model of models) {
    const registered = await fetch(`${stack.fakeLlm}/_dev/upstreams`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model, baseUrl: server.baseUrl }) })
    if (!registered.ok) {
      await forget()
      await server.close()
      throw new Error(`the fake model refused the scripted upstream (${registered.status}): ${(await registered.text()).slice(0, 300)}`)
    }
  }
  return {
    baseUrl: stack.fakeLlmForRunner,
    model: models[0]!,
    models,
    requests: server.requests,
    close: async () => {
      await forget()
      await server.close()
    },
  }
}

/**
 * Leaves the page at the end of a test, and with it the answers that the test gives itself (`page.route`): a page asks again
 * by itself now and then, and such an answer that was on its way when the page closed failed a test that had passed.
 */
export async function pageEnds(page: Page): Promise<void> {
  await page.goto('about:blank').catch(() => {})
  await page.unrouteAll({ behavior: 'ignoreErrors' }).catch(() => {})
}

export const test = base.extend<Fixtures, { browser: Browser }>({
  // NEXGILE_E2E_LATE_DRAWING: the web app on a slow computer (@nexgile/ui/late-drawing). NEXGILE_E2E_LATE_ANSWERS: over a slow line (late-answers). NEXGILE_E2E_WRONG_CLOCK: the computer of the person has a wrong clock (wrong-clock). NEXGILE_E2E_PRESS_AGAIN: every press once more (press-again.ts). NEXGILE_E2E_STANDS_OUT: what reaches over its box (stands-out.ts). NEXGILE_E2E_WIDE_TEXT: what gets lost with wider spaces (wide-text). NEXGILE_E2E_JUMPS: what moves by itself (jumps). NEXGILE_E2E_SEEN_AFTER: what is different in the window after a press (seen-after.ts). NEXGILE_E2E_OPENED_ANEW: the page that was changed beside the same one opened anew (opened-anew.ts). NEXGILE_E2E_INPUT_METHOD: words come through an input method (composed-typing). NEXGILE_E2E_KEEP_FILES: each file that a page gives (keep-files). NEXGILE_E2E_WRITES_ON: somebody goes on writing while a page saves (writes-on). NEXGILE_E2E_OPENS_AGAIN: somebody opens a window again in which they saved (opens-again). NEXGILE_E2E_LOW_WINDOW: no window is higher than that (low-window). NEXGILE_E2E_SCROLL_BARS: a scroll bar takes room, and what goes wrong with it (scroll-bars)
  browser: [async ({ browser }, use) => use(withCloseTargets(withOpenedAnew(withSeenAfter(withBarInReach(withScrollBars(withLowWindow(withOpeningAgain(withWritingOn(withKeptFiles(withLooksAtEnd(withComposedTyping(withJumps(withWideText(withStandsOut(withPressAgain(withSizeShown(withOwnTypes(withPhones(withoutSound(withErrorsInWords(withWrongClock(withLateAnswers(withLateDrawing(browser, lateDrawing()), lateAnswers()), wrongClock())))))), pressAgain())))), composedTyping()), () => base.info().title, isOnlyLookedAt), () => base.info().title))), lowWindow())))), () => base.info().title))), { scope: 'worker' }],

  // Without a limit of its own the wait took the time of the test: beside a timing of three minutes, each test that waited failed after two
  machineShare: [async ({ hasForItself }, use) => {
    const giveBack = hasForItself ? await takeTurn(hasForItself) : null
    await enterTest()
    await use()
    leaveTest()
    giveBack?.()
  }, { auto: true, timeout: 0 }],
  hasForItself: [null, { option: true }],

  consoleGuard: [async ({ page }, use) => {
    const guard = new ConsoleGuard(orgsGoneElsewhere, orgsOfOtherTests).attach(page)
    leaveWhenLoaded(page)
    // A load a runner's network change cut short loads again, however the test opened it (load.ts)
    const stops = [rescueCutLoads(page, { guard })]
    // and so does a tab that the page opens
    const onTab = (tab: Page) => { stops.push(rescueCutLoads(tab)) }
    page.context().on('page', onTab)
    // the page of an organisation has a button that deletes it
    const onRequest = (request: Request) => noteGoneOrg(request.method(), request.url())
    page.context().on('request', onRequest)
    // the second press of something that is done already may be refused; the log of press-again.ts has it
    if (pressAgain() !== null) guard.allow(/status of 4(04|09|12|22)\b/)
    await use(guard)
    page.context().off('page', onTab)
    page.context().off('request', onRequest)
    for (const stop of stops) stop()
    guard.check()
  }, { auto: true }],

  requestGuard: [async ({ context }, use) => {
    const guard = new RequestGuard(defaultAllowedOrigins(stack)).attach(context)
    await use(guard)
    guard.check()
  }, { auto: true }],

  cspGuard: [async ({ context }, use) => {
    const guard = await new CspGuard(new URL(stack.web).origin).attach(context)
    await use(guard)
    guard.check()
  }, { auto: true }],

  signInAs: async ({}, use) => use(signInAs),
  signInNew: async ({}, use) => use(signInNew),

  orgOwner: ['owner@acme.test', { option: true }],
  partsOff: [[], { option: true }],

  org: async ({ page, orgOwner, partsOff }, use, testInfo) => {
    // Sign in to a page that asks nothing of any organisation: the run shares one cached session per person, so "/"
    // would open the organisation that session last used, which may be another worker's test organisation; its
    // polls (the workspace list, the flags) then get 404 when that test deletes it, and fail this test. Neither /account:
    // it reads the switches of every organisation of the person, those of the other workers' tests with them
    const owner = await signInAs(page, orgOwner, '/unsubscribe')
    const hex = randomBytes(4).toString('hex')
    const name = `E2E ${testInfo.workerIndex} ${hex}`
    const slug = `e2e-${testInfo.workerIndex}-${hex}`
    const { org } = await platformClient(page.request).call('orgs.create', { body: { name, slug } })
    const created: TestOrg = { id: org.id, slug: org.slug, name: org.name, owner: { email: owner.email, userId: owner.id } }
    recordOrg(created)
    const asBefore = await leaveToTheTest(page.request, created, testInfo.file, partsOff)
    await use(created)
    if (STAGING_DIR()) {
      console.log(`[web-e2e] staging: organisation ${created.id} (${created.slug}) is kept; delete it by hand`)
      return
    }
    // Leave the organisation's pages first: their polls (the workspace list, the unread count) would get 404 for the
    // deleted organisation while the other fixtures close, and consoleGuard, checked last, would fail the test on them
    await pageEnds(page)
    await asBefore()
    // On a busy machine a question that the page had asked before it left is answered after this
    noteTakenAway(created.id)
    await deleteOrg(created)
  },

  addMember: async ({ page }, use) => {
    const contexts: APIRequestContext[] = []
    await use(async (org, email, role) => {
      // The owner invites, from the test's page when it is the owner's, else from a context of their own
      let inviter: PlatformClient = platformClient(page.request)
      const meNow = await page.request.get(`${stack.web}/api/v1/me`, { failOnStatusCode: false })
      const pageUser = meNow.status() === 200 ? ((await meNow.json()) as { user: { email: string | null } }).user.email : null
      if ((pageUser ?? '').toLowerCase() !== org.owner.email.toLowerCase()) {
        const own = await signedInRequestContext(org.owner.email)
        contexts.push(own.request)
        inviter = platformClient(own.request)
      }
      const invitation = await inviter.call('orgs.invitations.create', { params: { orgId: org.id }, body: { email, role } }).catch((error: unknown) => {
        if (isPlatformApiError(error) && (error.details as { reason?: unknown } | undefined)?.reason === 'already_member') return null
        throw error
      })
      // An organisation that several files of one worker share: the person came in with a test before this one
      if (!invitation) {
        const known = await signedInRequestContext(email)
        contexts.push(known.request)
        await inviter.call('orgs.members.update', { params: { orgId: org.id, userId: known.user.id }, body: { role } })
        return known.user.id
      }
      const { acceptUrl } = invitation
      const token = new URL(acceptUrl).hash.match(/token=([A-Za-z0-9_-]+)/)?.[1]
      if (!token) throw new Error(`the invitation link has no #token=: ${acceptUrl.replace(/token=[^&]+/, 'token=…')}`)
      const invited = await signedInRequestContext(email)
      contexts.push(invited.request)
      await platformClient(invited.request).call('invitations.accept', { body: { token } })
      return invited.user.id
    })
    for (const c of contexts) await c.dispose().catch(() => {})
  },

  fakeGithub: async ({}, use, testInfo) => {
    // The nightly run's stack (`cloud:dev --github=app`) talks to real GitHub: no fake starts
    testInfo.skip(process.env.NEXGILE_E2E_NIGHTLY === '1', 'the fake GitHub does not run with cloud:dev --github=app (the nightly run)')
    const fake = fakeGithubHelpers()
    await use(fake.helpers)
    await fake.dispose()
  },

  fakeModel: async ({}, use) => {
    const start = await json<{ lastSeq: number }>(await fetch(`${stack.fakeLlm}/_dev/requests?after=${Number.MAX_SAFE_INTEGER}`), 'the fake model\'s request log')
    await use({
      baseUrl: stack.fakeLlmForRunner,
      model: 'fake-model',
      async requests() {
        const { requests } = await json<{ requests: LoggedRequest[] }>(await fetch(`${stack.fakeLlm}/_dev/requests?after=${start.lastSeq}`), 'the fake model\'s request log')
        return requests
      },
    })
  },

  scriptedModel: async ({}, use) => {
    const started: ScriptedModel[] = []
    await use(async (respond, options = {}) => {
      const scripted = await startScriptedModel(respond, options)
      started.push(scripted)
      return scripted
    })
    for (const s of started) await s.close()
  },

  realModel: async ({}, use, testInfo) => {
    const apiKey = process.env.NEXGILE_E2E_MODEL_API_KEY ?? ''
    testInfo.skip(!apiKey, 'a real model needs NEXGILE_E2E_MODEL_API_KEY (the nightly run, apps/web/e2e/README.md)')
    const provider = (process.env.NEXGILE_E2E_MODEL_PROVIDER || 'deepseek').toLowerCase()
    const known = REAL_MODEL_PROVIDERS[provider]
    if (!known) throw new Error(`NEXGILE_E2E_MODEL_PROVIDER is ${JSON.stringify(provider)}: one of ${Object.keys(REAL_MODEL_PROVIDERS).join(', ')}`)
    const upstreamModel = process.env.NEXGILE_E2E_MODEL_ID || known.model
    // The proxy adds the key on the way out, so the key never reaches the fake model, its log or the runner
    const proxy = await startRealModelProxy({ apiKey, target: known.baseUrl, model: upstreamModel })
    const model = scriptedModelId()
    const registered = await fetch(`${stack.fakeLlm}/_dev/upstreams`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model, baseUrl: proxy.baseUrl }) })
    if (!registered.ok) {
      await proxy.close()
      throw new Error(`the fake model refused the real model's upstream (${registered.status}): ${(await registered.text()).slice(0, 300)}`)
    }
    try {
      await use({ baseUrl: stack.fakeLlmForRunner, model, upstreamModel, provider, contextWindow: known.contextWindow, proxy })
    } finally {
      await fetch(`${stack.fakeLlm}/_dev/upstreams/${model}`, { method: 'DELETE' }).catch(() => {})
      await proxy.close()
    }
  },
})
