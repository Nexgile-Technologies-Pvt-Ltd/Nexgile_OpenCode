/**
 * A number that stands alone in a page (#2532), in a small mark behind a name, in a cell or in brackets, has the separators of the reader's language as
 * one in a sentence has: `formatNumber`. `{count}` between two tags is drawn as it comes: "8420" beside "8,420 requirements" on the next page.
 */
import { expect, test } from 'bun:test'
import { join } from 'node:path'

const ROOT = join(import.meta.dir, '../../apps/web/src')
/** `{count}`, `{group.findings.length}` as what stands in a page, not as a prop and not as code. */
const ALONE = /(?<![=$\w])\{((?:[\w$.?!])*(?:\bcount|Count|\btotal|Total|\.length|\.size))\}/g
const CODE_BEFORE = /(?:=>|[,(:?&|=]|\b(?:const|let|import|export|function))\s*$/
/** `{ n: list.length }` in a sentence: `n` and `number` are written as they are given. */
const GIVEN = /\bt\([^\n]*?\b(n|number): ((?:[\w$.?!]|\[\w+\])*(?:\bcount|Count|\btotal|Total|\.length|\.size)(?: [-+] \d+)?|countOf\([^()]*\))(?= ?[,}])/g
const SENTENCE = 'a sentence, written by `t` or with `formatNumber`'
const ELSEWHERE: Record<string, string> = {
  'specs/components/SpecsSubNav.tsx count': 'an element',
  'specs/components/walk/WalkSteps.tsx count': SENTENCE,
  'specs/first-steps/FirstStepsDrawer.tsx count': SENTENCE,
  'specs/knowledge/KnowledgeFolders.tsx count': SENTENCE,
  'specs/knowledge/ReadingNotes.tsx total': 'a comment',
  'specs/releases/ReleaseForm.tsx count': 'an element with a sentence',
  'specs/tests/TestCasesPage.tsx total': 'an element with a sentence',
  'specs/tests/TestRunPage.tsx total': 'an element with a sentence',
  'specs/tests/TestRunsPage.tsx total': 'an element with a sentence',
  'specs/tests/bug-parts.tsx total': 'an element with a sentence',
  'specs/versions/EverythingDone.tsx number: freshCount': SENTENCE,
  'specs/views/FiltersBar.tsx filterCount': 'never more than there are filters',
  'specs/views/RoadmapView.tsx unscheduledCount': SENTENCE,
  'studio/ontology/PeoplePage.tsx count': 'one to three',
  'studio/reshape/Outcome.tsx count': 'an element with a sentence',
  'studio/tests/Untouched.tsx count': SENTENCE,
  'studio/try/Plan.tsx count': SENTENCE,
}

test('a number that stands alone in a page has the separators of the reader', async () => {
  const found: Record<string, string> = {}
  let seen = 0
  for await (const name of new Bun.Glob('**/*.tsx').scan(ROOT)) {
    const file = name.replaceAll('\\', '/')
    if (/__tests__|^dev\//.test(file)) continue
    const text = await Bun.file(join(ROOT, file)).text()
    seen++
    const places = [...[...text.matchAll(ALONE)].filter(({ index }) => !CODE_BEFORE.test(text.slice(Math.max(0, index - 40), index))).map((one) => one[1]!), ...[...text.matchAll(GIVEN)].map((one) => `${one[1]}: ${one[2]}`)]
    for (const place of places) found[`${file} ${place}`] = ELSEWHERE[`${file} ${place}`] ?? ''
  }
  expect(seen).toBeGreaterThan(1_000)
  expect(found).toEqual(ELSEWHERE)
})
