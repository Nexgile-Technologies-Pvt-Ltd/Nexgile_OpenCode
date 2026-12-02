/**
 * FND-04 (#425): `@nexgile/protocol` is loaded by browser hosts (the renderer, the web app), so it
 * must stay browser-safe, and it must not pull in `@nexgile/shared`, the Node-heavy agent engine.
 * Every non-test file may import Node built-ins never, and `@nexgile/shared` only as types
 * (`import type`, `export type`, or an `import('@nexgile/shared/…').Name` type), which the build erases.
 */
import { describe, expect, it } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { builtinModules } from 'node:module'
import { join, relative } from 'node:path'

export interface SourceFile {
  path: string
  text: string
}

export interface BoundaryProblem {
  path: string
  line: number
  specifier: string
  reason: 'node-builtin' | 'shared-value-import'
}

const NODE_BUILTINS = new Set(builtinModules.filter(name => !name.startsWith('_')))

function isNodeBuiltin(specifier: string): boolean {
  if (specifier.startsWith('node:')) return true
  return NODE_BUILTINS.has(specifier) || NODE_BUILTINS.has(specifier.split('/')[0]!)
}

function isShared(specifier: string): boolean {
  return specifier === '@nexgile/shared' || specifier.startsWith('@nexgile/shared/')
}

/** The text with comments blanked out (newlines kept, so offsets and line numbers still match). */
function withoutComments(text: string): string {
  let out = ''
  let i = 0
  let quote: string | null = null
  while (i < text.length) {
    const ch = text[i]!
    const next = text[i + 1]
    if (quote) {
      out += ch
      if (ch === '\\') { out += next ?? ''; i += 2; continue }
      if (ch === quote) quote = null
      i++
      continue
    }
    if (ch === '"' || ch === "'" || ch === '`') { quote = ch; out += ch; i++; continue }
    if (ch === '/' && next === '/') {
      while (i < text.length && text[i] !== '\n') { out += ' '; i++ }
      continue
    }
    if (ch === '/' && next === '*') {
      const end = text.indexOf('*/', i + 2)
      const stop = end === -1 ? text.length : end + 2
      for (; i < stop; i++) out += text[i] === '\n' ? '\n' : ' '
      continue
    }
    out += ch
    i++
  }
  return out
}

const lineOf = (text: string, index: number) => text.slice(0, index).split('\n').length

/**
 * The imports of these files that break the package boundary, with file and line.
 * Static `import`/`export … from`, bare `import 'x'`, `require('x')` and `import('x')` are read.
 * An `import('x')` counts as a type when it is used as `import('x').Name` (no `await`, not called).
 */
