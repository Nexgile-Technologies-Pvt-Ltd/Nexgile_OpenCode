/**
 * Site allow-list and block-list for the built-in browser (issue #16), stored in config.json as
 * `browserSitePolicy: { allowList: string[], blockList: string[] }`.
 */

import {
  normalizeBrowserSitePolicy,
  validateBrowserSitePolicy,
  type BrowserSitePolicy,
} from '../browser-site-policy.ts';
import { loadStoredConfig, saveConfig } from './config-file.ts';

/** The stored site policy; empty lists when none is set. */
export function getBrowserSitePolicy(): BrowserSitePolicy {
  const config = loadStoredConfig();
  return normalizeBrowserSitePolicy(config?.browserSitePolicy);
}

/**
 * Save the site policy. Throws (and saves nothing) when an entry is not a valid pattern, naming
 * each one. Removes the key when both lists are empty.
 */
export function setBrowserSitePolicy(policy: BrowserSitePolicy): BrowserSitePolicy {
  const normalized = normalizeBrowserSitePolicy(policy);
  const invalid = validateBrowserSitePolicy(normalized);
  if (invalid.length > 0) {
    const details = invalid.map((e) => `${e.list}-list "${e.raw}": ${e.error}`).join('; ');
    throw new Error(`Invalid site pattern${invalid.length > 1 ? 's' : ''}: ${details}`);
  }

  const config = loadStoredConfig();
  if (!config) throw new Error('App config is not initialized');

  if (normalized.allowList.length === 0 && normalized.blockList.length === 0) {
    delete config.browserSitePolicy;
  } else {
    config.browserSitePolicy = normalized;
  }
  saveConfig(config);
  return normalized;
}
