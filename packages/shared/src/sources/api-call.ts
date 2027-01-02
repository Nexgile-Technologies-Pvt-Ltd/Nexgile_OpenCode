/**
 * The calls of an API source's tool, for everything that judges them. Each API source has one tool, `api_<slug>`, and an agent
 * knows it by the name the pool gives it: `mcp__<slug>__api_<slug>`. Both names mean the same call, and the method and the path
 * say what it does, not the name.
 */

/** The source whose API this tool calls, or null for any other tool, such as `api_delete_user` of an MCP server. */
export function apiSourceOf(toolName: string): string | null {
  if (toolName.startsWith('api_')) return toolName.slice('api_'.length) || null;
  if (!toolName.startsWith('mcp__')) return null;
  const separator = toolName.indexOf('__api_', 'mcp__'.length);
  const slug = separator === -1 ? '' : toolName.slice('mcp__'.length, separator);
  return slug && toolName.slice(separator + '__api_'.length) === slug ? slug : null;
}

export interface ApiCall {
  source: string;
  /** In capitals. Empty when the call names none: such a call is not sent, and nobody knows that it only reads. */
  method: string;
  /** As the call is sent, with the slash in front. */
  path: string;
}

export function apiCallOf(toolName: string, input: Record<string, unknown> | null | undefined): ApiCall | null {
  const source = apiSourceOf(toolName);
  if (source === null) return null;
  const method = typeof input?.method === 'string' ? input.method.trim().toUpperCase() : '';
  const path = typeof input?.path === 'string' ? input.path : '';
  return { source, method, path: path.startsWith('/') ? path : `/${path}` };
}

/** Whether a request with this method only reads, by convention. */
export const readsByMethod = (method: string): boolean => method === 'GET' || method === 'HEAD';

/**
 * Every spelling of a path that a server may take for the same one: as written, as it is sent (`#…` is not), and without what
 * most servers pay no attention to (the query, `%72` for `r`, a slash too many). What a rule refuses or asks about is looked for in each.
 */
export function spellingsOfApiPath(path: string): string[] {
  const spellings = [path];
  try {
    const sent = new URL(`http://api.invalid${path}`);
    const plain = plainAddress(sent.pathname);
    spellings.push(sent.pathname + sent.search, plain, plain.length > 1 ? plain.replace(/\/$/, '') : plain);
  } catch {
    // Not an address at all: the request fails too
  }
  return [...new Set(spellings)];
}

/**
 * Whether a path would become another one on its way: `/search/../users` is sent as `/users`, `/search/..%2Fusers` may be read so
 * by the server, a backslash is sent as a slash and a line break is left out. Such a call is not sent, so what was judged is what the server gets.
 */
export function leadsElsewhere(path: string): boolean {
  const ownPart = path.split(/[?#]/, 1)[0]!;
  // eslint-disable-next-line no-control-regex
  return /[\\\u0000-\u001f]/.test(ownPart) || withoutPercentSigns(ownPart).split(/[/\\]/).some(part => part === '.' || part === '..');
}

/** An address as most servers read it: no percent signs, no slash too many, and `..` followed. What stands behind `?` stays. */
export function plainAddress(address: string): string {
  const scheme = /^[a-z][a-z\d+.-]*:\/\//i.exec(address)?.[0] ?? '';
  const rest = address.slice(scheme.length);
  const end = rest.search(/[?#]/);
  const parts: string[] = [];
  withoutPercentSigns(end < 0 ? rest : rest.slice(0, end)).split(/[/\\]/).forEach((part, at, all) => {
    if (part === '..') { if (parts.length > 1 || (parts.length === 1 && parts[0] !== '')) parts.pop(); }
    else if (part !== '.' && (part !== '' || at === 0 || at === all.length - 1)) parts.push(part);
  });
  return scheme + parts.join('/') + (end < 0 ? '' : rest.slice(end));
}

/** The words of a call, and beside each address that is written otherwise the one it is for a server (`pulls/1/%6derge`, `pulls//1/merge`). */
export const withPlainAddresses = (words: readonly string[]): string[] =>
  words.flatMap(word => (/%[0-9a-f]{2}|\\|\/\/|\/\.{1,2}(?:[/?#]|$)/i.test(word) ? [word, plainAddress(word)] : [word]));

/** Without percent signs, also where they were put twice (`%252e`). */
export function withoutPercentSigns(text: string): string {
  let now = text;
  for (let round = 0; round < 3; round++) {
    const next = now.replace(/(?:%[0-9a-f]{2})+/gi, part => {
      try {
        return decodeURIComponent(part);
      } catch {
        return part;
      }
    });
    if (next === now) break;
    now = next;
  }
  return now;
}
