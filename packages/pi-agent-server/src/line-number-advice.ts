import type { ToolDefinition } from '@earendil-works/pi-coding-agent';

/**
 * Pi's `read` gives a file's text without line numbers, so a model that has to name a line counted it and was often a few
 * lines off. Numbers in the text would end up in edits; that they are missing, and who has them, is said instead.
 */
export const LINE_NUMBER_ADVICE = 'The text has no line numbers, and counting them goes wrong: before you name a line of it (file:line), look its number up with grep.';

export function withLineNumberAdvice(tool: ToolDefinition<any, any>): ToolDefinition<any, any> {
  return tool.name === 'read' ? { ...tool, description: `${tool.description} ${LINE_NUMBER_ADVICE}` } : tool;
}
