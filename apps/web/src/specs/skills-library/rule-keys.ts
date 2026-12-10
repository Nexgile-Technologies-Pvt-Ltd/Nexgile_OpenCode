/**
 * The words of each Skills Library bundle rule (SAG-03 step 2: `details.rule` of a 422 `bundle_invalid`), for the
 * library's pages and for the web host's Publish to organisation (`host/methods/skill-publish.ts`). No React and no
 * page code, so the workspace page's chunk can take it.
 */
import type { LibraryBundleRuleName } from '@nexgile/platform-client'

/** The rule a refused bundle broke (`details.rule` of 422 `bundle_invalid`). */
export const RULE_KEYS: Record<LibraryBundleRuleName, string> = {
  tar: 'specs.skillsLibrary.rules.tar',
  symlink: 'specs.skillsLibrary.rules.symlink',
  file_type: 'specs.skillsLibrary.rules.fileType',
  path: 'specs.skillsLibrary.rules.path',
  skill_md: 'specs.skillsLibrary.rules.skillMd',
  name_mismatch: 'specs.skillsLibrary.rules.nameMismatch',
  too_many_files: 'specs.skillsLibrary.rules.tooManyFiles',
  too_large: 'specs.skillsLibrary.rules.tooLarge',
  secret: 'specs.skillsLibrary.rules.secret',
}

export function isBundleRule(value: unknown): value is LibraryBundleRuleName {
  return typeof value === 'string' && Object.hasOwn(RULE_KEYS, value)
}
