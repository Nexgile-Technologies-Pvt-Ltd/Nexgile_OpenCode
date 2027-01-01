/**
 * Times are those of the person, and on a page about what holds in an area those of the area (docs/agents/console.md). A time alone does not say which of the two it is:
 * whoever sits elsewhere reads "15:44" as their own. So each page whose parts write a moment by the clock of the area also says whose clock that is.
 */
import { expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'

const SRC = join(import.meta.dir, '../..')
const code = new Map(
  readdirSync(SRC, { recursive: true, encoding: 'utf8' })
    .map((file) => file.replaceAll('\\', '/'))
    .filter((file) => file.endsWith('.tsx') && !file.includes('__tests__'))
    .map((file) => [file, readFileSync(join(SRC, file), 'utf8').replace(/(?<!\w)\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, '').replaceAll('Intl.DateTimeFormat().resolvedOptions().timeZone', 'ofThePerson')]),
)
const isPage = (file: string): boolean => file !== 'ui/Page.tsx' && /<Page\b/.test(code.get(file)!)
/** What stands on the page of this file, also what it loads later. Another page says it itself. */
function partsOf(file: string, found = new Set<string>()): Set<string> {
  found.add(file)
  for (const [, from, later] of code.get(file)!.matchAll(/^import\s+(?!type\b)[^;'\n]*?from\s+'(\.[^']+)'|import\('(\.[^']+)'\)/gm)) {
    const part = relative(SRC, join(SRC, dirname(file), (from ?? later)!)).replaceAll('\\', '/')
    if (code.has(part) && !found.has(part) && !isPage(part)) partsOf(part, found)
  }
  return found
}
/** A moment written by another clock than that of the browser. */
const BY_THE_AREA = /\b(?:clockIn|momentIn|longDateIn|dateIn|sinceIn|changedDayIn|dayTime|shortDay|clockAt|timesIn|spanIn|whenIn)\([^\n]*?\b(?:timeZone|zone)\b/
const SAYS_IT = /<AreaClock\b|\bt\('(?:access\.times\.more|agents\.(?:cost\.)?zone|areaFiles\.zone|changes\.over\.paper\.time|evidence\.zone|models\.zone|overview\.timeZone|quality\.zone|runs\.(?:find|head)\.zone|usage\.zone)'/

/** Pages that need not say it, and why. */
const NEED_NOT: Readonly<Record<string, string>> = {
  'agents/pages/AgentPage.tsx': 'the days of the filter, beside a sum',
  'case-tests/sets/MakeTests.tsx': 'a name that somebody can change',
  'connections/pages/NewDocumentSystem.tsx': 'there is nothing yet that has a time',
  'databases/pages/NewDatabase.tsx': 'there is nothing yet that has a time',
  'kept/pages/KeptPage.tsx': 'its times are those of the person',
  'memory/pages/ServiceDifferences.tsx': 'it shows no time',
  'models/makers/AddMaker.tsx': 'its test is of this moment',
  'models/makers/ModelsOf.tsx': 'its test is of this moment',
  'other-agents/pages/AddAgent.tsx': 'there is nothing yet that has a time',
  'pages/Starts.tsx': 'the city stands beside each time',
  'quality/rounds/JudgeRuns.tsx': 'a name that somebody can change',
  'schedules/pages/ByClock.tsx': 'each schedule has a clock of its own, and its city stands beside it',
  'systems/pages/Together.tsx': 'it shows no time',
}

test('a page that writes times by the clock of its area says whose clock it is', () => {
  const pages = [...code.keys()].filter(isPage)
  expect(pages.length).toBeGreaterThan(100)
  const silent = pages.filter((page) => {
    const parts = [...partsOf(page)].map((part) => code.get(part)!)
    return parts.some((text) => BY_THE_AREA.test(text)) && !parts.some((text) => SAYS_IT.test(text))
  })
  // a new one here: `<AreaClock timeZone={…} />` as the last line of the page (src/ui/AreaClock.tsx)
  expect(silent.toSorted()).toEqual(Object.keys(NEED_NOT))
})
