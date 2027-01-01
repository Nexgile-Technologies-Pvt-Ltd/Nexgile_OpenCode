/**
 * A part of a page that says nothing while its answer is out, and then comes, pushes down what stands below it. A walk over the pages finds it only where
 * the project has something for that part: a drawing of a document, a goal, an uploaded database. So each part says that it waits (`data-answer-waits`,
 * `packages/ui/src/lib/from-above.ts`), and what stands below it is not seen before it.
 */
import { expect, test } from 'bun:test'
import { Glob } from 'bun'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const SPECS = resolve(import.meta.dir, '..')

/** Where nothing of the page stands below it, or where somebody else says that it waits. */
const NOTHING_BELOW: Readonly<Record<string, string>> = {
  'alerts/PageAlerts.tsx': 'the cards of a page say it for all of them',
  'automations/RecommendedParts.tsx': 'the last part of its page',
  'do-not-touch/MarksBeside.tsx': 'drawn into the cards of the text',
  'drawings/DrawingsOfDocument.tsx': 'entries of a menu',
  'pages/SpecsHomePage.tsx': 'the archived projects, the last part of the start page',
  'programmes/ProgrammesBlock.tsx': 'a block of the start page',
  'restricted/DocumentMark.tsx': 'a card of the document says it',
  'shares/SharedWithMe.tsx': 'a block of the start page',
  'skills-library/SkillsLibraryPage.tsx': 'the settings, the last part of the page',
  'summaries/OnePage.tsx': 'entries of a menu',
}

/** What holds an answer, and nothing before it. */
const IS_ASKED = /status === 'loading'.*\) return null$|^ {2}if \((?:!\w+ \|\| )?!(?:data|list|settings|waiting)\b(?!\.).*\) return null$|status !== 'ready'.*\) return null$|return .*status === 'ready'.* \? .* : null$/

/** The lines of a file's components that answer with nothing while something is asked, and do not say in the lines before that they wait. */
const silent = (text: string): string[] => {
  const lines = text.split('\n')
  let isComponent = false
  return lines.flatMap((line, at) => {
    const name = /^(?:export )?(?:default )?(?:async )?(?:function|const) (\w)/.exec(line)?.[1]
    if (name) isComponent = name !== name.toLowerCase()
    return isComponent && IS_ASKED.test(line) && !lines.slice(Math.max(0, at - 4), at).some((before) => before.includes('data-answer-waits')) ? [line.trim()] : []
  })
}

test('a part that says nothing while its answer is out says that it waits', () => {
  const found: Record<string, string[]> = {}
  for (const file of new Glob('**/*.tsx').scanSync(SPECS)) {
    const path = file.replaceAll('\\', '/')
    const lines = path.includes('__tests__/') ? [] : silent(readFileSync(join(SPECS, file), 'utf8'))
    if (lines.length > 0) found[path] = lines
  }
  const unexpected = Object.entries(found).filter(([path]) => !(path in NOTHING_BELOW))
  expect(unexpected, 'return <div data-answer-waits="" /> while it is asked, or say above why nothing stands below it').toEqual([])
  // what is not silent any more goes from the list
  expect(Object.keys(NOTHING_BELOW).filter((path) => !(path in found))).toEqual([])
})

test('it knows a silent part when it sees one', () => {
  const part = (...lines: string[]) => silent(['function Part() {', ...lines, '}'].join('\n'))
  expect(part("  if (state.status === 'loading') return null")).toHaveLength(1)
  expect(part("  if (state.status !== 'ready' || state.value.items.length === 0) return null")).toHaveLength(1)
  expect(part("  return state.status === 'ready' ? <Some value={state.value} /> : null")).toHaveLength(1)
  expect(part("  if (state.status === 'loading') return <div data-answer-waits=\"\" />", "  if (state.status !== 'ready') return null")).toEqual([])
  expect(part('  if (!data) return null')).toHaveLength(1)
  expect(part('  if (!on || !list || list.items.length === 0) return null')).toHaveLength(1)
  expect(part("  const value = state.status === 'ready' ? state.value : null")).toEqual([])
  expect(silent("function kindOf(file) {\n  if (file.status !== 'ready') return null\n}")).toEqual([])
})
