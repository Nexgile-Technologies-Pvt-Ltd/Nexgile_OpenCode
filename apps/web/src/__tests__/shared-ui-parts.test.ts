/**
 * A page of ours takes from `@nexgile/ui` the part that it needs (`@nexgile/ui/frames`), never the whole package. Its front door leads to
 * everything that a chat of the app shows, with formulas, code in colour and motion: 2.7 MB of code. One line on the page of the drawings
 * made each document of Specs load all of it, because the two share a file of the built app.
 */
import { describe, expect, test } from 'bun:test'
import { Glob } from 'bun'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const SRC = resolve(import.meta.dir, '..')
/** A type is gone from the built app, and what is loaded on demand waits for its page. */
const WHOLE = /^(?:import|export)\s+(?!type\b)(?:[^'"]*?\sfrom\s+)?['"]@nexgile\/ui['"]/gm

const takesAll = (code: string) => (code.match(WHOLE) ?? []).length

describe('what our pages take from the shared interface', () => {
  test('is found however it is written', () => {
    expect(takesAll("import { IsolatedFrame } from '@nexgile/ui'")).toBe(1)
    expect(takesAll("import {\n  IsolatedFrame,\n  cn,\n} from '@nexgile/ui'\n")).toBe(1)
    expect(takesAll('import "@nexgile/ui"\nexport * from "@nexgile/ui"')).toBe(2)
    expect(takesAll("import { a } from './a'\nimport type { Frame } from '@nexgile/ui'\nimport { b } from '@nexgile/ui/frames'")).toBe(0)
  })

  test('is a part of it, never the whole', () => {
    const files = [...new Glob('**/*.{ts,tsx}').scanSync(SRC)].filter((file) => !file.includes('__tests__'))
    expect(files.length).toBeGreaterThan(1_000)
    expect(files.filter((file) => takesAll(readFileSync(join(SRC, file), 'utf8')) > 0)).toEqual([])
  })
})
