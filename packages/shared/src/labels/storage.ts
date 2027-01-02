/**
 * Label Storage
 *
 * Filesystem-based storage for workspace label configurations.
 * Labels are stored at {workspaceRootPath}/labels/config.json
 *
 * Hierarchy: Labels form a nested JSON tree. IDs are simple slugs.
 * New workspaces are seeded with default labels (Development + Content groups).
 * Labels are visual by color only (colored circles in the UI).
 */

import { existsSync, mkdirSync, readFileSync } from 'fs';
import { join } from 'path';
import type { WorkspaceLabelConfig, LabelConfig } from './types.ts';
import { flattenLabels, findLabelById } from './tree.ts';
import { readOwnJson, saveFileSync, wholeEntries } from '../utils/files.ts';
import { migrateLabelColors } from '../colors/migrate.ts';
import { debug } from '../utils/debug.ts';

const LABEL_CONFIG_DIR = 'labels';
const LABEL_CONFIG_FILE = 'labels/config.json';

/**
 * Starter label colors the app moved away from purple, by label id: the Content family in the Nexgile
 * teal (shades shifting toward green), and Code a deeper blue instead of indigo.
 */
const STARTER_LABEL_COLORS = {
  code: { light: '#1D4ED8', dark: '#93C5FD' }, // deeper blue
  content: { light: '#14B8A6', dark: '#2DD4BF' },
  writing: { light: '#0F766E', dark: '#5EEAD4' }, // deeper teal
  research: { light: '#10B981', dark: '#34D399' }, // emerald shift
  design: { light: '#22C55E', dark: '#4ADE80' }, // green shift
} as const;

/** What those starter labels had before (purple / indigo) */
const OLD_STARTER_LABEL_COLORS: Record<keyof typeof STARTER_LABEL_COLORS, { light: string; dark: string }> = {
  code: { light: '#4F46E5', dark: '#818CF8' },
  content: { light: '#8B5CF6', dark: '#A78BFA' },
  writing: { light: '#7C3AED', dark: '#C4B5FD' },
  research: { light: '#A855F7', dark: '#C084FC' },
  design: { light: '#D946EF', dark: '#E879F9' },
};

/**
 * Starter labels still in their old purple / indigo take their new color. Only a label with the
 * starter id and exactly the old starter color changes: a color the person picked stays.
 * Returns whether anything changed.
 */
export function retintStarterLabels(labels: LabelConfig[]): boolean {
  let changed = false;
  const sameHex = (a: unknown, b: string) => typeof a === 'string' && a.toLowerCase() === b.toLowerCase();
  for (const label of labels) {
    const id = label.id as keyof typeof STARTER_LABEL_COLORS;
    const old = Object.prototype.hasOwnProperty.call(OLD_STARTER_LABEL_COLORS, id) ? OLD_STARTER_LABEL_COLORS[id] : undefined;
    const color = label.color as { light?: unknown; dark?: unknown } | undefined;
    if (old && color && typeof color === 'object' && sameHex(color.light, old.light) && sameHex(color.dark, old.dark)) {
      label.color = { ...STARTER_LABEL_COLORS[id] };
      changed = true;
    }
    if (label.children?.length && retintStarterLabels(label.children)) changed = true;
  }
  return changed;
}

/**
 * Get default label configuration.
 * Provides a starter set of labels organized into two complementary color families:
 * - Development (blue family): Code, Bug, Automation
 * - Content (teal family): Writing, Research, Design
 * Plus flat valued labels: Priority (number), Project (string)
 *
 * Children use hue-shifted shades of their parent color to show visual hierarchy.
 */
export function getDefaultLabelConfig(): WorkspaceLabelConfig {
  return {
    version: 1,
    labels: [
      {
        id: 'development',
        name: 'Development',
        color: { light: '#3B82F6', dark: '#60A5FA' },
        children: [
          {
            id: 'code',
            name: 'Code',
            color: { ...STARTER_LABEL_COLORS.code },
          },
          {
            id: 'bug',
            name: 'Bug',
            color: { light: '#0EA5E9', dark: '#38BDF8' }, // sky shift
          },
          {
            id: 'automation',
            name: 'Automation',
            color: { light: '#06B6D4', dark: '#22D3EE' }, // cyan shift
          },
        ],
      },
      {
        id: 'content',
        name: 'Content',
        color: { ...STARTER_LABEL_COLORS.content },
        children: [
          {
            id: 'writing',
            name: 'Writing',
            color: { ...STARTER_LABEL_COLORS.writing },
          },
          {
            id: 'research',
            name: 'Research',
            color: { ...STARTER_LABEL_COLORS.research },
          },
          {
            id: 'design',
            name: 'Design',
            color: { ...STARTER_LABEL_COLORS.design },
          },
        ],
      },
      {
        id: 'priority',
        name: 'Priority',
        color: { light: '#F59E0B', dark: '#FBBF24' },
        valueType: 'number',
      },
      {
        id: 'project',
        name: 'Project',
        color: 'foreground/50',
        valueType: 'string',
      },
    ],
  };
}

