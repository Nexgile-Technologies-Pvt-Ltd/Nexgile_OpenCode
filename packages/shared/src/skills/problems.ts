/**
 * Skill problems (SKL-05, the Coding Agent's Settings → Skills → Problems): every skill folder
 * whose SKILL.md did not load, and why, with the line of a front matter error, plus the skills
 * a skill of the same name in a higher folder hides. Loading skips these silently, so this is
 * the one place a person sees them.
 *
 * The folders are the ones `loadAllSkills` reads: enabled plugins, global (`~/.agents/skills`, then
 * `~/.nexgile-opencode/skills`), the workspace's `skills`, and the folder's `.agents/skills`, then
 * `.nexgile/skills` (trusted folders only, NAM-06). After them the copies of the organisation's repositories (SKL-06).
 */

import { existsSync, readdirSync, statSync } from '../utils/guarded-fs.ts';
import { join } from 'path';
import matter from '@nexgile/session-tools-core/front-matter';
import { isFolderTrusted } from '../config/trusted-folders.ts';
import { getEnabledPluginSkillRoots } from '../plugins/roots.ts';
import { getWorkspaceSkillsPath } from '../workspaces/storage.ts';
import { listOrgSkillFolders } from './org-skills.ts';
import { globalSkillsDirs, isSkillForbiddenByPolicy, loadOrgSkills, projectSkillsDirs, withModeSkillsDirs } from './storage.ts';
import type { SkillSource } from './types.ts';
import type { SkillProblem } from './settings-view.ts';
import { readProjectText } from '../agent/core/project-files.ts';

export type { SkillProblem, SkillProblemReason } from './settings-view.ts';

interface SkillDir {
  dir: string;
  source: SkillSource;
}

/** The folders skills load from, lowest priority first (as `loadAllSkills`). */
export function skillDirsFor(workspaceRoot: string, projectRoot?: string): SkillDir[] {
  const dirs: SkillDir[] = [];
  try {
    for (const root of getEnabledPluginSkillRoots(workspaceRoot)) dirs.push({ dir: root.skillsDir, source: 'plugin' });
  } catch {
    // No plugins
  }
  // Each followed by its `skills-<mode>` folders (SKL-09), as loadAllSkills reads them
  for (const { dir } of withModeSkillsDirs(globalSkillsDirs())) dirs.push({ dir, source: 'global' });
  dirs.push({ dir: getWorkspaceSkillsPath(workspaceRoot), source: 'workspace' });
  if (projectRoot && isFolderTrusted(projectRoot)) for (const { dir } of withModeSkillsDirs(projectSkillsDirs(projectRoot))) dirs.push({ dir, source: 'project' });
  return dirs;
}

/** What is wrong with one SKILL.md's text, or null when it loads. */
export function checkSkillFileContent(content: string): Pick<SkillProblem, 'reason' | 'line' | 'details'> | null {
  if (content.trim() === '') return { reason: 'emptyFile', line: 1 };
  if (!/^﻿?---\s*(\r?\n|$)/.test(content)) return { reason: 'noFrontMatter', line: 1 };
  let data: Record<string, unknown>;
  try {
    data = matter(content).data as Record<string, unknown>;
  } catch (error) {
    const err = error as { reason?: string; message?: string; mark?: { line?: number } };
    const message = (err.reason ?? err.message ?? String(error)).split('\n')[0]!.trim();
    // The mark counts from the front matter's first line (0-based, after the opening ---)
    const line = typeof err.mark?.line === 'number' ? err.mark.line + 1 : undefined;
    return line !== undefined
      ? { reason: 'invalidYaml', line, details: { message } }
      : { reason: 'invalidYamlNoLine', line: 1, details: { message } };
  }
  const lineOf = (key: string) => {
    const index = content.split(/\r?\n/).findIndex(text => new RegExp(`^${key}\\s*:`).test(text));
    return index >= 0 ? index + 1 : 1;
  };
  if (data.name === undefined || data.name === null || data.name === '') return { reason: 'missingName', line: 1 };
  if (typeof data.name !== 'string') return { reason: 'nameNotText', line: lineOf('name') };
  if (data.description === undefined || data.description === null || data.description === '') return { reason: 'missingDescription', line: 1 };
  if (typeof data.description !== 'string') return { reason: 'descriptionNotText', line: lineOf('description') };
  return null;
}

/** What keeps the skill of one folder from loading, or null when it loads or has no SKILL.md. */
function folderProblem(folder: string, name: string, source: SkillSource): SkillProblem | null {
  const file = join(folder, 'SKILL.md');
  const base = { name, folder, file, source, severity: 'error' } as const;
  try {
    if (statSync(file).isDirectory()) return { ...base, reason: 'isFolder' };
    const problem = checkSkillFileContent(readProjectText(file));
    return problem ? { ...base, ...problem } : null;
  } catch (error) {
    return { ...base, reason: 'unreadable', details: { message: error instanceof Error ? error.message : String(error) } };
  }
}

/** The names of a skills folder's subfolders that hold a SKILL.md, in order; none for a folder that cannot be read. */
function skillFolderNames(dir: string): string[] {
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter(entry => entry.isDirectory() && !entry.name.startsWith('.') && existsSync(join(dir, entry.name, 'SKILL.md')))
      .map(entry => entry.name)
      .sort();
  } catch {
    return [];
  }
}

/**
 * The problems of every skill folder: errors first (each folder once), then the skills hidden by
 * a skill of the same name in a higher folder. Never throws.
 */
export function findSkillProblems(workspaceRoot: string, projectRoot?: string): SkillProblem[] {
  const problems: SkillProblem[] = [];
  const loadedBy = new Map<string, { folder: string; source: SkillSource }>();
  const hidden: SkillProblem[] = [];
  const seenPluginNames = new Set<string>();

  for (const { dir, source } of skillDirsFor(workspaceRoot, projectRoot)) {
    for (const name of skillFolderNames(dir)) {
      const folder = join(dir, name);
      const problem = folderProblem(folder, name, source);
      if (problem) {
        problems.push(problem);
        continue;
      }
      // Plugins: the first plugin with a name wins, as loadPluginSkills
      if (source === 'plugin') {
        if (seenPluginNames.has(name)) continue;
        seenPluginNames.add(name);
      }
      const earlier = loadedBy.get(name);
      if (earlier) {
        hidden.push({
          name,
          folder: earlier.folder,
          file: join(earlier.folder, 'SKILL.md'),
          source: earlier.source,
          severity: 'warning',
          reason: 'hiddenBy',
          details: { winnerFolder: folder },
        });
      }
      loadedBy.set(name, { folder, source });
    }
  }
  try {
    // The copies of the organisation's repositories (SKL-06): the person cannot see these folders themselves
    for (const { dir, org } of listOrgSkillFolders().folders) {
      for (const name of skillFolderNames(dir)) {
        const problem = folderProblem(join(dir, name), name, 'org');
        if (problem) problems.push({ ...problem, details: { ...problem.details, repository: org.library?.orgName ?? org.repository } });
      }
    }
    // An organisation skill ranks above all of the above: the one that would load is hidden
    for (const org of loadOrgSkills()) {
      const local = loadedBy.get(org.slug);
      if (!local || isSkillForbiddenByPolicy(org)) continue;
      hidden.push({
        name: org.slug,
        folder: local.folder,
        file: join(local.folder, 'SKILL.md'),
        source: local.source,
        severity: 'warning',
        reason: 'hiddenByOrg',
        details: { winnerFolder: org.path, repository: org.org?.repository ?? '' },
      });
    }
  } catch {
    // No organisation skills
  }
  return [...problems, ...hidden];
}
