/**
 * MCP prompts as slash commands (MSH-10): a connected MCP server's prompts are listed in the `/`
 * menu under the server's name and typed as `/mcp__<source>__<prompt> [arguments]`.
 *
 * Pure: safe to import in the renderer.
 */

/** Inside double quotes, `\"` is a quote and `\\` a backslash (any other backslash stays) */
function unescapeDoubleQuoted(value: string): string {
  return value.replace(/\\(["\\])/g, '$1');
}

/** `key=value` pairs (quotes allowed) and the remaining positional arguments */
export function parseNamedArguments(args: string): { named: Record<string, string>; positional: string[] } {
  const named: Record<string, string> = {};
  const positional: string[] = [];
  const re = /([A-Za-z_][\w-]*)=(?:"((?:[^"\\]|\\[\s\S])*)"|'([^']*)'|(\S*))|"((?:[^"\\]|\\[\s\S])*)"|'([^']*)'|(\S+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(args)) !== null) {
    if (m[1]) named[m[1]] = m[2] !== undefined ? unescapeDoubleQuoted(m[2]) : m[3] ?? m[4] ?? '';
    else positional.push(m[5] !== undefined ? unescapeDoubleQuoted(m[5]) : m[6] ?? m[7] ?? '');
  }
  return { named, positional };
}

/** A value as one argument word: bare when it is one, else double-quoted with `"` and `\` escaped */
export function quoteArgumentValue(value: string): string {
  if (value && !/[\s"'\\]/.test(value)) return value;
  return `"${value.replace(/(["\\])/g, '\\$1')}"`;
}

/**
 * The message that runs a prompt with `values` (MCP-08): `/mcp__<source>__<prompt> name="value" …`,
 * in the order the prompt declares its arguments. `parseMcpPromptCommand` + `mapMcpPromptArguments`
 * read it back to the same values.
 */
export function buildMcpPromptCommandText(sourceSlug: string, promptName: string, values: Record<string, string>, specs: readonly McpPromptArgumentSpec[] = []): string {
  const names = [...specs.map(spec => spec.name), ...Object.keys(values).filter(name => !specs.some(spec => spec.name === name))];
  const args = names.filter(name => values[name]).map(name => `${name}=${quoteArgumentValue(values[name]!)}`);
  return [`/${mcpPromptCommandName(sourceSlug, promptName)}`, ...args].join(' ');
}

/** What the `/` menu and the composer know of a source's prompts (`McpPromptGroup` in the protocol) */
export interface McpPromptGroupLike {
  sourceSlug: string;
  sourceName: string;
  prompts: Array<{ name: string; title?: string; description?: string; arguments?: Array<McpPromptArgumentSpec & { description?: string }> }>;
}

/**
 * A typed `/mcp__<source>__<prompt> …` whose prompt is known and lacks a required argument:
 * the composer asks for the arguments instead of sending (MCP-08). Null when the text is not
 * such a command, the prompt is unknown (the host then says why it could not run), or nothing
 * required is missing.
 */
export function mcpPromptMissingArguments<G extends McpPromptGroupLike>(text: string, groups: readonly G[]): { group: G; prompt: G['prompts'][number]; values: Record<string, string>; missing: string[] } | null {
  const command = parseMcpPromptCommand(text);
  if (!command) return null;
  const group = groups.find(g => g.sourceSlug === command.sourceSlug);
  const prompt = group?.prompts.find(p => p.name === command.promptName);
  if (!group || !prompt) return null;
  const { values, missing } = mapMcpPromptArguments(command.args, prompt.arguments ?? []);
  return missing.length > 0 ? { group, prompt, values, missing } : null;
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
