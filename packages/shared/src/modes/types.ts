/**
 * Modes (MSH-01): the role a session works in, next to (and independent of) its
 * permission level. A mode has a role definition, tool groups and instructions,
 * the same shape as the Coding Agent's `ModeConfig` (`packages/types/src/mode.ts`).
 *
 * - `read`: reading files, searching, the web, read-only MCP resources
 * - `edit`: writing and editing files, optionally limited by `fileRegex`
 * - `command`: running shell commands
 * - `mcp`: the tools of MCP sources and the browser
 * - `modes`: switching mode and delegating (always available)
 *
 * Pure data and zod schemas: safe to import from the renderer.
 */

import { z } from 'zod';

export const TOOL_GROUPS = ['read', 'edit', 'command', 'mcp', 'modes'] as const;

export const toolGroupSchema = z.enum(TOOL_GROUPS);

export type ToolGroup = z.infer<typeof toolGroupSchema>;

/** Tool groups that were removed but can still be in older files; stripped before validation. */
export const DEPRECATED_TOOL_GROUPS: readonly string[] = ['browser'];

function isValidRegex(pattern: string | undefined): boolean {
  if (!pattern) return true;
  try {
    new RegExp(pattern);
    return true;
  } catch {
    return false;
  }
}

export const groupOptionsSchema = z.object({
  fileRegex: z.string().optional().refine(isValidRegex, { message: 'Invalid regular expression pattern' }),
  description: z.string().optional(),
  /**
   * Where `fileRegex` paths are taken from. Unset: the working directory (and the project root,
   * and a planning mode's plans folder). `session`: the session's own folder in the app's
   * workspace data (`sessions/<id>/`), outside the person's folder, and nowhere else: UI
   * Designer writes its previews there, so they never show up in the person's `git status`.
   */
  folder: z.enum(['session']).optional(),
});

export type GroupOptions = z.infer<typeof groupOptionsSchema>;

export const groupEntrySchema = z.union([toolGroupSchema, z.tuple([toolGroupSchema, groupOptionsSchema])]);

export type GroupEntry = z.infer<typeof groupEntrySchema>;

function isDeprecatedGroupEntry(entry: unknown): boolean {
  if (typeof entry === 'string') return DEPRECATED_TOOL_GROUPS.includes(entry);
  if (Array.isArray(entry) && typeof entry[0] === 'string') return DEPRECATED_TOOL_GROUPS.includes(entry[0]);
  return false;
}

const rawGroupEntryArraySchema = z.array(groupEntrySchema).refine(
  (groups) => {
    const seen = new Set<string>();
    return groups.every((group) => {
      const name = Array.isArray(group) ? group[0] : group;
      if (seen.has(name)) return false;
      seen.add(name);
      return true;
    });
  },
  { message: 'Duplicate groups are not allowed' },
);

/** Group entries, with deprecated groups (e.g. "browser") stripped first. */
export const groupEntryArraySchema = z.preprocess(
  (value) => (Array.isArray(value) ? value.filter(entry => !isDeprecatedGroupEntry(entry)) : value),
  rawGroupEntryArraySchema,
);

const modeToolListSchema = z.array(z.string().trim().min(1).max(256)).max(200);

export const modeEffortSchema = z.enum(['minimal', 'low', 'medium', 'high', 'xhigh', 'max']);

export type ModeEffort = z.infer<typeof modeEffortSchema>;

export const modeIsolationSchema = z.enum(['shared', 'worktree']);

/** The `model:` value that keeps the delegating agent's model. */
export const INHERIT_MODEL = 'inherit';

export const modeConfigSchema = z.object({
  slug: z.string().regex(/^[a-zA-Z0-9-]+$/, 'Slug must contain only letters, numbers and dashes'),
  name: z.string().min(1, 'Name is required'),
  roleDefinition: z.string().min(1, 'Role definition is required'),
  whenToUse: z.string().optional(),
  description: z.string().optional(),
  customInstructions: z.string().optional(),
  groups: groupEntryArraySchema,
  source: z.enum(['global', 'project']).optional(),
  /** Set only while loaded: the other tool whose file this mode was read from. */
  origin: z.string().optional(),
  /** Only these MCP servers (sources) are offered. Omitted: all of them. */
  allowedMcpServers: z.array(z.string()).optional(),
  isolation: modeIsolationSchema.optional(),
  /** The model this mode runs on, or "inherit". */
  model: z.string().min(1).max(256).optional(),
  /** Left out of the mode picker and the `/` menu; can still be started by its slug. */
  hidden: z.boolean().optional(),
  /** Offered only where there is a database that the person may ask (WIS-5). */
  onlyWith: z.literal('databases').optional(),
  /** Only these tools, of the ones the groups give. Never grants a tool the groups do not. */
  tools: modeToolListSchema.optional(),
  /** Tools taken away from the mode. */
  disallowedTools: modeToolListSchema.optional(),
  maxTurns: z.number().int().min(1).max(1000).optional(),
  effort: modeEffortSchema.optional(),
  skills: z.array(z.string().trim().min(1).max(128)).max(20).optional(),
  background: z.boolean().optional(),
});

export type ModeConfig = z.infer<typeof modeConfigSchema>;

export const customModesSettingsSchema = z.object({
  customModes: z.array(modeConfigSchema).refine(
    (modes) => {
      const slugs = new Set<string>();
      return modes.every((mode) => {
        if (slugs.has(mode.slug)) return false;
        slugs.add(mode.slug);
        return true;
      });
    },
    { message: 'Duplicate mode slugs are not allowed' },
  ),
});

export type CustomModesSettings = z.infer<typeof customModesSettingsSchema>;

/** The group name of an entry (`"edit"` or `["edit", { … }]`). */
export function getGroupName(group: GroupEntry): ToolGroup {
  return typeof group === 'string' ? group : group[0];
}

/** The options of an entry, when it has any. */
export function getGroupOptions(group: GroupEntry): GroupOptions | undefined {
  return Array.isArray(group) ? group[1] : undefined;
}

/** True when the mode's groups include `name`. */
export function modeHasGroup(mode: Pick<ModeConfig, 'groups'>, name: ToolGroup): boolean {
  return mode.groups.some(group => getGroupName(group) === name);
}

/**
 * The edit group's options when the mode writes only in the session's own folder
 * (`folder: 'session'`), else undefined.
 */
export function sessionFolderEditOptions(mode: Pick<ModeConfig, 'groups'>): GroupOptions | undefined {
  const edit = mode.groups.find(group => getGroupName(group) === 'edit');
  const options = edit ? getGroupOptions(edit) : undefined;
  return options?.folder === 'session' ? options : undefined;
}
