/**
 * Skills Marketplace types (SKL-01, #178). Browser-safe: the renderer imports them.
 *
 * Catalog sources: Anthropic and Vercel collections (Official, read from GitHub),
 * Smithery's skill registry and GitHub repositories tagged `agent-skills` (Community).
 */

export type SkillsMarketplaceTab = 'official' | 'community'

export type SkillsCatalogTier = 'official' | 'community'

export type SkillsCatalogSourceId = 'anthropic' | 'vercel' | 'smithery' | 'github'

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
}

export type SkillsCatalogSourceState = 'ok' | 'error' | 'unreachable' | 'rate_limited'

export interface SkillsCatalogSourceStatus {
  id: SkillsCatalogSourceId
  name: string
  tier: SkillsCatalogTier
  state: SkillsCatalogSourceState
  error?: string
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
}
