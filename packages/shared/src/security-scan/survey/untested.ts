/**
 * Behaviour that no test seems to look at (SCN-5, the search for missing tests). Two sources, the better one first:
 *
 * - A coverage file of the repository (`../coverage.ts`): lines that no test runs. Marked is what decides something there: a condition, an error, a limit, a right.
 * - Without one, the names: a routine whose name stands in no test, and an error whose words stand in none.
 *
 * And tests that check nothing: a test without a single check in it.
 */
import type { CoveredFile } from '../coverage.ts'
import type { SurveyLanguage } from './languages.ts'
import { Blocks, LINE_MAX_CHARS, type Mark, Marks } from './marks.ts'
import { isCommentLine } from './ways-in.ts'

const FAILS = /\b(?:throw|raise|panic!?|reject|abort|die|fail)\b|\bcatch\b|\bexcept\b|\brescue\b|\breturn\s+(?:nil\s*,\s*)?(?:err\b|fmt\.Errorf|errors\.)|\bErr\s*\(|\.status\(\s*[45]\d\d|\b(?:BadRequest|NotFound|Forbidden|Unauthorized|Conflict|UnprocessableEntity)\s*\(/
const RIGHTS = /\b(?:role|roles|permission|permissions|owner(?:Id|_id)?|isAdmin|is_admin|can[A-Z]\w+|may[A-Z]\w+|allow(?:ed|s)?|authori[sz]e\w*|has_?(?:role|permission|access)\w*|current_?user|forbidden)\b/i
const LIMITS = /(?:[<>]=?|===?|!==?)\s*-?\d|\b(?:min|max|limit|length|size|count|until|expires?|deadline|quota)\w*\s*(?:[<>]=?)|[<>]=?\s*(?:this\.|self\.)?\w*(?:min|max|limit|length|size|count|quota)\w*/i
const DECIDES = /\b(?:if|elif|else\s+if|switch|case|when|match|unless|while)\b|\s\?\s|&&|\|\||\band\b|\bor\b|\breturn\b/

const kindOf = (line: string): string | null => (FAILS.test(line) ? 'untested_failure' : RIGHTS.test(line) && DECIDES.test(line) ? 'untested_access' : LIMITS.test(line) ? 'untested_limit' : DECIDES.test(line) ? 'untested_rule' : null)

const WORD = /[A-Za-z_$][\w$]{2,}/g
/** What the tests of a repository say: every word in them, and which of them name a file. */
export class TestWords {
  private readonly words = new Set<string>()
  private readonly testsOf = new Map<string, Set<string>>()
  files = 0

  read(path: string, lines: readonly string[]): void {
    this.files++
    for (const raw of lines) {
      const line = raw.slice(0, LINE_MAX_CHARS)
      for (const [word] of line.matchAll(WORD)) this.words.add(word)
      if (/\b(?:import|require|from|use|using|include|mock|patch)\b/.test(line)) {
        for (const [, name] of line.matchAll(/([\w-]+)(?:\.\w+)?["'`;\s)]*(?:$|[;,)"'`])/g)) this.add(name!, path)
      }
    }
    // `cart.test.ts`, `test_cart.py`, `CartTest.java`, `cart_test.go`
    const own = path.slice(path.lastIndexOf('/') + 1).split('.')[0]!
    this.add(own.replace(/^(?:test|tests)[-_]?|[-_]?(?:tests?|specs?)$/gi, ''), path)
  }

  private add(name: string, path: string): void {
    const key = name.toLowerCase()
    if (key.length < 3 || key === 'index' || key === 'main') return
    const known = this.testsOf.get(key)
    if (!known) this.testsOf.set(key, new Set([path]))
    else if (known.size < 20) known.add(path)
  }

  has(word: string): boolean {
    return this.words.has(word)
  }

  /** Tests that name a file, five at most. */
  of(path: string): string[] {
    const name = path.slice(path.lastIndexOf('/') + 1).split('.')[0]!.toLowerCase()
    return [...(this.testsOf.get(name) ?? [])].slice(0, 5)
  }
}

/** The words by which a test would know this error: its class, its code, its message. */
function knowsError(line: string, tests: TestWords): boolean {
  const said = [...line.slice(Math.max(0, line.search(FAILS))).matchAll(WORD)].map(([word]) => word).filter((word) => !/^(?:throw|new|raise|return|if|else|catch|except|Error|Exception|err|error|this|self|null|undefined|string|status|json|send|message|from|with|the|and|not|for|was|are|has)$/i.test(word))
  return said.length > 0 && said.every((word) => tests.has(word))
}

export function untestedPlaces(lines: readonly string[], language: SurveyLanguage | null, routineAt: ReadonlyArray<string | null>, tests: TestWords, covered: CoveredFile | null, max = 200): Mark[] {
  const marks = new Marks(max)
  const comment = (line: string) => language !== null && isCommentLine(line, language)
  if (covered) {
    const open = new Set(covered.open)
    for (const at of covered.open) {
      const line = lines[at - 1]?.slice(0, LINE_MAX_CHARS)
      if (line === undefined || comment(line)) continue
      const kind = kindOf(line)
      if (kind) marks.add(at, kind)
      // a routine that no test ever enters
      else if (routineAt[at - 1] !== null && open.has(at + 1)) marks.add(at, 'untested_rule')
    }
    return marks.found
  }
  const blocks = new Blocks()
  const isNamed: boolean[] = []
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!.slice(0, LINE_MAX_CHARS)
    if (line.trim() === '' || comment(line)) continue
    const name = routineAt[i] ?? null
    isNamed.length = blocks.next(line, name !== null)
    if (name !== null) {
      const known = tests.has(name)
      if (!known) marks.add(i + 1, 'untested_rule')
      isNamed.push(known)
      continue
    }
    const kind = isNamed.length === 0 ? null : kindOf(line)
    if (!kind) continue
    // in a routine that a test names, only an error that no test knows by a word of its own
    if (isNamed.at(-1)) {
      if (kind === 'untested_failure' && !knowsError(line, tests)) marks.add(i + 1, kind)
    } else if (kind !== 'untested_rule') marks.add(i + 1, kind)
  }
  return marks.found
}

const TEST_BEGINS: Readonly<Record<SurveyLanguage | 'other', RegExp>> = {
  typescript: /^\s*(?:it|test|specify)(?:\.(?:only|concurrent|each\([^)]*\)))?\s*\(/,
  python: /^\s*(?:async\s+)?def\s+test_?\w*\s*\(/,
  java: /^\s*(?:@Test\b.*)?(?:public\s+)?(?:void|fun)\s+\w+\s*\(/,
  csharp: /^\s*public\s+(?:async\s+)?(?:void|Task)\s+\w+\s*\(/,
  go: /^func\s+Test\w*\s*\(/,
  php: /^\s*(?:public\s+)?function\s+test\w*\s*\(|^\s*(?:it|test)\s*\(/,
  other: /^\s*(?:it|test)\b/,
}
const CHECKS = /\b(?:expect|assert\w*|should\w*|verify\w*|require\w*|check\w*|ensure\w*|toMatch\w*|Assertions?|Assert|Mockito|t\.(?:Error|Fatal|Fail)\w*|self\.(?:assert|fail)\w*|pytest\.raises|raises|done|fail|throws)\b|\.(?:should|must|expect\w*)\b/i

/** Tests without a check: whatever the code does, they are green. */
export function emptyTests(lines: readonly string[], language: SurveyLanguage | null, max = 60): Mark[] {
  const marks = new Marks(max)
  const begins = TEST_BEGINS[language ?? 'other']
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!.slice(0, LINE_MAX_CHARS)
    if (!begins.test(line)) continue
    const blocks = new Blocks()
    blocks.next(line, true)
    let [isChecked, n, has] = [CHECKS.test(line.replace(begins, '')), i + 1, false]
    for (; n < lines.length && !isChecked; n++) {
      const text = lines[n]!.slice(0, LINE_MAX_CHARS)
      if (text.trim() === '') continue
      if (blocks.next(text, false) === 0) break
      has ||= !/^\s*[)}\]]/.test(text)
      isChecked = CHECKS.test(text)
    }
    // one line that is closed at once is a test to come, or stands elsewhere
    if (!isChecked && has) marks.add(i + 1, 'test_checks_nothing')
  }
  return marks.found
}
