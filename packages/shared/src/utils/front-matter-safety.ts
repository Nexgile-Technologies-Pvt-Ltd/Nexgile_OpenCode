/**
 * gray-matter, which reads the front matter of skills, custom agents, modes, commands and plugin files, evaluates
 * front matter that starts with `---js` or `---javascript` as JavaScript (its `javascript` engine calls `eval`), so
 * reading a repository's `SKILL.md` can run code in the process that reads it. `refuseScriptFrontMatter()` replaces
 * that engine for the whole process: such front matter then fails to parse, which every reader already handles as
 * a file that does not load. YAML (`js-yaml`'s safe loader) and JSON front matter are unchanged.
 *
 * The cloud runner calls it at start (RUN-05): a trusted repository's files load inside the engine process, which
 * holds the runner's own credentials, and trust must never run code that RUN-09's sandbox does not see.
 */
import { createRequire } from 'node:module'
import { SCRIPT_FRONT_MATTER_REFUSED } from '@nexgile/session-tools-core/front-matter'

export { SCRIPT_FRONT_MATTER_REFUSED }

let refused = false

/** Turns gray-matter's JavaScript engine off for every caller in this process. Idempotent. */
export function refuseScriptFrontMatter(): void {
  if (refused) return
  // The engines object gray-matter copies into each call's options (`lib/defaults.js`); a caller's own
  // `engines` option would still win, and no reader in this repository passes one.
  const engines = createRequire(import.meta.url)('gray-matter/lib/engines') as Record<string, unknown>
  const refuse = {
    parse(): never {
      throw new SyntaxError(SCRIPT_FRONT_MATTER_REFUSED)
    },
    stringify(): never {
      throw new Error(SCRIPT_FRONT_MATTER_REFUSED)
    },
  }
  engines.javascript = refuse
  engines.js = refuse
  refused = true
}

export function scriptFrontMatterRefused(): boolean {
  return refused
}
