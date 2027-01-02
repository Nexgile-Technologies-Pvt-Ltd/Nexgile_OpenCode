/**
 * The fake GitHub's memory (OPS-01 step 5): tokens, pull requests, check runs, commit statuses
 * and review comments, over the bare repositories. REST and GraphQL read and change the same
 * objects, so "a PR was opened" or "a check was posted" can be asserted either way.
 */
import { randomBytes } from 'node:crypto'
import type { FakeGitHubFixtures, FixtureAccount, FixtureInstallation, FixtureRepository, FixtureUser } from './fixtures.ts'
import { cpSync, existsSync, mkdirSync, rmSync } from 'node:fs'
import { dirname } from 'node:path'
import { accountLoginProblem } from './install-page.ts'
import { LargeFiles } from './large-files.ts'
import { PersonTokens, type UserToken } from './person-tokens.ts'
import { SecurityAlerts } from './alerts.ts'
import { Rulesets } from './rulesets.ts'
import { Signatures } from './signatures.ts'
import { bareRepoPath, branchSha, buildEmptyRepo, buildFixtureRepo, commits, git, listBranches, revParse } from './repos.ts'

export const INSTALLATION_TOKEN_MINUTES = 60

export interface InstallationToken {
  token: string
  installationId: number
  expiresAt: number
  permissions: Record<string, string>
  /** Limited to these repositories (the `repositories` of the token request), or every one of the installation. */
  repositories?: string[]
}

export interface Pull {
  repo: string
  number: number
  id: number
  nodeId: string
  title: string
  body: string
  head: string
  base: string
  draft: boolean
  /** IMP-5: its labels, by name. */
  labels: string[]
  state: 'open' | 'closed'
  merged: boolean
  author: string
  createdAt: string
  updatedAt: string
  closedAt: string | null
  mergedAt: string | null
  mergeCommitSha: string | null
  /** Head and base commit when the PR was closed or merged (the branch may move on). */
  frozenHeadSha: string | null
  frozenBaseSha: string | null
  autoMerge: 'MERGE' | 'SQUASH' | 'REBASE' | null
  /** PRQ-1: whose fork the branch is in (the commits are here all the same, as `refs/pull/<n>/head` has them at GitHub). */
  fork?: string
  comments: PullComment[]
  reviews: PullReview[]
  reviewComments: ReviewComment[]
  /** PRQ-4: who was asked to look at it and has not answered yet; a team is `team/<slug>`. */
  asked?: string[]
  /** PRQ-5: how many approvals the rules of its base branch ask for before a merge. */
  needs?: number
  /** #2305: it waits in the merge queue of its base branch since then. */
  queuedAt?: string
  /** What happened to it in the queue, the oldest first; `reason` with a removal. */
  queueNews?: Array<{ at: string; reason?: string }>
}

/** DBR-3.2: an issue; its number is one of the repository's pull requests' too. */
export interface Issue { repo: string; number: number; id: number; title: string; body: string; author: string; labels?: string[]; createdAt: string }

export interface Reaction { id: number; content: string; login: string }
export interface PullComment { id: number; author: string; body: string; createdAt: string; reactions?: Reaction[] }
export interface PullReview { id: number; author: string; state: 'APPROVED' | 'CHANGES_REQUESTED' | 'COMMENTED' | 'DISMISSED'; body: string; submittedAt: string; commitId?: string; dismissal?: { by: string; message: string }; reactions?: Reaction[] }
export interface ReviewComment {
  id: number
  author: string
  body: string
  path: string
  /** At `commitId`, in the file of `side`. */
  line: number
  createdAt: string
  /** The conversation is closed (of its first comment). */
  resolved: boolean
  resolvedBy?: string
  updatedAt?: string
  side?: 'LEFT' | 'RIGHT'
  startLine?: number | null
  /** `file`: at the whole file. */
  subject?: 'line' | 'file'
  commitId?: string
  reviewId?: number
  /** The first comment of the conversation that this one answers in. */
  answers?: number
  reactions?: Reaction[]
}

export interface CheckRun {
  id: number
  repo: string
  name: string
  headSha: string
  status: 'queued' | 'in_progress' | 'completed'
  conclusion: string | null
  detailsUrl: string | null
  externalId: string | null
  output: { title?: string; summary?: string; text?: string } | null
  startedAt: string
  completedAt: string | null
  appSlug: string
}

export interface CommitStatus { id: number; repo: string; sha: string; state: 'error' | 'failure' | 'pending' | 'success'; context: string; description: string | null; targetUrl: string | null; createdAt: string }

export type Actor = { kind: 'installation'; token: InstallationToken } | { kind: 'user'; user: FixtureUser; token?: UserToken }

/** The accounts, repositories and installations the install page made (saved in `<data dir>/fake-github/installs.json`). */
export interface PageInstalls {
  accounts: FixtureAccount[]
  repositories: FixtureRepository[]
  installations: FixtureInstallation[]
}

/** What the work on the fake made (saved in `<data dir>/fake-github/work.json`), with the installation tokens in use. */
export interface SavedWork {
  pulls: Pull[]
  issues: Issue[]
  checkRuns: CheckRun[]
  statuses: CommitStatus[]
  tokens: InstallationToken[]
  nextId: number
  nextNumber: Array<[string, number]>
}

