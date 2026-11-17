/** Fail-closed recognition for standalone search commands. No shell evaluation. */
export function isStandaloneSearch(command: unknown): boolean {
  if (typeof command !== 'string' || /[\r\n]/.test(command)) return false;
  const tokens: string[] = [];
  const token = /\s*(?:"([^"$`\\]*)"|'([^']*)'|([^\s"'`$;&|<>()\\]+))/gy;
  let offset = 0;
  while (offset < command.length) {
    if (!command.slice(offset).trim()) break;
    token.lastIndex = offset;
    const match = token.exec(command);
    if (!match) return false;
    tokens.push(match[1] ?? match[2] ?? match[3]!);
    offset = token.lastIndex;
    if (offset < command.length && !/\s/.test(command[offset]!)) return false;
  }
  const first = tokens.shift();
  if (first === 'git') {
    if (tokens.shift() !== 'grep') return false;
  } else if (first !== 'grep' && first !== 'rg') return false;
  // Quiet/suppressed diagnostics could hide an error behind empty output.
  return tokens.length > 0 && !tokens.some(t =>
    /^--(?:quiet|no-messages|help|version)(?:=|$)/.test(t)
    || /^-[^-]*[qs]/.test(t));
}

/** Legacy text is accepted only in the exact empty-output form, never with diagnostics. */
export function isEmptySearchResult(toolName: unknown, input: unknown, output: unknown): boolean {
  return typeof toolName === 'string' && toolName.toLowerCase() === 'bash'
    && !!input && typeof input === 'object'
    && isStandaloneSearch((input as { command?: unknown }).command)
    && typeof output === 'string'
    && output.replace(/\r\n/g, '\n').trim() === '(no output)\n\nCommand exited with code 1';
}
