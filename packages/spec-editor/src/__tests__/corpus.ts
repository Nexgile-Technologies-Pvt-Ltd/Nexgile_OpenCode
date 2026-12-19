/**
 * Test helpers: the corpus files, their kinds, a readable byte difference, a seeded random number
 * generator and the source attributes taken off a document (what a new or fully edited one holds).
 */

import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import type { JSONContent } from '@tiptap/core'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { EditorState, type Transaction } from '@tiptap/pm/state'
import { parseOneBlock } from '../blocks.ts'
import { parseSpecMarkdown, serializeSpecDoc } from '../codec.ts'
import { nodeForm, nodeHash } from '../fingerprint.ts'
import type { SpecDocumentKind } from '../kinds.ts'
import { N, SOURCE_ATTRS, SOURCED_NODES } from '../nodes.ts'
import { specSchema } from '../schema.ts'

export const CORPUS_DIR = join(import.meta.dir, '..', '__fixtures__', 'corpus')

const KIND_BY_FILE: Record<string, SpecDocumentKind> = {
  'requirements.md': 'requirements',
  'bugfix.md': 'bugfix',
  'design.md': 'design',
  'tasks.md': 'tasks',
  'steering.md': 'steering',
  'product.md': 'product',
  'system-design.md': 'system_design',
  'skill.md': 'skill',
  'feature.md': 'feature',
  'knowledge.md': 'knowledge',
}

export interface CorpusFile {
  /** `<folder>/<file>`, as `SOURCES.md` lists it. */
  name: string
  path: string
  kind: SpecDocumentKind
  markdown: string
}

/** Every corpus file, in folder order. Throws on a file whose name gives no kind. */
export function corpusFiles(): CorpusFile[] {
  const files: CorpusFile[] = []
  for (const folder of readdirSync(CORPUS_DIR).sort()) {
    const dir = join(CORPUS_DIR, folder)
    if (!statSync(dir).isDirectory()) continue
    for (const file of readdirSync(dir).sort()) {
      const kind = KIND_BY_FILE[file]
      if (!kind) throw new Error(`corpus file ${folder}/${file} has no kind: name it after one of ${Object.keys(KIND_BY_FILE).join(', ')}`)
      const path = join(dir, file)
      files.push({ name: `${folder}/${file}`, path, kind, markdown: readFileSync(path, 'utf8') })
    }
  }
  return files
}

export function corpusFile(name: string): CorpusFile {
  const file = corpusFiles().find((f) => f.name === name)
  if (!file) throw new Error(`no corpus file ${name}`)
  return file
}

/** '' when equal; else where the two texts first differ, with both lines shown escaped. */
export function byteDiff(expected: string, actual: string): string {
  if (expected === actual) return ''
  let i = 0
  while (i < expected.length && i < actual.length && expected[i] === actual[i]) i++
  const line = expected.slice(0, i).split('\n').length
  const lineOf = (text: string) => {
    const start = text.lastIndexOf('\n', i - 1) + 1
    const end = text.indexOf('\n', i)
    return JSON.stringify(text.slice(start, end === -1 ? text.length : end + 1))
  }
  return `first difference at offset ${i} (line ${line}; lengths ${expected.length} and ${actual.length}):\n  expected ${lineOf(expected)}\n  actual   ${lineOf(actual)}`
}

/** A copy of the document with every source attribute taken off: it serializes in the canonical style. */
export function stripSources(node: JSONContent): JSONContent {
  const copy: JSONContent = { ...node }
  if (copy.attrs && SOURCED_NODES.includes(copy.type ?? '')) {
    const attrs = { ...copy.attrs }
    for (const key of SOURCE_ATTRS) delete attrs[key]
    copy.attrs = attrs
  }
  if (copy.content) copy.content = copy.content.map(stripSources)
  return copy
}

/** The forms of a document's top-level blocks, empty paragraphs left out and fences counted as closed (what canonical text keeps). */
export function structureOf(doc: JSONContent): string[] {
  const normalize = (node: JSONContent): JSONContent => {
    const copy: JSONContent = { ...node }
    if (copy.type === N.specCodeBlock && copy.attrs) copy.attrs = { ...copy.attrs, closed: true }
    if (copy.content) copy.content = copy.content.map(normalize)
    return copy
  }
  const empty = nodeForm({ type: N.paragraph })
  return (doc.content ?? []).map((block) => nodeForm(normalize(block))).filter((form) => form !== empty)
}

/** Top-level sources whose text, parsed alone, gives another block than the one parsed in the document. */
export function sourcesThatReadDifferently(markdown: string, kind: SpecDocumentKind): string[] {
  const { doc } = parseSpecMarkdown(markdown, kind)
  const out: string[] = []
  for (const block of doc.content ?? []) {
    if (block.type === N.frontMatter || (block.type === N.paragraph && !block.content?.length)) continue
    const src = String(block.attrs?.src)
    const alone = parseOneBlock(src)
    if (!alone || nodeHash(alone) !== block.attrs?.srcHash) out.push(src)
  }
  return out
}

/** mulberry32: a small seeded generator, so every random test can be replayed from its seed. */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** The base seed of the random tests: `SPEC_EDITOR_SEED` when set, else a fixed one (CI runs are repeatable). */
export function baseSeed(): number {
  const fromEnv = Number(process.env.SPEC_EDITOR_SEED)
  return Number.isInteger(fromEnv) && fromEnv > 0 ? fromEnv : 0x5eed1
}

/** Median of a few timings. */
export function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.floor(sorted.length / 2)]!
}

/** A corpus file's document changed by `change` in one transaction, and its Markdown after (lines and final newline as the document shows them). */
export function editMarkdown<R>(markdown: string, kind: SpecDocumentKind, change: (tr: Transaction) => R): { markdown: string; result: R; doc: ProseMirrorNode } {
  const { doc } = parseSpecMarkdown(markdown, kind)
  const schema = specSchema(kind)
  const state = EditorState.create({ schema, doc: schema.nodeFromJSON(doc) })
  const tr = state.tr
  const result = change(tr)
  tr.doc.check()
  return { markdown: serializeSpecDoc(tr.doc), result, doc: tr.doc }
}

/** The lines of `after` that are not lines of `before` (each line counted as often as it occurs), and the reverse. */
export function changedLines(before: string, after: string): { removed: string[]; added: string[] } {
  const count = (text: string) => {
    const map = new Map<string, number>()
    for (const line of text.split(/(?<=\n)/)) map.set(line, (map.get(line) ?? 0) + 1)
    return map
  }
  const a = count(before)
  const b = count(after)
  const removed: string[] = []
  const added: string[] = []
  for (const [line, n] of a) for (let k = (b.get(line) ?? 0); k < n; k++) removed.push(line)
  for (const [line, n] of b) for (let k = (a.get(line) ?? 0); k < n; k++) added.push(line)
  return { removed, added }
}
