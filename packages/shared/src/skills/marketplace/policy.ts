/**
 * The skills policy (SKL-04, #181) as the Skills Marketplace applies it.
 * Ported from the Coding Agent's `services/skills/marketplace/policy.ts` (f23a485).
 *
 * Three ways a skill reaches the marketplace, each with its own switch:
 * - `official`: the Anthropic and Vercel collections (`catalogs.official`);
 * - `community`: Smithery and GitHub search (`catalogs.community`);
 * - `url`: a GitHub link the person pasted (`installFromUrl`).
 *
 * A channel switched off makes no request at all. `allowedSources` and
 * `forbiddenSkills` then decide each entry, and a policy that fails closed
 * refuses everything.
 */

import type { SkillsPolicyDecision } from '../skills-policy.ts';
import { parseGitHubUrl } from './github.ts';
import { marketplaceFailure, type MarketplaceFailure } from './preview.ts';
import type { MarketplaceSkill, SkillsCatalogSourceId, SkillsMarketplaceTab } from './types.ts';

export type MarketplaceChannel = 'official' | 'community' | 'url';

export function channelOfSource(source: SkillsCatalogSourceId): MarketplaceChannel {
  switch (source) {
    case 'anthropic':
    case 'vercel':
      return 'official';
    case 'smithery':
    case 'github':
      return 'community';
    case 'github-url':
      return 'url';
  }
}

export function channelAllowed(decision: SkillsPolicyDecision, channel: MarketplaceChannel): boolean {
  if (decision.failedClosed) return false;
  return channel === 'url' ? decision.installFromUrl : decision.catalogs[channel];
}

export function tabAllowed(decision: SkillsPolicyDecision, tab: SkillsMarketplaceTab): boolean {
  return channelAllowed(decision, tab);
}

/** `owner/repo` of a skill's GitHub location */
export function repoOfSkill(skill: Pick<MarketplaceSkill, 'location'>): string | undefined {
  const location = parseGitHubUrl(skill.location);
  return location ? `${location.owner}/${location.repo}` : undefined;
}

export type MarketplacePolicyVerdict = 'turnedOff' | 'notAllowed' | undefined;

export function marketplaceVerdict(decision: SkillsPolicyDecision, skill: Pick<MarketplaceSkill, 'name' | 'location' | 'sourceId'>): MarketplacePolicyVerdict {
  if (!channelAllowed(decision, channelOfSource(skill.sourceId))) return 'turnedOff';
  const repo = repoOfSkill(skill);
  if (decision.isForbidden(skill.name) || !decision.isSourceAllowed(repo ? { githubRepo: repo } : {})) return 'notAllowed';
  return undefined;
}

/** Mark the entries the policy does not allow (they can be previewed, never installed) */
export function markNotAllowed(skills: MarketplaceSkill[], decision: SkillsPolicyDecision): MarketplaceSkill[] {
  return skills.map(skill => (marketplaceVerdict(decision, skill) === 'notAllowed' ? { ...skill, notAllowed: true } : skill));
}

/** The refusal for a verdict, worded for the person */
export function marketplacePolicyFailure(decision: SkillsPolicyDecision, verdict: Exclude<MarketplacePolicyVerdict, undefined>): MarketplaceFailure {
  if (decision.failedClosed) {
    return marketplaceFailure('unsupported', `Your organisation's skills policy could not be read: ${decision.failedClosed.reason}. Installing skills is off until it is fixed.`, { policy: 'failedClosed' });
  }
  return verdict === 'turnedOff'
    ? marketplaceFailure('unsupported', 'Turned off by your organisation.', { policy: 'turnedOff' })
    : marketplaceFailure('unsupported', 'Not allowed by your organisation.', { policy: 'notAllowed' });
}

/** Throws when the policy does not let this skill be installed or updated */
export function assertInstallAllowed(decision: SkillsPolicyDecision, skill: Pick<MarketplaceSkill, 'name' | 'location' | 'sourceId'>): void {
  if (decision.failedClosed) throw marketplacePolicyFailure(decision, 'turnedOff');
  const verdict = marketplaceVerdict(decision, skill);
  if (verdict) throw marketplacePolicyFailure(decision, verdict);
}
