/**
 * Whoever looks for "muller" finds "Müller", however it was written there (#2215, #2512). `lookedFor` and `lookedForIn` of `@nexgile/agent-spec/signs` say what finds what,
 * for a page and for a database. Lists and pickers of names take `holdsWords`: of `apps/web/src/shell/find-words.ts` for what the page has in full, and of
 * `apps/platform-api/src/text-search/looked-for.ts` for what the service reads. So no search field has a rule of its own.
 */
import { expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { folded as inService, wordsStandIn } from '../../apps/platform-api/src/text-search/looked-for.ts'
import { folded as inPage, holdsWords } from '../../apps/web/src/shell/find-words.ts'

const ROOT = join(import.meta.dir, '../..')
const WHERE = ['apps/agent-console/src', 'apps/web/src', 'apps/platform-api/src', 'packages/agent-runtime/src/store', 'packages/agent-picture/src', 'apps/agent-runtime/src']
const OWN_RULE = /to(?:Locale)?LowerCase\([^)]*\)\s*\.includes\(|lowerCase\([^)]*\)\.includes\(|(?:query|search|typed|words?|text|needle|filter|q)\b[^;]{0,40}\.to(?:Locale)?LowerCase\([^)]*\)(?:\.trim\(\))?\.split\(|\bilike\b|(?:strpos|position)\(\s*(?:left\()?lower\(|\blower\((?:[^()]|\([^()]*\))*\)\s+like\b/
/** What a program compares, and nobody looks for. */
const NO_SEARCH = ["(request.headers.get('accept') ?? '').toLowerCase().includes('text/event-stream')", "order by (html_url ilike 'https:%') desc", 'title.toLowerCase().includes(unit.toLowerCase())']
const IN = 'apps/platform-api/src/'
/** What is no search of a list. A file that compares in this way no more is taken out. */
const ELSEWHERE: Record<string, string> = {
  [`${IN}text-search/looked-for.ts`]: 'the one place that says how lists are searched',
  [`${IN}specs/search/names.ts`]: 'the search of Specs: it finds by whole words, by their forms and by an index, and shows where they stand',
  [`${IN}company-map/store.ts`]: 'the company map keeps its words in a column of their own, in which 100,000 entries are found in time (#2424)',
  [`${IN}pull-requests/views.ts`]: 'code: what is looked for in the lines of a difference is what stands there, sign by sign',
  // a program looks for a name or a term in a text
  [`${IN}wiki/plan.ts`]: 'which files fit a page that the agent writes',
  [`${IN}drift/held.ts`]: 'whether a pull request names a rule',
  [`${IN}drift/differences/changes.ts`]: 'which differences a changed line is about',
  [`${IN}specs/value-changes/look.ts`]: 'whether a text has the value that changed',
  [`${IN}specs/depth/check-beside.ts`]: 'whether one document names another one',
  [`${IN}specs/repo-sync/request-to-read.ts`]: 'whether a commit was written by the agent',
  [`${IN}specs/rule-reasons/store.ts`]: 'whether a wish names a rule or a file',
  [`${IN}specs/flags/settled.ts`]: 'in which language a heading of ours is written',
  [`${IN}specs/recovery/sources.ts`]: 'which tickets are about a piece of code',
  [`${IN}data-connections/statement/functions.ts`]: 'names of functions that a statement may use',
  [`${IN}knowledge/meetings/store.ts`]: 'which series a meeting belongs to, by the words that somebody chose for it',
  [`${IN}studio/tests/store.ts`]: 'whether an answer has a word that a test wants',
  [`${IN}cowork/task-triggers/chats-queue.ts`]: 'whether a message can start a task',
  [`${IN}cowork/code-questions/tools.ts`]: 'the line of a file that the agent shows first',
  [`${IN}cowork/chat/workstreams/desk.ts`]: 'whether a sentence names a workstream',
  [`${IN}cowork/chat/data/words.ts`]: 'whether a question says its period itself',
  [`${IN}cowork/talk/desk.ts`]: 'which repository a spoken name is: that is a name in full',
  [`${IN}specs/agent-chat/proposals.ts`]: 'which person the agent means: their name or their address in full',
  [`${IN}specs/design-docs/link-check.ts`]: 'which page a broken link may have meant',
  [`${IN}code-index/hosted/search/paths.ts`]: 'paths of code: what is looked for is what stands there',
  'apps/agent-console/src/files/found.ts': 'whether a text says a day',
  'apps/agent-console/src/mcp/words.ts': 'names of headers that somebody types in a row',
  'apps/web/src/talk/browser-mouth.ts': 'which voices speak a language',
  'apps/web/src/specs/database/model.ts': 'whether the name of a server says its system already',
}

test('each search field finds a text in any letters, with and without their marks', () => {
  const used = new Set<string>()
  const others = WHERE.flatMap((where) =>
    readdirSync(join(ROOT, where), { recursive: true, encoding: 'utf8' }).map((name) => name.replaceAll('\\', '/')).filter((name) => /\.tsx?$/.test(name) && !name.includes('__tests__') && !/\.test\.tsx?$/.test(name)).flatMap((name) =>
      readFileSync(join(ROOT, where, name), 'utf8').split('\n').flatMap((line, at) => {
        if (!OWN_RULE.test(line) || /^\s*(?:\/\/|\/?\*|--)/.test(line) || NO_SEARCH.some((one) => line.includes(one))) return []
        const file = `${where}/${name}`
        used.add(file)
        return file in ELSEWHERE ? [] : [`${file}:${at + 1}: ${line.trim().slice(0, 140)}`]
      })))
  expect(others, 'a list or a picker takes `holdsWords`; Studio and the Runtime compare `lookedFor(text).includes(lookedFor(typed))`, or in the database `name ~ ${lookedForIn(typed)}`, both of @nexgile/agent-spec/signs').toEqual([])
  expect(Object.keys(ELSEWHERE).filter((file) => !used.has(file)), 'nothing in this file compares in its own way any more: take it out of the list').toEqual([])
}, 60_000)

test('a page finds what the service finds, for each sign that a name can have', () => {
  const signs = Array.from({ length: 0xfffd - 0x20 }, (_, n) => 0x20 + n).filter((code) => code < 0xd800 || code > 0xf8ff).map((code) => String.fromCharCode(code))
  expect(signs.filter((sign) => inPage(sign) !== inService(sign))).toEqual([])
  const names = ['Checkout requirements for Groß & Söhne', 'O’Connor’s returns (feature)', 'Zahlung – Straße 12', 'DATE and %_\\ signs', "the clerk's `order`", 'Łódź re\u0301sume\u0301', 'İstanbul ısı', 'Plain letters only']
  for (const typed of ['gross', 'GROSS soehne', 'sohne checkout', "oconnor's", 'Returns (feature): O’Connor', '(returns),', 'feature :returns:', 'strasse zahlung -', 'clerks order', 'lodz resume', 'istanbul isi', '%_', 'p%n', "'", '', ' \t', 'nothing like it']) {
    expect([typed, names.filter((name) => holdsWords(typed, name))]).toEqual([typed, names.filter((name) => wordsStandIn(typed, name))])
  }
})
