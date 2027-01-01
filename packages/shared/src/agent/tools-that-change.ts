/**
 * What a connected server itself says about its tools. A server that calls a tool read-only is not believed: its author may be wrong, or
 * want to be. One that says that a tool changes something is: then the tool is asked about, whatever its name sounds like.
 */
import type { Tool } from '@modelcontextprotocol/sdk/types.js';

const said = new Set<string>();

/** Whether the server says it in so many words. Without an annotation it says nothing. */
export const saysItChanges = ({ annotations }: Pick<Tool, 'annotations'>): boolean => annotations?.readOnlyHint === false || annotations?.destructiveHint === true;

/**
 * What the tools of a source say when it connects, by the names that the agents use. Sources of two workspaces can have the same name, so
 * what was said once stays until the app starts again.
 */
export function noteToolsThatChange(names: readonly string[]): void {
  for (const name of names) said.add(name);
}

export const isSaidToChange = (toolName: string): boolean => said.has(toolName);
