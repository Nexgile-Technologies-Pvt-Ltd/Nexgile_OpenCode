/**
 * An emoji, and many a letter of a Chinese name, are two places long in JavaScript. `text.slice(0, 200)` can cut one in half, and half of one is no
 * text: PostgreSQL refuses it in a column with JSON, a model provider refuses the whole request, `encodeURIComponent` throws, and a person sees �.
 * So the Runtime, its Console, the packages they are made of and Studio's pages cut with `startOf`, `endOf` and `shortText` of `@nexgile/agent-spec/cut`.
 * The service behind Studio repairs every text where it meets the database (packages/db/src/whole-text.ts), so it is not read here.
 */
import { expect, test } from 'bun:test'
import { Glob } from 'bun'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const ROOT = resolve(import.meta.dir, '../..')
const READ = [
  ...['adk', 'agent-connectors', 'agent-ontology', 'agent-runtime', 'agent-spec', 'data-across', 'document-systems', 'file-readers'].map((name) => `packages/${name}/src`),
  'apps/agent-runtime/src', 'apps/agent-console/src', 'apps/web/src/studio', 'apps/web/src/company-map',
]
/** What is cut there is not what somebody has written, or is not kept, sent or shown. */
const NO_TEXT_OF_A_PERSON: Record<string, string> = {
  'packages/adk/src/worker/worker.ts': 'the end of the name of a worker, which is random letters and digits',
  'packages/adk/src/kit/data.ts': 'a word of the code of a project, in an error for its programmer',
  'packages/agent-connectors/src/run/instantly.ts': 'the number of a state',
  'packages/agent-ontology/src/from-models/format.ts': 'the beginning of a file, to see which format it is',
  'packages/agent-ontology/src/from-openapi/draft.ts': 'the name of a way to sign in (RFC 9110: letters of ASCII)',
  'packages/agent-ontology/src/from-documents/document.ts': 'the beginning of a document, to see its language',
  'packages/agent-ontology/src/from-sql/fields.ts': 'the id of a field: small letters, digits and "_"',
  'packages/agent-runtime/src/documents/whole/read-inside.ts': 'the first of several notes',
  'packages/agent-runtime/src/content-checks/harm/features.ts': 'the first words of a list',
  'packages/agent-runtime/src/content-checks/harm/find-harms.ts': 'the first words of a list',
  'packages/agent-runtime/src/content-checks/harm/says.ts': 'the beginning of a text, to count its words',
  'packages/agent-runtime/src/evals/agent-alone.ts': 'an id of a test',
  'packages/agent-runtime/src/evals/recorded.ts': 'an id of a test',
  'packages/agent-runtime/src/connectors/servicenow/columns.ts': 'takes a known ending from a name',
  'packages/agent-runtime/src/connectors/sql/contents.ts': 'the type of a column',
  'packages/agent-runtime/src/record/pieces.ts': 'the key of an index that lives in memory: both sides are cut in the same way',
  'packages/agent-runtime/src/models/messages.ts': 'the name of a tool: letters, digits, "_" and "-"',
  'packages/agent-runtime/src/search/own-marks.ts': 'takes an id from a name',
  'packages/agent-runtime/src/channels/desk.ts': 'a code of an error and its word',
  'packages/agent-runtime/src/improve/words.ts': 'the last of several reasons',
  'packages/agent-spec/src/one-agent/alone-in-case.ts': 'an id of a step',
  'packages/agent-spec/src/judges/language.ts': 'the beginning of a text, to see its language',
  'packages/file-readers/src/file-kind.ts': 'the beginning of a file, to see which kind it is',
  'apps/agent-runtime/src/package-tests/bases.ts': 'the name of a database: small letters, digits and "_"',
  'apps/agent-runtime/src/hosted/copies/files.ts': 'the first of several files',
  'apps/agent-runtime/src/hosted/copies/log.ts': 'the name of a file of the log of PostgreSQL: digits and letters of ASCII',
  'apps/agent-console/src/runs/run-index.ts': 'the digits of a sum',
  'apps/web/src/studio/skills/ready/ready-words.ts': 'the name of a skill: small letters, digits and "-"',
}

