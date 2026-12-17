/**
 * The contexts a string can have a variant for (the layout rules are in `README.md`). Kept apart from `prefixes.ts`
 * so the web app's bundle takes these two names without the prefix tables.
 */

/**
 * Variants of a string that i18next chooses by `context`: with `t(key, { context: 'personalSpace' })` it reads
 * `<key>_personalSpace` when that key exists and `<key>` when it does not. A variant has no literal of its own in the
 * source (its base key is the literal), and must have a base key. Plural forms follow the context:
 * `<key>_personalSpace_one`.
 *
 * - `personalSpace` (ADR 0014): how a sentence that names the open space reads in a person's personal space, where
 *   "this organisation" would be wrong. The web app sets the context for every page of a personal space
 *   (`apps/web/src/shell/space-wording.tsx`), so a sentence needs only its second wording here in en.json.
 */
export const KEY_CONTEXTS: readonly string[] = ['personalSpace']

/** The context that asks for a personal space's wording (ADR 0014). */
export const PERSONAL_SPACE_CONTEXT = 'personalSpace'
