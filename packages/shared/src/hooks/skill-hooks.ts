/**
 * Hooks in skills (MSH-16): a skill's front matter may declare hooks in Claude
 * Code's shape. They are registered for a session when the skill is used (a
 * `[skill:…]` mention, or the agent reading its SKILL.md) and run from then
 * until the session ends, as Claude Code's skill hooks do. Each is named
 * `<skill>/claude-<event>-<group>-<handler>`; `once: true` removes one after
 * its first successful run.
 *
 * A project skill's hooks are project hooks: they need the folder's trust and
 * the user's approval (listed in Review Workspace Hooks, MSH-15). A skill of
 * the user's own (global, workspace) or of an installed plugin needs nothing
 * more than its use.
 */

import { currentSkillsPolicy } from '../skills/policy-state.ts';
import { join } from 'node:path';
import type { LoadedSkill } from '../skills/types.ts';
import { loadSkillsFromDir, PROJECT_AGENT_SKILLS_DIR } from '../skills/storage.ts';
import { parseClaudeHooksObject, type ClaudeHooksParseResult } from './claude-format.ts';

/** The hooks a skill declares (none when its front matter has no `hooks`). */
export function loadSkillHooks(skill: LoadedSkill): ClaudeHooksParseResult {
  const hooks = skill.metadata.hooks;
  if (!hooks) return { hooks: [], issues: [] };
  return parseClaudeHooksObject({ hooks }, {
    scope: skill.source === 'project' ? 'project' : 'global',
    filePath: join(skill.path, 'SKILL.md'),
    idPrefix: `${skill.slug}/`,
    origin: { skill: skill.slug, ...(skill.pluginName ? { plugin: skill.pluginName } : {}) },
    allowOnce: true,
  });
}

/** The hooks of the project's own skills (`.agents/skills`), for approval. */
export function loadProjectSkillHooks(projectRoot: string): ClaudeHooksParseResult {
  const result: ClaudeHooksParseResult = { hooks: [], issues: [] };
  // The skills policy (SKL-04) can keep a repository's skills from loading: their hooks too
  if (!currentSkillsPolicy().allowProjectSkills) return result;
  let skills: LoadedSkill[] = [];
  try {
    skills = loadSkillsFromDir(join(projectRoot, PROJECT_AGENT_SKILLS_DIR), 'project');
  } catch {
    return result;
  }
  for (const skill of skills) {
    const loaded = loadSkillHooks(skill);
    result.hooks.push(...loaded.hooks);
    result.issues.push(...loaded.issues);
  }
  return result;
}
