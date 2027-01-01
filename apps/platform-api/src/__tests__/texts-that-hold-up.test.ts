/**
 * LST (#2305): this server answers every organisation from one thread. A ticket, a mail or a page that somebody wrote for it must not keep that
 * thread for seconds. Each text here did, with the pattern that read it before. What `packages/shared` and `packages/file-readers` read has tests of
 * its own there.
 */
import { describe, expect, test } from 'bun:test'
import { countedIn } from '../company-map/ask/with-map.ts'
import { addressesOf, resultsOf } from '../knowledge/mail/sender.ts'
import { compareVersions } from '../security/sources/versions.ts'
import { codeQueryOf } from '../specs/agent-jobs/code-query.ts'
import { stateOfWord } from '../specs/config-tables/flags-file.ts'
import { wordsOfFolders } from '../specs/design-map/from-code/programs.ts'
import { joinWork } from '../specs/past-work/join.ts'
import { sameModel } from '../specs/several-answers/models.ts'
import { htmlToMarkdown, markdownHere } from '../trackers/azure/texts.ts'
import { issueTextHere } from '../trackers/issue-texts.ts'
import { renderedToMarkdown } from '../trackers/jira/adf.ts'
import { rangesIn } from '../wiki/lines.ts'
import { readSection, sectionsIn } from '../wiki/text.ts'
import { snippetOf } from '../wiki/views.ts'

const spaces = (n: number) => ' '.repeat(n)
/** A line separator ends no line here, and no pattern reads over it, so what looks like a heading is none in the end. */
const heading = `# ${spaces(8_000)}x\u2028y`
/** Spaces of this kind are kept where the plain ones become one. */
const wide = (n: number) => '\u3000'.repeat(n)

const TEXTS: ReadonlyArray<readonly [string, () => unknown]> = [
  ['a ticket of Azure DevOps with code in code', () => htmlToMarkdown('<code a><br>'.repeat(480))],
  ['a ticket of Azure DevOps with lines in code', () => htmlToMarkdown('<pre><br>'.repeat(3_000))],
  ['a ticket of Azure DevOps with quotes in quotes', () => htmlToMarkdown('<blockquote>a'.repeat(20_000))],
  ['people named in a ticket of Azure DevOps', () => htmlToMarkdown('<a data-vss-mention="version:2.0'.repeat(8_000))],
  ['pictures in a ticket of Azure DevOps', () => markdownHere('!['.repeat(120_000))],
  ['people named in a ticket of Jira', () => renderedToMarkdown('<a class="user-hover'.repeat(12_000))],
  ['lists in a ticket of Jira', () => renderedToMarkdown('<ul><li>a'.repeat(20_000))],
  ['code in an issue', () => issueTextHere('`'.repeat(240_000))],
  ['the people a mail goes to', () => addressesOf('\\"'.repeat(100_000))],
  ['what a mail server found', () => resultsOf(`mx.acme.test; spf=pass ${'a.b'.repeat(60_000)}`)],
  ['the headings of a requirement', () => codeQueryOf('a', [{ target: 'requirements', markdown: `# a${spaces(200_000)}x` }])],
  ['the headings of a wiki page', () => sectionsIn(heading)],
  ['a table of a wiki page', () => readSection(`| a |\n${wide(8_000)}--${wide(8_000)}x`)],
  ['the lines that a wiki page names', () => rangesIn(`${wide(8_000)},${wide(8_000)}x`)],
  ['a hit in a wiki', () => snippetOf(`${spaces(200_000)}x`, ['x'])],
  ['a rule in a list of flags', () => stateOfWord(`rule ${spaces(60_000)}x\u2028y`)],
  ['the words of a folder', () => wordsOfFolders(`- \`a\`:${wide(8_000)}x${wide(8_000)}|\u2028y`)],
  ['the name of a model', () => [1, 2, 3].map((n) => sameModel(`${':v1:20200101'.repeat(60)}!${n}`))],
  ['the version of a package', () => compareVersions(`${spaces(8_000)}x\u2028y`, '1.0')],
  ['a question that counts', () => countedIn(`select count(*) from (select a)${spaces(8_000)}!`, true)],
  ['a pull request that comes back', () => joinWork([{ id: 'a', repository: 'r', sha: 'a', at: 1, place: 0, title: `reapply ${spaces(8_000)}x\u2028y`, note: '', request: null, tickets: [], files: [], leftOut: null }])],
]

describe('a text that somebody made to hold the server up is read in a moment', () => {
  test.each(TEXTS)('%s', (_, read) => {
    const before = performance.now()
    read()
    expect(performance.now() - before).toBeLessThan(3_000)
  })
})
