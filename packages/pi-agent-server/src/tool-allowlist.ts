/**
 * The `tools` allowlist a Pi session is created with (Load tools when needed, MCP-09).
 *
 * The SDK keeps an `mcp__` tool registered only when the list matches it, and a plain name in the
 * list is also an initially active tool, which declares it to the model. A deferred tool therefore
 * goes in as a pattern (`<name>*`): patterns match for registration, are never looked up as
 * active names, and a match activates only `direct` tools. `tool_search` (the SDK's tool-search
 * extension, registered inactive) is named so it is declared, and loads the deferred tools the
 * model asks for. Every tool the session has is in the list, so a pattern's wider match changes
 * nothing.
 */

export const TOOL_SEARCH_TOOL_NAME = 'tool_search';

export function buildToolAllowlist(toolNames: readonly string[], deferredNames: ReadonlySet<string>): string[] {
  const list = toolNames.map(name => deferredNames.has(name) ? `${name}*` : name);
  if (toolNames.some(name => deferredNames.has(name))) list.push(TOOL_SEARCH_TOOL_NAME);
  return list;
}
