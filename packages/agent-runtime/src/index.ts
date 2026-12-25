/**
 * @nexgile/agent-runtime: the library of the Runtime, the program that runs agent packages in a customer's own cloud, also when Studio
 * is off. `apps/agent-runtime` is the program.
 *
 * It must never load the coding agent: no @nexgile/shared and no @nexgile/server-core, not even through another package
 * (scripts/__tests__/agent-packages-scope.test.ts). Each part is a folder with an `index.ts`, and is imported as
 * `@nexgile/agent-runtime/<folder>`.
 */

/** The oldest PostgreSQL that the Runtime works with (its major version). */
export const POSTGRES_MIN_VERSION = 16