export class FakeState {
  readonly installationTokens = new Map<string, InstallationToken>()
  /** PRQ-6: the tokens of people, and what they allowed (person-tokens.ts). */
  readonly people: PersonTokens
  /** PRQ-6: the rules of branches and tags (rulesets.ts). */
  readonly rulesets = new Rulesets()
  /** PRQ-7: which commits GitHub calls verified (signatures.ts). */
  readonly signatures: Signatures
  /** SCN-3: what GitHub itself found, and the results of pipelines. */
  readonly alerts = new SecurityAlerts(() => this.now())
  /** PRQ-6: the objects of Git LFS (large-files.ts). */
  readonly largeFiles = new LargeFiles()
  readonly pulls: Pull[] = []
  readonly issues: Issue[] = []
  readonly checkRuns: CheckRun[] = []
  readonly statuses: CommitStatus[] = []
  /** Installations uninstalled through `DELETE /app/installations/:id` (OPS-07's deletion job), in call order. */
  readonly uninstalled: number[] = []
  /**
   * SYNC-6: a person's role on a repository (`admin`, `maintain`, `write`, `triage`, `read`), by repository and login in
   * lower case, set with `POST /_dev/repos/:owner/:repo/collaborators`; GitHub's collaborator permission route reads it.
   */
  readonly collaboratorRoles = new Map<string, Map<string, string>>()
  /** SCP-9: accounts whose members may not create repositories, in lower case (`POST /_dev/accounts/:login/repository-creation`). */
  readonly creationRefused = new Set<string>()
  /** PRQ-9: repositories, in lower case, whose branch protection names who may dismiss a review, and the App is not among them (`POST /_dev/repos/:owner/:repo/dismissals`). */
  readonly dismissalsRefused = new Set<string>()
  private nextId = 1
  private readonly nextNumber = new Map<string, number>()

  /**
   * @param repoRoot With it, a fixture repository whose bare repository is missing is built on first use (the
   *   `lazyRepos` option of `startFakeGitHub`, for tests with hundreds of repositories).
   */
  constructor(readonly fixtures: FakeGitHubFixtures, readonly gitRoot: string, readonly now: () => number, private readonly repoRoot?: string) {
    this.people = new PersonTokens(now)
    this.signatures = new Signatures(() => this.fixtures.users, () => this.iso())
  }

  /** The tokens of people by their text. */
  get userTokens(): Map<string, UserToken> { return this.people.all }

  iso(): string { return new Date(this.now()).toISOString() }
  id(): number { return this.nextId++ }

  // ─── fixtures ─────────────────────────────────────────────────────────

  get app() { return this.fixtures.app }
  get botLogin(): string { return `${this.app.slug}[bot]` }

  repo(fullName: string): FixtureRepository | undefined {
    return this.fixtures.repositories.find(r => r.fullName.toLowerCase() === fullName.toLowerCase())
  }

  installation(id: number): FixtureInstallation | undefined {
    return this.fixtures.installations.find(i => i.id === id)
  }

  account(login: string): FixtureAccount | undefined {
    return this.fixtures.accounts.find(a => a.login.toLowerCase() === login.toLowerCase())
  }

  user(login: string): FixtureUser | undefined {
    return this.fixtures.users.find(u => u.login.toLowerCase() === login.toLowerCase())
  }

  installationRepos(inst: FixtureInstallation): FixtureRepository[] {
    const names = inst.repositorySelection === 'all'
      ? this.fixtures.repositories.filter(r => r.fullName.split('/')[0]!.toLowerCase() === inst.account.toLowerCase()).map(r => r.fullName)
      : inst.repositories
    return names.map(n => this.repo(n)).filter((r): r is FixtureRepository => !!r)
  }

  /**
   * Uninstall the App from an installation, as `DELETE /app/installations/:id` does on GitHub: the installation and
   * its tokens are gone and its id is recorded in `uninstalled`. False for an unknown installation.
   */
  uninstall(id: number): boolean {
    const index = this.fixtures.installations.findIndex(i => i.id === id)
    if (index < 0) return false
    this.fixtures.installations.splice(index, 1)
    for (const [token, t] of this.installationTokens) if (t.installationId === id) this.installationTokens.delete(token)
    this.uninstalled.push(id)
    return true
  }

  /** Installations whose `GET /user/installations` lists this person. */
  userInstallations(login: string): FixtureInstallation[] {
    return this.fixtures.installations.filter(i => !i.users || i.users.some(u => u.toLowerCase() === login.toLowerCase()))
  }

  /** The organisations this person is in, and as what. */
  memberships(login: string): { account: FixtureAccount; role: 'admin' | 'member' }[] {
    const seen = new Set(this.userInstallations(login).map(i => i.account.toLowerCase()))
    return this.fixtures.accounts.flatMap(account => {
      if (account.type !== 'Organization') return []
      const named = Object.entries(account.people ?? {}).find(([who]) => who.toLowerCase() === login.toLowerCase())
      const role = named ? named[1] : seen.has(account.login.toLowerCase()) ? 'admin' as const : null
      return role ? [{ account, role }] : []
    })
  }

  // ─── tokens ───────────────────────────────────────────────────────────

