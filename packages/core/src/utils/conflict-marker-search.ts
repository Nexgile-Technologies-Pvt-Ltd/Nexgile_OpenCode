/** Recognize only the documented, standalone Git conflict-marker probe.
 * This deliberately excludes arbitrary grep searches, shell chains, redirects,
 * expansions and Git configuration overrides. Safe for browser-side history rendering.
 */
export function isConflictMarkerSearch(command: unknown): boolean {
  if (typeof command !== 'string' || /[\r\n]/.test(command)) return false;
  return /^git[ \t]+grep[ \t]+-n[ \t]+-I[ \t]+-e[ \t]+(?:"\^<<<<<<< "|'\^<<<<<<< ')[ \t]+-e[ \t]+(?:"\^>>>>>>> "|'\^>>>>>>> ')[ \t]+-e[ \t]+(?:"\^=======\$"|'\^=======\$')(?:[ \t]+--(?:[ \t]+(?:"[^"$`\r\n]+"|'[^'\r\n]+'|[A-Za-z0-9_./:\\-]+))+)?$/.test(command.trim());
}

/** Older Pi results have only the formatted text, not structured exit metadata.
 * Require the exact empty-output result so diagnostics never disappear from history.
 */
export function isEmptyConflictMarkerResult(toolName: unknown, input: unknown, output: unknown): boolean {
  return typeof toolName === 'string' && toolName.toLowerCase() === 'bash'
    && !!input && typeof input === 'object'
    && isConflictMarkerSearch((input as { command?: unknown }).command)
    && typeof output === 'string'
    && output.replace(/\r\n/g, '\n').trim() === '(no output)\n\nCommand exited with code 1';
}
