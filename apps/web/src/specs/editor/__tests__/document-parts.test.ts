/**
 * The pages that show a document load by themselves (`specs/page-code.ts`), so each must bring every tab, button and bar
 * of a document with it: `editor/document-parts.ts` lists all of them, and every page that shows the document editor
 * imports it. Without it a knowledge note opened first had its tabs in another order than one opened after a spec.
 */
import { describe, expect, test } from 'bun:test'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'

const SPECS = resolve(import.meta.dir, '../..')
const PARTS = join(SPECS, 'editor/document-parts.ts')
const EDITOR = join(SPECS, 'editor/SpecDocumentEditor.tsx')
const name = (file: string) => relative(SPECS, file).replace(/\\/g, '/')

/** The file a relative import names, or null for a package, a style sheet or a type. */
function resolved(from: string, source: string): string | null {
  if (!source.startsWith('.')) return null
  const base = resolve(dirname(from), source)
  return [`${base}.ts`, `${base}.tsx`, join(base, 'index.ts'), join(base, 'index.tsx')].find((file) => existsSync(file)) ?? null
}

/** What a module imports at once: `import … from`, `export … from` and `import '…'`, not `import type` or `import()`. */
function staticImports(file: string): string[] {
  const code = readFileSync(file, 'utf8')
  const sources = [...code.matchAll(/^(?:import|export)\s+(?!type\b)(?:[^'";]*?\sfrom\s+)?'([^']+)'/gm)].map((match) => match[1]!)
  return sources.map((source) => resolved(file, source)).filter((found): found is string => found !== null && found.startsWith(SPECS))
}

function reached(file: string): Set<string> {
  const seen = new Set<string>()
  const stack = [file]
  while (stack.length > 0) {
    const next = stack.pop()!
    if (seen.has(next)) continue
    seen.add(next)
    stack.push(...staticImports(next))
  }
  return seen
}

/** The modules that add something to the document page when they load. */
const registering = readdirSync(SPECS, { recursive: true, encoding: 'utf8' })
  .filter((file) => /\.tsx?$/.test(file) && !file.includes('__tests__'))
  .map((file) => join(SPECS, file))
  .filter((file) => file !== join(SPECS, 'editor/registries.ts') && /\b(?:registerSpecSidePanel|registerSpecDocumentAction|registerSpecDocumentBar|registerSuggestModeController)\(/.test(readFileSync(file, 'utf8')))

describe('the parts of the document page', () => {
  test('the list has every module that adds a tab, a button or a bar, and nothing else', () => {
    expect(registering.length).toBeGreaterThan(10)
    expect(staticImports(PARTS).map(name).sort()).toEqual(registering.map(name).sort())
  })

  test('every page that shows the document editor brings the list with it', () => {
    const routes = join(SPECS, 'page-code.ts')
    const pages = [...new Set([...readFileSync(routes, 'utf8').matchAll(/\(\) => import\('([^']+)'\)/g)].map((match) => resolved(routes, match[1]!)!))]
    const withEditor = pages.filter((page) => reached(page).has(EDITOR))
    expect(withEditor.map(name).sort()).toEqual(['editor/SpecPage.tsx', 'knowledge/KnowledgeNotePage.tsx', 'product-docs/ProjectDocPage.tsx', 'shares/SharedDocumentPage.tsx'])
    expect(withEditor.filter((page) => !staticImports(page).includes(PARTS)).map(name)).toEqual([])
  })
})
