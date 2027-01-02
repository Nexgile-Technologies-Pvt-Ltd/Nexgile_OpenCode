import { describe, expect, it } from 'bun:test'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { builtinModules } from 'node:module'
import { join, relative } from 'node:path'

/** The package must run in the browser (SPC-03) and in Bun (SPC-02): no React and no Node built-ins. */
const FORBIDDEN = ['react', 'react-dom', 'fs', 'path', 'child_process']

/**
 * The CRDT packages of the D5 ADR: only the adapter (the document model) and the provider (the sync protocol and
 * the offline copy, SPC-02) import them, so another CRDT replaces two files.
 */
const CRDT_PACKAGES = ['yjs', 'y-protocols', '@tiptap/y-tiptap', 'y-indexeddb', 'lib0']

const SRC = join(import.meta.dir, '..')

/** The package's own sources: everything under src/ except tests and fixtures. */
function sourceFiles(dir = SRC): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) {
      if (name !== '__tests__' && name !== '__fixtures__') out.push(...sourceFiles(path))
    } else if (/\.(ts|tsx|js|mjs|cjs)$/.test(name)) out.push(path)
  }
  return out
}

/** Every module a source names: static and type imports, re-exports, side-effect imports, dynamic import() and require(). */
export function importedModules(source: string): string[] {
  const out: string[] = []
  const patterns = [
    /\b(?:import|export)\s[^'"`;]*?\bfrom\s*['"`]([^'"`]+)['"`]/g,
    /\bimport\s*['"`]([^'"`]+)['"`]/g,
    /\bimport\s*\(\s*['"`]([^'"`]+)['"`]/g,
    /\brequire\s*\(\s*['"`]([^'"`]+)['"`]/g,
  ]
  for (const pattern of patterns) for (const match of source.matchAll(pattern)) out.push(match[1]!)
  return out
}

/** The forbidden package a module name reaches (`node:fs/promises` reaches `fs`, `react/jsx-runtime` reaches `react`), or undefined. */
export function forbiddenPackage(module: string): string | undefined {
  const bare = module.replace(/^node:/, '')
  return FORBIDDEN.find((name) => bare === name || bare.startsWith(name + '/'))
}

describe('the package imports nothing from react, fs, path or child_process', () => {
  const files = sourceFiles()

  it('reads the package sources (not an empty set)', () => {
    const names = files.map((file) => relative(SRC, file))
    for (const expected of ['codec.ts', 'schema.ts', 'serialize.ts', 'blocks.ts', 'inline.ts', 'links.ts', 'tasks.ts', 'index.ts', join('collab', 'adapter.ts')]) expect(names).toContain(expected)
    const all = files.flatMap((file) => importedModules(readFileSync(file, 'utf8')))
    expect(all).toContain('@tiptap/core')
  })

  for (const file of files) {
    it(relative(SRC, file), () => {
      const found = importedModules(readFileSync(file, 'utf8')).filter((module) => forbiddenPackage(module))
      expect(found).toEqual([])
    })
  }

  it('the checker catches every way of writing a forbidden import', () => {
    const sample = [
      "import React from 'react'",
      "import type { FC } from 'react'",
      "import { jsx } from 'react/jsx-runtime'",
      "import * as fs from 'node:fs'",
      "import { readFile } from 'fs/promises'",
      "export { join } from 'path'",
      "import 'child_process'",
      "const cp = await import('node:child_process')",
      "const p = require('path')",
      'import {\n  render,\n} from "react-dom"',
    ].join('\n')
    expect(importedModules(sample).map(forbiddenPackage).sort()).toEqual(['child_process', 'child_process', 'fs', 'fs', 'path', 'path', 'react', 'react', 'react', 'react-dom'])
    expect(forbiddenPackage('@tiptap/react')).toBeUndefined()
    expect(forbiddenPackage('pathe')).toBeUndefined()
  })

  it('only collab/adapter.ts, collab/provider.ts and the part of the provider in collab/typed-text.ts import the CRDT packages (yjs, y-protocols, @tiptap/y-tiptap, y-indexeddb, lib0)', () => {
    const crdt = (module: string) => CRDT_PACKAGES.some((name) => module === name || module.startsWith(name + '/'))
    const importers = files.filter((file) => importedModules(readFileSync(file, 'utf8')).some(crdt)).map((file) => relative(SRC, file))
    expect(importers.sort()).toEqual([join('collab', 'adapter.ts'), join('collab', 'provider.ts'), join('collab', 'typed-text.ts')])
    expect(importedModules(readFileSync(join(SRC, 'collab', 'adapter.ts'), 'utf8')).filter(crdt).sort()).toEqual(['@tiptap/y-tiptap', 'yjs'])
    expect(importedModules(readFileSync(join(SRC, 'collab', 'provider.ts'), 'utf8')).filter(crdt).sort()).toEqual(['lib0/decoding', 'lib0/encoding', 'lib0/indexeddb', 'y-indexeddb', 'y-protocols/awareness', 'yjs'])
    expect(importedModules(readFileSync(join(SRC, 'collab', 'typed-text.ts'), 'utf8')).filter(crdt)).toEqual(['yjs'])
    // nobody but the provider hands it a document
    expect(files.filter((file) => importedModules(readFileSync(file, 'utf8')).some((module) => /(?:^|\/)typed-text\.ts$/.test(module))).map((file) => relative(SRC, file))).toEqual([join('collab', 'provider.ts')])
  })

  it('the CRDT packages are pinned to the exact versions of the D5 ADR', () => {
    const pkg = JSON.parse(readFileSync(join(SRC, '..', 'package.json'), 'utf8')) as { dependencies: Record<string, string> }
    expect(pkg.dependencies['yjs']).toBe('13.6.33')
    expect(pkg.dependencies['y-protocols']).toBe('1.0.7')
    expect(pkg.dependencies['@tiptap/y-tiptap']).toBe('3.3.3')
    expect(pkg.dependencies['y-indexeddb']).toBe('9.0.12')
    expect(pkg.dependencies['lib0']).toBe('0.2.120')
    const adr = readFileSync(join(SRC, '..', '..', '..', 'docs', 'adr', '0005-realtime-editing.md'), 'utf8')
    for (const [name, version] of Object.entries({ yjs: '13.6.33', 'y-protocols': '1.0.7', '@tiptap/y-tiptap': '3.3.3', 'y-indexeddb': '9.0.12', lib0: '0.2.120' })) expect(adr).toContain(`| \`${name}\` | \`${version}\` |`)
  })

  it('package.json depends on none of them', () => {
    const pkg = JSON.parse(readFileSync(join(SRC, '..', 'package.json'), 'utf8')) as Record<string, Record<string, string> | undefined>
    const deps = Object.keys({ ...pkg.dependencies, ...pkg.peerDependencies, ...pkg.devDependencies })
    expect(deps.filter((name) => forbiddenPackage(name) || name.startsWith('@types/react'))).toEqual([])
  })

  /**
   * Bun's browser target replaces a Node built-in with an empty object instead of failing, so the
   * build records every module any file of the bundle (TipTap and ProseMirror included) asks for.
   * It runs in a Bun of its own (browser-bundle.ts says why).
   */
  it('builds src/index.ts for the browser with no Node module and no React in the bundle', async () => {
    const builtins = new Set(builtinModules.map((name) => name.replace(/^node:/, '')))
    const child = Bun.spawn([process.execPath, join(import.meta.dir, 'browser-bundle.ts')], { stdout: 'pipe', stderr: 'pipe' })
    const [stdout, stderr, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
    if (code !== 0) throw new Error(`browser-bundle.ts exited with ${code}:\n${stderr}${stdout}`)
    const report = JSON.parse(stdout.trim().split('\n').at(-1)!) as { success: boolean; errors: string[]; asked: string[]; size: number }
    const asked = report.asked.filter((path) => {
      const bare = path.replace(/^node:/, '')
      return path.startsWith('node:') || builtins.has(bare) || builtins.has(bare.split('/')[0]!) || forbiddenPackage(path) !== undefined
    })
    expect(report.errors).toEqual([])
    expect(report.success).toBe(true)
    expect(asked).toEqual([])
    console.log(`[spec-editor] browser bundle of src/index.ts: ${report.size} bytes unminified`)
  }, 30_000)
})
