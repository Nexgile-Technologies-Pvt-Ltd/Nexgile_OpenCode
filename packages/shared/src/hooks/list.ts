/**
 * The hooks.json hooks of a project as the Hooks panel lists them (MSH-16):
 * what a new session would load, with each project hook's approval.
 */

import { isFolderTrusted } from '../config/trusted-folders.ts';
import { loadHooksJsonSnapshot } from './session.ts';
import { areProjectHooksNever, getHooksJsonApprovalState } from './trust.ts';
import type { HooksJsonListEntry } from './types.ts';
import type { HooksJsonHook, HooksJsonMatcher } from './hooks-file.ts';

function matcherText(matcher: HooksJsonMatcher): string | undefined {
  const parts = [
    matcher.tools?.length ? matcher.tools.join(', ') : '',
    matcher.subjects?.length ? matcher.subjects.join(', ') : '',
    matcher.paths?.length ? matcher.paths.join(', ') : '',
    matcher.modes?.length ? matcher.modes.join(', ') : '',
  ].filter(Boolean);
  return parts.length ? parts.join(' · ') : undefined;
}

/** What a hook does, as one line: its command, question, url or tool (MSH-13). */
export function hookActionText(hook: HooksJsonHook): string | undefined {
  switch (hook.type) {
    case 'command': return [hook.command, ...hook.args].filter(Boolean).join(' ');
    case 'http': return hook.url ? `POST ${hook.url}` : undefined;
    case 'mcp_tool': return hook.server && hook.tool ? `${hook.server} → ${hook.tool}` : undefined;
    default: return hook.prompt;
  }
}

export function listHooksJsonEntries(projectRoot: string, workspaceRoot?: string): HooksJsonListEntry[] {
  const trusted = isFolderTrusted(projectRoot);
  const never = trusted && areProjectHooksNever(projectRoot);
  return loadHooksJsonSnapshot(projectRoot, { projectTrusted: trusted, ...(workspaceRoot ? { workspaceRoot } : {}) }).hooks.map(loaded => {
    const { hook, origin, scope } = loaded;
    const matcher = matcherText(hook.matcher);
    const command = hookActionText(hook);
    let approval: HooksJsonListEntry['approval'];
    if (scope === 'project' && !loaded.untrusted) {
      try {
        approval = never ? 'never' : getHooksJsonApprovalState(projectRoot, loaded);
      } catch {
        approval = 'pending';
      }
    }
    return {
      key: `${scope}/${hook.id}`,
      id: hook.id,
      scope,
      event: hook.event,
      ...(hook.description ? { description: hook.description } : {}),
      filePath: loaded.filePath,
      enabled: hook.enabled,
      format: origin.format,
      type: hook.type,
      ...(origin.claudeEvent ? { claudeEvent: origin.claudeEvent } : {}),
      ...(origin.plugin ? { plugin: origin.plugin } : {}),
      ...(matcher ? { matcherText: matcher } : {}),
      ...(command ? { commandText: command.slice(0, 300) } : {}),
      ...(loaded.untrusted ? { untrusted: true } : {}),
      ...(approval ? { approval } : {}),
    };
  });
}
