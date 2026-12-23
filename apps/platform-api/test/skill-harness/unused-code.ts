/**
 * DBR-8: an old system with dead code (`packages/code-graph/src/__tests__/unused-system.ts`), for the runs of **Reverse
 * engineering**. Somebody imported which programs of the mainframe and which routines of the database ran. No folder holds the files.
 */
import { UNUSED_SYSTEM } from '../../../../packages/code-graph/src/__tests__/unused-system.ts'
import type { UsageListKind } from '@nexgile/platform-client'
import { PROGRAMS, ROUTINES } from '../../src/specs/unused-code/__tests__/made-up-lists.ts'
import { repositoryForAgent, type UnusedForAgent } from '../../src/specs/unused-code/agent.ts'
import { lookAnswer } from '../../src/specs/unused-code/ask.ts'
import { classify } from '../../src/specs/unused-code/classify.ts'
import { entriesOf, readUsageFile } from '../../src/specs/unused-code/list-file.ts'
import { saidOf } from '../../src/specs/unused-code/said.ts'
import { thingsOf } from '../../src/specs/unused-code/store.ts'
import { FIXTURE_REPOSITORY_OWNER, fixtureId, loadSkillFixture, type SkillFixture } from './fixtures.ts'
import { SKILL_CHAT_NOW } from './harness.ts'

/** The project `RUL` with the old system's repository in place of its own. */
export function unusedFixture(): SkillFixture {
  return {
    ...loadSkillFixture('brownfield-rules'),
    repository: `${FIXTURE_REPOSITORY_OWNER}/payroll-old`,
    repositoryId: fixtureId('unused-code', 'payroll-old'),
    repositoryFiles: Object.keys(UNUSED_SYSTEM).sort(),
    repositoryOverlay: { ...UNUSED_SYSTEM },
  }
}

/** What `get_code_coverage` says of the repository, from what the code graph found and the two lists. `period`: the days that they cover. */
export function unusedOf(repository: string, found: unknown, period = { from: '2025-01-01', to: '2026-06-30' }): UnusedForAgent['repositories'][number] {
  const look = lookAnswer(found)
  if (look?.state !== 'answered') throw new Error(`the code graph did not answer: ${JSON.stringify(found).slice(0, 300)}`)
  const things = thingsOf(look)
  const lists = ([['programs', PROGRAMS], ['routines', ROUTINES]] as Array<[UsageListKind, string]>).map(([kind, text]) => ({ name: kind, ...period, calls: saidOf(things, kind, entriesOf(readUsageFile(new TextEncoder().encode(text)), kind, period.from).entries).calls }))
  return repositoryForAgent(repository, { look: { commit: look.commit, lookedAt: new Date(SKILL_CHAT_NOW) }, lists: lists.map(() => ({}) as never), all: classify(things, lists, new Set()) })
}
