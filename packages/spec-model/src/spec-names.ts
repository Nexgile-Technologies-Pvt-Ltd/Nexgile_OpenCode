/**
 * Spec folder names (moved from packages/shared/src/specs/storage.ts for SPC-01, so platform-api names a spec as the
 * desktop app does without importing a module that uses the file system).
 */
import { plainLetters } from './plain-letters.ts';

/** Longest spec folder name that createSpec produces. */
export const MAX_SPEC_NAME_LENGTH = 64;

/** A name that Windows keeps for a device, also with an ending (`aux`, `con.md`): a repository with such a file or folder cannot be checked out there. */
export const DEVICE_NAME_PATTERN = /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])$/;

/** A name made from a title, with `-1` behind it where Windows keeps the name for a device. */
export const besideDeviceNames = (name: string): string => (DEVICE_NAME_PATTERN.test(name) ? `${name}-1` : name);

/**
 * Folder name for a spec from a free-form name: lowercase words joined by
 * hyphens ("Dark mode toggle!" → "dark-mode-toggle"). Returns '' when nothing
 * usable is left.
 */
export function slugifySpecName(name: string): string {
  return besideDeviceNames(
    plainLetters(name)
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, MAX_SPEC_NAME_LENGTH)
      .replace(/-+$/g, ''),
  );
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