export function findBoundaryProblems(files: SourceFile[]): BoundaryProblem[] {
  const problems: BoundaryProblem[] = []
  for (const file of files) {
    const code = withoutComments(file.text)
    const report = (index: number, specifier: string, typeOnly: boolean) => {
      if (isNodeBuiltin(specifier)) problems.push({ path: file.path, line: lineOf(code, index), specifier, reason: 'node-builtin' })
      else if (isShared(specifier) && !typeOnly) problems.push({ path: file.path, line: lineOf(code, index), specifier, reason: 'shared-value-import' })
    }
    // import X / { … } / * as X from 'x' (the braces may span lines)
    for (const m of code.matchAll(/\bimport\s+(type\s+)?(?:[\w$]+\s*,?\s*)?(?:\*\s*as\s+[\w$]+|\{[^}]*\})?\s*from\s*(['"])([^'"]+)\2/g)) {
      report(m.index!, m[3]!, Boolean(m[1]))
    }
    // export { … } / * / * as X from 'x'
    for (const m of code.matchAll(/\bexport\s+(type\s+)?(?:\*(?:\s*as\s+[\w$]+)?|\{[^}]*\})\s*from\s*(['"])([^'"]+)\2/g)) {
      report(m.index!, m[3]!, Boolean(m[1]))
    }
    // import 'x' (side effects only)
    for (const m of code.matchAll(/\bimport\s*(['"])([^'"]+)\1/g)) report(m.index!, m[2]!, false)
    // require('x')
    for (const m of code.matchAll(/\brequire\s*\(\s*(['"])([^'"]+)\1\s*\)/g)) report(m.index!, m[2]!, false)
    // import('x'): a type when written as import('x').Name, not awaited and not called
    for (const m of code.matchAll(/(\bawait\s+)?\bimport\s*\(\s*(['"])([^'"]+)\2\s*\)(\s*\.\s*[A-Za-z_$][\w$]*)?(\s*\()?/g)) {
      const typeOnly = !m[1] && Boolean(m[4]) && !m[5]
      report(m.index!, m[3]!, typeOnly)
    }
  }
  return problems.sort((a, b) => a.path.localeCompare(b.path) || a.line - b.line)
}

const SRC = join(import.meta.dir, '..')

function protocolSources(): SourceFile[] {
  const files: SourceFile[] = []
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name)
      if (entry.isDirectory()) {
        if (entry.name !== '__tests__') walk(path)
      } else if (entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts') && !entry.name.endsWith('.d.ts')) {
        files.push({ path: relative(SRC, path), text: readFileSync(path, 'utf-8') })
      }
    }
  }
  walk(SRC)
  return files
}

describe('the protocol package boundary (FND-04)', () => {
  it('has no Node built-in and no value import from @nexgile/shared in any source file', () => {
    const files = protocolSources()
    expect(files.length).toBeGreaterThanOrEqual(30)
    expect(findBoundaryProblems(files)).toEqual([])
  })

  it('takes types only from modules @nexgile/shared exports, so a project resolves them without tsconfig paths', () => {
    const exportsMap = JSON.parse(readFileSync(join(SRC, '..', '..', 'shared', 'package.json'), 'utf-8')).exports as Record<string, string>
    const specifiers = new Set(protocolSources().flatMap(file => [...file.text.matchAll(/['"]@nexgile\/shared\/([^'"]+)['"]/g)].map(m => m[1]!)))
    expect(specifiers.size).toBeGreaterThan(20)
    expect([...specifiers].filter(path => !(`./${path}` in exportsMap)).sort()).toEqual([])
  })

  it('still reads the type imports of @nexgile/shared in the real files (the rule is not blind)', () => {
    const dto = protocolSources().find(file => file.path === 'dto.ts')!
    expect(dto.text).toContain("from '@nexgile/shared/")
    expect(dto.text).toContain("import('@nexgile/shared/")
    // The same file, with its type imports turned into value imports, is reported
    const asValues = { path: 'dto.ts', text: dto.text.replace(/\bimport type\b/g, 'import') }
    expect(findBoundaryProblems([asValues]).filter(p => p.reason === 'shared-value-import').length).toBeGreaterThan(5)
  })

  describe('the rule', () => {
    const one = (text: string) => findBoundaryProblems([{ path: 'fixture.ts', text }])

    it('reports value imports of @nexgile/shared and Node built-ins, with file and line', () => {
      expect(one("import { x } from '@nexgile/shared/agent'")).toEqual([{ path: 'fixture.ts', line: 1, specifier: '@nexgile/shared/agent', reason: 'shared-value-import' }])
      expect(one("export { X } from '@nexgile/shared/y'")).toEqual([{ path: 'fixture.ts', line: 1, specifier: '@nexgile/shared/y', reason: 'shared-value-import' }])
      expect(one("import fs from 'node:fs'")).toEqual([{ path: 'fixture.ts', line: 1, specifier: 'node:fs', reason: 'node-builtin' }])
      expect(one("import { join } from 'path'")).toEqual([{ path: 'fixture.ts', line: 1, specifier: 'path', reason: 'node-builtin' }])
    })

    it('allows the three type-only forms', () => {
      expect(one("import type { x } from '@nexgile/shared/agent'")).toEqual([])
      expect(one("export type { X } from '@nexgile/shared/y'")).toEqual([])
      expect(one("export type Z = { y?: import('@nexgile/shared/x').Y }")).toEqual([])
    })

    it('counts lines across files and multi-line imports', () => {
      const text = [
        "import type {",
        "  A,",
        "} from '@nexgile/shared/a'",
        "import {",
        "  B,",
        "} from '@nexgile/shared/b'",
        "import { readFile } from 'fs/promises'",
      ].join('\n')
      expect(findBoundaryProblems([{ path: 'b.ts', text: "import os from 'os'" }, { path: 'a.ts', text }])).toEqual([
        { path: 'a.ts', line: 4, specifier: '@nexgile/shared/b', reason: 'shared-value-import' },
        { path: 'a.ts', line: 7, specifier: 'fs/promises', reason: 'node-builtin' },
        { path: 'b.ts', line: 1, specifier: 'os', reason: 'node-builtin' },
      ])
    })

    it('reports the other ways a module is loaded at run time', () => {
      expect(one("import '@nexgile/shared/side-effect'").map(p => p.reason)).toEqual(['shared-value-import'])
      expect(one("import { type A } from '@nexgile/shared/a'").map(p => p.reason)).toEqual(['shared-value-import'])
      expect(one("export * from '@nexgile/shared/a'").map(p => p.reason)).toEqual(['shared-value-import'])
      expect(one("const m = await import('@nexgile/shared/a')").map(p => p.reason)).toEqual(['shared-value-import'])
      expect(one("const m = await import('@nexgile/shared/a').then(x => x)").map(p => p.reason)).toEqual(['shared-value-import'])
      expect(one("const m = import('@nexgile/shared/a').load()").map(p => p.reason)).toEqual(['shared-value-import'])
      expect(one("const cp = require('child_process')").map(p => p.reason)).toEqual(['node-builtin'])
      expect(one("import net from 'node:net'; import http from 'http'; import { createHash } from 'crypto'").map(p => p.specifier)).toEqual(['node:net', 'http', 'crypto'])
    })

    it('leaves comments, strings and relative or other package imports alone', () => {
      expect(one("// import fs from 'fs'\n/* import { x } from '@nexgile/shared/a' */")).toEqual([])
      expect(one("const url = 'https://example.com/a'; const note = \"from 'fs'\"")).toEqual([])
      expect(one("import { RPC_CHANNELS } from './channels'\nexport { generateMessageId } from '@nexgile/core/types'\nexport * from './events'")).toEqual([])
    })
  })
})
