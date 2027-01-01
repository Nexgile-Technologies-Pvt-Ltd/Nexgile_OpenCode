/**
 * Placeholders in the modes' texts for files the app ships (as in the Coding Agent's
 * `src/core/prompts/prompt-placeholders.ts`): the spec audit script that Spec Bootstrap and
 * Spec Sync run, and the Mermaid runtime DB Architect and Code Architect copy beside the
 * diagram pages they write. When a mode's prompt is built, each placeholder becomes the
 * absolute path of the shipped copy, so no placeholder reaches the model verbatim.
 *
 * The app ships the script in `resources/modes/spec-audit.mjs` (copied from the Coding
 * Agent's `scripts/spec-audit.mjs`) and the runtime in `resources/vendor/mermaid.min.js`
 * (copied from the `mermaid` package by `apps/electron/scripts/copy-assets.ts`).
 *
 * Node only.
 */

import { existsSync } from '../utils/guarded-fs.ts';
import { join } from 'node:path';
import { getBundledAssetsDir } from '../utils/paths.ts';
import { SPEC_AUDIT_SCRIPT_PLACEHOLDER } from './prompts/spec-architect-prompt.ts';

export { SPEC_AUDIT_SCRIPT_PLACEHOLDER };

/** Written in a mode's text where the Mermaid runtime's path belongs (Coding Agent `MERMAID_SCRIPT_PLACEHOLDER`). */
export const MERMAID_SCRIPT_PLACEHOLDER = '{{NEXGILE_MERMAID_SCRIPT}}';

/** Said instead of a path when no copy of the script is found (the Coding Agent's fallback). */
export const SPEC_AUDIT_SCRIPT_FALLBACK = 'scripts/spec-audit.mjs';

/** Said instead of a path when no copy of the runtime is found (the Coding Agent's fallback). */
export const MERMAID_SCRIPT_FALLBACK = 'dist/vendor/mermaid.min.js';

/** Where the audit script may be, best first: the shipped copy, then the source tree (development, run from the repository root). */
export function specAuditScriptCandidates(): string[] {
  const shipped = getBundledAssetsDir('modes');
  return [
    ...(shipped ? [join(shipped, 'spec-audit.mjs')] : []),
    join(process.cwd(), 'packages', 'agent-resources', 'resources', 'modes', 'spec-audit.mjs'),
  ];
}

/** Where the Mermaid runtime may be, best first: the shipped copy, then the installed package (development, run from the repository root). */
export function mermaidScriptCandidates(): string[] {
  const shipped = getBundledAssetsDir('vendor');
  return [
    ...(shipped ? [join(shipped, 'mermaid.min.js')] : []),
    join(process.cwd(), 'node_modules', 'mermaid', 'dist', 'mermaid.min.js'),
  ];
}

/**
 * The first candidate that exists, with forward slashes (which Node and every shell accept on
 * every platform, and no shell reads as an escape), or `fallback` when none does.
 */
export function locateFirst(candidates: readonly string[], fallback: string, exists: (path: string) => boolean = existsSync): string {
  for (const candidate of candidates) {
    try {
      if (exists(candidate)) return candidate.replace(/\\/g, '/');
    } catch {
      // an unreadable candidate: try the next one
    }
  }
  return fallback;
}

/**
 * The shipped files the modes' prompts point at (the spec audit script, the Mermaid runtime),
 * where they are on this machine. Reading them is in every session's scope: Code Architect copies
 * the runtime into the project, and in a dev or per-user install it lies in the home folder.
 */
export function shippedModeFiles(exists: (path: string) => boolean = existsSync): string[] {
  return [
    locateFirst(specAuditScriptCandidates(), '', exists),
    locateFirst(mermaidScriptCandidates(), '', exists),
  ].filter(Boolean);
}

/** `text` with every `placeholder` replaced; `replacement` is only called when there is one. */
function replaceAll(text: string, placeholder: string, replacement: () => string): string {
  // split/join rather than replace: a path may hold `$&` and the like
  return text.includes(placeholder) ? text.split(placeholder).join(replacement()) : text;
}

/**
 * `text` with both placeholders replaced by the shipped files' paths. Text without one is
 * returned unchanged. The paths are looked up each time (cheap, and a test or a rebuilt
 * `dist/` may move them).
 */
export function resolvePromptPlaceholders(
  text: string,
  paths: { specAuditScript?: string; mermaidScript?: string } = {},
): string {
  const withAudit = replaceAll(text, SPEC_AUDIT_SCRIPT_PLACEHOLDER, () =>
    paths.specAuditScript ?? locateFirst(specAuditScriptCandidates(), SPEC_AUDIT_SCRIPT_FALLBACK));
  return replaceAll(withAudit, MERMAID_SCRIPT_PLACEHOLDER, () =>
    paths.mermaidScript ?? locateFirst(mermaidScriptCandidates(), MERMAID_SCRIPT_FALLBACK));
}
