/**
 * One change of the server (`edit`: suggestions accepted together) that removes a block and changes others: each block
 * that stays is still the same shared type, so what somebody typed in it meanwhile, a caret and an undo stay in it.
 */
import { describe, expect, it } from 'bun:test'
import * as Y from 'yjs'
import { yjsAdapter as A } from '../collab/adapter.ts'
import type { SpecDocumentKind } from '../kinds.ts'
import { decideSuggestion, proposeSuggestion } from '../suggestions.ts'

const KIND: SpecDocumentKind = 'requirements'

function placeOf(doc: Y.Doc, words: string): { from: number; to: number } {
  let from = -1
  A.read(doc, KIND).descendants((node, pos) => {
    const at = node.isTextblock ? node.textContent.indexOf(words) : -1
    if (from < 0 && at >= 0) from = pos + 1 + at
  })
  if (from < 0) throw new Error(`"${words}" is not in the document`)
  return { from, to: from + words.length }
}

function typeAt(doc: Y.Doc, after: string, words: string): void {
  const { to } = placeOf(doc, after)
  A.edit(doc, KIND, (tr) => tr.insertText(words, to), 'person')
}

const copyOf = (doc: Y.Doc) => {
  const copy = new Y.Doc()
  Y.applyUpdate(copy, Y.encodeStateAsUpdate(doc))
  return copy
}

const LIST = '# Requirements\n\n1. WHEN one THEN first\n2. IF two THEN second\n3. WHILE three THEN third\n'

describe('suggestions accepted together', () => {
  it('a removed item and two changed ones: words typed offline stay in their own item', () => {
    const server = A.fromMarkdown(LIST, KIND)
    A.edit(server, KIND, (tr) => proposeSuggestion(tr, { id: 'gone', kind: 'delete', ...placeOf(server, 'WHEN one THEN first') }), 'test')
    A.edit(server, KIND, (tr) => proposeSuggestion(tr, { id: 'third', kind: 'replace', ...placeOf(server, 'WHILE three'), text: 'WHILE offline' }), 'test')
    const offline = copyOf(server)
    typeAt(offline, 'IF two THEN second', ', typed offline')

    A.edit(server, KIND, (tr) => ['gone', 'third'].forEach((id) => decideSuggestion(tr, id, 'accept')), 'accept')
    Y.applyUpdate(server, Y.encodeStateAsUpdate(offline))
    expect(A.toMarkdown(server, KIND)).toContain('IF two THEN second, typed offline\n')
    expect(A.toMarkdown(server, KIND)).toContain('WHILE offline THEN third\n')
  })

  it('blocks removed, changed and added at random: what was typed in each one that stays is in it', () => {
    const seed = 20261224
    let state = seed
    const random = (below: number) => ((state = (state * 1103515245 + 12345) & 0x7fffffff), Math.floor((state / 0x7fffffff) * below) % below)
    for (let round = 0; round < 150; round++) {
      const count = 1 + random(6)
      const words = (k: number) => `item${k} says`
      const inList = random(2) === 0
      const text = Array.from({ length: count }, (_, k) => (inList ? `${k + 1}. ${words(k)}` : words(k))).join(inList ? '\n' : '\n\n')
      const server = A.fromMarkdown(`# Requirements\n\n${text}\n`, KIND)
      const offline = copyOf(server)
      for (let k = 0; k < count; k++) typeAt(offline, words(k), ` typed${k}`)

      const gone = new Set<number>()
      A.edit(
        server,
        KIND,
        (tr) => {
          for (let k = 0; k < count; k++) {
            const done = random(4)
            let block = { from: -1, to: -1 }
            tr.doc.descendants((node, pos) => {
              if (block.from < 0 && node.type.name === (inList ? 'listItem' : 'paragraph') && node.textContent.startsWith(words(k))) block = { from: pos, to: pos + node.nodeSize }
            })
            if (done === 0 && gone.size < count - 1) {
              gone.add(k)
              tr.delete(block.from, block.to)
            } else if (done === 1) tr.insertText(`changed${k} `, block.from + (inList ? 2 : 1) + words(k).length)
            else if (done === 2) {
              const { nodes } = tr.doc.type.schema
              const added = nodes.paragraph!.create(null, tr.doc.type.schema.text(`new${k}`))
              tr.insert(random(2) === 0 ? block.from : block.to, inList ? nodes.listItem!.create(null, added) : added)
            }
          }
        },
        'server',
      )
      Y.applyUpdate(server, Y.encodeStateAsUpdate(offline))
      const texts: string[] = []
      A.read(server, KIND).descendants((node) => void (node.isTextblock && node.textContent.includes('item') && texts.push(node.textContent)))
      for (let k = 0; k < count; k++) {
        if (gone.has(k)) continue
        const own = texts.find((t) => t.includes(words(k)))
        expect(own, `round ${round} of seed ${seed}: item ${k} of ${count}, ${[...gone].join()} gone`).toContain(` typed${k}`)
        expect(own!.match(/typed/g)).toHaveLength(1)
      }
    }
  })

  it('500 blocks removed by one decision in a document of 1,500 requirements: under 5 s', () => {
    const items = Array.from({ length: 1500 }, (_, i) => `### Requirement ${i + 1}: Name ${i + 1}\n\n1. WHEN case ${i + 1} THEN the system SHALL answer\n`)
    const doc = A.fromMarkdown(`# Requirements\n\n${items.join('\n')}`, KIND)
    const ids = Array.from({ length: 500 }, (_, i) => `s${i}`)
    A.edit(
      doc,
      KIND,
      (tr) => {
        const headings: { from: number; to: number }[] = []
        tr.doc.forEach((node, offset) => {
          if (node.textContent.startsWith('Requirement ')) headings.push({ from: offset + 1, to: offset + 1 + node.content.size })
        })
        // from the end, so that a place found before is still right
        for (let i = 499; i >= 0; i--) proposeSuggestion(tr, { id: ids[i]!, kind: 'delete', ...headings[i * 3]! })
      },
      'test',
    )
    const start = performance.now()
    A.edit(doc, KIND, (tr) => ids.forEach((id) => decideSuggestion(tr, id, 'accept')), 'accept')
    const ms = performance.now() - start
    console.log(`[spec-editor] accept 500 removals: ${ms.toFixed(0)} ms`)
    expect(A.toMarkdown(doc, KIND).match(/^### /gm)).toHaveLength(1000)
    expect(ms).toBeLessThan(5_000)
  })
})

describe('a new text of the whole document', () => {
  it('an item removed and another changed: words typed offline stay in their own item', () => {
    const server = A.fromMarkdown(LIST, KIND)
    const offline = copyOf(server)
    typeAt(offline, 'IF two THEN second', ', typed offline')
    A.applyMarkdown(server, '# Requirements\n\n1. IF two THEN second\n2. WHILE offline THEN third\n', KIND, 'import')
    Y.applyUpdate(server, Y.encodeStateAsUpdate(offline))
    expect(A.toMarkdown(server, KIND)).toContain('IF two THEN second, typed offline\n')
  })
})