  /** The installation's permissions (its own, or the App's). */
  installationPermissions(inst: FixtureInstallation): Record<string, string> {
    return inst.permissions ?? this.app.permissions
  }

  /**
   * A token for the installation, narrowed to `repositories` and `permissions` when given. Throws a 422 as GitHub
   * does for a permission the installation does not have (or a write where it has read).
   */
  createInstallationToken(installationId: number, repositories?: string[], permissions?: Record<string, string>): InstallationToken {
    const inst = this.installation(installationId)
    if (!inst) throw new Error(`no installation ${installationId}`)
    const granted = this.installationPermissions(inst)
    if (permissions) {
      const rank = (level: string | undefined) => (level === 'admin' ? 3 : level === 'write' ? 2 : level === 'read' ? 1 : 0)
      for (const [name, level] of Object.entries(permissions)) {
        if (rank(level) === 0 || rank(level) > rank(granted[name])) {
          throw new FakeGitHubError(422, 'The permissions requested are not granted to this installation.')
        }
      }
    }
    const token: InstallationToken = {
      token: this.fixtures.statelessTokens ? statelessToken(this.app.id) : `ghs_fake_${randomBytes(18).toString('hex')}`,
      installationId,
      expiresAt: this.now() + INSTALLATION_TOKEN_MINUTES * 60_000,
      // GitHub adds metadata read to every narrowed token.
      permissions: permissions ? { ...permissions, metadata: permissions.metadata ?? 'read' } : granted,
      repositories,
    }
    this.installationTokens.set(token.token, token)
    return token
  }

  /** The token's installation token, or why it is refused. */
  installationToken(token: string): InstallationToken | null {
    const t = this.installationTokens.get(token)
    if (!t || t.expiresAt <= this.now()) return null
    return t
  }

  createUserToken(login: string): UserToken {
    return this.people.make(login)
  }

  /** A person's role on a repository as an admin of it set it, or null: the organisation's base role, which is write here. */
  roleOf(login: string, fullName: string): string | null {
    return this.collaboratorRoles.get(fullName.toLowerCase())?.get(login.toLowerCase()) ?? null
  }

  // ─── access ───────────────────────────────────────────────────────────

  reposOf(actor: Actor): FixtureRepository[] {
    if (actor.kind === 'installation') {
      const inst = this.installation(actor.token.installationId)
      if (!inst) return []
      const all = this.installationRepos(inst)
      return actor.token.repositories ? all.filter(r => actor.token.repositories!.some(n => n.toLowerCase() === r.fullName.toLowerCase() || n.toLowerCase() === r.fullName.split('/')[1]!.toLowerCase())) : all
    }
    const seen = new Map<string, FixtureRepository>()
    for (const inst of this.userInstallations(actor.user.login)) for (const r of this.installationRepos(inst)) seen.set(r.fullName, r)
    const only = actor.token?.scope?.repositories
    return [...seen.values()].filter(r => !(r.private && this.roleOf(actor.user.login, r.fullName) === 'none') && (!only || only.includes(r.fullName.toLowerCase())))
  }

  canRead(actor: Actor, fullName: string): boolean {
    return this.reposOf(actor).some(r => r.fullName.toLowerCase() === fullName.toLowerCase())
  }

  canWrite(actor: Actor, fullName: string, permission: 'contents' | 'pull_requests' | 'issues' | 'checks' | 'statuses' = 'contents'): boolean {
    if (!this.canRead(actor, fullName)) return false
    const rights = actor.kind === 'user' ? actor.token?.scope?.permissions : actor.token.permissions
    if (actor.kind === 'user' && ['read', 'triage', 'none'].includes(this.roleOf(actor.user.login, fullName) ?? '')) return false
    if (!rights) return true
    const p = rights[permission]
    return p === 'write' || p === 'admin'
  }

  /** Whether GraphQL shows the repository's commits: a private one's need the token's Contents, as on GitHub. */
  canReadCommits(actor: Actor, fullName: string): boolean {
    return actor.kind === 'user' || !this.repo(fullName)?.private || actor.token.permissions.contents !== undefined
  }

  actorLogin(actor: Actor): string {
    return actor.kind === 'installation' ? this.botLogin : actor.user.login
  }

  // ─── installations made on the install page (WEB-04 step 10) ──────────

  /** Accounts the install page made (lower case): only these can be installed on again. */
  private readonly pageAccounts = new Set<string>()

  /**
   * Installs the App on `account` with copies of the fixture repositories `sources` (`<account>/<name>`), as the
   * install page's Install does. A new account gets a new installation (ids from 2001 up); an account the page made
   * before keeps its installation, whose repositories become the chosen ones (GitHub's "configure"). Copies are
   * bare repositories under the git root; one that exists on disk but not here (an earlier run) is replaced.
   */
  /** The id of a repository by a name that it had before: GitHub leads from there to the repository. */
  readonly namesBefore = new Map<string, number>()

  /** The repository that had this name before. */
  repoBefore(fullName: string): FixtureRepository | undefined {
    const id = this.namesBefore.get(fullName.toLowerCase())
    return id === undefined ? undefined : this.fixtures.repositories.find(r => r.id === id)
  }