/** A name that is given to what people write. */
const NAMED = '(?:text|title|message|name|reason|said|question|quote|why|line|note|about|description|summary|heading|label|author|subject|sentence|answer|content|excerpt|snippet)'
const MADE = [String.raw`\.(?:trim|trimEnd|trimStart|toLowerCase|toUpperCase|normalize)\([^()]*\)`, String.raw`\.join\((?:'[^']*'|"[^"]*")\)`, String.raw`\bString\([^()]*(?:\([^()]*\))*[^()]*\)`, '`', String.raw`(?:^|[^\w])(?:\w+[!?]?\.)*(?:\w+[a-z](?=[A-Z]))?${NAMED}[!?]?`, String.raw`(?:^|[^\w])(?:\w+[!?]?\.)*\w+(?:Text|Title|Message|Name|Reason|Line|Note)[!?]?`]
/** Twenty and more: what is cut shorter than that is looked at, and not shown. */
const SIZE = String.raw`(?:[2-9]\d|\d[\d_]{2,}|[^,()\[\]]*(?:[A-Z]{3}|\b(?:most|max|limit|longest|room)\b|Chars|Letters)[^,()\[\]]*)`
const CUT = new RegExp(String.raw`(?:${MADE.join('|')})\)?\??\.(?:slice|substring)\((?:0, ${SIZE}|-${SIZE})\)(?!\.toWellFormed\(\)|\.replace\(/\[\\u[dD]800|\)\.toWellFormed\(\)|\.(?:map|join|some|every|filter|forEach|entries|includes|startsWith)\()`, 'g')
/** Letters without a mark, digits and "-" only: a name for a file, an id or a sum. */
const IS_PLAIN = /\[\^[a-zA-Z0-9\\_.:/=+@\s-]*\]|sha256|hash\(|digest|toISOString|randomUUID|replaceAll\('-', ''\)|wholeCharacters\(|(?:\.test|\.exec|standsIn|hasOwnWords|isTableText)\(\w+\.slice/

const cutsIn = (text: string): string[] =>
  text.split('\n').flatMap((line, at) => (IS_PLAIN.test(line) || /^\s*(?:\/\/|\*|\/\*)/.test(line) ? [] : [...line.matchAll(CUT)].map((cut) => `${at + 1}: ${line.slice(Math.max(0, cut.index - 30), cut.index + cut[0].length).trim()}`)))

test('the guard sees the ways to cut a text, and leaves lists and ids alone', () => {
  const seen = (line: string) => cutsIn(line).length > 0
  for (const line of [
    'const short = `${text.slice(0, 200)}…`', 'reason: one.reason.slice(0, LIMITS.reason)', 'title.trim().slice(0, 80)', 'String(error.message).slice(0, 500)', "parts.join(' ').slice(0, MOST)", 'log = (log + text).slice(-4_000)',
    'return line!.slice(0, most - 1)', 'row.fileName.slice(0, 200)', 'step?.title.substring(0, 60)',
  ]) expect({ line, isSeen: seen(line) }).toEqual({ line, isSeen: true })
  for (const line of ['startOf(text, 200)', 'rows.slice(0, 200)', 'text.slice(0, at)', 'text.slice(0, 10)', "title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 60)", 'names.slice(0, MOST).map(quoted)', 'sha256(text).slice(0, 32)', 'String(value).slice(0, 300).toWellFormed()']) {
    expect({ line, isSeen: seen(line) }).toEqual({ line, isSeen: false })
  }
})

test('no text that somebody has written is cut in the middle of an emoji', () => {
  const found: string[] = []
  const unused = new Set(Object.keys(NO_TEXT_OF_A_PERSON))
  let files = 0
  for (const folder of READ) for (const file of new Glob('**/*.{ts,tsx}').scanSync(resolve(ROOT, folder))) {
    const path = `${folder}/${file.replaceAll('\\', '/')}`
    if (/__tests__|\/testing\/|\.test\.|\.test-support\.|\/playground/.test(path)) continue
    files++
    const text = readFileSync(resolve(ROOT, path), 'utf8')
    if (!/\.(?:slice|substring)\(/.test(text)) continue
    const cuts = cutsIn(text)
    if (cuts.length > 0 && Object.hasOwn(NO_TEXT_OF_A_PERSON, path)) unused.delete(path)
    else found.push(...cuts.map((cut) => `${path}:${cut}`))
  }
  expect(files).toBeGreaterThan(2_000)
  // `startOf(text, most)` of @nexgile/agent-spec/cut does it. What is no text of a person gets a line with the reason in NO_TEXT_OF_A_PERSON
  expect(found).toEqual([])
  expect([...unused]).toEqual([])
})
