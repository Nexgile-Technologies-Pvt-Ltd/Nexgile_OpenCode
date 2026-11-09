/**
 * plugin_validate handler — the last step of the "create plugin" flow (#62).
 *
 * The agent writes a plugin folder under {workspace}/plugins/{name}/ and calls
 * this tool. Validation and registration (creating the plugin's sources,
 * listing it in the app) live behind ctx.plugins in the backend.
 */

import type { SessionToolContext, PluginToolIssue, PluginToolSecurity } from '../context.ts';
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

const MAX_LISTED_FINDINGS = 20;

/** What the security scan found, for the agent (#66) */
function formatSecurity(security: PluginToolSecurity | undefined): string {
  if (!security || security.findings.length === 0) return '';
  const lines = security.findings.slice(0, MAX_LISTED_FINDINGS)
    .map(f => `- [${f.severity}] ${f.file}${f.line ? `:${f.line}` : ''}: ${f.message}`);
  if (security.findings.length > MAX_LISTED_FINDINGS) lines.push(`- … and ${security.findings.length - MAX_LISTED_FINDINGS} more`);
  let note = '';
  if (security.blockedByPolicy) {
    note = 'The plugin is turned off: the scan found critical issues and the organization\'s policy does not allow turning it on. Remove the flagged content and call plugin_validate again.';
  } else if (security.pendingReview) {
    note = 'The plugin is installed but turned off until the user reviews these findings in Settings → Plugins. Tell the user. If a finding is a mistake in the plugin, fix it and call plugin_validate again.';
  }
  return `\n\nSecurity scan:\n${lines.join('\n')}${note ? `\n\n${note}` : ''}`;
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

  const pending = !!result.security?.pendingReview;
  return successResponse(
    `Plugin "${name}" is valid and ${pending ? 'installed, pending the user\'s security review' : 'installed'} (${result.path}).${summary ? `\n\n${summary}` : ''}${issues}${formatSecurity(result.security)}`,
  );
}