  /** Gives a repository another name, or another account (a transfer): its Git data, pull requests, issues and installations follow. */
  renameRepository(repo: FixtureRepository, fullName: string): void {
    const [owner, name] = fullName.split('/')
    if (!this.account(owner!)) throw new FakeGitHubError(404, `There is no account ${owner}.`)
    if (!/^[A-Za-z0-9._-]{1,100}$/.test(name ?? '')) throw new FakeGitHubError(422, 'The repository name can only contain ASCII letters, digits, and the characters ., -, and _.')
    if (this.repo(fullName)) throw new FakeGitHubError(422, `The repository ${name} already exists on this account.`)
    const before = repo.fullName
    const isIt = (n: string) => n.toLowerCase() === before.toLowerCase()
    const from = this.gitDir(before)
    const to = bareRepoPath(this.gitRoot, fullName)
    mkdirSync(dirname(to), { recursive: true })
    rmSync(to, { recursive: true, force: true })
    cpSync(from, to, { recursive: true })
    rmSync(from, { recursive: true, force: true })
    repo.fullName = fullName
    for (const p of this.pulls) if (isIt(p.repo)) p.repo = fullName
    for (const i of this.issues) if (isIt(i.repo)) i.repo = fullName
    for (const inst of this.fixtures.installations) {
      const isTheirs = inst.account.toLowerCase() === owner!.toLowerCase()
      // an installation of another account loses it, and one of chosen repositories there does not get it by itself
      inst.repositories = isTheirs ? inst.repositories.map(n => (isIt(n) ? fullName : n)) : inst.repositories.filter(n => !isIt(n))
    }
    for (const token of this.installationTokens.values()) token.repositories = token.repositories?.map(n => (isIt(n) || n.toLowerCase() === before.split('/')[1]!.toLowerCase() ? name! : n))
    this.nextNumber.set(fullName, this.nextNumber.get(before) ?? 1)
    this.namesBefore.set(before.toLowerCase(), repo.id)
    this.namesBefore.delete(fullName.toLowerCase())
  }

  /**
   * SCP-9: a repository a person makes on the page `/new`, from a template when one is named: its files as the template
   * has them now, on an account of the fake. `grant` lets the App's installation of chosen repositories see it (GitHub's
   * page asks that too); one of all repositories sees it anyway. `empty`: without a commit, as the API makes one
   * (BLD-8). Throws what GitHub's page says.
   */
  createRepository(o: { owner: string; name: string; template: string | null; description?: string; private: boolean; grant: boolean; empty?: boolean }): FixtureRepository {
    const owner = this.account(o.owner)
    if (!owner) throw new FakeGitHubError(404, `There is no account ${o.owner}.`)
    if (this.creationRefused.has(owner.login.toLowerCase())) throw new FakeGitHubError(403, `You don’t have the permission to create repositories in ${owner.login}. Ask an owner of the organization.`)
    if (!/^[A-Za-z0-9._-]{1,100}$/.test(o.name)) throw new FakeGitHubError(422, 'The repository name can only contain ASCII letters, digits, and the characters ., -, and _.')
    const fullName = `${owner.login}/${o.name}`
    if (this.repo(fullName)) throw new FakeGitHubError(422, `The repository ${o.name} already exists on this account.`)
    const template = o.template ? this.repo(o.template) : undefined
    if (o.template && !template?.isTemplate) throw new FakeGitHubError(422, `${o.template} is not a template repository.`)
    const dest = bareRepoPath(this.gitRoot, fullName)
    rmSync(dest, { recursive: true, force: true })
    mkdirSync(dirname(dest), { recursive: true })
    if (template) cpSync(this.gitDir(template.fullName), dest, { recursive: true })
    const repo: FixtureRepository = {
      fullName, id: Math.max(5000, ...this.fixtures.repositories.map(r => r.id)) + 1, private: o.private, defaultBranch: template?.defaultBranch ?? 'main',
      ...(o.description ? { description: o.description } : {}), ...(template ? { templateOf: template.fullName } : {}),
    }
    if (o.empty) buildEmptyRepo(dest, repo.defaultBranch)
    else if (!template) buildFixtureRepo(repo, dest, this.repoRoot ?? '.')
    this.fixtures.repositories.push(repo)
    if (o.grant) for (const inst of this.fixtures.installations) if (inst.account.toLowerCase() === owner.login.toLowerCase() && inst.repositorySelection === 'selected') inst.repositories.push(fullName)
    return repo
  }

