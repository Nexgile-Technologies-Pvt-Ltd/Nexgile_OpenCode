/**
 * #2528: every list of Specs and of the documents that stands by name has one order, the one in which somebody looks for a name: "Step 2" before "Step 10". In the service
 * `nameOrder` and `compareNames` of `apps/platform-api/src/text-search/name-order.ts` say it, in the page `compareNames` of `apps/web/src/specs/by-name.ts`. A list that the
 * service gives in one order and the page puts into another one turns around while somebody reads it.
 */
import { expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { compareNames as inService } from '../../apps/platform-api/src/text-search/name-order.ts'
import { compareNames as inPage } from '../../apps/web/src/specs/by-name.ts'

const ROOT = join(import.meta.dir, '../..')
const SERVICE = ['apps/platform-api/src/specs', 'apps/platform-api/src/knowledge']
const PAGE = ['apps/web/src/specs']

const NAME = '(?:name|Name|title|Title|label|words|displayName|fullName|full_name|display_name)'
/** `a.name.localeCompare(b.name)`, and `a.name < b.name ? -1`. */
const IN_CODE = new RegExp(`\\b\\w*${NAME}[!?]?(?: \\?\\? '[^']*'\\))?\\)?\\.localeCompare\\(|\\b[ab](?:\\.\\w+)*\\.\\w*${NAME} [<>] [ab]\\.`)
/** `order by d.title`, `order by lower(f.name)` and `f.name collate "C"`, where a list of people's names stands by them. */
const IN_SQL = new RegExp(`\\blower\\((?:\\w+\\.)?"?\\w*${NAME}"?\\)|(?:\\btitle|display_name|full_name|[tT]itle"|(?:display|full)Name") collate "C"|[, ](?:\\w+\\.)?(?:title|display_name|full_name|"\\w*(?:Title|displayName|fullName)")(?: (?:asc|desc|nulls \\w+))*(?:,|\\)|\`| limit|$)`)

/** What is no name that somebody looks for, by the piece of its line. A piece that stands nowhere any more is taken out. */
const ELSEWHERE: Record<string, string> = {
  "|| (a.name < b.name ? -1 : 1)": 'skills of one title: by the short name that a program uses',
  "|| (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)": 'the same, where an agent reads the list',
  "out.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))": 'skills that an agent reads, by their short name',
  "if (a.name !== b.name) return a.name < b.name ? -1 : 1": 'two features of one title, by the short name in their address',
  "a.rank - b.rank || (a.title < b.title ? -1 : 1)": 'the files of a repository that say what it is, by their paths',
  "name: codeVersionTag(v.number)": 'the tags that a Git program reads',
}
/** What the line says with the one rule taken out of it, and what only has the length of a name. */
const withoutRule = (line: string): string => line.replace(/\$\{nameOrder\([^`]*`[^`]*`\)\}|\blength\((?:[^()]|\([^()]*\))*\)/g, '').replace(/ limit 1\b.*/, '')

const sources = (folders: readonly string[]) =>
  folders.flatMap((folder) =>
    readdirSync(join(ROOT, folder), { recursive: true, encoding: 'utf8' })
      .map((name) => `${folder}/${name.replaceAll('\\', '/')}`)
      .filter((path) => /\.tsx?$/.test(path) && !path.includes('__tests__'))
      .flatMap((path) => readFileSync(join(ROOT, path), 'utf8').split('\n').map((line, at) => ({ path, at: at + 1, line: line.trim() }))),
  )

test('each list that stands by name has the one order of names', () => {
  const used = new Set<string>()
  const others = sources([...SERVICE, ...PAGE]).flatMap(({ path, at, line }) => {
    if (/^(?:\/\/|\/?\*|--)/.test(line)) return []
    const isOwn = IN_CODE.test(line) || withoutRule(line).split(/order by /).slice(1).some((part) => IN_SQL.test(` ${part}`))
    if (!isOwn) return []
    const known = Object.keys(ELSEWHERE).find((piece) => line.includes(piece))
    if (known) used.add(known)
    return known ? [] : [`${path}:${at}: ${line.slice(0, 200)}`]
  })
  expect(others, 'use `nameOrder` in SQL and `compareNames` in code').toEqual([])
  expect(Object.keys(ELSEWHERE).filter((piece) => !used.has(piece)), 'take these out').toEqual([])
})

test('the service and the page compare two names in the same way', () => {
  const names = ['Step 10', 'step 2', 'Step 1', 'Ärger', 'Arbeit', 'Zoll', 'étude', 'Eta', '1.10 Basket', '1.9 Basket', 'Straße', 'Strasse 2', '(draft)', '_x', 'Grüße', '部品', 'Ω', null, '']
  for (const a of names) for (const b of names) expect([a, b, Math.sign(inService(a, b))]).toEqual([a, b, Math.sign(inPage(a, b))])
})
