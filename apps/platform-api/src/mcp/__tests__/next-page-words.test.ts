/**
 * The agent of the product reads a tool's text, not its structured part: a text that says "call again with cursor" has
 * to name the cursor (#1751). Without it the agent cannot read past the first page of a list.
 */
import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const SRC = join(import.meta.dir, '../..')
const sources = (readdirSync(SRC, { recursive: true }) as string[]).filter((f) => /\.ts$/.test(f) && !f.includes('__tests__')).map((f) => ({ file: f, text: readFileSync(join(SRC, f), 'utf8') }))

/** What follows "call again with …cursor" (or "go on with cursor") on the line, as it is written in the source. */
const told = sources.flatMap(({ file, text }) => [...text.matchAll(/(?:call|go on)(?: again)? (?:[^`'\n]*? )?with (?:list \$\{[^}]*\} and )?`?cursor`?(.{0,60})/gi)].map((m) => ({ file, after: m[1]! })))

describe('the text of a list that goes on', () => {
  test('names the cursor of the next page', () => {
    // the search itself finds the places: without it an empty list would pass
    expect(told.length).toBeGreaterThan(20)
    expect(told.filter(({ after }) => !/^[^`']*\$\{/.test(after)).map(({ file, after }) => `${file}: cursor${after.slice(0, 40)}`)).toEqual([])
  })
})
