/**
 * Project icons (PRJ-11, Coding Agent: Project settings → Icon). The icon a project
 * shows in the sidebar, on the Projects page and in its header, by id; the renderer
 * maps each id to its glyph. No icon = the default project icon. A new project starts
 * with one of its own (`newProjectIcon`), so projects do not all look the same.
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

/** Words in a project's name that suggest an icon, e.g. a "Shop" gets the cart. */
const ICON_WORDS: Partial<Record<ProjectIconId, readonly string[]>> = {
  cart: ['shop', 'store', 'cart', 'ecommerce', 'commerce', 'checkout'],
  server: ['api', 'server', 'backend', 'service', 'services'],
  globe: ['web', 'site', 'website', 'frontend', 'landing'],
  phone: ['mobile', 'ios', 'android'],
  database: ['data', 'db', 'database', 'sql', 'etl'],
  chart: ['analytics', 'dashboard', 'metrics', 'report', 'reports', 'stats'],
  book: ['docs', 'doc', 'documentation', 'wiki', 'book', 'blog'],
  bug: ['bug', 'bugs', 'debug', 'qa'],
  sparkles: ['ai', 'ml', 'llm', 'agent', 'agents'],
  gamepad: ['game', 'games', 'gaming'],
  palette: ['design', 'ui', 'ux', 'theme', 'brand'],
  terminal: ['cli', 'shell', 'script', 'scripts'],
  cloud: ['cloud', 'infra', 'infrastructure', 'deploy', 'devops', 'aws', 'azure', 'gcp'],
  lock: ['auth', 'security', 'login'],
  mail: ['mail', 'email', 'newsletter'],
  music: ['music', 'audio', 'sound'],
  image: ['photo', 'photos', 'image', 'images', 'gallery'],
  graduation: ['course', 'courses', 'learn', 'learning', 'school', 'study'],
  briefcase: ['work', 'business', 'client', 'clients'],
  house: ['home', 'house'],
  heart: ['health'],
  megaphone: ['marketing', 'campaign', 'ads'],
  package: ['package', 'lib', 'library', 'sdk'],
  cpu: ['hardware', 'firmware', 'iot', 'embedded'],
  map: ['map', 'maps', 'travel'],
  rocket: ['launch', 'startup'],
};

/** Taken first when a new project's name suggests no icon: spread over kinds of glyph. */
const NEW_PROJECT_ICONS_FIRST: readonly ProjectIconId[] = [
  'rocket', 'code', 'globe', 'database', 'sparkles', 'layers', 'puzzle', 'lightbulb', 'star', 'flag',
  'leaf', 'flame', 'package', 'cloud', 'briefcase', 'palette', 'chart', 'terminal', 'book', 'gift',
];

/** The order a new project's icon is taken in when its name suggests none, so projects made one after another look different. */
const NEW_PROJECT_ICON_ORDER: readonly ProjectIconId[] = [
  ...NEW_PROJECT_ICONS_FIRST,
  ...PROJECT_ICON_IDS.filter(id => !NEW_PROJECT_ICONS_FIRST.includes(id)),
];

/**
 * The icon a new project starts with (Project settings can change or clear it): the one its
 * name suggests unless another project shows it, else the first in `NEW_PROJECT_ICON_ORDER` no
 * other project shows. Once every icon is taken, a suggested one is used again, else they repeat
 * in that order.
 */
export function newProjectIcon(name: string, usedIcons: Iterable<string | undefined>): ProjectIconId {
  const used = new Set([...usedIcons].filter(Boolean));
  const words = new Set(name.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean));
  const suggested = (Object.keys(ICON_WORDS) as ProjectIconId[]).filter(id => ICON_WORDS[id]!.some(word => words.has(word)));
  const free = [...suggested, ...NEW_PROJECT_ICON_ORDER].find(id => !used.has(id));
  if (free) return free;
  return suggested[0] ?? NEW_PROJECT_ICON_ORDER[used.size % NEW_PROJECT_ICON_ORDER.length]!;
}
