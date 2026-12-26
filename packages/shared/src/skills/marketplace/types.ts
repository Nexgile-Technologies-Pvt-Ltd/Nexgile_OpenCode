/**
 * Skills Marketplace types (SKL-01, #178). Browser-safe: the renderer imports them.
 *
 * Catalog sources: Anthropic and Vercel collections (Official, read from GitHub),
 * Smithery's skill registry and GitHub repositories tagged `agent-skills` (Community).
 */

import type { SkillScanSummary } from '../skill-scan.ts'
import type { SkillsPolicyScanLevel } from '../skills-policy.ts'

export type SkillsMarketplaceTab = 'official' | 'community'

export type SkillsCatalogTier = 'official' | 'community'

/** `github-url`: a skill added from a GitHub folder link (SKL-03) */
export type SkillsCatalogSourceId = 'anthropic' | 'vercel' | 'smithery' | 'github' | 'github-url'

/** Display names of the sources (brand names, not translated) */
export const SOURCE_NAMES: Record<SkillsCatalogSourceId, string> = {
  anthropic: 'Anthropic',
  vercel: 'Vercel',
  smithery: 'Smithery',
  github: 'GitHub',
  'github-url': 'GitHub',
}

/** Where an installed copy of a skill lives (the scopes of `LoadedSkill.source`) */
export type MarketplaceSkillInstallScope = 'global' | 'workspace' | 'project' | 'plugin'

export interface MarketplaceSkill {
  /** `${sourceId}/${id}`, unique in a listing */
  key: string
  /** The skill's id in its source (folder path, Smithery `namespace/slug`, repository full name) */
  id: string
  sourceId: SkillsCatalogSourceId
  /** Display name of the source ("Anthropic", "Smithery", …) */
  sourceName: string
  tier: SkillsCatalogTier
  /** A single skill, or a repository that holds several (GitHub search results) */
  kind: 'skill' | 'collection'
  /** The skill's `name` (front matter), or the repository name */
  name: string
  displayName: string
  description: string
  /** Who publishes it ("by {author}") */
  author?: string
  /** Web page of the skill's folder (or repository) */
  location: string
  /** `github.com/owner/repo/path`, lower case: the same skill from two sources shows once */
  locationKey: string
  license?: string
  stars?: number
  /** The source marks it verified (Smithery) */
  verified?: boolean
  categories?: string[]
  /** Scopes where a skill of the same name is installed */
  installed?: MarketplaceSkillInstallScope[]
  /** A marketplace install of it has a newer version at its source (SKL-03, after Check for updates) */
  updateAvailable?: boolean
  /** A marketplace install of it was edited since it was installed (SKL-03) */
  modifiedLocally?: boolean
  /** The skills policy does not allow it (its name or its source, SKL-04): preview only, no Install */
  notAllowed?: boolean
}

export type SkillsCatalogSourceState = 'ok' | 'error' | 'unreachable' | 'rate_limited'

export interface SkillsCatalogSourceStatus {
  id: SkillsCatalogSourceId
  name: string
  tier: SkillsCatalogTier
  state: SkillsCatalogSourceState
  error?: string
  /** Of a source that failed: the host it was asked at, which a cloud workspace's network rules may refuse */
  host?: string
  /** GitHub rate limit: when it resets (ms since epoch) */
  resetAt?: number
  /** The list comes from the copy saved last time the source answered */
  fromCache?: boolean
  fetchedAt?: number
}

/**
 * ok: every source answered; degraded: some did not; offline: none answered
 * (no network); unavailable: none answered for another reason.
 */
export type SkillsMarketplaceStatus = 'ok' | 'degraded' | 'offline' | 'unavailable'

export interface SkillsMarketplaceQuery {
  tab: SkillsMarketplaceTab
  query?: string
  cursor?: string
  /** Ask the sources again instead of using the copies kept for a while */
  refresh?: boolean
  /** The session's folder, so project skills count as installed */
  workingDirectory?: string
}

export interface SkillsMarketplacePage {
  tab: SkillsMarketplaceTab
  skills: MarketplaceSkill[]
  sources: SkillsCatalogSourceStatus[]
  nextCursor?: string
  status: SkillsMarketplaceStatus
  /** A GitHub token is saved in the credential store */
  githubToken: boolean
  /** The skills policy turned this catalog off (SKL-04): nothing was requested */
  turnedOff?: boolean
}

// ============================================================
// Preview (SKL-02) and install (SKL-03)
// ============================================================

/**
 * Why a preview or an install failed (the Coding Agent's codes):
 * - `validation`: the folder breaks the Agent Skills rules or the size limits;
 * - `conflict`: a skill of that name exists there and was not installed from the marketplace;
 * - `modified_locally`: update/uninstall would discard local edits (retry with `force`);
 * - `installation`: writing to disk failed;
 * - `network`: GitHub or the registry could not be reached;
 * - `rate_limited`: GitHub's limit is spent (`details.resetAt`, ISO);
 * - `token_refused`: GitHub does not accept the saved token;
 * - `not_found`: unknown skill, or not installed;
 * - `unsupported`: e.g. a project install without a folder, or a link that is not a GitHub folder;
 *   also what the skills policy refuses (`details.policy`: `turnedOff`, `notAllowed`, `failedClosed`);
 * - `findings`: the install scan found something to read first (SKL-04);
 * - `scan_blocked`: High findings under `scanBeforeInstall: block-high`;
 * - `scan_cancelled`: the person cancelled the scan; nothing was installed.
 */
