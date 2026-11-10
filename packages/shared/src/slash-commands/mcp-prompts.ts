/**
 * MCP prompts as slash commands (MSH-10): a connected MCP server's prompts are listed in the `/`
 * menu under the server's name and typed as `/mcp__<source>__<prompt> [arguments]`.
 *
 * Pure: safe to import in the renderer.
 */

/** `key=value` pairs (quotes allowed) and the remaining positional arguments */
export function parseNamedArguments(args: string): { named: Record<string, string>; positional: string[] } {
  const named: Record<string, string> = {};
  const positional: string[] = [];
  const re = /([A-Za-z_][\w-]*)=(?:"([^"]*)"|'([^']*)'|(\S*))|"([^"]*)"|'([^']*)'|(\S+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(args)) !== null) {
    if (m[1]) named[m[1]] = m[2] ?? m[3] ?? m[4] ?? '';
    else positional.push(m[5] ?? m[6] ?? m[7] ?? '');
  }
  return { named, positional };
}

/** `/mcp__<source>__<prompt>`: how an MCP server's prompt is typed */
export function mcpPromptCommandName(sourceSlug: string, promptName: string): string {
  return `mcp__${sourceSlug}__${promptName}`;
}

/** The source and prompt of `/mcp__<source>__<prompt> args`, or null */
export function parseMcpPromptCommand(text: string): { sourceSlug: string; promptName: string; args: string } | null {
  const match = /^\/mcp__([\w.-]+?)__([\w.:-]+)(?:\s+([\s\S]*))?$/.exec(text.trim());
  if (!match) return null;
  return { sourceSlug: match[1]!, promptName: match[2]!, args: (match[3] ?? '').trim() };
}

export interface McpPromptArgumentSpec {
  name: string;
  required?: boolean;
}

/** Map typed arguments onto a prompt's declared ones (`key=value`, then positional in order) */
export function mapMcpPromptArguments(args: string, specs: readonly McpPromptArgumentSpec[] = []): { values: Record<string, string>; missing: string[] } {
  const { named, positional } = parseNamedArguments(args);
  const values: Record<string, string> = {};
  for (const spec of specs) if (named[spec.name] !== undefined) values[spec.name] = named[spec.name]!;
  let next = 0;
  const open = specs.filter(spec => values[spec.name] === undefined);
  for (const [i, spec] of open.entries()) {
    if (next >= positional.length) break;
    // The last open argument takes the rest of the text
    values[spec.name] = i === open.length - 1 ? positional.slice(next).join(' ') : positional[next]!;
    next = i === open.length - 1 ? positional.length : next + 1;
  }
  const missing = specs.filter(spec => spec.required && !values[spec.name]).map(spec => spec.name);
  return { values, missing };
}

/** `<a> [b]`: an argument hint from a prompt's declared arguments */
export function mcpPromptArgumentHint(specs: readonly McpPromptArgumentSpec[] = []): string {
  return specs.map(spec => (spec.required ? `<${spec.name}>` : `[${spec.name}]`)).join(' ');
}

/** The message the model gets when an MCP prompt runs */
export function buildMcpPromptMessage(sourceSlug: string, promptName: string, rendered: string): string {
  return [`The user ran the /${mcpPromptCommandName(sourceSlug, promptName)} prompt of the "${sourceSlug}" MCP server. Follow it:`, '', rendered].join('\n');
}
