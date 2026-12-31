/**
 * The schemas of the routes that the shell calls (`src/shell/api-routes.ts`), in one file. Each file of schemas is loaded by itself where a
 * page calls its routes (`route-parts.ts`), so the ones that every page loads became a dozen small files of their own: more to ask for,
 * and 2 KB more on the wire than in one, where the same words are packed once.
 */
import type { Rolldown } from 'vite'

export const SHELL_SCHEMAS_CHUNK = 'schemas-shell'

const PLATFORM_CLIENT = /[\\/]packages[\\/]platform-client[\\/]src[\\/]/

/** For `codeSplitting.groups`: zod, which each schema needs, stays where it is. */
export const SHELL_SCHEMAS_GROUP: Rolldown.CodeSplittingGroup = { name: SHELL_SCHEMAS_CHUNK, test: PLATFORM_CLIENT, tags: ['$initial'], includeDependenciesRecursively: false, priority: 2 }
