import type { ToolDefinition } from '@earendil-works/pi-coding-agent';

/**
 * Pi says of a command's `timeout` that there is none without it. Here the user's own limit holds in any case (`agent/core/command-timeout.ts`), and a longer one is cut to it. The limit itself is
 * in "## Environment" of the system prompt, because it can change while a chat runs.
 */
export const TIME_LIMIT_ADVICE = 'Timeout in seconds (optional). It can only be shorter than the limit for shell commands that the Environment section names, not longer.';

export function withTimeLimitAdvice(tool: ToolDefinition<any, any>): ToolDefinition<any, any> {
  const { properties } = tool.parameters;
  if (tool.name !== 'bash' || !properties?.timeout) return tool;
  return { ...tool, parameters: { ...tool.parameters, properties: { ...properties, timeout: { ...properties.timeout, description: TIME_LIMIT_ADVICE } } } };
}
