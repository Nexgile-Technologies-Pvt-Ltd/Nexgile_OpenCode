/**
 * LST (#2305): a server answers everybody from one thread. A text that somebody wrote for it must not keep that thread for seconds: a line of
 * spaces in a heading, the rule of a table, the version of a package. Each text here did, with the pattern that read it before.
 */
import { describe, expect, test } from 'bun:test'
import { deriveSavedArtifactName } from '../artifacts/save-from-chat.ts'
import { extractSymbols } from '../codebase-index/symbols.ts'
import { languageByContent } from '../codebase-index/mainframe-code.ts'
import { ownScript, plainText } from '../codebase-index/readers/exports/servicenow-records.ts'
import { readNotebook } from '../codebase-index/readers/notebook.ts'
import { switchedOff } from '../codebase-index/test-code.ts'
import { GivenNumbers } from '../databases/given-numbers.ts'
import { splitSections } from '../memory/store.ts'
import { compareVersionsIn, readVersionRange } from '../package-versions/index.ts'
import { maskPersonalData } from '../personal-data/index.ts'
import { maskSecretLines } from '../security-scan/fingerprint.ts'
import { slowPlaces } from '../security-scan/survey/slow.ts'
import { quotedCode } from '../specs/quoted-code.ts'
import { scriptsNamedBy } from '../threads/goals.ts'
import { followsTemplate } from '../threads/pr-template.ts'
import { isTestCommand } from '../threads/test-output.ts'

const spaces = (n: number) => ' '.repeat(n)
const times = (line: string, n: number) => Array.from({ length: n }, () => line)
/** A line separator ends no line here, and no pattern reads over it, so what looks like a heading is none in the end. */
const heading = `# ${spaces(8_000)}x\u2028y`

const TEXTS: ReadonlyArray<readonly [string, () => unknown]> = [
  ['the heading of an answer', () => deriveSavedArtifactName(heading, 'doc')],
  ['the headings of a Markdown file', () => extractSymbols('README.md', times(`# a${spaces(390)}x`, 3_000))],
  ['a method of a program', () => extractSymbols('a.ts', times(`  a${spaces(190)}(a)${spaces(190)}x`, 3_000))],
  ['a condition of a Ruby page', () => extractSymbols('a.html.erb', times(`<% if ${spaces(1_900)}x\u2028y %>`, 20))],
  ['the heading of a notebook', () => readNotebook(JSON.stringify({ nbformat: 4, metadata: {}, cells: [{ cell_type: 'markdown', source: [heading] }, { cell_type: 'code', source: ['a = 1'] }] }), 'a.ipynb')],
  ['the marks above a test', () => switchedOff('a.cs', [...times(`[${'A(1), '.repeat(300)}`, 3), 'public void Adds() {', '}'], 4, 5)],
  ['a PL/I declaration', () => languageByContent('a.inc', [`DCL ${spaces(8_000)}A${spaces(8_000)}!`])],
  ['a script of ServiceNow', () => ownScript(`function${spaces(8_000)}(a) {}${spaces(8_000)}x`)],
  ['a message of ServiceNow', () => plainText('<a '.repeat(200_000))],
  ['the code that an answer quotes', () => quotedCode('```\n'.repeat(120_000))],
  ['a picture in an answer', () => new GivenNumbers().notGiven(`![a](${'0'.repeat(200_000)}`)],
  ['the parts of a number in an answer', () => new GivenNumbers().notGiven('1.'.repeat(70_000))],
  ['the parts of a name in an answer', () => new GivenNumbers().notGiven('1/'.repeat(70_000))],
  ['the headings of a memory', () => splitSections(`## ${spaces(8_000)}x\u2028y`)],
  ['a version of a PHP package', () => times(`1.0-beta${'1'.repeat(150)}!`, 5).map((version) => compareVersionsIn('Packagist', version, '1.0'))],
  ['a range of versions', () => readVersionRange(`[${spaces(12_000)},${spaces(12_000)}x`)],
  ['the headings before a table', () => maskPersonalData(times(`# ${spaces(290)}x\u2028y`, 1_000).join('\n'))],
  ['the rule of a table', () => maskPersonalData(`| a |\n ${spaces(8_000)}-${spaces(8_000)}x`)],
  ['a line of base64', () => maskSecretLines(times(`${'+'.repeat(20_000)}!`, 20))],
  ['a loop of Python', () => slowPlaces(times(`[${'for ('.repeat(190)}`, 600), 'python', times('a', 600))],
  ['commands with options', () => times(`npm ${'--a '.repeat(60)}`, 3).map(scriptsNamedBy)],
  ['commands of a test', () => times(`npm ${'--a '.repeat(60)}`, 3).map(isTestCommand)],
  ['the template of a pull request', () => followsTemplate(heading, heading)],
]

describe('a text that somebody made to hold the server up is read in a moment', () => {
  test.each(TEXTS)('%s', (_, read) => {
    const before = performance.now()
    read()
    expect(performance.now() - before).toBeLessThan(3_000)
  })
})
