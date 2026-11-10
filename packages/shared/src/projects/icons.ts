/**
 * Project icons (PRJ-11, Coding Agent: Project settings → Icon). The icon a project
 * shows in the sidebar, on the Projects page and in its header, by id; the renderer
 * maps each id to its glyph. No icon = the default project icon.
 */

export const PROJECT_ICON_IDS = [
  'folder', 'code', 'terminal', 'globe', 'rocket', 'book', 'briefcase', 'bug', 'camera', 'cloud',
  'cpu', 'database', 'file', 'flag', 'flame', 'gamepad', 'gift', 'graduation', 'hammer', 'heart',
  'house', 'image', 'key', 'layers', 'leaf', 'lightbulb', 'lock', 'mail', 'map', 'megaphone',
  'music', 'package', 'palette', 'puzzle', 'server', 'cart', 'phone', 'sparkles', 'star', 'chart',
] as const;

export type ProjectIconId = typeof PROJECT_ICON_IDS[number];

export function isProjectIconId(value: unknown): value is ProjectIconId {
  return typeof value === 'string' && (PROJECT_ICON_IDS as readonly string[]).includes(value);
}
