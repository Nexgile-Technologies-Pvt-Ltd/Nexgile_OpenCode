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
      .replace(/^-+|(?<!-)-+$/g, '')
      .slice(0, MAX_SPEC_NAME_LENGTH)
      .replace(/(?<!-)-+$/g, ''),
  );
}

/** A letter that is not a Latin one. */
const OTHER_SCRIPT = /[^\p{Script=Latin}\P{L}]/u;
/** What the app calls something whose title has no Latin letter: such a name says nothing. */
const STAND_IN = /^(?:spec|feature|requirement|program|document)(?:-[0-9]+)?$/;

/**
 * What the name of a saved file says of a title: its folder name ("Größe prüfen" → "grosse-prufen"), and the letters
 * themselves for a title in another script ("عربة التسوق" → "عربة-التسوق"), which would leave nothing or a rest that says
 * something else. Returns '' for a title without a letter or a digit.
 */
export function fileTitle(title: string): string {
  if (!OTHER_SCRIPT.test(title)) return slugifySpecName(title);
  const words = title.normalize('NFC').toLowerCase().replace(/\p{Script=Latin}+/gu, plainLetters).replace(/[^\p{L}\p{N}\p{M}]+/gu, '-').replace(/^-+/, '');
  return [...words].slice(0, MAX_SPEC_NAME_LENGTH).join('').replace(/(?<!-)-+$/, '');
}

/** The name in a saved file of something with a name of its own: that name, or its title where the name lost the letters of it. */
export function savedName(name: string, title: string): string {
  const ofTitle = OTHER_SCRIPT.test(title) ? slugifySpecName(title) : null; // "登录 v2" → "v2"
  const lost = STAND_IN.test(name) || name === ofTitle || name.replace(/-[0-9]+$/, '') === ofTitle;
  return (lost && fileTitle(title)) || name;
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
    const candidate = `${slug.slice(0, MAX_SPEC_NAME_LENGTH - suffix.length).replace(/(?<!-)-+$/g, '')}${suffix}`;
    if (!isTaken(candidate)) return candidate;
  }
}
