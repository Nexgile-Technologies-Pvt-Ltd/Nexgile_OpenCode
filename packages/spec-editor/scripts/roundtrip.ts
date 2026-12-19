/**
 * Round-trip one spec file through the codec and say whether it came back byte for byte.
 *
 *   bun run packages/spec-editor/scripts/roundtrip.ts <file.md> [kind]
 *
 * Prints `identical` (exit 0), or the lines that differ (exit 1). The kind is read from the file
 * name when it is left out (`requirements.md`, `bugfix.md`, `design.md`, `tasks.md`, `product.md`,
 * `system-design.md`; any other name is read as steering).
 */

import { readFileSync } from 'node:fs'
import { basename } from 'node:path'
import { roundTrip } from '../src/codec.ts'
import { isSpecDocumentKind, SPEC_DOCUMENT_KINDS, SpecDocTooLarge, type SpecDocumentKind } from '../src/kinds.ts'

const KIND_BY_FILE: Record<string, SpecDocumentKind> = {
  'requirements.md': 'requirements',
  'bugfix.md': 'bugfix',
  'design.md': 'design',
  'tasks.md': 'tasks',
  'product.md': 'product',
  'system-design.md': 'system_design',
  'skill.md': 'skill',
  'SKILL.md': 'skill',
  'feature.md': 'feature',
  'knowledge.md': 'knowledge',
}

function usage(message: string): never {
  console.error(`${message}\nusage: bun run packages/spec-editor/scripts/roundtrip.ts <file.md> [${SPEC_DOCUMENT_KINDS.join('|')}]`)
  process.exit(2)
}

/** The lines between the common start and the common end of two texts, each shown escaped (line endings, tabs and trailing spaces visible). */
export function lineDiff(expected: string, actual: string): string {
  const a = expected.split(/(?<=\n)/)
  const b = actual.split(/(?<=\n)/)
  let start = 0
  while (start < a.length && start < b.length && a[start] === b[start]) start++
  let endA = a.length
  let endB = b.length
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--
    endB--
  }
  const out = [`@@ line ${start + 1} @@`]
  for (let i = Math.max(0, start - 2); i < start; i++) out.push(`  ${JSON.stringify(a[i])}`)
  for (let i = start; i < endA; i++) out.push(`- ${JSON.stringify(a[i])}`)
  for (let i = start; i < endB; i++) out.push(`+ ${JSON.stringify(b[i])}`)
  for (let i = endA; i < Math.min(a.length, endA + 2); i++) out.push(`  ${JSON.stringify(a[i])}`)
  return out.join('\n')
}

if (import.meta.main) {
  const [file, kindArg] = process.argv.slice(2)
  if (!file) usage('no file given')
  const kind = kindArg ?? KIND_BY_FILE[basename(file)] ?? 'steering'
  if (!isSpecDocumentKind(kind)) usage(`unknown kind ${JSON.stringify(kind)}`)

  let markdown: string
  try {
    markdown = readFileSync(file, 'utf8')
  } catch (error) {
    usage(`cannot read ${file}: ${(error as Error).message}`)
  }

  let out: string
  try {
    out = roundTrip(markdown, kind)
  } catch (error) {
    if (error instanceof SpecDocTooLarge) usage(error.message)
    throw error
  }
  if (out === markdown) {
    console.log('identical')
  } else {
    console.log(lineDiff(markdown, out))
    process.exit(1)
  }
}
