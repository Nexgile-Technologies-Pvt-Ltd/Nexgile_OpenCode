/**
 * Shared slug utilities (browser-safe, pure)
 *
 * One kebab-and-collision implementation for workspace entities (Projects,
 * Pages, ...) instead of per-module copies. Callers supply the existing slug
 * set — no filesystem access here.
 */

/** Letters that Unicode does not split into a plain one and an accent. */
const PLAIN: Readonly<Record<string, string>> = { ß: 'ss', æ: 'ae', œ: 'oe', ø: 'o', ł: 'l', đ: 'd', ð: 'd', þ: 'th', ı: 'i' };

/** The text in lower case without accents, so a name keeps its letters in a slug: "Größe prüfen" gives "grosse prufen". */
export function plainLetters(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/[ßæœøłđðþı]/g, letter => PLAIN[letter]!);
}

/** Kebab-case a display name: lowercase, alphanumerics, single hyphens, max 50 chars. */
export function slugifyName(name: string, fallback: string): string {
  const slug = plainLetters(name)
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .substring(0, 50);
  return slug || fallback;
}

/**
 * Kebab-case a name and de-collide against existing slugs by appending
 * `-2`, `-3`, … (matches the historical Projects behavior).
 */
export function generateUniqueSlug(
  name: string,
  existingSlugs: ReadonlySet<string>,
  fallback: string,
): string {
  const slug = slugifyName(name, fallback);
  if (!existingSlugs.has(slug)) return slug;

  let counter = 2;
  while (existingSlugs.has(`${slug}-${counter}`)) counter++;
  return `${slug}-${counter}`;
}
