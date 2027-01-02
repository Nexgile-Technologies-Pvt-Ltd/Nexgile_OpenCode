/** Every broken package. They are for tests, for the page docs/agents/checks.md and for `packages/agent-runtime/src/package-repair`; the check itself does not use them. */
import { EXPRESSION_EXAMPLES } from './expressions.ts'
import type { Example } from './example.ts'
import { FILE_EXAMPLES } from './files.ts'
import { MAP_EXAMPLES, searchOf } from './maps.ts'
import { OTHER_EXAMPLES } from './others.ts'
import { SAFETY_EXAMPLES } from './safety.ts'

export { EXAMPLE_APPS } from './apps.ts'
export { copy, filesWith, inOffice, swap, write, type Change, type Example } from './example.ts'
export { EXPRESSION_EXAMPLES, FILE_EXAMPLES, MAP_EXAMPLES, OTHER_EXAMPLES, SAFETY_EXAMPLES, searchOf }
export const EXAMPLES: readonly Example[] = [...SAFETY_EXAMPLES, ...OTHER_EXAMPLES, ...MAP_EXAMPLES, ...FILE_EXAMPLES, ...EXPRESSION_EXAMPLES]
