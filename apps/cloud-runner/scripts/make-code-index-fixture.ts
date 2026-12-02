#!/usr/bin/env bun
/**
 * Writes a source tree for the hosted code index's tests and timings (SAG-07, #397): `--files` text files of mixed
 * languages in folders of 100 (each defines `fixtureSymbol<n>` and calls its neighbour), plus a few files the index
 * leaves out (a binary image, a file over 512 KB, `node_modules`, an ignored `dist/`), so a test can compare the
 * index's file count with `walkIndexableFiles`. No third-party code, the same tree for the same arguments.
 *
 * Usage: bun apps/cloud-runner/scripts/make-code-index-fixture.ts --files 20000 --out <folder>
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const EXTENSIONS = ['ts', 'py', 'go', 'rs', 'java', 'md'] as const

function source(i: number, ext: (typeof EXTENSIONS)[number]): string {
  const name = `fixtureSymbol${i}`
  const next = `fixtureSymbol${i + 1}`
  const body = `// File ${i}: computes the checksum of order batch ${i % 97} for the ledger.\n`
  switch (ext) {
    case 'ts': return `${body}export function ${name}(value: number): number {\n  return ${next}(value + ${i % 13})\n}\n`
    case 'py': return `# File ${i}: computes the checksum of order batch ${i % 97} for the ledger.\ndef ${name}(value):\n    return ${next}(value + ${i % 13})\n`
    case 'go': return `${body}package fixture\n\nfunc ${name}(value int) int {\n\treturn ${next}(value + ${i % 13})\n}\n`
    case 'rs': return `${body}pub fn ${name}(value: i64) -> i64 {\n    ${next}(value + ${i % 13})\n}\n`
    case 'java': return `${body}class Fixture${i} {\n  static int ${name}(int value) {\n    return Fixture${i + 1}.${next}(value + ${i % 13});\n  }\n}\n`
    case 'md': return `# ${name}\n\nFile ${i} describes order batch ${i % 97} and links to ${next}.\n`
  }
}

/** Writes the tree; returns the number of files the index should hold. */
export function makeCodeIndexFixture(out: string, files: number): number {
  for (let i = 0; i < files; i++) {
    const ext = EXTENSIONS[i % EXTENSIONS.length]!
    const dir = join(out, 'src', `group${String(Math.floor(i / 100)).padStart(4, '0')}`)
    if (i % 100 === 0) mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, `file${i}.${ext}`), source(i, ext))
  }
  writeFileSync(join(out, '.gitignore'), 'dist/\n')
  mkdirSync(join(out, 'assets'), { recursive: true })
  writeFileSync(join(out, 'assets', 'logo.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]))
  writeFileSync(join(out, 'assets', 'large.txt'), 'x'.repeat(600 * 1024))
  mkdirSync(join(out, 'node_modules', 'dep'), { recursive: true })
  writeFileSync(join(out, 'node_modules', 'dep', 'index.js'), 'export function dependencyOnly() {}\n')
  mkdirSync(join(out, 'dist'), { recursive: true })
  writeFileSync(join(out, 'dist', 'bundle.js'), 'export function builtOnly() {}\n')
  return files
}

if (import.meta.main) {
  const args = process.argv.slice(2)
  const value = (name: string) => {
    const i = args.indexOf(name)
    return i >= 0 ? args[i + 1] : undefined
  }
  const files = Number(value('--files') ?? '20000')
  const out = value('--out')
  if (!out || !Number.isInteger(files) || files < 1) {
    console.error('Usage: bun apps/cloud-runner/scripts/make-code-index-fixture.ts --files <n> --out <folder>')
    process.exit(2)
  }
  mkdirSync(out, { recursive: true })
  const started = performance.now()
  const indexed = makeCodeIndexFixture(out, files)
  console.log(`Wrote ${indexed} source files and 5 the index skips to ${out} in ${Math.round(performance.now() - started)} ms`)
}
