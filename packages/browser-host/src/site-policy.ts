/**
 * The browser's site rules in the cloud (RUN-06 step 6), as on desktop (issue #16, CW-54, BRW-01):
 * Settings' allow-list and block-list (config.json `browserSitePolicy`) plus the approved rules of the
 * project's `.nexgile/browser.json`. Its blocks apply at once; its sites only once the file is
 * approved, and they only widen an allow-list Settings already has.
 *
 * The rules decide which pages and frames open, not which requests leave the browser (that is the
 * network's `check`): a main-frame or sub-frame request to a refused site is answered with the
 * "Site blocked" page or refused, and `navigate` answers the desktop's error. The lists are read
 * again when config.json, the project file or the approvals change.
 */

import { statSync } from 'node:fs'
import { join } from 'node:path'
import {
  compileBrowserSitePolicy,
  evaluateSitePolicy,
  type BrowserSitePolicy,
  type CompiledSitePolicy,
  type SitePolicyDecision,
} from '@nexgile/shared/config/browser-site-policy'
import type { BrowserHostLog } from './log'

export interface SitePolicySource {
  /** Settings' lists. */
  settings(): BrowserSitePolicy
  /** Changes whenever `settings()` may answer something else (config.json's size and time). */
  settingsStamp(): string
  /** The project folder's rules: approved sites and every block. */
  projectRules(folder: string): { allow: string[]; block: string[] }
  /** Changes whenever `projectRules(folder)` may answer something else (the file, the approvals). */
  projectStamp(folder: string): string
}

function fileStamp(path: string): string {
  try {
    const stat = statSync(path)
    return `${stat.mtimeMs}:${stat.size}`
  } catch {
    return 'none'
  }
}

/** The lists as the runner keeps them: its config.json and the project's `.nexgile/browser.json`. */
export async function storedSitePolicySource(configDir: string): Promise<SitePolicySource> {
  const [{ getBrowserSitePolicy }, approval] = await Promise.all([
    import('@nexgile/shared/config/storage'),
    import('@nexgile/shared/config/browser-project-approval'),
  ])
  const configFile = join(configDir, 'config.json')
  return {
    settings: () => getBrowserSitePolicy(),
    settingsStamp: () => fileStamp(configFile),
    projectRules: (folder) => approval.browserProjectSiteRules(folder),
    // The approvals live in config.json, so its stamp covers them
    projectStamp: (folder) => `${approval.browserProjectFilePaths(folder).map(fileStamp).join('|')}|${fileStamp(configFile)}`,
  }
}

/** No site rules: every site opens (unit tests, a runner whose lists cannot be read). */
export const NO_SITE_RULES: SitePolicySource = {
  settings: () => ({ allowList: [], blockList: [] }),
  settingsStamp: () => '',
  projectRules: () => ({ allow: [], block: [] }),
  projectStamp: () => '',
}

export class BrowserSitePolicyCheck {
  private settings: { stamp: string; stored: BrowserSitePolicy; compiled: CompiledSitePolicy } | null = null
  private readonly projects = new Map<string, { stamp: string; policy: CompiledSitePolicy }>()

  constructor(private readonly source: SitePolicySource, private readonly log: BrowserHostLog) {}

  private settingsPolicy(): { stored: BrowserSitePolicy; compiled: CompiledSitePolicy } {
    const stamp = this.source.settingsStamp()
    if (this.settings?.stamp !== stamp) {
      let stored: BrowserSitePolicy = { allowList: [], blockList: [] }
      try {
        stored = this.source.settings()
      } catch (error) {
        this.log.warn(`[browser-host] could not read the site policy: ${error instanceof Error ? error.message : String(error)}`)
      }
      this.settings = { stamp, stored, compiled: compileBrowserSitePolicy(stored) }
      this.projects.clear()
    }
    return this.settings
  }

  /** Settings' lists plus the project folder's rules. */
  policyFor(folder: string | null): CompiledSitePolicy {
    const base = this.settingsPolicy()
    if (!folder) return base.compiled
    const stamp = `${this.source.projectStamp(folder)}|${this.settings?.stamp}`
    const cached = this.projects.get(folder)
    if (cached?.stamp === stamp) return cached.policy
    let policy = base.compiled
    try {
      const rules = this.source.projectRules(folder)
      if (rules.allow.length > 0 || rules.block.length > 0) {
        policy = compileBrowserSitePolicy({
          allowList: base.stored.allowList.length > 0 ? [...base.stored.allowList, ...rules.allow] : [],
          blockList: [...base.stored.blockList, ...rules.block],
        })
      }
    } catch (error) {
      this.log.warn(`[browser-host] could not read a project's .nexgile/browser.json: ${error instanceof Error ? error.message : String(error)}`)
    }
    this.projects.set(folder, { stamp, policy })
    return policy
  }

  /** Whether the browser may open `url` for a session of `folder`'s project. */
  decide(url: string, folder: string | null): SitePolicyDecision {
    return evaluateSitePolicy(url, this.policyFor(folder))
  }
}
