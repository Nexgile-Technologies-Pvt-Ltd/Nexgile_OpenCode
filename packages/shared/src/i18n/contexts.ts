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
 * - `cloudWorkspace`: how a sentence of the shared app reads in a cloud workspace. The app runs there in a container of
 *   its own, so what is kept "for all workspaces" on a person's computer (the global settings files) reaches this one
 *   workspace only. The web app mounts the shared app with it (the same file); where a key has both variants, this one
 *   is read.
 * - `noAi`: how a sentence about agents reads in an organisation that uses no AI (docs/cloud/organisation-ai.md), where nobody can do what it
 *   offers. The web app sets it for the pages of such an organisation (the same file); where a key has a personal variant too, this one is read.
 * - `severalSources`: how a sentence about the database of an answer reads where the answer comes out of several sources (USE-3). Whoever shows the
 *   answer passes it with the key.
 */
export const KEY_CONTEXTS: readonly string[] = ['personalSpace', 'cloudWorkspace', 'noAi', 'severalSources']

/** The context that asks for a personal space's wording (ADR 0014). */
export const PERSONAL_SPACE_CONTEXT = 'personalSpace'

/** The context that asks for the wording of a cloud workspace. */
export const CLOUD_WORKSPACE_CONTEXT = 'cloudWorkspace'

/** The context that asks for the wording of an answer over several sources. */
export const SEVERAL_SOURCES_CONTEXT = 'severalSources'

/** The context that asks for the wording of an organisation that uses no AI. */
export const NO_AI_CONTEXT = 'noAi'
