/**
 * @nexgile/adk: the developer kit. Code that uses it describes the same agent package as Studio does. `@nexgile/adk/worker` runs own
 * functions of the company, and `@nexgile/adk/folders` takes in what stands ready in a folder, such as a skill.
 *
 * It runs in Node.js 22 and in Bun, so it imports no `bun` module, and of this repository only @nexgile/agent-spec and
 * @nexgile/agent-ontology (scripts/__tests__/agent-packages-scope.test.ts).
 */

/** The name of the command line that this package brings. */
export const ADK_COMMAND = 'nexgile-agents'

export * from './kit/index.ts'
