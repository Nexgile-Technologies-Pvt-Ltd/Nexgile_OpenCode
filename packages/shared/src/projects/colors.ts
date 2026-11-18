/**
 * Project colours (PRJ-11): the palette Project settings offer, and the colour a new project starts
 * with (`newProjectColor`): one no other project has, so the sidebar and the Projects page tell
 * projects apart. Project settings change or clear it. Browser-safe.
 */

export const PROJECT_COLOR_PALETTE: readonly string[] = [
  '#6366f1', // indigo
  '#10b981', // emerald
  '#f59e0b', // amber
  '#ef4444', // red
  '#ec4899', // pink
  '#14b8a6', // teal
  '#a855f7', // purple
  '#64748b', // slate
] as const;

/** The palette's bright colours, which a new project starts with (not slate). */
export const NEW_PROJECT_COLORS: readonly string[] = PROJECT_COLOR_PALETTE.filter(color => color !== '#64748b');

/**
 * The colour a new project starts with: the first of `NEW_PROJECT_COLORS` no other project has
 * (`otherColors`, one per other project), else, once all are taken, they repeat in order.
 */
export function newProjectColor(otherColors: readonly (string | undefined)[]): string {
  const used = new Set(otherColors.flatMap(color => (color ? [color.toLowerCase()] : [])));
  return NEW_PROJECT_COLORS.find(color => !used.has(color)) ?? NEW_PROJECT_COLORS[otherColors.length % NEW_PROJECT_COLORS.length]!;
}
