/**
 * PAS-3: whatever counts work items leaves out the ones that were finished before the project was planned here. This reads every query of the API: a
 * new count that says neither {@link ofToday} nor stands in `COUNTS_WITHOUT_IT` with its reason fails here, so that no number can be forgotten.
 * `today.integration.ts` then compares the numbers themselves, with and without 300 such items.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { COUNTS_WITHOUT_IT } from '../today.ts'

const SRC = resolve(import.meta.dir, '../../..')
const AGGREGATE = /\b(?:count|sum|avg|array_agg|bool_or|bool_and|percentile_cont|percentile_disc)\s*\(/

interface Query {
  /** What `named` calls it, else the file and the constant that holds it */
  name: string
  file: string
  sql: string
}

/** Where the text that begins with the backtick at `from` ends, with everything inside `${…}`. */
function endOf(text: string, from: number): number {
  let depth = 0
  for (let i = from + 1; i < text.length; i++) {
    const c = text[i]
    if (c === '\\') i++
    else if (depth === 0 && c === '`') return i
    else if (c === '$' && text[i + 1] === '{') {
      depth++
      i++
    } else if (depth > 0) {
      if (c === '`') i = endOf(text, i)
      else if (c === "'") i += /^'(?:[^'\\\n]|\\.)*/.exec(text.slice(i, i + 2_000))![0].length
      else if (c === '{') depth++
      else if (c === '}') depth--
    }
  }
  return text.length
}

/** The queries and pieces of queries of a file, the outermost ones: what stands inside another one is read with it. */
function queriesOf(file: string, text: string): Query[] {
  const out: Query[] = []
  const starts = /\.named\(\s*(['`])((?:(?!\1).)+)\1[^)]*\)(?:<(?:[^`;]|;(?!\n\n))*?>)?\s*`|\.fragment`/g
  let after = 0
  for (const m of text.matchAll(starts)) {
    if (m.index < after) continue
    const from = m.index + m[0].length - 1
    after = endOf(text, from)
    const line = text.slice(text.lastIndexOf('\n', m.index) + 1, m.index)
    const above = text.slice(0, m.index)
    const holder = /(?:const|function) (\w+)/.exec(line)?.[1] ?? [...above.matchAll(/^(?:export )?(?:async )?(?:const|function) (\w+)/gm)].at(-1)?.[1] ?? ''
    out.push({ name: m[2] ?? `${file}#${holder}`, file, sql: text.slice(from + 1, after) })
  }
  return out
}

const queries = [...new Bun.Glob('**/*.ts').scanSync(SRC)].map((f) => f.replaceAll('\\', '/'))
  .filter((f) => !f.includes('__tests__') && !f.includes('/testing/fakes/'))
  .sort()
  .flatMap((f) => queriesOf(f, readFileSync(resolve(SRC, f), 'utf8')))
/** The pieces of queries by the constant or the function that holds them. */
const pieces = Map.groupBy(queries.filter((q) => q.name.includes('#')), (q) => q.name.split('#')[1]!)
/** What a file takes from others by name: `before(` in a file that has a function of its own by this name is not the piece of another one. */
const taken = Map.groupBy([...new Set(queries.map((q) => q.file))].flatMap((file) => [...readFileSync(resolve(SRC, file), 'utf8').matchAll(/^import (?:type )?\{([^}]*)\}/gm)].flatMap((m) => m[1]!.split(',').map((n) => ({ file, name: n.replace(/^.*\bas /, '').trim() })))), (n) => n.file)
/** The text of a query with that of the pieces that it is made of. */
function whole({ sql, file }: Query, deep = 0): string {
  const used = deep < 4 ? [...new Set([...sql.matchAll(/\b(\w+)\(/g)].map((m) => m[1]!))].flatMap((name) => (pieces.get(name) ?? []).filter((p) => p.file === file || taken.get(file)?.some((n) => n.name === name))) : []
  return [sql, ...used.map((p) => whole(p, deep + 1))].join('\n')
}
const hasIt = (q: Query) => /\bofToday\(/.test(whole(q))
const counting = queries.filter((q) => AGGREGATE.test(q.sql) && /\b(?:from|join) work_items\b/.test(whole(q)))

describe('what counts work items', () => {
  test('the queries are found', () => {
    // a reader that finds nothing would say that all is well
    expect(queries.length).toBeGreaterThan(5_000)
    expect(counting.length).toBeGreaterThan(50)
    expect(counting.map((q) => q.name)).toEqual(expect.arrayContaining(['specs.menu_counts', 'specs.home.stage_work', 'specs.results.finished']))
  })

  test('leaves out what was finished before the project was planned here, or says why not', () => {
    const forgotten = counting.filter((q) => !hasIt(q) && !Object.hasOwn(COUNTS_WITHOUT_IT, q.name)).map((q) => `${q.name} (${q.file})`)
    expect(forgotten).toEqual([])
  })

  test('has no reason for a query that is not there any more, or that has the condition by now', () => {
    const without = new Set(counting.filter((q) => !hasIt(q)).map((q) => q.name))
    expect(Object.keys(COUNTS_WITHOUT_IT).filter((name) => !without.has(name))).toEqual([])
    for (const reason of Object.values(COUNTS_WITHOUT_IT)) expect(reason).toMatch(/^It .+\.$/)
  })

  test('the condition is written down in one place only', () => {
    // (the service of the past itself reads the mark for what it is)
    const own = queries.filter((q) => /\bnot (?:w|i|c|x|wi|work_items)\.from_past\b/.test(q.sql) && !q.file.startsWith('specs/past-work/')).map((q) => `${q.name} (${q.file})`)
    expect(own).toEqual([])
  })
})