/**
 * Load workspace label configuration.
 * Returns empty config if no file exists or parsing fails.
 * Auto-migrates old Tailwind color format to EntityColor on first load.
 */
export function loadLabelConfig(workspaceRootPath: string): WorkspaceLabelConfig {
  const configPath = join(workspaceRootPath, LABEL_CONFIG_FILE);

  // If no config file exists, seed with defaults and persist to disk.
  // This ensures existing workspaces (created before default labels existed) get populated.
  if (!existsSync(configPath)) {
    const defaults = getDefaultLabelConfig();
    debug('[loadLabelConfig] No config found, seeding with default labels');
    saveLabelConfig(workspaceRootPath, defaults);
    return defaults;
  }

  try {
    const config = readOwnJson<WorkspaceLabelConfig>(configPath, ['labels']);
    config.labels = wholeEntries<LabelConfig>(configPath, config.labels ?? [], ['id', 'name'], 'children');

    // Auto-migrate old Tailwind class colors (e.g., "text-accent") to new EntityColor format, and
    // starter labels from the old purple / indigo to their new colors. If either changes, write it back.
    const migrated = migrateLabelColors(config);
    const retinted = retintStarterLabels(config.labels);
    if (migrated || retinted) {
      debug('[loadLabelConfig] Migrated label colors, writing back');
      saveLabelConfig(workspaceRootPath, config);
    }

    return config;
  } catch (error) {
    debug('[loadLabelConfig] Failed to parse config:', error);
    return getDefaultLabelConfig();
  }
}

/**
 * Save workspace label configuration to disk.
 * Creates the labels directory if missing.
 */
export function saveLabelConfig(
  workspaceRootPath: string,
  config: WorkspaceLabelConfig
): void {
  const labelDir = join(workspaceRootPath, LABEL_CONFIG_DIR);
  const configPath = join(workspaceRootPath, LABEL_CONFIG_FILE);

  if (!existsSync(labelDir)) {
    mkdirSync(labelDir, { recursive: true });
  }

  try {
    saveFileSync(configPath, JSON.stringify(config, null, 2));
  } catch (error) {
    debug('[saveLabelConfig] Failed to save config:', error);
    throw error;
  }
}

/**
 * Get the label tree (root-level labels with nested children).
 * Primary accessor for the UI — returns the tree structure as-is from config.
 */
export function listLabels(workspaceRootPath: string): LabelConfig[] {
  const config = loadLabelConfig(workspaceRootPath);
  return config.labels;
}

/**
 * Get all labels as a flat list (tree flattened depth-first).
 * Useful for lookups, session label validation, and non-hierarchical display.
 */
export function listLabelsFlat(workspaceRootPath: string): LabelConfig[] {
  const config = loadLabelConfig(workspaceRootPath);
  return flattenLabels(config.labels);
}

/**
 * Get a single label by ID (searches the entire tree).
 * Returns null if not found.
 */
export function getLabel(
  workspaceRootPath: string,
  labelId: string
): LabelConfig | null {
  const config = loadLabelConfig(workspaceRootPath);
  return findLabelById(config.labels, labelId) || null;
}

/**
 * Check if a label ID exists in this workspace (searches entire tree)
 */
export function isValidLabelId(
  workspaceRootPath: string,
  labelId: string
): boolean {
  const config = loadLabelConfig(workspaceRootPath);
  return !!findLabelById(config.labels, labelId);
}

/**
 * Validate label ID format.
 * Simple slug: lowercase alphanumeric + hyphens, no leading/trailing hyphens.
 * Examples: "bug", "frontend", "my-label"
 */
export function isValidLabelIdFormat(labelId: string): boolean {
  if (!labelId) return false;
  const SLUG_PATTERN = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/;
  return SLUG_PATTERN.test(labelId);
}


