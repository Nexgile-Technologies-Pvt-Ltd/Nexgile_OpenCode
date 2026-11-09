/**
 * plugin_validate handler — the last step of the "create plugin" flow (#62).
 *
 * The agent writes a plugin folder under {workspace}/plugins/{name}/ and calls
 * this tool. Validation and registration (creating the plugin's sources,
 * listing it in the app) live behind ctx.plugins in the backend.
 */

import type { SessionToolContext, PluginToolIssue } from '../context.ts';
import type { ToolResult } from '../types.ts';
import { errorResponse, successResponse } from '../response.ts';

export interface PluginValidateArgs {
  pluginName: string;
}

const NAME_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/;

export const PLUGINS_UNAVAILABLE = 'Plugins are not available in this session.';

function formatIssues(issues: PluginToolIssue[]): string {
  return issues.map(i => `- ${i.severity === 'error' ? 'Error' : 'Warning'} in ${i.file}: ${i.message}`).join('\n');
}

function list(label: string, items: string[]): string | null {
  return items.length > 0 ? `${label}: ${items.join(', ')}` : null;
}

export async function handlePluginValidate(ctx: SessionToolContext, args: PluginValidateArgs): Promise<ToolResult> {
  const name = (args.pluginName ?? '').trim();
  if (!NAME_PATTERN.test(name)) {
    return errorResponse(`Invalid plugin name "${name}". Use lowercase letters, digits and hyphens; it must match the folder name under plugins/.`);
  }
  if (!ctx.plugins) return errorResponse(PLUGINS_UNAVAILABLE);

  const result = await ctx.plugins.register(name);
  const issues = result.issues.length > 0 ? `\n\n${formatIssues(result.issues)}` : '';

  if (!result.success) {
    return errorResponse(`Plugin "${name}" is not valid (${result.path}). ${result.error ?? ''}${issues}\n\nFix the problems and call plugin_validate again.`);
  }

  const summary = result.summary
    ? [
        list('Skills', result.summary.skills),
        list('Commands', result.summary.commands),
        list('Agents', result.summary.agents),
        list('Sources', result.summary.sources),
        list('Activation keywords', result.summary.keywords),
      ].filter(Boolean).join('\n')
    : '';

  return successResponse(
    `Plugin "${name}" is valid and installed (${result.path}).${summary ? `\n\n${summary}` : ''}${issues}`,
  );
}