  installOnAccount(account: string, sources: string[]): { installation: FixtureInstallation; created: boolean } {
    const problem = accountLoginProblem(account)
    if (problem) throw new FakeGitHubError(400, problem)
    const lower = account.toLowerCase()
    if (this.user(account) || (this.account(account) && !this.pageAccounts.has(lower))) {
      throw new FakeGitHubError(400, `${account} is an account of the fixtures: choose another name.`)
    }
    if (sources.length === 0) throw new FakeGitHubError(400, 'Choose at least one repository.')
    const chosen = sources.map((name) => {
      const repo = this.repo(name)
      if (!repo) throw new FakeGitHubError(400, `Unknown repository ${name}.`)
      return repo
    })
    const names = chosen.map(r => r.fullName.split('/')[1]!.toLowerCase())
    const twice = names.find((n, i) => names.indexOf(n) !== i)
    if (twice) throw new FakeGitHubError(400, `Two of the chosen repositories are named ${twice}.`)

    let acc = this.account(account)
    if (!acc) {
      const ids = [...this.fixtures.accounts.map(a => a.id), ...this.fixtures.users.map(u => u.id)]
      acc = { login: account, id: Math.max(3500, ...ids) + 1, type: 'Organization' }
      this.fixtures.accounts.push(acc)
      this.pageAccounts.add(lower)
    }
    const targets = chosen.map((src) => {
      const fullName = `${acc!.login}/${src.fullName.split('/')[1]}`
      if (!this.repo(fullName)) {
        const dest = bareRepoPath(this.gitRoot, fullName)
        rmSync(dest, { recursive: true, force: true })
        mkdirSync(dirname(dest), { recursive: true })
        cpSync(this.gitDir(src.fullName), dest, { recursive: true })
        const repo: FixtureRepository = {
          fullName, id: Math.max(5000, ...this.fixtures.repositories.map(r => r.id)) + 1, private: src.private, defaultBranch: src.defaultBranch,
          ...(src.description ? { description: src.description } : {}),
        }
        this.fixtures.repositories.push(repo)
      }
      return fullName
    })
    const existing = this.fixtures.installations.find(i => i.account.toLowerCase() === lower)
    if (existing) {
      existing.repositories = targets
      return { installation: existing, created: false }
    }
    const installation: FixtureInstallation = {
      id: Math.max(2000, ...this.fixtures.installations.map(i => i.id)) + 1, account: acc.login, repositorySelection: 'selected', repositories: targets,
    }
    this.fixtures.installations.push(installation)
    return { installation, created: true }
  }

  /** What the install page made, to save across restarts of the fake (the stack runs it with `bun --watch`). */
  pageInstalls(): PageInstalls {
    const isPage = (login: string) => this.pageAccounts.has(login.toLowerCase())
    return {
      accounts: this.fixtures.accounts.filter(a => isPage(a.login)),
      repositories: this.fixtures.repositories.filter(r => isPage(r.fullName.split('/')[0]!)),
      installations: this.fixtures.installations.filter(i => isPage(i.account)),
    }
  }

  /** What the work on it made, to save across restarts of the fake. */
  work(): SavedWork {
    return {
      pulls: this.pulls, issues: this.issues, checkRuns: this.checkRuns, statuses: this.statuses,
      tokens: [...this.installationTokens.values()].filter(t => t.expiresAt > this.now()),
      nextId: this.nextId, nextNumber: [...this.nextNumber],
    }
  }

  /** Takes back what `work()` saved, without what belongs to a repository or an installation that is gone; returns how many pull requests came back. */
  restoreWork(saved: SavedWork): number {
    const known = <T extends { repo: string }>(items: T[] | undefined): T[] => (items ?? []).filter(x => this.repo(x.repo))
    this.pulls.push(...known(saved.pulls))
    this.issues.push(...known(saved.issues))
    this.checkRuns.push(...known(saved.checkRuns))
    this.statuses.push(...known(saved.statuses))
    for (const token of saved.tokens ?? []) if (this.installation(token.installationId)) this.installationTokens.set(token.token, token)
    this.nextId = Math.max(this.nextId, saved.nextId ?? 1)
    for (const [repo, number] of saved.nextNumber ?? []) this.nextNumber.set(repo, number)
    return this.pulls.length
  }

  /**
   * Takes back what `pageInstalls()` saved. Skips anything that clashes with the fixtures (a name or id they use) and
   * repositories whose bare repository is gone; returns how many installations came back.
   */
  restorePageInstalls(saved: PageInstalls): number {
    let restored = 0
    for (const acc of saved.accounts ?? []) {
      if (this.account(acc.login) || this.user(acc.login) || this.fixtures.accounts.some(a => a.id === acc.id)) continue
      this.fixtures.accounts.push({ login: acc.login, id: acc.id, type: acc.type })
      this.pageAccounts.add(acc.login.toLowerCase())
    }
    const isPage = (login: string) => this.pageAccounts.has(login.toLowerCase())
    for (const repo of saved.repositories ?? []) {
      if (!isPage(repo.fullName.split('/')[0]!) || this.repo(repo.fullName) || this.fixtures.repositories.some(r => r.id === repo.id)) continue
      if (!existsSync(bareRepoPath(this.gitRoot, repo.fullName))) continue
      this.fixtures.repositories.push({ fullName: repo.fullName, id: repo.id, private: repo.private, defaultBranch: repo.defaultBranch, ...(repo.description ? { description: repo.description } : {}),
        ...(repo.isTemplate ? { isTemplate: true } : {}), ...(repo.templateOf ? { templateOf: repo.templateOf } : {}), ...(repo.protectedBranches ? { protectedBranches: repo.protectedBranches } : {}) })
    }
    for (const inst of saved.installations ?? []) {
      if (!isPage(inst.account) || this.installation(inst.id)) continue
      this.fixtures.installations.push({ id: inst.id, account: inst.account, repositorySelection: 'selected', repositories: inst.repositories.filter(n => this.repo(n)) })
      restored += 1
    }
    return restored
  }

