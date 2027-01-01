/**
 * CWK-2: reads how many tests passed from what a test command wrote, so that a run's step "Tests" says what happened and not what an
 * agent says happened. Two parts, and both must hold: the command runs tests (`isTestCommand`), and its output has the summary of a test
 * runner that is known here (`readTestOutput`). Several summaries in one output (the packages of a repository, one after another) are added,
 * unless the command ran the same tests more than once.
 *
 * Pure and browser-safe.
 */

export interface TestCount {
  passed: number
  failed: number
  skipped: number
  total: number
}

const RUNNERS = [
  // JavaScript
  /\b(?:npm|pnpm|yarn|bun)\s+(?:workspace\s+(?!-)\S+\s+|-[\w-]+(?:=\S+| (?!-)\S+)?\s+)*(?:run\s+|run-script\s+)?(?:t|tst|test|tests|check|verify|ci|e2e|spec)(?::[\w:.-]+)?\b/,
  /\b(?:npm|pnpm|yarn|bun)\s+(?:-[\w-]+(?:=\S+| (?!-)\S+)?\s+)*(?:run\s+|run-script\s+)?[\w.-]+[:-]tests?\b/,
  /\b(?:vitest|jest|mocha|ava|tap|jasmine|karma|qunit|cypress\s+run|playwright\s+test|wdio|testcafe|react-scripts\s+test|ng\s+test|nx\s+(?:run-many\s+.*)?test|turbo\s+(?:run\s+)?test)\b/,
  /\b(?:node|deno|tsx)\s+(?:[^|;&]*\s)?(?:--test|test)\b/,
  // Python
  /\b(?:pytest|py\.test|tox|nox|nosetests|unittest|manage\.py\s+test)\b/,
  // Go, Rust, .NET, JVM
  /\bgo\s+test\b/, /\bgotestsum\b/, /\bcargo\s+(?:\+\S+\s+)?(?:test|t|nextest)\b/, /\bdotnet\s+(?:test|vstest)\b/,
  /\bmvnw?\b[^|;&]*\b(?:test|verify|install|package|integration-test)\b/, /\bgradlew?(?:\.bat)?\b[^|;&]*\b(?:\w*[tT]est\w*|check|build)\b/, /\bsbt\b[^|;&]*\btest/, /\blein\s+test\b/,
  // PHP, Ruby, Elixir, Swift, Dart, C and C++
  /\b(?:phpunit|pest|codecept|behat)\b/, /\bartisan\s+test\b/, /\bcomposer\s+(?:run\s+|run-script\s+)?[\w:-]*test\b/,
  /\b(?:rspec|minitest|cucumber)\b/, /\b(?:rake|rails)\s+(?:test|spec)\b/, /\bmix\s+test\b/, /\bswift\s+test\b/, /\bxcodebuild\b[^|;&]*\btest\b/, /\b(?:flutter|dart)\s+test\b/, /\bctest\b/,
  /\b(?:make|just|task)\s+(?:[\w./=-]+\s+)*(?:test|tests|check|verify|ci)[\w:-]*\b/, /\bbazel\s+test\b/,
]

/** What only reads a file or searches in it: words like "test" in it run nothing. */
const ONLY_READS = /^\s*(?:cat|less|head|tail|grep|rg|ls|find|sed\s+-n|awk|echo|printf|git|cd|pwd|wc|which|type|tree|stat|file|diff|code|vi|vim|nano|mkdir|rm|cp|mv|touch|npm\s+(?:i|install|ci|view|ls)|(?:pnpm|yarn|bun)\s+(?:i|install|add|remove))\b/

const COMMAND_MAX_CHARS = 2_000

