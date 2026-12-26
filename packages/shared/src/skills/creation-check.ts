/** Checks only newly authored skills; existing skills keep their loading rules. */
import { join, resolve } from 'node:path';
import { isFolderTrusted } from '../config/trusted-folders.ts';
import { discoverCommandFiles } from '../slash-commands/commands.ts';
import { isWindowsDeviceName } from '../slash-commands/command-names.ts';
import { isReservedSlashCommandName } from '../slash-commands/editor-commands.ts';
import { skillOverrideResolver } from './override-store.ts';
import { currentSkillsPolicy } from './policy-state.ts';
import { globalNexgileSkillsDir, invalidateSkillsCache, loadSkillBySlug } from './storage.ts';

export function checkSkillCreation(input: {
  workspaceRoot: string;
  workingDirectory?: string;
  skillSlug: string;
  skillPath: string;
  saved: boolean;
}): string[] {
  const { workspaceRoot, workingDirectory, skillSlug, saved } = input;
  const path = resolve(input.skillPath);
  const targets = [
    { path: join(globalNexgileSkillsDir(), skillSlug, 'SKILL.md'), rank: 1 },
    { path: join(workspaceRoot, 'skills', skillSlug, 'SKILL.md'), rank: 2 },
    ...(workingDirectory ? [{ path: join(workingDirectory, '.nexgile', 'skills', skillSlug, 'SKILL.md'), rank: 3 }] : []),
  ];
  const target = targets.find(t => resolve(t.path) === path);
  if (!target) return ['Use the current project, workspace, or global Nexgile skills folder.'];
  if (isReservedSlashCommandName(skillSlug)) return [`/${skillSlug} is a built-in command. Choose a different skill name.`];
  // Windows device names are invalid directories even when the slug otherwise passes.
  if (isWindowsDeviceName(skillSlug)) return ['This name is reserved by Windows. Choose a different skill name.'];
  const command = discoverCommandFiles({ projectRoot: workingDirectory }).find(c => !c.unused && c.name.toLowerCase() === skillSlug);
  if (command) return [`/${skillSlug} already runs a command from ${command.path}. Choose a different skill name.`];
  const policy = currentSkillsPolicy();
  if (policy.failedClosed) return ['The skills policy could not be read. Creation cannot be verified.'];
  if (policy.isForbidden(skillSlug)) return ['This skill name is blocked by the skills policy.'];
  if (target.rank === 3 && !policy.allowProjectSkills) return ['Project skills are disabled by the skills policy.'];
  if (target.rank === 3 && !isFolderTrusted(workingDirectory!)) return ['Trust this project folder before creating a project skill.'];
  if (skillOverrideResolver(workspaceRoot)(skillSlug) === 'off') return ['This skill is switched off in Settings → Skills. Enable it or choose a different name.'];
  invalidateSkillsCache();
  const loaded = loadSkillBySlug(workspaceRoot, skillSlug, workingDirectory);
  const loadedPath = loaded ? resolve(join(loaded.path, 'SKILL.md')) : undefined;
  if (saved) {
    if (!loaded) return ['The saved file is not available through the skill loader. Check Settings → Skills → Problems.'];
    if (loadedPath !== path) return [`Another skill takes precedence: ${loadedPath}. Choose a different name; the new file is not the active skill.`];
  } else if (loaded && loadedPath !== path) {
    const rank = { builtin: -1, plugin: 0, global: 1, workspace: 2, project: 3, org: 4 }[loaded.source];
    if (rank > target.rank) return [`Another skill takes precedence: ${loadedPath}. Choose a different name or location.`];
  }
  return [];
}
