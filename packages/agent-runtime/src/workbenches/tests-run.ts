/**
 * What the last run of tests on a workbench has said, in the words that the usual programs print at their end (TOL-5). It is what the agent let run, so it
 * stands beside the difference as something to look at, and never as a reason to ask nobody.
 */
import { stripVTControlCharacters } from 'node:util'

export interface TestsRun { passed: number; failed: number }

/** Each has groups for what passed and what failed, or for all of them. The last place in the text counts: a longer output ends with the sum. */
const FORMS: ReadonlyArray<{ passed: RegExp; failed: RegExp | null; isAll?: true }> = [
  // surefire, of Maven and Gradle: "Tests run: 14, Failures: 1, Errors: 0, Skipped: 0"
  { passed: /\bTests run: (\d{1,7}), Failures: \d{1,7}/g, failed: /\bTests run: \d{1,7}, Failures: (\d{1,7}), Errors: (\d{1,7})/g, isAll: true },
  // unittest of Python: "Ran 14 tests in 0.1s" and "FAILED (failures=1, errors=2)"
  { passed: /^Ran (\d{1,7}) tests? in /gm, failed: /^FAILED \((?:failures=(\d{1,7}))?(?:, )?(?:errors=(\d{1,7}))?/gm, isAll: true },
  // Node.js: "# pass 14" and "ℹ fail 0"
  { passed: /^[#ℹ] pass (\d{1,7})$/gm, failed: /^[#ℹ] fail (\d{1,7})$/gm },
  // jest, vitest, pytest, mocha, cargo, bun, dotnet: "1 failed, 13 passed", "14 passing", "14 pass"
  { passed: /(?:^|[\s,|(=.])(\d{1,7}) pass(?:ed|ing)?\b/gm, failed: /(?:^|[\s,|(=;])(\d{1,7}) fail(?:ed|ing|ures?)?\b/gm },
]

const last = (pattern: RegExp, text: string): number | null => {
  const found = [...text.matchAll(pattern)].at(-1)
  return found === undefined ? null : found.slice(1).reduce((sum, one) => sum + Number(one ?? 0), 0)
}

/** Null: it does not look like the end of a run of tests. */
export function testsIn(output: string): TestsRun | null {
  // colours stand between the words
  const text = stripVTControlCharacters(output).replaceAll('\r\n', '\n')
  for (const { passed, failed, isAll } of FORMS) {
    const [good, bad] = [last(passed, text), failed === null ? null : last(failed, text)]
    if (good === null && (isAll || bad === null)) continue
    return isAll ? { passed: Math.max(0, good! - (bad ?? 0)), failed: bad ?? 0 } : { passed: good ?? 0, failed: bad ?? 0 }
  }
  return null
}
