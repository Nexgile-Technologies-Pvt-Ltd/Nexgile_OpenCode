/**
 * How rows of Knowledge are held (docs/cloud/database.md, "Timeouts and outages"). `for update` is for a row that goes: everybody waits who only
 * names it, with every row that refers to it, such as the source of a requirement that an agent writes while the file is read again. A row that
 * is only changed is held `for no key update`: two changes still wait for each other.
 */
import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = join(import.meta.dir, '..')
/** Whether the statement holds a row of the two tables that most other rows refer to. `for update of f` holds only the rows of `f`. */
function ofNamed(sql: string): boolean {
  const only = /(?<!key )\bfor update of ([a-z]+)/.exec(sql)?.[1]
  return [...sql.matchAll(/\b(?:from|join|update) (?:knowledge_files|knowledge_sources)\b(?: ([a-z]+)\b)?/g)].some((m) => only === undefined || m[1] === only)
}
/** Who holds such a row `for update`, and why everybody has to wait for it. */
const GOES: Record<string, string> = {
  'connections/removal.ts': 'the source is deleted',
  'connections/service.ts': 'sources that were only counted are deleted with their connection',
  'files.ts': 'the decision about personal data takes words out of quotes, or the file away: nobody may quote it meanwhile',
  'labels/contents.ts': 'what is kept of the file goes, its quotes too: nobody may quote it meanwhile',
  'purge.ts': 'the file is deleted',
  'removal/remove.ts': 'the file goes, its quotes too: nobody may quote it meanwhile',
  'sources.ts': 'the source is deleted',
}

/** The statements of a source file that hold a row `for update`, comments left out. */
function held(source: string): string[] {
  const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
  // a lock that is only sometimes asked for stands in a fragment of its own: the statement around it is what counts
  const whole = code.replace(/\$\{[^{}`]*\? tx\.fragment`([^`]*)` : tx\.fragment``\}/g, '$1')
  return [...whole.matchAll(/`([^`]*(?<!key )\bfor update\b[^`]*)`/g)].map((m) => m[1]!)
}

const files = readdirSync(ROOT, { recursive: true, encoding: 'utf8' })
  .map((f) => f.replaceAll('\\', '/'))
  .filter((f) => f.endsWith('.ts') && !f.includes('__tests__'))

describe('rows of Knowledge that others refer to', () => {
  test('are held for update only where the row goes, each place with its reason', () => {
    const found = files.filter((f) => held(readFileSync(join(ROOT, f), 'utf8')).some(ofNamed)).sort()
    expect(found).toEqual(Object.keys(GOES))
  })

  test('are held before bytes for them are counted', () => {
    const stored = files.flatMap((f) => readFileSync(join(ROOT, f), 'utf8').split('\n').filter((line) => line.includes('ownerRef: ownerRefOf(') && line.includes('lock: ')))
    expect(stored.length).toBeGreaterThan(7)
    // the knowledge lock comes before the count too, also of a new file: with `lock`, not inside what stores the rows
    const without = files.flatMap((f) => [...readFileSync(join(ROOT, f), 'utf8').matchAll(/\.finishServerUploads?\(([\s\S]{0,600}?)=> \{/g)].filter((m) => !m[1]!.includes('lock: ')).map(() => f))
    expect(without).toEqual([])
    // `ref.objectId`: of a file that is not there yet
    expect(stored.filter((line) => line.includes('lock: lockKnowledge }') && !line.includes('ownerRef: ownerRefOf(ref.objectId)'))).toEqual([])
  })

  test('the look at the code finds each form in which a row is held', () => {
    const q = '`'
    expect(held(`await tx.named('a')${q}select 1 from knowledge_files where id = 1 for update${q}`)).toHaveLength(1)
    expect(held(`await tx.named('a')${q}select 1 from knowledge_files \${opts.lock ? tx.fragment${q}for update of f${q} : tx.fragment${q}${q}}${q}`)[0]).toContain('knowledge_files for update of f')
    expect(ofNamed('select 1 from knowledge_deletions d, lateral (select 1 from knowledge_files f) n for update of d')).toBe(false)
    expect(ofNamed('select 1 from knowledge_files f join knowledge_versions v on true for update of f')).toBe(true)
    expect(held(`await tx.named('a')${q}select 1 from knowledge_files for no key update${q}`)).toEqual([])
    expect(held(`// a comment: ${q}from knowledge_files for update${q}\n/** ${q}for update${q} */`)).toEqual([])
  })
})