/** The parts of a shell command, each without what only prepares it. */
const partsOf = (command: string): string[] => command
  .slice(0, COMMAND_MAX_CHARS)
  .replace(/[ \t]+/g, ' ')
  .split(/\s*(?:&&|\|\||;|\n|\|)\s*/)
  .map(part => part.replace(/^\s*(?:(?:[A-Za-z_]\w*=(?:"[^"]*"|'[^']*'|\S*)|time|timeout\s+\S+|env|sudo|npx|bunx|pnpx|uv\s+run|poetry\s+run|pipenv\s+run|bundle\s+exec|xvfb-run(?:\s+-a)?|do|then)\s+|[({]\s*)*/, ''))

const runsTests = (part: string): boolean => part.trim() !== '' && !ONLY_READS.test(part) && RUNNERS.some(runner => runner.test(part))

/** Whether a shell command runs tests. */
export function isTestCommand(command: string): boolean {
  return partsOf(command).some(runsTests)
}

/** Runners that take the same files of tests: `node --test a.test.mjs` and `bun test a.test.mjs` run the same ones. */
const SAME_FILES = /^(?:(?:node|bun|deno|tsx)(?: --?[a-z][\w-]*(?:=\S+)?)*? (?:--)?test|(?:vitest(?: run)?|jest|mocha))(?= |$)/

/** Which tests a part of a command runs, as a text that is the same for the same ones. */
function testsOf(part: string): string {
  const text = part.replace(/\s*\d?>+\s*(?:&\d|\S+)/g, '').replace(/[)}\s]+$/, '').trim()
  const runner = SAME_FILES.exec(text)?.[0]
  if (!runner) return text
  const files = text.slice(runner.length).trim().split(' ').filter(word => word && !/^--?[a-z][\w-]*(?:=\S*)?$/i.test(word)).sort()
  // Without a name each takes the files that it knows, which are the same ones for two of them
  return files.length > 0 || /^(?:node|bun) /.test(runner) ? `files ${files.join(' ')}` : text
}

/** The same tests ran more than once in `command`: with two runners, or again and again in a loop to see whether they always pass. */
function runsThemAgain(command: string, summaries: number): boolean {
  const parts = partsOf(command)
  const first = parts.findIndex(runsTests)
  const loop = parts.findIndex(part => /^(?:for|while|until) /.test(part))
  const isRepeated = loop >= 0 && loop < first
  if (first < 0 || parts.slice(isRepeated ? loop : first).some(part => /^(?:cd|pushd|popd)\b/.test(part))) return false
  const tests = parts.filter(runsTests).map(testsOf)
  if (new Set(tests).size > 1) return false
  return tests.length >= summaries || (isRepeated && !tests[0]!.includes('$'))
}

/** The colors a terminal gets. */
const ANSI = /\u001b\[[0-9;?]*[ -/]*[@-~]/g

/** What a runner of several packages puts before each line of theirs: "web:test: ", "packages/web test: ". */
const PACKAGE_PREFIX = /^[@\w./-]+[: ]test(?::[\w-]+)*: /

const int = (text: string | undefined): number => (text ? Number(text.replace(/[,_]/g, '')) || 0 : 0)
/** The number before one of `words` in a list such as "1 failed, 2 skipped, 19 passed". */
function before(list: string, words: string): number {
  let sum = 0
  for (const m of list.matchAll(new RegExp(`(\\d[\\d,]*)\\s+(?:${words})\\b`, 'gi'))) sum += int(m[1])
  return sum
}
const of = (passed: number, failed: number, skipped: number): TestCount => ({ passed, failed, skipped, total: passed + failed + skipped })

/** Each runner's summary, in an output without colors. A runner that prints two (a line for files and one for tests) is read at the tests. */
const READERS: ReadonlyArray<(text: string) => TestCount[]> = [
  // Vitest: "      Tests  8 failed | 14 passed | 1 skipped (23)"
  text => [...text.matchAll(/^\s*Tests\s{2,}((?:\d+ [a-z]+(?: \| )?)+)\s*\(\d+\)\s*$/gm)].map(m => of(before(m[1]!, 'passed'), before(m[1]!, 'failed'), before(m[1]!, 'skipped|todo'))),
  // Jest: "Tests:       1 failed, 2 skipped, 19 passed, 22 total"
  text => [...text.matchAll(/^[^\S\n]*Tests:\s+(?!\s)(.*\d total)\s*$/gm)].map(m => of(before(m[1]!, 'passed'), before(m[1]!, 'failed'), before(m[1]!, 'skipped|todo|pending'))),
  // Bun: " 14 pass\n 2 skip\n 8 fail\n 40 expect() calls\nRan 24 tests across 3 files."
  text => [...text.matchAll(/^(?=[^\S\n]*\d)((?:\s*\d+ (?:(?:pass|skip|todo|fail|error|errors|filtered out|expect\(\) calls)[ \t]*|snapshots?.*)\n){1,8})\s*Ran \d+ tests? across/gm)].map(m => of(before(m[1]!, 'pass'), before(m[1]!, 'fail|errors?'), before(m[1]!, 'skip|todo'))),
  // node:test and TAP: "# tests 22\n# suites 3\n# pass 14\n# fail 8\n# cancelled 0\n# skipped 0\n# todo 0" (also with "ℹ")
  text => [...text.matchAll(/^[#ℹ] tests \d+\s*\n((?:[#ℹ] [a-z_]+ [\d.]+[ \t]*\n?){1,10})/gm)].map(m => {
    const n = (word: string) => int(new RegExp(`^[#ℹ] ${word} (\\d+)`, 'm').exec(m[1]!)?.[1])
    return of(n('pass'), n('fail') + n('cancelled'), n('skipped') + n('todo'))
  }),
  // Mocha and Cypress: "  14 passing (2s)\n  1 pending\n  8 failing"
  text => [...text.matchAll(/^\s*(\d+) passing\b.*\n((?:\s*\d+ (?:pending|failing)\b.*\n?){0,2})/gm)].map(m => of(int(m[1]), before(m[2]!, 'failing'), before(m[2]!, 'pending'))),
  // Playwright: "  2 failed\n    [chromium] › …\n  1 flaky\n  3 skipped\n  14 passed (12.3s)"
  text => [...text.matchAll(/^ {2}(\d+) passed \(\d+(?:\.\d+)?(?:ms|s|m|h)\)\s*$/gm)].map(m => {
    const head = text.slice(0, m.index)
    const line = (word: string) => int([...head.matchAll(new RegExp(`^ {2}(\\d+) ${word}\\s*$`, 'gm'))].at(-1)?.[1])
    return of(int(m[1]) + line('flaky'), line('failed') + line('interrupted'), line('skipped') + line('did not run'))
  }),
  // and one in which none passed ends with those that failed
  text => (/^ {2}\d+ passed \(/m.test(text) ? [] : [...text.matchAll(/^ {2}(\d+) failed\s*\n {4}\S.* › /gm)].slice(-1).map(m => of(0, int(m[1]), int(/^ {2}(\d+) (?:skipped|did not run)\s*$/m.exec(text.slice(m.index))?.[1])))),
  // pytest: "=== 1 failed, 21 passed, 2 skipped in 0.12s ===", also "-q": "22 passed in 0.12s"
  text => [...text.matchAll(/^=*\s*((?:\d+ (?:failed|passed|skipped|errors?|xfailed|xpassed|deselected|warnings?|rerun)(?:, )?)+) in \d[\d.]*s(?: \([\d:]+\))?\s*(?:=+\s*)?$/gm)]
    .map(m => of(before(m[1]!, 'passed|xfailed|xpassed'), before(m[1]!, 'failed|errors?'), before(m[1]!, 'skipped'))),
  // unittest: "Ran 22 tests in 0.004s\n\nFAILED (failures=2, errors=1, skipped=3)"
  text => [...text.matchAll(/^Ran (\d+) tests? in [\d.]+s(?=[^\S\n]*\n)\s*(OK|FAILED)(?: \(([^)]*)\))?/gm)].map(m => {
    const n = (word: string) => int(new RegExp(`(?:^|\\b)${word}=(\\d+)`).exec(m[3] ?? '')?.[1])
    const failed = n('failures') + n('errors')
    return of(Math.max(0, int(m[1]) - failed - n('skipped')), failed, n('skipped'))
  }),
  // Cargo: "test result: FAILED. 14 passed; 8 failed; 1 ignored; 0 measured; 0 filtered out"
  text => [...text.matchAll(/^test result: \w+\. (\d+) passed; (\d+) failed; (\d+) ignored/gm)].map(m => of(int(m[1]), int(m[2]), int(m[3]))),
  // cargo nextest: "     Summary [   0.123s] 22 tests run: 14 passed, 8 failed, 1 skipped"
  text => [...text.matchAll(/^\s*Summary \[[^\]]+\]\s+\d+ tests? run: (.*)$/gm)].map(m => of(before(m[1]!, 'passed'), before(m[1]!, 'failed'), before(m[1]!, 'skipped'))),
  // .NET: "Failed!  - Failed:     8, Passed:    14, Skipped:     0, Total:    22", and the longer form of several lines
  text => [...text.matchAll(/(?:Passed|Failed|Skipped)!\s+-\s+Failed:\s*(\d+), Passed:\s*(\d+), Skipped:\s*(\d+), Total:\s*\d+/g)].map(m => of(int(m[2]), int(m[1]), int(m[3]))),
  text => [...text.matchAll(/^Total tests: (\d+)\s*\n((?:\s+(?:Passed|Failed|Skipped): \d+[ \t]*\n?){1,3})/gm)].map(m => {
    const n = (word: string) => int(new RegExp(`${word}: (\\d+)`).exec(m[2]!)?.[1])
    return of(n('Passed'), n('Failed'), n('Skipped'))
  }),
  // Maven: the last line of each module "Tests run: 22, Failures: 1, Errors: 0, Skipped: 2" without the time of one class
  text => [...text.matchAll(/^(?:\[\w+\]\s+)?Tests run: (\d+), Failures: (\d+), Errors: (\d+), Skipped: (\d+)\s*$/gm)].map(m => of(Math.max(0, int(m[1]) - int(m[2]) - int(m[3]) - int(m[4])), int(m[2]) + int(m[3]), int(m[4]))),
  // Gradle: "22 tests completed, 8 failed, 1 skipped"
  text => [...text.matchAll(/^(\d+) tests? completed(?:, (\d+) failed)?(?:, (\d+) skipped)?\s*$/gm)].map(m => of(Math.max(0, int(m[1]) - int(m[2]) - int(m[3])), int(m[2]), int(m[3]))),
  // PHPUnit: "OK (22 tests, 40 assertions)", "Tests: 22, Assertions: 40, Failures: 8, Skipped: 1."; Pest: "  Tests:    8 failed, 14 passed (40 assertions)"
  text => [...text.matchAll(/^OK \((\d+) tests?, \d+ assertions?\)/gm)].map(m => of(int(m[1]), 0, 0)),
  text => [...text.matchAll(/^Tests: (\d+), Assertions: \d+(.*)$/gm)].map(m => {
    const n = (word: string) => int(new RegExp(`${word}: (\\d+)`).exec(m[2]!)?.[1])
    const failed = n('Failures') + n('Errors')
    const skipped = n('Skipped') + n('Incomplete')
    return of(Math.max(0, int(m[1]) - failed - skipped), failed, skipped)
  }),
  text => [...text.matchAll(/^\s*Tests:\s+((?:\d+ [a-z]+(?:, )?)+) \(\d+ assertions?\)\s*$/gm)].map(m => of(before(m[1]!, 'passed'), before(m[1]!, 'failed'), before(m[1]!, 'skipped|todos?|incomplete'))),
  // RSpec: "22 examples, 8 failures, 1 pending"; Minitest: "22 runs, 40 assertions, 8 failures, 0 errors, 1 skips"
  text => [...text.matchAll(/^(\d+) examples?, (\d+) failures?(?:, (\d+) pending)?(?:, (\d+) errors? occurred outside of examples)?/gm)].map(m => of(Math.max(0, int(m[1]) - int(m[2]) - int(m[3])), int(m[2]) + int(m[4]), int(m[3]))),
  text => [...text.matchAll(/^(\d+) (?:runs|tests), \d+ assertions, (\d+) failures, (\d+) errors, (\d+) skips/gm)].map(m => of(Math.max(0, int(m[1]) - int(m[2]) - int(m[3]) - int(m[4])), int(m[2]) + int(m[3]), int(m[4]))),
  // ExUnit: "3 doctests, 22 tests, 8 failures, 1 skipped"
  text => [...text.matchAll(/^((?:\d+ (?:doctests?|properties|property|tests?), )+)(\d+) failures?(?:, (\d+) (?:skipped|excluded|invalid))*\s*$/gm)].map(m => of(Math.max(0, before(m[1]!, 'doctests?|properties|property|tests?') - int(m[2]) - int(m[3])), int(m[2]), int(m[3]))),
  // Swift: "Executed 22 tests, with 1 test skipped and 8 failures (0 unexpected) in …" (the last line has them all)
  text => [...text.matchAll(/Executed (\d+) tests?, with (?:(\d+) tests? skipped and )?(\d+) failures?/g)].slice(-1).map(m => of(Math.max(0, int(m[1]) - int(m[2]) - int(m[3])), int(m[3]), int(m[2]))),
  // CTest: "64% tests passed, 8 tests failed out of 22"
  text => [...text.matchAll(/^\d+% tests passed, (\d+) tests? failed out of (\d+)/gm)].map(m => of(int(m[2]) - int(m[1]), int(m[1]), 0)),
  // Dart and Flutter: "00:02 +14 ~1 -8: Some tests failed."
  text => [...text.matchAll(/^\d+:\d+ \+(\d+)(?: ~(\d+))?(?: -(\d+))?: (?:All tests passed!|Some tests failed\.)/gm)].map(m => of(int(m[1]), int(m[3]), int(m[2]))),
  // Deno: "ok | 14 passed (3 steps) | 0 failed | 1 ignored (12ms)"
  text => [...text.matchAll(/^(?:ok|FAILED) \| (\d+) passed(?: \([^)]*\))? \| (\d+) failed(?: \([^)]*\))?(?: \| (\d+) ignored)?/gm)].map(m => of(int(m[1]), int(m[2]), int(m[3]))),
  goTests,
]

/** `go test -v`: its lines "--- PASS: TestName"; without `-v` Go names packages only, and a package is no test. */
function goTests(text: string): TestCount[] {
  if (!/^(?:ok|FAIL|---|\?)\s/m.test(text)) return []
  const n = (word: string) => [...text.matchAll(new RegExp(`^--- ${word}: `, 'gm'))].length
  const count = of(n('PASS'), n('FAIL'), n('SKIP'))
  return count.total > 0 ? [count] : []
}

/** An output is read from its end, where summaries are. */
const READ_MAX_CHARS = 1_000_000
const LINE_MAX_CHARS = 400

/**
 * The lines a summary can be in: with a number, or a runner's last word; no empty and no very long ones. What is left has no runs of
 * white space for the expressions above to try again and again, so a large output is read in a moment.
 */
function summaryLines(output: string): string {
  return output
    .slice(-READ_MAX_CHARS)
    .replace(ANSI, '')
    .split(/\r\n?|\n/)
    .map(line => (line.length <= LINE_MAX_CHARS ? line.trimEnd().replace(PACKAGE_PREFIX, '') : ''))
    .filter(line => /\d/.test(line) || /^(?:OK|FAILED)/.test(line))
    .join('\n')
}

/**
 * What the test runners in `output` counted; undefined when it has no summary of one that is known here. `command`: what wrote it. The same
 * tests that ran twice in it count once, and one that failed in either has failed: a small model ran its 8 tests with `node --test` and then
 * with `bun test`, and "16 of 16 pass" took the place of an earlier run of all of them, in which one failed (#1954).
 */
export function readTestOutput(output: string, command = ''): TestCount | undefined {
  const text = `${summaryLines(output)}\n`
  const found = READERS.flatMap(read => read(text)).filter(c => c.total > 0)
  if (found.length === 0) return undefined
  if (found.length > 1 && runsThemAgain(command, found.length)) {
    const most = found.reduce((a, b) => (b.total > a.total ? b : a))
    const failed = Math.max(...found.map(c => c.failed))
    return of(Math.max(0, most.total - failed - most.skipped), failed, Math.min(most.skipped, most.total - failed))
  }
  return found.reduce((sum, c) => of(sum.passed + c.passed, sum.failed + c.failed, sum.skipped + c.skipped))
}

// ─── Tests that a change adds ───────────────────────────────────────────────

const TEST_FILE = /(?:^|\/)(?:tests?|__tests__|spec|specs|e2e|integration)\/|[._-](?:test|tests|spec|e2e|cy|integration)\.[a-z]+$|(?:^|\/)test_[^/]+\.py$|(?:Tests?|Spec|IT)\.(?:java|kt|cs|php|swift|scala|groovy)$|_test\.(?:go|exs?|dart|rb|py)$|\.rs$/
const TEST_CASE = [
  /^\s*(?:it|test|specify|Deno\.test|example)(?:\.(?:only|each|concurrent|skipIf|if|todo|failing)[\w.]*(?:\([^)]*\))?)*\s*[(`]/, // JavaScript
  /^\s*(?:async\s+)?def\s+test\w*\s*\(/, // Python
  /^\s*func\s+Test\w*\s*\(/, // Go, Swift ("func testX")
  /^\s*func\s+test\w*\s*\(/,
  /^\s*#\[(?:tokio::|async_std::|rstest|test_case)?(?:test)?\b.*\]/, // Rust
  /^\s*@(?:Test|ParameterizedTest|RepeatedTest)\b/, // Java, Kotlin
  /^\s*\[(?:Fact|Theory|Test|TestCase|TestMethod)\b/, // .NET
  /^\s*(?:public\s+)?function\s+test\w*\s*\(/, // PHP
  /^\s*(?:it|test|specify|scenario|example)\s+["']/, // Ruby, Elixir
  /^\s*(?:test|testWidgets)\s*\(\s*["']/, // Dart
]

/** Whether a file holds tests, by its path. */
export const isTestPath = (path: string): boolean => TEST_FILE.test(path.replaceAll('\\', '/'))

/** How many tests a unified diff adds, less those it takes away; 0 when it takes away more. */
export function countNewTests(diff: string): number {
  let inTests = false
  let sum = 0
  for (const line of diff.split('\n')) {
    if (line.startsWith('diff --git ')) {
      inTests = TEST_FILE.test(line.slice(line.lastIndexOf(' b/') + 3).trim())
      continue
    }
    if (!inTests || line.startsWith('+++') || line.startsWith('---')) continue
    const sign = line[0]
    if (sign !== '+' && sign !== '-') continue
    if (TEST_CASE.some(form => form.test(line.slice(1)))) sum += sign === '+' ? 1 : -1
  }
  return Math.max(0, sum)
}

/** A path that no test depends on: text for people and pictures. A change of it alone does not make the last run of the tests old. */
export function isDocumentPath(path: string): boolean {
  return /\.(?:md|mdx|markdown|rst|adoc|png|jpe?g|gif|webp|svg|ico|pdf|docx?|pptx?|xlsx?)$/i.test(path) || /(?:^|\/)(?:LICENSE|LICENCE|NOTICE|CHANGELOG|AUTHORS|CODEOWNERS)(?:\.[a-z]+)?$/i.test(path)
}
