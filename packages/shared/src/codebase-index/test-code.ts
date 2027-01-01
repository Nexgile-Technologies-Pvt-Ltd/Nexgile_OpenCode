/**
 * DBR-7: whether lines of a test file belong to a test that runs, or to one that somebody switched off. A test that is
 * switched off proves nothing: what it expects may have been wrong for years.
 *
 * `switchedOff` knows the ways of the usual test tools: a mark on the test or on the group around it (`it.skip`, `xit`,
 * `@Disabled`, `[Ignore]`, `[Fact(Skip = "…")]`, `@pytest.mark.skip`, `#[ignore]`, `@Test(enabled = false)`, a tag `@skip`
 * of a feature file), a call that stops the test at its start (`t.Skip()`, `pytest.skip()`, `$this->markTestSkipped()`),
 * and a test that is a comment. What a mark covers is read from the indentation, as every formatter writes it. A test that
 * is left out on some machines only (`skipif`, `@DisabledOnOs`, a skip inside an `if`) runs on the others: it counts.
 *
 * Browser-safe and pure (`@nexgile/shared/codebase-index/test-code`).
 */
import { isTestPath } from './worth-documenting.ts'

/** What a piece of code is: null when it is no test, `on` for a test that runs as far as its file says, `off` for one that does not. */
export type TestCodeState = 'on' | 'off'

/** The line, from 1, that switches a test off. */
export interface SwitchedOff {
  line: number
}

interface Marks {
  /** Stands on a line of its own above the test or the group, or in front of it on the same line. */
  above: readonly RegExp[]
  /** Is the first line of the test or of the group itself. */
  opens: readonly RegExp[]
  /** A statement at the start of the test. */
  inside: readonly RegExp[]
  /** Switches off the whole file. */
  file: readonly RegExp[]
}

const NONE: Marks = { above: [], opens: [], inside: [], file: [] }

