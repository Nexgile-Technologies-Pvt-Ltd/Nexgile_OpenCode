/**
 * Where Settings → Skills keeps its choices (SKL-05): this machine's in the app's config.json,
 * this workspace's in the workspace's config.json, both as `skillOverrides` by skill slug.
 * See overrides.ts for what each state means.
 *
 * A choice for a skill that is not installed is kept (it may come back): the day it was first
 * seen missing goes in `skillOverridesMissingSince`, and after 90 days the choice is forgotten.
 */

import { currentSkillsPolicy } from './policy-state.ts';
import { loadStoredConfig, saveConfig } from '../config/storage/config-file.ts';
import { loadWorkspaceConfig, saveWorkspaceConfig } from '../workspaces/storage.ts';
import {
  SKILL_OVERRIDE_KEEP_DAYS,
  effectiveSkillOverride,
  readSkillOverrides,
  type SkillOverrideNotInstalled,
  type SkillOverrideScope,
  type SkillOverrideState,
  type SkillOverrides,
  type SkillOverridesView,
} from './overrides.ts';
import { dayBefore, localDay } from './usage.ts';

interface OverrideHolder {
  skillOverrides?: Record<string, SkillOverrideState>;
  skillOverridesMissingSince?: Record<string, string>;
}

function readMissingSince(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  return Object.fromEntries(
    Object.entries(raw as Record<string, unknown>).filter((entry): entry is [string, string] =>
      typeof entry[1] === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(entry[1])),
  );
}

/** This machine's choices. */
export function readMachineSkillOverrides(): SkillOverrides {
  return readSkillOverrides(loadStoredConfig()?.skillOverrides);
}

/** This workspace's choices (none without a workspace). */
export function readWorkspaceSkillOverrides(workspaceRootPath: string | undefined): SkillOverrides {
  if (!workspaceRootPath) return {};
  try {
    return readSkillOverrides(loadWorkspaceConfig(workspaceRootPath)?.skillOverrides);
  } catch {
    return {};
  }
}

/**
 * The choice for each skill in this workspace, read once: the workspace's, else this machine's,
 * else On. Read again for each message, so a change in Settings applies to running sessions.
 */
export function skillOverrideResolver(workspaceRootPath: string | undefined): (slug: string) => SkillOverrideState {
  const machine = readMachineSkillOverrides();
  const workspace = readWorkspaceSkillOverrides(workspaceRootPath);
  // A skill the organisation requires (SKL-04 `requiredSkills`) stays On whatever was chosen
  const policy = currentSkillsPolicy();
  return (slug) => (policy.isRequired(slug) ? 'on' : effectiveSkillOverride(slug, machine, workspace));
}

/** Change one scope's stored choices; `update` edits the holder in place. Returns false when it cannot be saved. */
function updateScope(scope: SkillOverrideScope, workspaceRootPath: string | undefined, update: (holder: OverrideHolder) => void): boolean {
  if (scope === 'machine') {
    const config = loadStoredConfig();
    if (!config) return false;
    update(config);
    if (config.skillOverrides && Object.keys(config.skillOverrides).length === 0) delete config.skillOverrides;
    if (config.skillOverridesMissingSince && Object.keys(config.skillOverridesMissingSince).length === 0) delete config.skillOverridesMissingSince;
    saveConfig(config);
    return true;
  }
  if (!workspaceRootPath) return false;
  const config = loadWorkspaceConfig(workspaceRootPath);
  if (!config) return false;
  update(config);
  if (config.skillOverrides && Object.keys(config.skillOverrides).length === 0) delete config.skillOverrides;
  if (config.skillOverridesMissingSince && Object.keys(config.skillOverridesMissingSince).length === 0) delete config.skillOverridesMissingSince;
  saveWorkspaceConfig(workspaceRootPath, config);
  return true;
}

/**
 * Keep a choice for a skill in one scope, or forget it there (`null`). On is the default, so
 * On is stored only where it must win over another choice (this workspace's On over this
 * machine's Off). Throws when the scope cannot be saved.
 */
