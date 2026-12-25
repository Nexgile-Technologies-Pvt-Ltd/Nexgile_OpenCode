/**
 * @nexgile/agent-spec: the agent package, one folder of text files that describes agents, workflows, business objects, rules, actions,
 * limits, approvals and tests.
 *
 * Pure: no `node:` and no `bun` module, and nothing else of this repository, so that the browser, the Runtime and the command line read
 * a package with the same code (scripts/__tests__/agent-packages-scope.test.ts). Each part is a folder with an `index.ts`, and is
 * imported as `@nexgile/agent-spec/<folder>`.
 */

export { PACKAGE_FORMAT } from './schema/format.ts'