  // ─── git ──────────────────────────────────────────────────────────────

  gitDir(fullName: string): string {
    const r = this.repo(fullName)
    const dir = bareRepoPath(this.gitRoot, r ? r.fullName : fullName)
    if (r && this.repoRoot !== undefined && !existsSync(dir)) buildFixtureRepo(r, dir, this.repoRoot)
    return dir
  }

  branches(fullName: string) { return listBranches(this.gitDir(fullName)) }
  sha(fullName: string, ref: string): string | null { return revParse(this.gitDir(fullName), ref) }
  commits(fullName: string, ref: string, limit = 20) {
    if (!/^[0-9a-f]{40}$/.test(ref)) return commits(this.gitDir(fullName), ref, limit)
    return this.ofCommits(`log ${fullName} ${ref} ${limit}`, () => commits(this.gitDir(fullName), ref, limit), found => found.length > 0)
  }

  /**
   * What `read` finds, kept: for what depends on commits alone, which never change. A list of pull requests starts
   * several git processes for each of them, and on a busy machine 40 took longer than the 10 seconds an app waits.
   */
  private ofCommits<T>(key: string, read: () => T, keep: (value: T) => boolean): T {
    if (this.byCommits.has(key)) return this.byCommits.get(key) as T
    const value = read()
    if (keep(value)) this.byCommits.set(key, value)
    return value
  }
  private readonly byCommits = new Map<string, unknown>()

  // ─── pull requests ────────────────────────────────────────────────────

  pullsOf(fullName: string): Pull[] {
    const own = this.pulls.filter(p => p.repo.toLowerCase() === fullName.toLowerCase())
    // PRQ-10, https://docs.github.com/en/pull-requests/collaborating-with-pull-requests (read 2027-01-01): where the branch goes that a pull request goes into,
    // it goes into what that one was merged into, or is closed when nobody merged it
    for (const p of own) {
      const below = p.state === 'open' ? own.findLast(one => one.head === p.base) : undefined
      if (!below || this.sha(p.repo, p.base)) continue
      if (below.merged) p.base = below.base
      else Object.assign(p, { state: 'closed', closedAt: this.iso(), frozenHeadSha: this.sha(p.repo, p.head), frozenBaseSha: below.frozenHeadSha })
    }
    return own
  }

  pull(fullName: string, number: number): Pull | undefined {
    return this.pullsOf(fullName).find(p => p.number === number)
  }

  pullByNodeId(nodeId: string): Pull | undefined {
    return this.pulls.find(p => p.nodeId === nodeId)
  }

  headSha(p: Pull): string | null { return p.frozenHeadSha ?? branchSha(this.gitDir(p.repo), p.head) }
  baseSha(p: Pull): string | null { return p.frozenBaseSha ?? branchSha(this.gitDir(p.repo), p.base) }

  /** GitHub's `mergeable`: whether head merges into base without conflicts. (Not `--quiet`: only Git 2.50 has it.) */
  mergeable(p: Pull): 'MERGEABLE' | 'CONFLICTING' | 'UNKNOWN' {
    if (p.state !== 'open') return 'UNKNOWN'
    const head = this.headSha(p)
    const base = this.baseSha(p)
    if (!head || !base) return 'UNKNOWN'
    return this.ofCommits(`merge ${p.repo} ${base} ${head}`, () => {
      const dir = this.gitDir(p.repo)
      const r = git(['merge-tree', '--write-tree', '--no-messages', base, head], { cwd: dir })
      return r.code === 0 ? 'MERGEABLE' : r.code === 1 ? 'CONFLICTING' : 'UNKNOWN'
    }, found => found !== 'UNKNOWN')
  }

  /** The next number of a repository, which its issues and pull requests share. */
  private takeNumber(fullName: string): number {
    const number = this.nextNumber.get(fullName) ?? 1
    this.nextNumber.set(fullName, number + 1)
    return number
  }

  createIssue(fullName: string, input: { title: string; body: string; author: string; labels?: string[] }): Issue {
    const issue: Issue = { ...input, repo: fullName, number: this.takeNumber(fullName), id: this.id(), createdAt: this.iso() }
    this.issues.push(issue)
    return issue
  }