export function setSkillOverride(
  scope: SkillOverrideScope,
  name: string,
  state: SkillOverrideState | null,
  workspaceRootPath?: string,
): void {
  const slug = name.trim();
  if (!slug) throw new Error('A skill name is required');
  const machine = readMachineSkillOverrides();
  const keepOn = scope === 'workspace' && state === 'on' && (machine[slug] ?? 'on') !== 'on';
  const saved = updateScope(scope, workspaceRootPath, (holder) => {
    const overrides = { ...readSkillOverrides(holder.skillOverrides) };
    const missingSince = readMissingSince(holder.skillOverridesMissingSince);
    if (state === null || (state === 'on' && !keepOn)) delete overrides[slug];
    else overrides[slug] = state;
    delete missingSince[slug];
    holder.skillOverrides = overrides;
    holder.skillOverridesMissingSince = missingSince;
  });
  if (!saved) {
    throw new Error(scope === 'machine'
      ? 'Cannot save the skill choice: config.json is not initialized'
      : 'Cannot save the skill choice: the workspace has no config.json');
  }
}

/**
 * Both scopes' choices, after settling the ones for skills that are not installed: each gets the
 * day it was first seen missing, is forgotten 90 days after that, and is kept as it was when its
 * skill is back.
 */
export function getSkillOverridesView(
  workspaceRootPath: string | undefined,
  installed: ReadonlySet<string>,
  now: Date = new Date(),
): SkillOverridesView {
  const today = localDay(now);
  const expiredBefore = dayBefore(today, SKILL_OVERRIDE_KEEP_DAYS);
  const notInstalled: SkillOverrideNotInstalled[] = [];

  const settle = (scope: SkillOverrideScope, holder: OverrideHolder | null | undefined): { overrides: SkillOverrides; changed: boolean } => {
    const overrides = readSkillOverrides(holder?.skillOverrides);
    const missingSince = readMissingSince(holder?.skillOverridesMissingSince);
    let changed = false;
    for (const [name, state] of Object.entries(overrides)) {
      if (installed.has(name)) {
        if (missingSince[name]) { delete missingSince[name]; changed = true; }
        continue;
      }
      const since = missingSince[name] ?? today;
      if (!missingSince[name]) { missingSince[name] = today; changed = true; }
      if (since < expiredBefore) {
        delete overrides[name];
        delete missingSince[name];
        changed = true;
        continue;
      }
      notInstalled.push({ name, scope, state, missingSince: since });
    }
    for (const name of Object.keys(missingSince)) {
      if (!(name in overrides)) { delete missingSince[name]; changed = true; }
    }
    if (changed && holder) {
      holder.skillOverrides = overrides;
      holder.skillOverridesMissingSince = missingSince;
    }
    return { overrides, changed };
  };

  let machine: SkillOverrides = {};
  try {
    const config = loadStoredConfig();
    const settled = settle('machine', config);
    machine = settled.overrides;
    if (settled.changed && config) updateScope('machine', undefined, (holder) => {
      holder.skillOverrides = config.skillOverrides;
      holder.skillOverridesMissingSince = config.skillOverridesMissingSince;
    });
  } catch {
    machine = readMachineSkillOverrides();
  }

  let workspace: SkillOverrides = {};
  if (workspaceRootPath) {
    try {
      const config = loadWorkspaceConfig(workspaceRootPath);
      const settled = settle('workspace', config);
      workspace = settled.overrides;
      if (settled.changed && config) updateScope('workspace', workspaceRootPath, (holder) => {
        holder.skillOverrides = config.skillOverrides;
        holder.skillOverridesMissingSince = config.skillOverridesMissingSince;
      });
    } catch {
      workspace = readWorkspaceSkillOverrides(workspaceRootPath);
    }
  }

  notInstalled.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : a.scope < b.scope ? -1 : 1));
  return { machine, workspace, notInstalled };
}

/** The skills with the choice that holds for each (`overrideState`), as the app shows them. */
export function annotateSkillOverrides<T extends { slug: string }>(skills: readonly T[], workspaceRootPath: string | undefined): Array<T & { overrideState: SkillOverrideState }> {
  const stateOf = skillOverrideResolver(workspaceRootPath);
  return skills.map(skill => ({ ...skill, overrideState: stateOf(skill.slug) }));
}
