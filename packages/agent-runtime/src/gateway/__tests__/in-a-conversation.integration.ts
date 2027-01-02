/**
 * An action that an agent does while somebody talks with it goes through the same checks, limits, approvals and records as one in a case, and
 * nothing comes out in another way (#1985): the tests of the gateway run here once more, each of them with runs that answer a person.
 */
import { readdirSync } from 'node:fs'
import { afterAll, describe, expect, test } from 'bun:test'
import { work } from './world.ts'

const FILES: Record<string, () => Promise<unknown>> = {
  accounts: () => import('./accounts.integration.ts'),
  'after-restore': () => import('./after-restore.integration.ts'),
  'amounts-in-parts': () => import('./amounts-in-parts.integration.ts'),
  answers: () => import('./answers.integration.ts'),
  'asked-back': () => import('./asked-back.integration.ts'),
  attempts: () => import('./attempts.integration.ts'),
  'changed-back': () => import('./changed-back.integration.ts'),
  'checked-numbers': () => import('./checked-numbers.integration.ts'),
  danger: () => import('./danger.integration.ts'),
  'days-that-move': () => import('./days-that-move.integration.ts'),
  'each-moment': () => import('./each-moment.integration.ts'),
  'files-of-calls': () => import('./files-of-calls.integration.ts'),
  'for-colleagues': () => import('./for-colleagues.integration.ts'),
  'right-amounts': () => import('./right-amounts.integration.ts'),
  gateway: () => import('./gateway.integration.ts'),
  helpers: () => import('./helpers.integration.ts'),
  'kept-otherwise': () => import('./kept-otherwise.integration.ts'),
  'knowledge-bases': () => import('./knowledge-bases.integration.ts'),
  'knowledge-facts': () => import('./knowledge-facts.integration.ts'),
  'knowledge-groups': () => import('./knowledge-groups.integration.ts'),
  'known-places': () => import('./known-places.integration.ts'),
  'large-answer': () => import('./large-answer.integration.ts'),
  'look-again': () => import('./look-again.integration.ts'),
  'made-tests': () => import('./made-tests.integration.ts'),
  'many-reads': () => import('./many-reads.integration.ts'),
  'more-than-its-pages': () => import('./more-than-its-pages.integration.ts'),
  'never-by': () => import('./never-by.integration.ts'),
  'not-connected': () => import('./not-connected.integration.ts'),
  'not-opened': () => import('./not-opened.integration.ts'),
  'of-others': () => import('./of-others.integration.ts'),
  'other-agents': () => import('./other-agents.integration.ts'),
  'own-documents': () => import('./own-documents.integration.ts'),
  papers: () => import('./papers.integration.ts'),
  'person-access': () => import('./person-access.integration.ts'),
  pinned: () => import('./pinned.integration.ts'),
  'reads-alike': () => import('./reads-alike.integration.ts'),
  'rows-read': () => import('./rows-read.integration.ts'),
  'several-sources': () => import('./several-sources.integration.ts'),
  shared: () => import('./shared.integration.ts'),
  'sign-ins': () => import('./sign-ins.integration.ts'),
  steps: () => import('./steps.integration.ts'),
  'taken-back': () => import('./taken-back.integration.ts'),
  'their-language': () => import('./their-language.integration.ts'),
  'too-many-calls': () => import('./too-many-calls.integration.ts'),
  tries: () => import('./tries.integration.ts'),
  trips: () => import('./trips.integration.ts'),
  undo: () => import('./undo.integration.ts'),
  unfinished: () => import('./unfinished.integration.ts'),
  uses: () => import('./uses.integration.ts'),
  version: () => import('./version.integration.ts'),
  web: () => import('./web.integration.ts'),
  'which-day': () => import('./which-day.integration.ts'),
  'words-of-models': () => import('./words-of-models.integration.ts'),
  workers: () => import('./workers.integration.ts'),
  'yes-taken-back': () => import('./yes-taken-back.integration.ts'),
}
/** Those that have no run of an agent, those whose runs are all talks (`asked-world.ts`), one that makes both itself, one that only measures, one whose runs wait for a repair, which no conversation does, one that has the whole program for itself (`calculations/__tests__/world.ts`), and two whose conversations are in `apps/agent-runtime` (`two-ways.integration.ts`, `who-gets-it-talking.integration.ts`, `one-of-several.integration.ts`). */
const NOT_HERE = ['across', 'any-order', 'any-order-workers', 'asked', 'confirmed', 'at-once', 'came-in', 'document-records', 'document-records-later', 'grants', 'in-a-conversation', 'not-attached', 'of-person', 'over-lines', 'passed-away', 'promised', 'recipients', 'records-around', 'repairs', 'several', 'speaks-for', 'speed', 'taken']

test('every test of the gateway is here', () => {
  const files = readdirSync(import.meta.dir).flatMap((name) => /^(.+)\.integration\.ts$/.exec(name)?.[1] ?? [])
  expect([...Object.keys(FILES), ...NOT_HERE].sort()).toEqual(files.sort())
})

work.isTalk = true
// a file that runs behind this one in the same program has cases again
afterAll(() => void (work.isTalk = false))
for (const [name, tests] of Object.entries(FILES)) {
  describe(name, async () => {
    await tests()
  })
}
