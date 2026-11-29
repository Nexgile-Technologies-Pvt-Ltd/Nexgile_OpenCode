/**
 * Renamed built-in mode slugs, old to new. Moved from `@nexgile/shared/modes/builtin` (FND-06) so the
 * spec grammar (`grammar/batch.ts`) can normalise a mode slug without importing every mode prompt;
 * `@nexgile/shared/modes/builtin` re-exports these names.
 */

/**
 * Built-in slugs that were renamed, old to new. Every place that reads a stored slug
 * goes through `normalizeModeSlug`.
 */
export const LEGACY_MODE_SLUGS: Readonly<Record<string, string>> = {
  ask: 'chat',
  architect: 'plan',
};

const hasLegacy = (slug: string) => Object.prototype.hasOwnProperty.call(LEGACY_MODE_SLUGS, slug);

/** The current slug for `slug`, mapping a renamed built-in to its new name. */
export function normalizeModeSlug(slug: string): string;
export function normalizeModeSlug(slug: string | undefined): string | undefined;
export function normalizeModeSlug(slug: string | undefined): string | undefined {
  return slug !== undefined && hasLegacy(slug) ? LEGACY_MODE_SLUGS[slug] : slug;
}

/** Old slugs that now mean `slug`, e.g. `["ask"]` for "chat". */
export function legacySlugsFor(slug: string): string[] {
  return Object.entries(LEGACY_MODE_SLUGS)
    .filter(([, current]) => current === slug)
    .map(([legacy]) => legacy);
}
