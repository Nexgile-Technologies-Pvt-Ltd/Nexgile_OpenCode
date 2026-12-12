import { describe, expect, it } from 'bun:test'
import { yjsAdapter as A } from '../collab/adapter.ts'
import { parseSpecMarkdown, serializeSpecDoc } from '../codec.ts'
import { SPECS_MAX_DOCUMENT_BYTES, utf8Length, type SpecDocumentKind } from '../kinds.ts'
import { specSchema } from '../schema.ts'
import { readSpecTasks, setTaskState } from '../tasks.ts'
import { pmOf, sizedSpec } from './collab.ts'
import { median } from './corpus.ts'

/** The median of 5 runs of `run`, after one run to warm up. */
function medianMs(run: () => void): number {
  run()
  const times: number[] = []
  for (let k = 0; k < 5; k++) {
    const start = performance.now()
    run()
    times.push(performance.now() - start)
  }
  return median(times)
}

const KINDS: SpecDocumentKind[] = ['requirements', 'design', 'tasks']
const KB100 = 100 * 1024

describe('memory (process.memoryUsage() heap, after full collections; first in the file so other tests leave no garbage)', () => {
  const settle = () => {
    for (let k = 0; k < 3; k++) {
      Bun.gc(true)
      Bun.sleepSync(10)
    }
  }
  /** The heap that what `make` returns holds, in MB. */
  const heldMb = (make: () => unknown): number => {
    settle()
    const before = process.memoryUsage().heapUsed
    const held = make()
    settle()
    const after = process.memoryUsage().heapUsed
    if (!held) throw new Error('nothing held')
    return (after - before) / 1024 / 1024
  }
  const markdown = sizedSpec(SPECS_MAX_DOCUMENT_BYTES)

  it('a 512 KB document as the codec holds it (its JSON, its ProseMirror document and the Markdown written back): under 50 MB', () => {
    // Once small, so that the code paths are compiled before the measurement.
    serializeSpecDoc(specSchema('tasks').nodeFromJSON(parseSpecMarkdown(markdown.slice(0, 4000), 'tasks').doc))
    const mb = heldMb(() => {
      const { doc: json } = parseSpecMarkdown(markdown, 'tasks')
      const node = specSchema('tasks').nodeFromJSON(json)
      return [json, node, serializeSpecDoc(node)]
    })
    console.log(`[spec-editor] memory for a 512 KB document (JSON + ProseMirror document + Markdown): heap +${mb.toFixed(1)} MB`)
    expect(mb).toBeLessThan(50)
  })

  it('the same document as a Yjs document (printed for SPC-02, which holds one per open room; under 150 MB so a regression shows)', () => {
    A.toMarkdown(A.fromMarkdown(markdown.slice(0, 4000), 'tasks'), 'tasks')
    const mb = heldMb(() => A.fromMarkdown(markdown, 'tasks'))
    console.log(`[spec-editor] memory for a 512 KB document as a Yjs document: heap +${mb.toFixed(1)} MB`)
    expect(mb).toBeLessThan(150)
  })
})

describe('timings (median of 5, printed; the criteria are for the CI Linux runner)', () => {
  const large = sizedSpec(SPECS_MAX_DOCUMENT_BYTES)
  const small = sizedSpec(KB100)

  it('the documents are 512 KB and 100 KB of UTF-8 and round-trip', () => {
    expect(utf8Length(large)).toBe(SPECS_MAX_DOCUMENT_BYTES)
    expect(utf8Length(small)).toBe(KB100)
    for (const kind of KINDS) {
      expect(serializeSpecDoc(parseSpecMarkdown(large, kind).doc)).toBe(large)
      expect(serializeSpecDoc(parseSpecMarkdown(small, kind).doc)).toBe(small)
    }
  })

  // The limits are for the CI Linux runner. The hosted macOS runners share their machine and get twice them, as other
  // timing checks there do (DSK-12): one 100 KB design round took a median of 67.6 ms there (Tests run 48958690609)
  // where the other two kinds took 17 ms.
  const scale = process.platform === 'darwin' ? 2 : 1
  for (const [name, markdown, limit] of [
    ['512 KB', large, 300 * scale],
    ['100 KB', small, 60 * scale],
  ] as const) {
    it(`parseSpecMarkdown plus serializeSpecDoc of a ${name} document: under ${limit} ms`, () => {
      for (const kind of KINDS) {
        const ms = medianMs(() => {
          serializeSpecDoc(parseSpecMarkdown(markdown, kind).doc)
        })
        console.log(`[spec-editor] parse + serialize, ${name} ${kind}: median ${ms.toFixed(1)} ms (${markdown.split('\n').length} lines)`)
        expect(ms).toBeLessThan(limit)
      }
    })
  }

  it('the CRDT operations on a 512 KB document (printed; each under 2 s, so a quadratic step shows)', () => {
    const kind: SpecDocumentKind = 'tasks'
    const doc = A.fromMarkdown(large, kind)
    const tasks = readSpecTasks(pmOf(doc, kind))
    const task = tasks[Math.floor(tasks.length / 2)]!
    const changed = large.replace('Fill words for the size', 'Fill wordz for the size')
    expect(changed.length).toBe(large.length)
    let state: ' ' | 'x' = task.state === 'x' ? ' ' : 'x'
    const steps: [string, () => void][] = [
      ['fromMarkdown', () => A.fromMarkdown(large, kind)],
      ['toMarkdown', () => A.toMarkdown(doc, kind)],
      ['encodeState', () => A.encodeState(doc)],
      ['applyUpdate of the full state into a new document', () => A.applyUpdate(A.createDoc(), A.encodeState(doc))],
      ['edit (one setTaskState)', () => {
        A.edit(doc, kind, (tr) => setTaskState(tr, task.id, state), 'server')
        state = state === 'x' ? ' ' : 'x'
      }],
      ['applyMarkdown (one line changed, and back)', () => {
        A.applyMarkdown(doc, changed, kind, 'restore')
        A.applyMarkdown(doc, large, kind, 'restore')
      }],
      ['anchorAt + resolveAnchor', () => {
        const at = Math.floor(pmOf(doc, kind).content.size / 2)
        A.resolveAnchor(doc, kind, A.anchorAt(doc, kind, at, at))
      }],
    ]
    for (const [name, run] of steps) {
      const ms = medianMs(run)
      console.log(`[spec-editor] ${name}, 512 KB: median ${ms.toFixed(1)} ms`)
      expect(ms).toBeLessThan(2000)
    }
    expect(A.toMarkdown(doc, kind)).toBe(large)
    console.log(`[spec-editor] full Yjs state of the 512 KB document: ${A.encodeState(doc).length} bytes`)
  }, 60_000)
})
