/**
 * The fake GitHub's fixtures (OPS-01 step 5): the App, people, accounts, installations and
 * repositories, in `fixtures.json` for the stack; a test passes its own to `startFakeGitHub`.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

export interface FixtureApp {
  id: number
  slug: string
  name: string
  clientId: string
  /** The account that owns the App. */
  ownerLogin: string
  /** Id of the App's bot user `<slug>[bot]` (PLT-05's `botIdentity()`). */
  botUserId: number
  permissions: Record<string, string>
  events: string[]
}

export interface FixtureUser { login: string; id: number; name: string; email: string }
export interface FixtureAccount {
  login: string
  id: number
  type: 'Organization' | 'User'
  /**
   * An organisation's people by login, as `GET /user/memberships/orgs` says: `admin` is an owner, null somebody who is no
   * member (a guest in a repository). Whoever is not named here and sees one of its installations is an owner.
   */
  people?: Record<string, 'admin' | 'member' | null>
}

export interface FixtureInstallation {
  id: number
  /** Login of an account in `accounts`. */
  account: string
  repositorySelection: 'selected' | 'all'
  /** `owner/name` of each repository it can reach. */
  repositories: string[]
  /** Logins of the people whose `GET /user/installations` lists it (default: every fixture user). */
  users?: string[]
  /** Overrides the App's permissions for this installation. */
  permissions?: Record<string, string>
}

export interface FixtureRepository {
  fullName: string
  id: number
  private: boolean
  defaultBranch: string
  description?: string
  /**
   * Folder (relative to the repository root, or absolute) whose files become the repository's one
   * commit. Without it the repository starts with an empty commit.
   */
  source?: string
  /** SCP-9: marked "Template repository" in its settings, and the template it was made from. */
  isTemplate?: boolean
  templateOf?: string
  /** Branches with a protection rule (the branch routes answer `protected: true`, and nothing is pushed to them). */
  protectedBranches?: string[]
  /** Everybody can only read it (`POST /_dev/repos/:owner/:repo/change`). */
  archived?: boolean
  /** How it may be merged, the usual way first (the same route); all three without it. */
  mergeMethods?: Array<'merge' | 'squash' | 'rebase'>
  /** "Automatically delete head branches" (the same route). */
  deletesBranches?: boolean
  /** When it was pushed to last, as its JSON says; a fixed day without it. */
  pushedAt?: string
}

export interface FakeGitHubFixtures {
  app: FixtureApp
  users: FixtureUser[]
  accounts: FixtureAccount[]
  installations: FixtureInstallation[]
  repositories: FixtureRepository[]
  /**
   * Installation tokens in GitHub's stateless shape `ghs_<app id>_<JWT-like text>` instead of
   * `ghs_fake_<random>` (PLT-05's log scan covers both).
   */
  statelessTokens?: boolean
}

export const FIXTURES_FILE = join(import.meta.dir, 'fixtures.json')

export function loadFixtures(file = FIXTURES_FILE): FakeGitHubFixtures {
  const fixtures = JSON.parse(readFileSync(file, 'utf8')) as FakeGitHubFixtures
  checkFixtures(fixtures)
  return fixtures
}

/** Throws on fixtures that point at things they do not define. */
export function checkFixtures(f: FakeGitHubFixtures): void {
  const accounts = new Set(f.accounts.map(a => a.login))
  const repos = new Set(f.repositories.map(r => r.fullName))
  const users = new Set(f.users.map(u => u.login))
  for (const r of f.repositories) {
    if (!/^[\w.-]+\/[\w.-]+$/.test(r.fullName)) throw new Error(`fixture repository "${r.fullName}" is not owner/name`)
  }
  for (const i of f.installations) {
    if (!accounts.has(i.account)) throw new Error(`installation ${i.id}: unknown account ${i.account}`)
    for (const r of i.repositories) if (!repos.has(r)) throw new Error(`installation ${i.id}: unknown repository ${r}`)
    for (const u of i.users ?? []) if (!users.has(u)) throw new Error(`installation ${i.id}: unknown user ${u}`)
  }
}