export type SkillsMarketplaceErrorCode =
  | 'validation'
  | 'conflict'
  | 'modified_locally'
  | 'installation'
  | 'network'
  | 'rate_limited'
  | 'token_refused'
  | 'not_found'
  | 'unsupported'
  | 'findings'
  | 'scan_blocked'
  | 'scan_cancelled'

export interface SkillsMarketplaceError {
  code: SkillsMarketplaceErrorCode
  /** The host's own sentence, shown under the code's headline */
  message: string
  details?: Record<string, string>
}

/** A file of a skill folder, as the preview lists it */
export interface SkillFileEntry {
  /** Relative to the skill folder, forward slashes */
  path: string
  size: number
}

/** Notes the preview shows under "Warnings" */
export type SkillPreviewWarning =
  | { code: 'nameMismatch'; folder: string; name: string }
  | { code: 'unverified' }
  | { code: 'scripts' }

/**
 * Everything the preview shows. Resolving it pins the skill to a commit and downloads
 * its files to a temporary folder; Install (SKL-03) writes exactly those files.
 */
export interface SkillDetail {
  /** The catalog entry, with the SKILL.md name and license */
  skill: MarketplaceSkill
  /** Raw SKILL.md, front matter included: what the agent is told */
  skillMd: string
  files: SkillFileEntry[]
  totalBytes: number
  /** The folder holds executable code (scripts/, *.sh, *.py, *.js, …) */
  hasScripts: boolean
  /** Commit the preview (and an install after it) is pinned to */
  commitSha: string
  warnings: SkillPreviewWarning[]
  /** `github:<owner>/<repo>/<path>`: the skill's install identity */
  installKey: string
  /** Git tree sha of the folder at `commitSha`: an install with another one has an update (SKL-03) */
  treeSha: string
  /** The install scan of these files (SKL-04); absent when the policy switches it off */
  scan?: SkillScanSummary
  /** The `scanBeforeInstall` level it was scanned under */
  scanPolicy?: SkillsPolicyScanLevel
}

export type SkillDetailResult =
  | { ok: true; detail: SkillDetail }
  | { ok: false; key: string; error: SkillsMarketplaceError }

/** Where the marketplace installs a skill: `~/.nexgile-opencode/skills` or `<folder>/.nexgile/skills` (SKL-03, NAM-06; the older `.agents/skills` folders are still read) */
export type MarketplaceInstallScope = 'global' | 'project'

/** A marketplace-installed skill, read from its `.nexgile-skill.json` */
export interface MarketplaceInstallState {
  /** The catalog key it was installed from */
  key: string
  /** `github:<owner>/<repo>/<path>` */
  installKey: string
  name: string
  displayName: string
  scope: MarketplaceInstallScope
  sourceId: SkillsCatalogSourceId
  location: string
  /** Absolute path of the installed folder */
  skillPath: string
  commitSha: string
  treeSha: string
  installedAt: string
  /** The source now has a different version; absent = not checked */
  updateAvailable?: boolean
  /** Why the check for updates could not read the source (GitHub's limit, no network, a folder that is gone) */
  updateError?: SkillsMarketplaceError
  /** Files on disk differ from what was installed */
  modifiedLocally: boolean
  /** The scan the installed version got, kept in its marker (SKL-04) */
  scan?: SkillScanSummary
}

export interface SkillInstallRequest {
  /** Install: the catalog key (the host resolves the location) */
  key?: string
  /** Update / uninstall: the installed skill's `installKey` */
  installKey?: string
  scope: MarketplaceInstallScope
  /** The session's folder, for a Project install */
  workingDirectory?: string
  /** Update / uninstall: go ahead although the files were modified locally */
  force?: boolean
  /** "I have read these findings and want to install it anyway" was ticked (SKL-04) */
  acceptFindings?: boolean
  /** Update: the new version's tree whose findings were read ("Update anyway") */
  confirmTreeSha?: string
  /** Names the request for its scan's progress line and Cancel */
  requestId?: string
}

export type SkillInstallResult =
  | { ok: true; key: string; installKey: string; name: string; scope: MarketplaceInstallScope; skillPath: string; action: 'install' | 'update' | 'uninstall' }
  | {
    ok: false
    key: string
    error: SkillsMarketplaceError
    /** When the install scan held it back: the findings to show */
    scan?: SkillScanSummary
    scanPolicy?: SkillsPolicyScanLevel
    /** Update: the new version's tree, for "Update anyway" */
    treeSha?: string
  }

export type SkillResolveUrlResult = { ok: true; skill: MarketplaceSkill } | { ok: false; error: SkillsMarketplaceError }
