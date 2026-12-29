/** What a connection for the web lets a browser do (docs/agents/web.md), for the parts that open pages without a tool of the package. */
import { sitesOfBoth } from '@nexgile/agent-spec/schema'
import type { ContentShape, JsonObject } from '../contracts/index.ts'
// not from the index: the Console reads types that come by here, and must not meet the connectors
import { USUALLY_HIDDEN, type WebSettings } from '../connectors/web/settings.ts'
import { allowedSites } from '../connectors/web/sites.ts'

export interface WebRules {
  /** What the area allows and the package too. */
  sites: string[]
  never: string[]
  /** Where forms are filled in. */
  forms: string[]
  /** What never goes out. */
  hides: readonly ContentShape[]
  language: string | null
}

/** `ofPackage`: the sites that the package names. Null: the connection opens nothing in a browser. */
export function webRulesOf(settings: JsonObject, ofPackage: readonly string[]): WebRules | null {
  const { sites, browser, never = [], forms = [], hide, language } = settings as unknown as WebSettings
  if (browser !== true) return null
  return { sites: [...(allowedSites({ sites, never }, ofPackage).sites ?? [])], never: [...never], forms: sitesOfBoth(forms, ofPackage), hides: hide ?? USUALLY_HIDDEN, language: language ?? null }
}
