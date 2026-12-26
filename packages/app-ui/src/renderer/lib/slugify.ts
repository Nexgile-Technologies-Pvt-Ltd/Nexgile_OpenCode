/**
 * Slugify utility for workspace names
 *
 * Converts a human-readable name into a filesystem-safe slug.
 * Example: "My Project" → "my-project"
 */

import { plainLetters } from '@nexgile/shared/utils/slug'

/** Longest folder name made from a name: a system takes 255 bytes for one, and what is stored inside needs room in the path. */
const MAX_SLUG_LENGTH = 50

/**
 * Convert a string to a URL/filesystem-safe slug
 * - Lowercase, letters without their accents ("Prüfung" → "prufung")
 * - Replace spaces and underscores with hyphens
 * - Remove non-alphanumeric characters (except hyphens)
 * - Collapse multiple hyphens
 * - At most 50 characters, no leading/trailing hyphens
 * Empty for a name without Latin letters or digits ("望店").
 */
export function slugify(str: string): string {
  return plainLetters(str)
    .trim()
    // Replace spaces and underscores with hyphens
    .replace(/[\s_]+/g, '-')
    // Remove non-alphanumeric characters except hyphens
    .replace(/[^a-z0-9-]/g, '')
    // Collapse multiple hyphens into one
    .replace(/-+/g, '-')
    .replace(/^-/, '')
    .slice(0, MAX_SLUG_LENGTH)
    .replace(/-$/, '')
}

/**
 * Check if a string is a valid slug (already slugified)
 */
export function isValidSlug(str: string): boolean {
  return /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(str)
}
