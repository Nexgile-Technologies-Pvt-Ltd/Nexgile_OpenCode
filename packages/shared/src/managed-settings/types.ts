/**
 * Managed settings (issue #79, E12-1; CW-71, KR-95, KR-133).
 *
 * An organization sets these with MDM on macOS, Group Policy on Windows, or a
 * policy file on Linux. They take precedence over the user's own settings:
 * the matching controls in Settings are locked and show "Managed by your
 * organization". Browser-safe: no Node imports, so the renderer can use the
 * matchers too.
 */

import type { PermissionMode } from '../agent/mode-types.ts';
import type { ManagedSkillsPolicy } from '../skills/skills-policy.ts';
import type { ManagedArtifactsPolicy } from '../artifacts/policy.ts';

/** Update channels the app can follow. */
export type UpdateChannel = 'stable' | 'beta';
export const UPDATE_CHANNELS: readonly UpdateChannel[] = ['stable', 'beta'] as const;

/** Who puts new versions on the computer: the app itself, or the organization's own software distribution (`off`). */
export type AppUpdates = 'automatic' | 'off';

/** One team steering file pushed by the organization. */
export interface ManagedSteeringDocument {
  /** Steering name (`#name`); front matter `name` wins over it. */
  name: string;
  /** Full Markdown text, front matter included. */
  content: string;
}

/** The supported policy keys, after validation. Absent keys are not managed. */
export interface ManagedSettings {
  /** Permission mode new sessions start in (overrides workspace and app defaults). */
  defaultPermissionMode?: PermissionMode;
  /**
   * `false`: nothing runs with Bypass permissions. A chat, a task, an automation or an agent that asks for it
   * runs in Auto, where a reviewer checks each action that leaves the chat's folders.
   */
  allowBypassPermissions?: boolean;
  /** `false`: nobody lets the cloud use folders of this computer (CLI-7). */
  allowCloudFolders?: boolean;
  /** The highest level that anything runs at (CTL-6). What asks for a higher one runs at this one. */
  highestPermissionMode?: PermissionMode;
  /** Model ids (globs, `*` = any characters) the app may use. Empty list = no model. */
  allowedModels?: string[];
  /**
   * MCP servers the app may start. Each entry is a glob matched against the
   * server's name or slug, its URL or its command line; prefix it with
   * `name:`, `url:` or `command:` to match only that field.
   */
  allowedMcpServers?: string[];
  /** Team steering written into the policy itself. */
  teamSteering?: ManagedSteeringDocument[];
  /** Steering files or folders of `*.md` files the organization deployed. */
  teamSteeringPaths?: string[];
  /** Update channel the app follows. */
  updateChannel?: UpdateChannel;
  /**
   * `off`: the app never looks for, downloads or installs a version, also not when asked, because the
   * organization installs each version itself (Intune, Configuration Manager, Jamf, a package repository).
   */
  appUpdates?: AppUpdates;
  /**
   * The organisation's skills policy (SKL-04): the Coding Agent's
   * `skills-policy.json` object. A value that cannot be used fails closed.
   */
  skillsPolicy?: ManagedSkillsPolicy;
  /**
   * The organisation's artifacts policy (ART-37): `enabled`, `autoCreate`, `allowedTypes`,
   * `export.enabled`, `export.formats`, `publishToClaude`, `renderCheck`, `capabilities`,
   * `retentionDays`. Also read from flat keys (`artifacts.enabled`); each key locks its switch.
   */
  artifacts?: ManagedArtifactsPolicy;
}

export type ManagedSettingKey = keyof ManagedSettings;

export const MANAGED_SETTING_KEYS: readonly ManagedSettingKey[] = [
  'defaultPermissionMode',
  'allowBypassPermissions',
  'allowCloudFolders',
  'highestPermissionMode',
  'allowedModels',
  'allowedMcpServers',
  'teamSteering',
  'teamSteeringPaths',
  'updateChannel',
  'appUpdates',
  'skillsPolicy',
  'artifacts',
] as const;

/** Where a policy was read from. */
export type ManagedSettingsSourceKind = 'macos-mdm' | 'windows-group-policy' | 'linux-policy-file' | 'policy-file';

export interface ManagedSettingsSource {
  kind: ManagedSettingsSourceKind;
  /** `machine` (device-wide) policies win over `user` ones, key by key. */
  scope: 'machine' | 'user';
  /** File path or registry key. */
  location: string;
  /** Keys this source set (before precedence). */
  keys: ManagedSettingKey[];
}

/** A key that was present but could not be used. */
export interface ManagedSettingsProblem {
  location: string;
  key?: string;
  message: string;
}

/** What the app enforces, plus where each key came from. Sent to the renderer as is. */
export interface ManagedSettingsState {
  /** True when at least one key is managed. */
  active: boolean;
  settings: ManagedSettings;
  /** For each managed key, the location it came from. */
  origins: Partial<Record<ManagedSettingKey, string>>;
  sources: ManagedSettingsSource[];
  problems: ManagedSettingsProblem[];
  /** ISO time the policies were read. */
  loadedAt: string;
}

export const EMPTY_MANAGED_SETTINGS_STATE: ManagedSettingsState = {
  active: false,
  settings: {},
  origins: {},
  sources: [],
  problems: [],
  loadedAt: new Date(0).toISOString(),
};