  /** Opens a PR (REST and the `createPullRequest` mutation). Throws a GitHub validation message. */
  createPull(fullName: string, input: { title: string; body?: string; head: string; base?: string; draft?: boolean; author: string }): Pull {
    const repo = this.repo(fullName)
    if (!repo) throw new FakeGitHubError(404, 'Not Found')
    const head = input.head.includes(':') ? input.head.split(':').slice(1).join(':') : input.head
    const base = input.base || repo.defaultBranch
    if (!input.title?.trim()) throw new FakeGitHubError(422, 'Validation Failed', [{ resource: 'PullRequest', field: 'title', code: 'missing_field' }])
    if (!this.sha(fullName, head)) throw new FakeGitHubError(422, 'Validation Failed', [{ resource: 'PullRequest', field: 'head', code: 'invalid' }])
    if (!this.sha(fullName, base)) throw new FakeGitHubError(422, 'Validation Failed', [{ resource: 'PullRequest', field: 'base', code: 'invalid' }])
    if (head === base) throw new FakeGitHubError(422, 'Validation Failed', [{ resource: 'PullRequest', code: 'custom', message: `No commits between ${base} and ${head}` }])
    const owner = repo.fullName.split('/')[0]
    if (this.pullsOf(fullName).some(p => p.state === 'open' && p.head === head && p.base === base)) {
      throw new FakeGitHubError(422, 'Validation Failed', [{ resource: 'PullRequest', code: 'custom', message: `A pull request already exists for ${owner}:${head}.` }])
    }
    const number = this.takeNumber(repo.fullName)
    const now = this.iso()
    const id = this.id()
    const p: Pull = {
      repo: repo.fullName, number, id, nodeId: `PR_fake${id}`, title: input.title, body: input.body ?? '', head, base,
      draft: !!input.draft, labels: [], state: 'open', merged: false, author: input.author, createdAt: now, updatedAt: now,
      closedAt: null, mergedAt: null, mergeCommitSha: null, frozenHeadSha: null, frozenBaseSha: null, autoMerge: null,
      comments: [], reviews: [], reviewComments: [],
    }
    this.pulls.push(p)
    this.syncPullRef(p)
    return p
  }

  /** One that was merged before (AUT-6): its commits are there already. The next one gets a higher number. */
  addMergedPull(fullName: string, of: { number: number; title: string; body: string; head: string; base: string; author: string; createdAt: string; mergedAt: string; headSha: string; baseSha: string; mergeSha: string }): Pull {
    if (this.pull(fullName, of.number) || this.issues.some((issue) => issue.repo === fullName && issue.number === of.number)) throw new FakeGitHubError(422, 'Validation Failed', [{ resource: 'PullRequest', field: 'number', code: 'already_exists' }])
    this.nextNumber.set(fullName, Math.max(this.nextNumber.get(fullName) ?? 1, of.number + 1))
    const id = this.id()
    const { number, title, body, head, base, author, createdAt, mergedAt } = of
    const p: Pull = {
      repo: fullName, number, id, nodeId: `PR_fake${id}`, title, body, head, base, draft: false, labels: [], state: 'closed', merged: true, author, createdAt, updatedAt: mergedAt, closedAt: mergedAt, mergedAt,
      mergeCommitSha: of.mergeSha, frozenHeadSha: of.headSha, frozenBaseSha: of.baseSha, autoMerge: null, comments: [], reviews: [], reviewComments: [],
    }
    this.pulls.push(p)
    return p
  }

  /**
   * GitHub's `refs/pull/<n>/head` (SAG-06 step 9): the pull request's head commit, which a runner fetches. Moved
   * when the pull request is opened, read (`GET …/pulls/:number`) or pushed to through `_dev/pulls/…/push`.
   */
  syncPullRef(p: Pull): void {
    const sha = this.headSha(p)
    if (!sha) return
    const r = git(['update-ref', `refs/pull/${p.number}/head`, sha], { cwd: this.gitDir(p.repo) })
    if (r.code !== 0) throw new Error(`git update-ref refs/pull/${p.number}/head failed: ${r.stderr.trim()}`)
  }

  updatePull(p: Pull, changes: { title?: string; body?: string; base?: string; state?: 'open' | 'closed' }): Pull {
    if (changes.title !== undefined) p.title = changes.title
    if (changes.body !== undefined) p.body = changes.body
    if (changes.base !== undefined) {
      if (!this.sha(p.repo, changes.base)) throw new FakeGitHubError(422, 'Validation Failed', [{ resource: 'PullRequest', field: 'base', code: 'invalid' }])
      p.base = changes.base
    }
    if (changes.state === 'closed' && p.state === 'open') {
      p.frozenHeadSha = this.sha(p.repo, p.head)
      p.frozenBaseSha = this.sha(p.repo, p.base)
      p.state = 'closed'
      p.closedAt = this.iso()
    } else if (changes.state === 'open' && p.state === 'closed' && !p.merged) {
      p.state = 'open'
      p.closedAt = null
      p.frozenHeadSha = null
      p.frozenBaseSha = null
    }
    p.updatedAt = this.iso()
    return p
  }

  /**
   * Merges a PR. A stale `expectedHeadOid` fails as on GitHub. The base branch is not moved here:
   * the PR is marked merged at its head commit, and the routes then move the base (`mergeIntoBase`).
   */
  mergePull(p: Pull, opts: { expectedHeadOid?: string | null; method?: string }): Pull {
    if (p.merged) throw new FakeGitHubError(405, 'Pull Request is not mergeable')
    if (p.state !== 'open') throw new FakeGitHubError(422, 'Pull Request is not open')
    if (p.draft) throw new FakeGitHubError(405, 'Pull Request is still a draft')
    const head = this.headSha(p)
    if (opts.expectedHeadOid && head !== opts.expectedHeadOid) throw new FakeGitHubError(409, 'Head branch was modified. Review and try the merge again.')
    if (this.mergeable(p) === 'CONFLICTING') throw new FakeGitHubError(405, 'Pull Request is not mergeable')
    p.frozenHeadSha = head
    p.frozenBaseSha = this.sha(p.repo, p.base)
    p.merged = true
    p.state = 'closed'
    p.mergedAt = p.closedAt = p.updatedAt = this.iso()
    p.mergeCommitSha = head
    p.autoMerge = null
    delete p.queuedAt
    return p
  }

