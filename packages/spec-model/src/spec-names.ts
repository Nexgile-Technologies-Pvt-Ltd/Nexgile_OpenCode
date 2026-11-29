/**
 * Spec folder names (moved from packages/shared/src/specs/storage.ts for SPC-01, so platform-api names a spec as the
 * desktop app does without importing a module that uses the file system).
 */

/** Longest spec folder name that createSpec produces. */
export const MAX_SPEC_NAME_LENGTH = 64;

/**
 * Folder name for a spec from a free-form name: lowercase words joined by
 * hyphens ("Dark mode toggle!" → "dark-mode-toggle"). Returns '' when nothing
 * usable is left.
 */
export function slugifySpecName(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, MAX_SPEC_NAME_LENGTH)
    .replace(/-+$/g, '');
}

/**
 * The first free name for a new spec called `base`: its slug ('spec' when nothing usable is left), else the slug
 * with `-2`, `-3`, … cut to fit 64 characters. `isTaken` says whether a name is in use (a folder on the desktop, a
 * live spec of the project on the server).
 */
export function nextFreeSpecName(base: string, isTaken: (name: string) => boolean): string {
  const slug = slugifySpecName(base) || 'spec';
  if (!isTaken(slug)) return slug;
  for (let i = 2; ; i++) {
    const suffix = `-${i}`;
    const candidate = `${slug.slice(0, MAX_SPEC_NAME_LENGTH - suffix.length).replace(/-+$/g, '')}${suffix}`;
    if (!isTaken(candidate)) return candidate;
  }
}
