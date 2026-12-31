/**
 * The new parts that somebody turns on for "Your first week" (docs/agents/guide/first-week.md, "Before you begin"). The walk of company G (END-1, #2211) works with every part on. With
 * `NEXGILE_E2E_ONLY_GUIDE_PARTS=1` it works with these alone, so that nobody who follows the guide misses one. `scripts/__tests__/agents-guide.test.ts` holds the guide to this list.
 */
import type { AreaPartName } from '../../packages/agent-spec/src/parts/area-parts.ts'
import type { NewPartsGroup } from '../../packages/agent-spec/src/new-parts/index.ts'

export const ONLY_GUIDE_PARTS = process.env.NEXGILE_E2E_ONLY_GUIDE_PARTS === '1'
export const GUIDE_GROUPS: readonly NewPartsGroup[] = ['cht', 'kbs', 'cnx', 'lib', 'fil']
export const GUIDE_AREA_PARTS: readonly AreaPartName[] = ['settings', 'connections', 'chat', 'files', 'knowledge', 'public_agents']
/** Nobody talks with a public agent in the area for tests. */
export const GUIDE_TEST_PARTS: readonly AreaPartName[] = GUIDE_AREA_PARTS.filter((name) => name !== 'public_agents')
