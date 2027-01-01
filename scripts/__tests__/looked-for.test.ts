/**
 * Whoever looks for "muller" finds "Müller", however it was written there (#2215). `lookedFor` and `lookedForIn` of `@nexgile/agent-spec/signs` say
 * what finds what, for a page and for a database, so that no search field of the Runtime, its Console or Studio has a rule of its own.
 */
import { expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = join(import.meta.dir, '../..')
const WHERE = ['apps/agent-console/src', 'apps/web/src/studio', 'apps/platform-api/src/studio', 'packages/agent-runtime/src/store', 'packages/agent-picture/src', 'apps/agent-runtime/src']
const OWN_RULE = /to(?:Locale)?LowerCase\([^)]*\)\.includes\(|lowerCase\([^)]*\)\.includes\(|\bilike\b|strpos\(\s*lower\(|\blower\([^)]*\)\s+like\b/
/** What a program compares, and nobody looks for. */
const NO_SEARCH = ["(request.headers.get('accept') ?? '').toLowerCase().includes('text/event-stream')", 'lower(html_url) = any(']

test('each search field of the Runtime, the Console and Studio finds a text in any letters, with and without their marks', () => {
  const others = WHERE.flatMap((where) =>
    readdirSync(join(ROOT, where), { recursive: true, encoding: 'utf8' }).filter((name) => /\.tsx?$/.test(name) && !name.includes('__tests__')).flatMap((name) =>
      readFileSync(join(ROOT, where, name), 'utf8').split('\n').flatMap((line, at) => (OWN_RULE.test(line) && !NO_SEARCH.some((one) => line.includes(one)) ? [`${where}/${name}:${at + 1}: ${line.trim().slice(0, 140)}`] : []))))
  expect(others, 'compare `lookedFor(text).includes(lookedFor(typed))`, or in the database `name ~ ${lookedForIn(typed)}`, both of @nexgile/agent-spec/signs').toEqual([])
})