  /** #2305: into the merge queue of its base branch, at its end. */
  enqueue(p: Pull, expectedHeadOid?: string): void {
    if (!this.rulesets.has(p.repo, p.base, 'merge_queue')) throw new FakeGitHubError(422, 'The base branch does not have a merge queue.')
    if (p.state !== 'open' || p.draft || this.mergeable(p) === 'CONFLICTING') throw new FakeGitHubError(422, 'Pull request is not in the correct state to be added to the merge queue')
    if (expectedHeadOid && this.headSha(p) !== expectedHeadOid) throw new FakeGitHubError(422, 'Head branch was modified. Review and try the merge again.')
    if (p.queuedAt) throw new FakeGitHubError(422, 'Pull request is already in the queue')
    p.queuedAt = p.updatedAt = this.iso()
    p.autoMerge = null
    ;(p.queueNews ??= []).push({ at: p.queuedAt })
  }

  /** Out of the queue again, with the word that GitHub gives for it. */
  dequeue(p: Pull, reason: string): void {
    if (!p.queuedAt) throw new FakeGitHubError(422, 'Pull request is not in the queue')
    delete p.queuedAt
    p.updatedAt = this.iso()
    ;(p.queueNews ??= []).push({ at: p.updatedAt, reason })
  }

  /** From 1; null: it is not in the queue. */
  placeInQueue(p: Pull): number | null {
    const at = this.pullsOf(p.repo).filter((x) => x.queuedAt && x.base === p.base).sort((x, y) => x.queuedAt!.localeCompare(y.queuedAt!) || x.number - y.number).indexOf(p)
    return at < 0 ? null : at + 1
  }

  // ─── checks and statuses ──────────────────────────────────────────────

  createCheckRun(fullName: string, input: { name: string; head_sha: string; status?: CheckRun['status']; conclusion?: string | null; details_url?: string; external_id?: string; output?: CheckRun['output']; started_at?: string; completed_at?: string }): CheckRun {
    if (!input.name) throw new FakeGitHubError(422, 'Validation Failed', [{ resource: 'CheckRun', field: 'name', code: 'missing_field' }])
    const sha = this.sha(fullName, input.head_sha)
    if (!sha) throw new FakeGitHubError(422, 'Validation Failed', [{ resource: 'CheckRun', field: 'head_sha', code: 'invalid' }])
    const status = input.conclusion ? 'completed' : input.status ?? 'queued'
    const run: CheckRun = {
      id: this.id(), repo: this.repo(fullName)!.fullName, name: input.name, headSha: sha, status, conclusion: input.conclusion ?? null,
      detailsUrl: input.details_url ?? null, externalId: input.external_id ?? null, output: input.output ?? null,
      startedAt: input.started_at ?? this.iso(), completedAt: status === 'completed' ? input.completed_at ?? this.iso() : null, appSlug: this.app.slug,
    }
    this.checkRuns.push(run)
    return run
  }

  updateCheckRun(run: CheckRun, input: { name?: string; status?: CheckRun['status']; conclusion?: string | null; details_url?: string; output?: CheckRun['output']; completed_at?: string }): CheckRun {
    if (input.name) run.name = input.name
    if (input.details_url !== undefined) run.detailsUrl = input.details_url
    if (input.output !== undefined) run.output = input.output
    if (input.conclusion !== undefined && input.conclusion !== null) { run.conclusion = input.conclusion; run.status = 'completed' }
    else if (input.status) run.status = input.status
    if (run.status === 'completed' && !run.completedAt) run.completedAt = input.completed_at ?? this.iso()
    return run
  }

  checkRunsFor(fullName: string, sha: string): CheckRun[] {
    return this.checkRuns.filter(c => c.repo.toLowerCase() === fullName.toLowerCase() && c.headSha === sha)
  }

  statusesFor(fullName: string, sha: string): CommitStatus[] {
    // The newest status of each context, as GitHub's combined status shows them.
    const latest = new Map<string, CommitStatus>()
    for (const s of this.statuses) if (s.repo.toLowerCase() === fullName.toLowerCase() && s.sha === sha) latest.set(s.context, s)
    return [...latest.values()]
  }

  /** GitHub's combined state of a commit's statuses. */
  combinedState(statuses: CommitStatus[]): 'failure' | 'pending' | 'success' {
    if (statuses.some(s => s.state === 'error' || s.state === 'failure')) return 'failure'
    if (statuses.length === 0 || statuses.some(s => s.state === 'pending')) return 'pending'
    return 'success'
  }
}

/** An error the fake answers with GitHub's status and body. */
export class FakeGitHubError extends Error {
  constructor(readonly status: number, message: string, readonly errors?: unknown[]) { super(message) }
}

export function tokenSecret(): string {
  return randomBytes(20).toString('hex')
}

/** GitHub's stateless installation token shape, `ghs_<app id>_<base64url header>.<base64url claims>.<base64url signature>`. */
export function statelessToken(appId: number): string {
  const part = (n: number) => randomBytes(n).toString('base64url')
  return `ghs_${appId}_${part(27)}.${part(96)}.${part(64)}`
}
