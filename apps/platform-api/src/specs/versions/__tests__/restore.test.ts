/**
 * SPC-06 restore on every file of SPC-15's corpus (the guarantee `restore.ts` checks with the hashes): write version 1
 * (the text the document gives, as a version stores it), apply 50 random edits as people and server changes would,
 * restore version 1 with `applyMarkdown`: the document and an editor connected to it give version 1 byte for byte.
 * SPEC_EDITOR_SEED replays a run (the seed is in the failure message).
 */
import { describe, expect, test } from 'bun:test'
import { yjsAdapter, type SpecDocumentKind } from '@nexgile/spec-editor'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import * as Y from 'yjs'
import { BEFORE_RESTORE_NAME } from '../restore.ts'

const CORPUS = join(import.meta.dir, '../../../../../../packages/spec-editor/src/__fixtures__/corpus')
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
const EDITS = 50
const seedFromEnv = Number(process.env.SPEC_EDITOR_SEED)
const SEED = Number.isInteger(seedFromEnv) && seedFromEnv > 0 ? seedFromEnv : 0x5eed6

function corpus(): Array<{ name: string; kind: SpecDocumentKind; markdown: string }> {
  const out: Array<{ name: string; kind: SpecDocumentKind; markdown: string }> = []
  for (const folder of readdirSync(CORPUS).sort()) {
    const dir = join(CORPUS, folder)
    if (!statSync(dir).isDirectory()) continue
    for (const file of readdirSync(dir).sort()) {
      const kind = KIND_BY_FILE[file]
      if (!kind) throw new Error(`corpus file ${folder}/${file} has no kind`)
      out.push({ name: `${folder}/${file}`, kind, markdown: readFileSync(join(dir, file), 'utf8') })
    }
  }
  return out
}

function random(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** The adapter's ProseMirror transaction and document (platform-api does not depend on ProseMirror itself). */
type Transaction = Parameters<Parameters<typeof yjsAdapter.edit>[2]>[0]
type ProseMirrorNode = Transaction['doc']

const ALPHABET = 'abcdefgh XYZ 0189 *_`[]()#>-+.!|<&:\\~'

function textblocks(doc: ProseMirrorNode): Array<{ start: number; end: number }> {
  const out: Array<{ start: number; end: number }> = []
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true
    out.push({ start: pos + 1, end: pos + 1 + node.content.size })
    return false
  })
  return out
}

/** One random edit: insert text, delete a range, split a block, delete a top-level block, or retype a block. */
function randomEdit(next: () => number, tr: Transaction): void {
  const blocks = textblocks(tr.doc)
  const block = blocks[Math.floor(next() * blocks.length)]
  const at = (b: { start: number; end: number }) => b.start + Math.floor(next() * (b.end - b.start + 1))
  const text = () => Array.from({ length: 1 + Math.floor(next() * 8) }, () => ALPHABET[Math.floor(next() * ALPHABET.length)]).join('')
  const what = Math.floor(next() * 5)
  if (!block || what === 0) {
    if (block) tr.insertText(text(), at(block))
    return
  }
  if (what === 1) {
    const from = at(block)
    const to = Math.min(block.end, from + Math.floor(next() * 12))
    if (to > from) tr.delete(from, to)
  } else if (what === 2) {
    tr.split(at(block))
  } else if (what === 3) {
    if (tr.doc.childCount < 2) return
    const i = Math.floor(next() * tr.doc.childCount)
    let pos = 0
    for (let k = 0; k < i; k++) pos += tr.doc.child(k).nodeSize
    tr.delete(pos, pos + tr.doc.child(i).nodeSize)
  } else if (block.end > block.start) {
    tr.insertText(text(), block.start, block.end)
  }
}

describe('restore on the corpus', () => {
  const files = corpus()

  test('the corpus is there (each kind at least once)', () => {
    expect(files.length).toBeGreaterThan(100)
    expect(new Set(files.map((f) => f.kind))).toEqual(new Set(Object.values(KIND_BY_FILE)))
    expect(BEFORE_RESTORE_NAME).toBe('Before restore')
  })

  test(`every file: version 1, ${EDITS} random edits, restore version 1: byte for byte, in the document and a connected editor`, () => {
    const failures: string[] = []
    let edited = 0
    files.forEach((file, index) => {
      const seed = SEED + index
      const next = random(seed)
      const doc = yjsAdapter.fromMarkdown(file.markdown, file.kind) as Y.Doc
      // an editor connected to it: every update reaches it
      const peer = new Y.Doc()
      Y.applyUpdate(peer, Y.encodeStateAsUpdate(doc))
      doc.on('update', (u: Uint8Array) => Y.applyUpdate(peer, u))
      const v1 = yjsAdapter.toMarkdown(doc, file.kind)
      for (let i = 0; i < EDITS; i++) {
        try {
          yjsAdapter.edit(doc, file.kind, (tr) => randomEdit(next, tr), i % 3 === 0 ? 'agent' : 'typing')
        } catch {
          // a step ProseMirror refuses here (a split where the schema allows none) changes nothing
        }
      }
      let changed: string
      try {
        changed = yjsAdapter.toMarkdown(doc, file.kind)
      } catch (err) {
        failures.push(`${file.name} (seed ${seed}): the edited document does not serialize: ${(err as Error).message}`)
        return
      }
      if (changed !== v1) edited++
      yjsAdapter.applyMarkdown(doc, v1, file.kind, 'restore')
      const restored = yjsAdapter.toMarkdown(doc, file.kind)
      if (restored !== v1) failures.push(`${file.name} (seed ${seed}): the restored document is not version 1`)
      else if (yjsAdapter.toMarkdown(peer, file.kind) !== v1) failures.push(`${file.name} (seed ${seed}): the connected editor is not version 1`)
    })
    console.log(`[SPC-06] corpus restore: ${files.length} files, ${EDITS} random edits each (${edited} changed), ${files.length - failures.length} restored byte for byte`)
    expect(failures).toEqual([])
    expect(edited).toBeGreaterThan(files.length * 0.9)
  }, 120_000)
})
