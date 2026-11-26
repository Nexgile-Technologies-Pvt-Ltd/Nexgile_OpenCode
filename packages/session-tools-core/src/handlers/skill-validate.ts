/**
 * Skill Validate Handler
 *
 * Validates a skill's SKILL.md file for correct format and required fields.
 * Resolves skills as the skill loader does: project (.nexgile, then .agents) > workspace > global
 * (the app config folder, then ~/.agents).
 *
 * The handler resolves the session's workingDirectory on demand from the
 * persisted session.jsonl header — no construction-time propagation needed.
 * If resolution fails, project-tier skills are silently skipped with a warning.
 */

import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import type { SessionToolContext } from '../context.ts';
import type { ToolResult } from '../types.ts';
import { errorResponse } from '../response.ts';
import { resolveSessionWorkingDirectory } from '../source-helpers.ts';
import {
  validateSlug,
  validateSkillContent,
  validateCreatedSkillContent,
  formatValidationResult,
} from '../validation.ts';

export interface SkillValidateArgs {
  skillSlug: string;
  skillPath?: string;
  content?: string;
}

/**
 * Where a skill's SKILL.md may be, highest priority first, in the skill loader's order (shared
 * `skills/storage.ts`: within a level the `.nexgile` folder wins a name, NAM-06). This package
 * cannot import that module, so the folders are named here; keep the two in step. Without the
 * `.nexgile` folders, a skill /create-skill had just written was "not found" and the agent wrote
 * a second copy to `.agents/skills`.
 */
export function skillMdCandidates(
  slug: string,
  { workingDirectory, workspacePath, configDir = globalConfigDir(), home = homedir() }: {
    workingDirectory: string | undefined
    workspacePath: string
    configDir?: string
    home?: string
  },
): Array<{ path: string; tier: string }> {
  const candidates: Array<{ path: string; tier: string }> = [];
  if (workingDirectory) {
    candidates.push({ path: join(workingDirectory, '.nexgile', 'skills', slug, 'SKILL.md'), tier: 'project' });
    candidates.push({ path: join(workingDirectory, '.agents', 'skills', slug, 'SKILL.md'), tier: 'project' });
  }
  candidates.push({ path: join(workspacePath, 'skills', slug, 'SKILL.md'), tier: 'workspace' });
  candidates.push({ path: join(configDir, 'skills', slug, 'SKILL.md'), tier: 'global' });
  candidates.push({ path: join(home, '.agents', 'skills', slug, 'SKILL.md'), tier: 'global' });
  return candidates;
}

/** The app's config folder, as shared `config/paths.ts` resolves it (`NEXGILE_CONFIG_DIR`, else `~/.nexgile-opencode`) */
function globalConfigDir(): string {
  return process.env.NEXGILE_CONFIG_DIR?.trim() || join(homedir(), '.nexgile-opencode');
}

/** The first SKILL.md that exists, or null. */
function resolveSkillMdPath(
  ctx: SessionToolContext,
  slug: string,
  workingDirectory: string | undefined
): { path: string; tier: string } | null {
  return skillMdCandidates(slug, { workingDirectory, workspacePath: ctx.workspacePath }).find(candidate => ctx.fs.exists(candidate.path)) ?? null;
}

/**
 * Handle the skill_validate tool call.
 *
 * 1. Validate slug format
 * 2. Resolve workingDirectory from ctx or session header (graceful fallback)
 * 3. Resolve SKILL.md where the skill loader looks (skillMdCandidates)
 * 4. Read and validate content (frontmatter + body)
 * 5. Return validation result with warnings if project tier was skipped
 */
export async function handleSkillValidate(
  ctx: SessionToolContext,
  args: SkillValidateArgs
): Promise<ToolResult> {
  const { skillSlug } = args;

  // Validate slug format first
  const slugResult = validateSlug(skillSlug);
  if (!slugResult.valid) {
    return {
      content: [{ type: 'text', text: formatValidationResult(slugResult) }],
      isError: true,
    };
  }

  // Resolve workingDirectory: ctx first (if factories ever populate it), then session header
  const workingDirectory = ctx.workingDirectory
    ?? resolveSessionWorkingDirectory(ctx.workspacePath, ctx.sessionId);

  // Creation must check the exact target, never a different copy with the same slug.
  if (args.content !== undefined && !args.skillPath) return errorResponse('content requires an absolute skillPath.');
  if (args.skillPath !== undefined) {
    if (!isAbsolute(args.skillPath)) return errorResponse('skillPath must be an absolute SKILL.md path.');
    const target = skillMdCandidates(skillSlug, { workingDirectory, workspacePath: ctx.workspacePath })
      .find(candidate => resolve(candidate.path) === resolve(args.skillPath!));
    if (!target) return errorResponse('skillPath must be this skill\'s SKILL.md in the current project, workspace, or global skills folder.');
    let content: string;
    try { content = args.content ?? ctx.fs.readFile(target.path); }
    catch (error) { return errorResponse(`Cannot read the saved skill: ${error instanceof Error ? error.message : String(error)}`); }
    const result = validateCreatedSkillContent(content, skillSlug);
    if (!result.valid) return errorResponse(formatValidationResult(result));
    if (!ctx.checkSkillCreation) return errorResponse('The file format is valid, but this host cannot verify skill availability. Creation is not yet verified.');
    try {
      const errors = await ctx.checkSkillCreation({ skillSlug, skillPath: target.path, workingDirectory, saved: args.content === undefined });
      if (errors.length) return errorResponse(errors.join('\n'));
    } catch (error) { return errorResponse(`Cannot verify skill availability: ${error instanceof Error ? error.message : String(error)}`); }
    return { content: [{ type: 'text', text: args.content === undefined
      ? `Saved skill validated and available as /${skillSlug}: ${target.path}`
      : `Skill draft and target validated: ${target.path}. Nothing was written. Show the draft and path and obtain approval before writing.` }] };
  }

  // Resolve SKILL.md where the skill loader looks
  const resolved = resolveSkillMdPath(ctx, skillSlug, workingDirectory);
  if (!resolved) {
    const searchedPaths = skillMdCandidates(skillSlug, { workingDirectory, workspacePath: ctx.workspacePath })
      .map(candidate => `  - ${candidate.path} (${candidate.tier})`)
      .join('\n');

    const warning = !workingDirectory
      ? '\n\nNote: Project-level skills (.nexgile/skills/, .agents/skills/) were not checked — working directory could not be resolved.'
      : '';

    return errorResponse(
      `SKILL.md not found for skill "${skillSlug}". Searched:\n${searchedPaths}${warning}\n\nCreate it with YAML frontmatter.`
    );
  }

  // Read and validate content
  let content: string;
  try {
    content = ctx.fs.readFile(resolved.path);
  } catch (e) {
    return errorResponse(
      `Cannot read file: ${e instanceof Error ? e.message : 'Unknown error'}`
    );
  }

  const result = validateSkillContent(content, skillSlug);
  const tierInfo = `Validated from ${resolved.tier} tier: ${resolved.path}`;
  const formatted = formatValidationResult(result);

  // If workingDirectory couldn't be resolved, warn that project tier was skipped
  const warnings: string[] = [];
  if (!workingDirectory) {
    warnings.push('Note: Project-level skills (.agents/skills/) were not checked — working directory could not be resolved.');
  }
  const warningText = warnings.length > 0 ? '\n\n' + warnings.join('\n') : '';

  return {
    content: [{ type: 'text', text: `${tierInfo}\n\n${formatted}${warningText}` }],
    isError: !result.valid, // warnings don't make it an error
  };
}