const SCRIPT: Marks = {
  ...NONE,
  opens: [/^(?:x(?:it|test|describe|context|specify|scenario|feature)|(?:it|test|describe|context|suite|specify|scenario|feature|bench)(?:\.\w+)*\.(?:skip|todo|fixme|failing))\b(?!If)/i],
  inside: [/^(?:this|t|ctx)\.skip\(/, /^test\.(?:skip|fixme)\(\s*(?:\)|true\b)/],
}
const JVM: Marks = {
  ...NONE,
  above: [/^@(?:[\w.]+\.)?(?:Disabled|Ignore)\b(?!On|If|For|In)/, /^@(?:[\w.]+\.)?Test\b.*\benabled\s*=\s*false\b/],
}
const DOTNET: Marks = {
  ...NONE,
  above: [/^\[(?:[\w.]+(?:\((?:"(?:[^"\\\]]|\\.)*"|[^"()\]]|\((?:"(?:[^"\\\]]|\\.)*"|[^"()\]])*\))*\))?\s*,\s*)*(?:[\w.]+\.)?Ignore(?:Attribute)?\b/, /^\[.*\b(?:Fact|Theory)(?:Attribute)?\s*\(.*\bSkip\s*=/, /^<(?:[\w.]+(?:\((?:"[^">]*"|[^"()>]|\((?:"[^">]*"|[^"()>])*\))*\))?\s*,\s*)*(?:[\w.]+\.)?Ignore\b/i],
  inside: [/^Assert\.(?:Ignore|Inconclusive)\s*\(/],
}
const PYTHON: Marks = {
  above: [/^@(?:pytest\.)?mark\.skip\b(?!if)/, /^@(?:unittest\.)?skip\b(?!If|Unless)/],
  opens: [],
  inside: [/^(?:pytest\.(?:skip|xfail)|self\.skipTest)\s*\(/, /^raise\s+(?:unittest\.)?SkipTest\b/],
  file: [/^pytestmark\s*=\s*(?:\[\s*)?pytest\.mark\.skip\b(?!if)/, /^pytest\.skip\(.*allow_module_level\s*=\s*True/],
}
const GO: Marks = { ...NONE, inside: [/^\w+\.(?:Skip|Skipf|SkipNow)\s*\(/], file: [/^\/\/go:build\s+ignore\b/, /^\/\/ \+build\s+ignore\b/] }
const RUBY: Marks = {
  ...NONE,
  opens: [/^(?:x(?:it|describe|context|specify|scenario|feature|example)|pending)\s*[\s('"]/, /^(?:it|describe|context|specify|scenario|feature|example|test)\b.*(?:,|\s):?(?:skip|pending)(?::|\s*=>|\s*(?:do|\{|\)|$))/],
  inside: [/^(?:skip|pending)\b(?!\s*=)/],
}
const PHP: Marks = { ...NONE, inside: [/^(?:\$this->|self::|static::)markTest(?:Skipped|Incomplete)\s*\(/], opens: [/^(?:it|test)\(.*\)\s*->\s*skip\(\s*(?:['")])/] }
const RUST: Marks = { ...NONE, above: [/^#\[\s*ignore\b/] }
const SWIFT: Marks = { ...NONE, above: [/^@(?:Test|Suite)\(.*\.disabled\((?!if\b)/], inside: [/^throw\s+XCTSkip\s*\(/] }
const CPP: Marks = { ...NONE, opens: [/^(?:TEST|TEST_F|TEST_P|TYPED_TEST)\s*\(\s*(?:DISABLED_\w+|\w+\s*,\s*DISABLED_\w+)/], inside: [/^GTEST_SKIP\s*\(/] }
const GHERKIN: Marks = { ...NONE, above: [/^(?:@\S+\s+)*@(?:skip|ignored?|disabled|manual|wip)\b/i] }
const PLSQL: Marks = { ...NONE, above: [/^--\s*%disabled\b/i] }
const ROBOT: Marks = { ...NONE, inside: [/^\[Tags\].*\brobot:skip\b/i, /^Skip\s*$/, /^Skip\s{2,}/] }

const MARKS: Readonly<Record<string, Marks>> = {
  js: SCRIPT, jsx: SCRIPT, ts: SCRIPT, tsx: SCRIPT, mjs: SCRIPT, cjs: SCRIPT, mts: SCRIPT, cts: SCRIPT, vue: SCRIPT, coffee: SCRIPT,
  java: JVM, kt: JVM, kts: JVM, scala: JVM, groovy: JVM,
  cs: DOTNET, vb: DOTNET, fs: DOTNET,
  py: PYTHON, go: GO, rb: RUBY, php: PHP, rs: RUST, swift: SWIFT,
  c: CPP, cc: CPP, cpp: CPP, cxx: CPP, h: CPP, hpp: CPP, m: CPP, mm: CPP,
  feature: GHERKIN, sql: PLSQL, pks: PLSQL, pkb: PLSQL, pls: PLSQL, robot: ROBOT,
}

const extensionOf = (path: string): string => /\.([^./]+)$/.exec(path)?.[1]?.toLowerCase() ?? ''

/** The signs that begin a line which is a comment. */
const COMMENT: Readonly<Record<string, RegExp>> = {
  py: /^#/, rb: /^#/, feature: /^#/, robot: /^#/, coffee: /^#/,
  vb: /^'/, sql: /^--/, pks: /^--/, pkb: /^--/, pls: /^--/,
}
const SLASHES = /^(?:\/\/|\/\*|\*)/

const indentOf = (line: string): number => {
  let width = 0
  for (const c of line) {
    if (c === ' ') width++
    else if (c === '\t') width += 4 - (width % 4)
    else return width
  }
  return width
}

/** A line that closes or opens a block at the indentation of what it belongs to. */
const OPENS_BLOCK = /^(?:\{|begin\b|is\b|as\b|:)/i
const CLOSES_BLOCK = /^(?:[})\]]|end\b)/i
/** What may stand between a mark and the test: another mark, a comment, the rest of an argument list. */
const BETWEEN = /^(?:@|\[|#\[|<[\w.]+(?:\(|>)|\/\/|\/\*|\*|--|#(?!\[)|'|[)\]}])/

/** The last line (from 0) of the block whose first line is `at`: everything that is indented further, with what closes it. */
function blockEnd(lines: readonly string[], at: number): number {
  const own = indentOf(lines[at]!)
  let end = at
  let isOpen = true
  for (let i = at + 1; i < lines.length; i++) {
    const text = lines[i]!.trim()
    if (text === '') continue
    const indent = indentOf(lines[i]!)
    if (indent > own) end = i
    else if (indent === own && isOpen && OPENS_BLOCK.test(text)) end = i
    // a head of several lines closes its arguments before the body: `)` and then `{`
    else if (indent === own && CLOSES_BLOCK.test(text)) {
      end = i
      if (/[{(:]\s*(?:\/\/.*)?$/.test(text) || /^\)/.test(text)) continue
      break
    } else break
    isOpen = false
  }
  return end
}

/** The first line of the test or group that a mark on line `at` stands above. */
function markedLine(lines: readonly string[], at: number): number {
  // the mark can stand in front of the test on one line: `@Ignore void limit() {`
  const own = indentOf(lines[at]!)
  if (/[{:]\s*$/.test(lines[at]!) && !/^@\S+\s*$/.test(lines[at]!.trim())) return at
  for (let i = at + 1; i < lines.length; i++) {
    const text = lines[i]!.trim()
    if (text === '' || indentOf(lines[i]!) > own || BETWEEN.test(text)) continue
    return i
  }
  return at
}

/** The line of the test that the statement on line `at` stands directly in; null when it stands in an `if` or a loop. */
function testAround(lines: readonly string[], at: number): number | null {
  const own = indentOf(lines[at]!)
  for (let i = at - 1; i >= 0; i--) {
    const text = lines[i]!.trim()
    if (text === '' || indentOf(lines[i]!) >= own) continue
    // the brace of a test whose head stands above it
    if (/^\{$/.test(text)) {
      let head = i - 1
      while (head > 0 && lines[head]!.trim() === '') head--
      return /^(?:if|else|for|while|switch|try|catch|foreach|using)\b/.test(lines[head]!.trim()) ? null : head
    }
    return /^(?:\}\s*)?(?:if|elif|else|for|while|switch|case|try|except|catch|unless|when|foreach|using|with|rescue)\b/.test(text) ? null : i
  }
  return null
}

/** The mark that switches off all of the lines `from` to `to` (from 1) of a test file, or any of them; null when none does. */
export function switchedOff(path: string, lines: readonly string[], from: number, to: number): SwitchedOff | null {
  const extension = extensionOf(path)
  const marks = MARKS[extension]
  const first = Math.max(0, from - 1)
  const last = Math.min(lines.length, to) - 1
  const covers = (start: number, end: number) => start <= last && end >= first
  const comment = COMMENT[extension] ?? SLASHES
  const said = lines.slice(first, last + 1).filter((l) => l.trim() !== '')
  if (said.length > 0 && said.every((l) => comment.test(l.trim()))) return { line: first + 1 }
  if (!marks) return null
  for (const [i, line] of lines.entries()) {
    // nothing below the lines can switch them off but what stands in the same test
    const text = line.trim()
    if (text === '' || text.length > 2_000) continue
    if (marks.file.some((m) => m.test(text)) && indentOf(line) === 0) return { line: i + 1 }
    let start: number | null = null
    if (marks.above.some((m) => m.test(text))) start = markedLine(lines, i)
    else if (marks.inside.some((m) => m.test(text))) start = testAround(lines, i)
    else if (marks.opens.some((m) => m.test(text))) start = i
    // the mark itself counts too: lines that name it are of the test
    if (start !== null && covers(Math.min(i, start), blockEnd(lines, start))) return { line: i + 1 }
  }
  return null
}

/** Whether lines of a file are a test's, and whether that test runs, as its file says. */
export function testCodeState(path: string, lines: readonly string[], from: number, to: number): TestCodeState | null {
  if (!isTestPath(path)) return null
  return switchedOff(path, lines, from, to) ? 'off' : 'on'
}
