import type { OrganizationRules } from '@nexgile/agent-spec/content-rules'
import type { PackageContentRules } from '@nexgile/agent-spec/schema'
import { joinEqual } from '../join.ts'
import { policyOfPackage, withPackage } from '../of-package.ts'
import { type ContentPolicy, DEFAULT_CONTENT_POLICY, NOTHING_ASKED, parseContentPolicy } from '../policy.ts'

export interface RulesOfText {
  /** A version of the organization, or its draft. */
  organization: OrganizationRules | null
  /** What the package adds for its own runs: `content_rules` in its head. */
  ofPackage?: PackageContentRules | null
  /** The rules of an area. Left out: an area that has said nothing itself. */
  area?: ContentPolicy
}

/** What holds for a text, joined as a Runtime does it: the strictest of the organization, the area and the package. */
export function rulesForText({ organization, ofPackage, area = DEFAULT_CONTENT_POLICY }: RulesOfText): ContentPolicy {
  const ofAll = organization?.content ? joinEqual(parseContentPolicy(organization.content, NOTHING_ASKED), area) : area
  return ofPackage ? withPackage(ofAll, policyOfPackage(ofPackage)) : ofAll
}
