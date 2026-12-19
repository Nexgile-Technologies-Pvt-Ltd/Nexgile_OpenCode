import { describe, expect, it } from 'bun:test'
import type { Editor } from '@tiptap/core'
import { canSplit } from '@tiptap/pm/transform'
import * as Y from 'yjs'
import { SPEC_COLLAB_FIELD, yjsAdapter as A, type ValidateUpdateResult } from '../collab/adapter.ts'
import type { SpecDocumentKind } from '../kinds.ts'
import { specSchema } from '../schema.ts'
import { SpecSerializeError } from '../serialize.ts'
import { insertTask, readSpecTasks, removeTask, setTaskMeta, setTaskState } from '../tasks.ts'
import { bindEditor, pmOf, sizedSpec, textPositions } from './collab.ts'
import { baseSeed, corpusFile, corpusFiles, median, seededRandom } from './corpus.ts'

const OK: ValidateUpdateResult = { ok: true }
const PLAN = 'tasks-md-test-plan/tasks.md'

/** The update a change made inside one transaction. */
function updateOf(doc: Y.Doc, change: () => void): Uint8Array {
  const updates: Uint8Array[] = []
  const listen = (update: Uint8Array) => updates.push(update)
  doc.on('update', listen)
  try {
    doc.transact(change)
  } finally {
    doc.off('update', listen)
  }
  if (updates.length !== 1) throw new Error(`the change made ${updates.length} updates`)
  return updates[0]!
}

/** The update a change makes, and the room's document as it was before it (a copy, as the service holds it). */
function changeOf(doc: Y.Doc, change: () => void): { update: Uint8Array; room: Y.Doc } {
  const room = copyOf(doc)
  return { update: updateOf(doc, change), room }
}

/** A copy of a document (another client), as the room holds it before an update arrives. */
function copyOf(doc: Y.Doc): Y.Doc {
  const copy = new Y.Doc()
  Y.applyUpdate(copy, Y.encodeStateAsUpdate(doc))
  return copy
}

/**
 * Runs `change` on `doc` and checks every update it sends against the kind, with the room's document
 * as it was before that update and without it, then applies the update to the room.
 */
function expectAccepted(doc: Y.Doc, kind: SpecDocumentKind, change: () => void, label: string): number {
  const room = copyOf(doc)
  const updates: Uint8Array[] = []
  const listen = (update: Uint8Array) => updates.push(update)
  doc.on('update', listen)
  try {
    change()
  } finally {
    doc.off('update', listen)
  }
  for (const update of updates) {
    const withRoom = A.validateUpdate(update, kind, room)
    const alone = A.validateUpdate(update, kind)
    if (!withRoom.ok || !alone.ok) throw new Error(`${label}: refused ${JSON.stringify(withRoom)} / ${JSON.stringify(alone)}`)
    Y.applyUpdate(room, update)
  }
  return updates.length
}

/** The first element of a node type, depth first. */
function firstElement(type: Y.XmlFragment | Y.XmlElement, name: string): Y.XmlElement | undefined {
  for (const child of type.toArray()) {
    if (!(child instanceof Y.XmlElement)) continue
    if (child.nodeName === name) return child
    const inner = firstElement(child, name)
    if (inner) return inner
  }
  return undefined
}

/** The first text inside an element of a node type. */
function firstText(doc: Y.Doc, name: string): Y.XmlText {
  const element = firstElement(doc.getXmlFragment(SPEC_COLLAB_FIELD), name)
  const text = element?.toArray().find((child) => child instanceof Y.XmlText)
  if (!(text instanceof Y.XmlText)) throw new Error(`no text in a ${name}`)
  return text
}

/** The start of the first textblock that takes text and marks and holds at least 8 characters, for the editor's steps. */
function roomyPosition(doc: Editor['state']['doc']): number | undefined {
  let found: number | undefined
  doc.descendants((node, pos) => {
    if (found !== undefined) return false
    if (!node.isTextblock) return true
    if (node.type.spec.marks !== '' && node.type.name !== 'frontMatter' && node.firstChild?.isText && node.firstChild.text!.length >= 8) found = pos + 1
    return false
  })
  return found
}

const sample = () => A.fromMarkdown(corpusFile(PLAN).markdown, 'tasks')
const requirements = () => A.fromMarkdown(corpusFile('measured-requirements-ears/requirements.md').markdown, 'requirements')

describe('validateUpdate accepts what the adapter and the editor write', () => {
  it('the full state of every corpus document', () => {
    for (const file of corpusFiles()) {
      const doc = A.fromMarkdown(file.markdown, file.kind)
      expect(A.validateUpdate(A.encodeState(doc), file.kind)).toEqual(OK)
      expect(A.validateUpdate(A.encodeState(doc), file.kind, A.createDoc())).toEqual(OK)
    }
  })

  it('every update of edit on every corpus document: text, split, block deleted, task state, meta, insert, remove, applyMarkdown', () => {
    let updates = 0
    for (const file of corpusFiles()) {
      const doc = A.fromMarkdown(file.markdown, file.kind)
      const kind = file.kind
      const positions = textPositions(pmOf(doc, kind))
      if (positions.length) {
        const at = positions[Math.floor(positions.length / 2)]!
        updates += expectAccepted(doc, kind, () => A.edit(doc, kind, (tr) => tr.insertText('typed text', at), 'server'), `${file.name} insert`)
        updates += expectAccepted(doc, kind, () => A.edit(doc, kind, (tr) => (canSplit(tr.doc, at + 2) ? tr.split(at + 2) : tr), 'server'), `${file.name} split`)
        updates += expectAccepted(doc, kind, () => A.edit(doc, kind, (tr) => tr.delete(at, at + 3), 'server'), `${file.name} delete`)
      }
      if (pmOf(doc, kind).childCount > 1) {
        updates += expectAccepted(doc, kind, () => A.edit(doc, kind, (tr) => tr.delete(0, tr.doc.child(0).nodeSize), 'server'), `${file.name} block`)
      }
      const tasks = readSpecTasks(pmOf(doc, kind))
      if (tasks.length) {
        const [first, last] = [tasks[0]!, tasks[tasks.length - 1]!]
        updates += expectAccepted(doc, kind, () => A.edit(doc, kind, (tr) => setTaskState(tr, first.id, first.state === 'x' ? ' ' : 'x'), 'server'), `${file.name} state`)
        updates += expectAccepted(doc, kind, () => A.edit(doc, kind, (tr) => setTaskMeta(tr, first.id, 'Item', 'SPC-10'), 'server'), `${file.name} meta`)
        updates += expectAccepted(doc, kind, () => A.edit(doc, kind, (tr) => setTaskMeta(tr, first.id, 'Item', 'SPC-11'), 'server'), `${file.name} meta value`)
        updates += expectAccepted(doc, kind, () => A.edit(doc, kind, (tr) => insertTask(tr, { title: 'Added task', meta: { Requirements: '1.1' } }), 'server'), `${file.name} insert task`)
        updates += expectAccepted(doc, kind, () => A.edit(doc, kind, (tr) => removeTask(tr, last.id), 'server'), `${file.name} remove task`)
      }
      const markdown = A.toMarkdown(doc, kind)
      updates += expectAccepted(doc, kind, () => A.applyMarkdown(doc, markdown + '\nA new paragraph with **bold** and [a link](https://example.com).\n', kind, 'import'), `${file.name} applyMarkdown`)
      updates += expectAccepted(doc, kind, () => A.applyMarkdown(doc, file.markdown, kind, 'restore'), `${file.name} restore`)
    }
    expect(updates).toBeGreaterThan(1000)
  })

  it('every update of a headless editor on every corpus document: typing, Enter, bold, italic, strike, code, link, deleting', () => {
    let updates = 0
    for (const file of corpusFiles()) {
      const doc = A.fromMarkdown(file.markdown, file.kind)
      const bound = bindEditor(doc, file.kind)
      const { editor } = bound
      try {
        const steps: [string, (e: Editor, at: number) => boolean][] = [
          ['type', (e, at) => e.chain().setTextSelection(at).insertContent({ type: 'text', text: 'typed' }).run()],
          ['bold', (e, at) => e.chain().setTextSelection({ from: at, to: at + 5 }).toggleBold().run()],
          ['italic', (e, at) => e.chain().setTextSelection({ from: at + 1, to: at + 4 }).toggleItalic().run()],
          ['strike', (e, at) => e.chain().setTextSelection({ from: at, to: at + 2 }).toggleStrike().run()],
          ['code', (e, at) => e.chain().setTextSelection({ from: at + 2, to: at + 3 }).toggleCode().run()],
          ['link', (e, at) => e.chain().setTextSelection({ from: at, to: at + 5 }).setLink({ href: 'https://example.com/a' }).run()],
          ['Enter', (e, at) => e.chain().setTextSelection(at + 3).splitBlock().run()],
          ['delete', (e, at) => e.chain().setTextSelection({ from: at, to: at + 2 }).deleteSelection().run()],
          ['hard break', (e, at) => e.chain().setTextSelection(at).setHardBreak().run()],
        ]
        for (const [name, step] of steps) {
          const at = roomyPosition(editor.state.doc)
          if (at === undefined) break
          updates += expectAccepted(doc, file.kind, () => step(editor, at), `${file.name} ${name}`)
        }
        expect(bound.errors).toEqual([])
        expect(A.toMarkdown(doc, file.kind)).toBe(A.toMarkdown(copyOf(doc), file.kind))
      } finally {
        bound.destroy()
      }
    }
    expect(updates).toBeGreaterThan(500)
  })

  it('an update that only deletes, and one with nothing in it', () => {
    const doc = sample()
    const fragment = doc.getXmlFragment(SPEC_COLLAB_FIELD)
    expect(A.validateUpdate(updateOf(doc, () => fragment.delete(0, 1)), 'tasks', doc)).toEqual(OK)
    expect(A.validateUpdate(updateOf(doc, () => firstText(doc, 'specTaskItem').delete(0, 4)), 'tasks')).toEqual(OK)
    expect(A.validateUpdate(new Uint8Array([0, 0]), 'tasks')).toEqual(OK)
  })

  it('a value written over an existing attribute: checked against its element with the room, by its content without it', () => {
    const doc = sample()
    const item = firstElement(doc.getXmlFragment(SPEC_COLLAB_FIELD), 'specTaskItem')!
    const { update, room } = changeOf(doc, () => item.setAttribute('state', 'x'))
    // Yjs leaves the attribute's name out: the old value it replaces gives it.
    expect((Y.decodeUpdate(update).structs[0] as Y.Item).parentSub).toBeNull()
    expect(A.validateUpdate(update, 'tasks', room)).toEqual(OK)
    expect(A.validateUpdate(update, 'tasks')).toEqual(OK)
  })
})

describe('validateUpdate refuses, with the reason', () => {
  it('an element <script>, at the top and inside a paragraph: unknown_node "script"', () => {
    const doc = requirements()
    const top = updateOf(doc, () => doc.getXmlFragment(SPEC_COLLAB_FIELD).insert(0, [new Y.XmlElement('script')]))
    expect(A.validateUpdate(top, 'requirements')).toEqual({ ok: false, reason: 'unknown_node', name: 'script' })
    const paragraph = firstElement(doc.getXmlFragment(SPEC_COLLAB_FIELD), 'paragraph')!
    const { update: inside, room } = changeOf(doc, () => paragraph.insert(0, [new Y.XmlElement('script')]))
    expect(A.validateUpdate(inside, 'requirements', room)).toEqual({ ok: false, reason: 'unknown_node', name: 'script' })
    expect(A.validateUpdate(inside, 'requirements')).toEqual({ ok: false, reason: 'unknown_node', name: 'script' })
  })

  it('an unknown mark onclick on text: unknown_mark "onclick"', () => {
    const doc = requirements()
    const { update, room } = changeOf(doc, () => firstText(doc, 'paragraph').format(0, 4, { onclick: {} }))
    expect(A.validateUpdate(update, 'requirements', room)).toEqual({ ok: false, reason: 'unknown_mark', name: 'onclick' })
    expect(A.validateUpdate(update, 'requirements')).toEqual({ ok: false, reason: 'unknown_mark', name: 'onclick' })
  })

  it('an attribute onload on a paragraph, existing or new: unknown_attribute "onload"', () => {
    const doc = requirements()
    const paragraph = firstElement(doc.getXmlFragment(SPEC_COLLAB_FIELD), 'paragraph')!
    const { update: existing, room } = changeOf(doc, () => paragraph.setAttribute('onload', 'alert(1)'))
    expect(A.validateUpdate(existing, 'requirements', room)).toEqual({ ok: false, reason: 'unknown_attribute', name: 'onload' })
    expect(A.validateUpdate(existing, 'requirements')).toEqual({ ok: false, reason: 'unknown_attribute', name: 'onload' })
    const added = updateOf(doc, () => {
      const element = new Y.XmlElement('paragraph')
      element.setAttribute('onload', 'alert(1)')
      doc.getXmlFragment(SPEC_COLLAB_FIELD).insert(0, [element])
    })
    expect(A.validateUpdate(added, 'requirements')).toEqual({ ok: false, reason: 'unknown_attribute', name: 'onload' })
  })

  it('a write to another root: wrong_field', () => {
    for (const [root, write] of [
      ['prosemirror', (doc: Y.Doc) => doc.getXmlFragment('prosemirror').insert(0, [new Y.XmlElement('paragraph')])],
      ['default', (doc: Y.Doc) => doc.getXmlFragment('default').insert(0, [new Y.XmlElement('paragraph')])],
      ['notes', (doc: Y.Doc) => doc.getText('notes').insert(0, 'x')],
      ['doc', (doc: Y.Doc) => doc.getMap('doc').set('a', 1)],
    ] as const) {
      const doc = new Y.Doc()
      expect(A.validateUpdate(updateOf(doc, () => write(doc)), 'requirements')).toEqual({ ok: false, reason: 'wrong_field', name: root })
    }
    // A good change and a bad one in the same update: refused.
    const doc = requirements()
    const mixed = updateOf(doc, () => {
      firstText(doc, 'paragraph').insert(0, 'fine ')
      doc.getText('other').insert(0, 'x')
    })
    expect(A.validateUpdate(mixed, 'requirements')).toEqual({ ok: false, reason: 'wrong_field', name: 'other' })
  })

  it('1 KB of random bytes (1,000 seeds), an empty array, a cut update, bytes after an update, and what is not a Uint8Array: decode_failed', () => {
    const seed = baseSeed()
    const random = seededRandom(seed)
    for (let k = 0; k < 1000; k++) {
      const bytes = new Uint8Array(1024)
      for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(random() * 256)
      const result = A.validateUpdate(bytes, 'tasks')
      if (result.ok || result.reason !== 'decode_failed') throw new Error(`random bytes ${k} (seed ${seed}) gave ${JSON.stringify(result)}`)
    }
    const decodeFailed: ValidateUpdateResult = { ok: false, reason: 'decode_failed' }
    expect(A.validateUpdate(new Uint8Array(0), 'tasks')).toEqual(decodeFailed)
    const full = A.encodeState(sample())
    for (const cut of [1, 2, Math.floor(full.length / 2), full.length - 1]) expect(A.validateUpdate(full.slice(0, cut), 'tasks')).toEqual(decodeFailed)
    // Yjs itself ignores what follows the delete set; an update that has it was not written by Yjs.
    expect(Y.decodeUpdate(new Uint8Array([0, 0, 7])).structs).toEqual([])
    expect(A.validateUpdate(new Uint8Array([...full, 0]), 'tasks')).toEqual(decodeFailed)
    expect(A.validateUpdate(new Uint8Array([0, 0, 7]), 'tasks')).toEqual(decodeFailed)
    for (const value of [null, undefined, 'update', [0, 0], new ArrayBuffer(2), { length: 2 }]) {
      expect(A.validateUpdate(value as unknown as Uint8Array, 'tasks')).toEqual(decodeFailed)
    }
    // applyUpdate itself does not check: the service calls validateUpdate first.
    expect(() => A.applyUpdate(A.createDoc(), new Uint8Array(0))).toThrow()
  })

  it('a node of another kind: unknown_node (front matter outside steering)', () => {
    for (const kind of ['requirements', 'tasks', 'design'] as const) {
      const doc = new Y.Doc()
      const update = updateOf(doc, () => doc.getXmlFragment(SPEC_COLLAB_FIELD).insert(0, [new Y.XmlElement('frontMatter')]))
      expect(A.validateUpdate(update, kind)).toEqual({ ok: false, reason: 'unknown_node', name: 'frontMatter' })
      expect(A.validateUpdate(update, 'steering')).toEqual(OK)
    }
  })

  it('a node where its parent may not hold it: unknown_node', () => {
    const doc = sample()
    const fragment = doc.getXmlFragment(SPEC_COLLAB_FIELD)
    const list = firstElement(fragment, 'specTaskList')!
    const cases: [string, () => void, string][] = [
      ['a paragraph in a task list', () => list.insert(0, [new Y.XmlElement('paragraph')]), 'paragraph'],
      ['a task line at the top', () => fragment.insert(0, [new Y.XmlElement('specTaskItem')]), 'specTaskItem'],
      ['a list item at the top', () => fragment.insert(0, [new Y.XmlElement('listItem')]), 'listItem'],
      ['text at the top', () => fragment.insert(0, [new Y.XmlText('loose')]), 'text'],
      ['text in a task list', () => list.insert(0, [new Y.XmlText('loose')]), 'text'],
      ['an element named doc', () => fragment.insert(0, [new Y.XmlElement('doc')]), 'doc'],
      ['an element named text', () => fragment.insert(0, [new Y.XmlElement('text')]), 'text'],
      ['an image at the top', () => fragment.insert(0, [new Y.XmlElement('image')]), 'image'],
    ]
    for (const [name, change, refused] of cases) {
      const { update, room } = changeOf(doc, change)
      expect({ name, result: A.validateUpdate(update, 'tasks', room) }).toEqual({ name, result: { ok: false, reason: 'unknown_node', name: refused } })
    }
    // Only an element the update creates, or one the room has, is known: without the room a child of an existing element is checked by name.
    const paragraphInList = updateOf(doc, () => list.insert(0, [new Y.XmlElement('paragraph')]))
    expect(A.validateUpdate(paragraphInList, 'tasks')).toEqual(OK)
    expect(A.validateUpdate(paragraphInList, 'tasks', copyOf(doc))).toEqual({ ok: false, reason: 'unknown_node', name: 'paragraph' })
  })

  it('content y-tiptap never writes: a map, an embed, a plain value in a list, a type as an attribute value', () => {
    const doc = sample()
    const fragment = doc.getXmlFragment(SPEC_COLLAB_FIELD)
    const list = firstElement(fragment, 'specTaskList')!
    const item = firstElement(fragment, 'specTaskItem')!
    const text = firstText(doc, 'specTaskItem')
    expect(A.validateUpdate(updateOf(doc, () => fragment.insert(0, [new Y.XmlHook('hook') as unknown as Y.XmlElement])), 'tasks')).toEqual({ ok: false, reason: 'unknown_node', name: 'YXmlHook' })
    const embed = changeOf(doc, () => text.insertEmbed(0, { image: 'x' }))
    expect(A.validateUpdate(embed.update, 'tasks', embed.room)).toEqual({ ok: false, reason: 'unknown_node', name: 'ContentEmbed' })
    const plain = changeOf(doc, () => (list as unknown as Y.Array<unknown>).insert(0, ['plain']))
    expect(A.validateUpdate(plain.update, 'tasks', plain.room)).toEqual({ ok: false, reason: 'unknown_node', name: 'ContentAny' })
    const typed = changeOf(doc, () => item.setAttribute('id', new Y.XmlText('x') as never))
    expect(A.validateUpdate(typed.update, 'tasks', typed.room)).toEqual({ ok: false, reason: 'unknown_attribute', name: 'id' })
    // Without the room, content alone: a plain value could be an attribute value written over an older one.
    expect(A.validateUpdate(plain.update, 'tasks')).toEqual(OK)
    expect(A.validateUpdate(embed.update, 'tasks')).toEqual({ ok: false, reason: 'unknown_node', name: 'ContentEmbed' })
  })

  it('marks: one the text of a code block may not carry, an attribute a mark does not declare, a value that is not an object', () => {
    const doc = A.fromMarkdown('# Code\n\n```ts\nconst a = 1\n```\n\nSome text.\n', 'design')
    const room = copyOf(doc)
    const code = updateOf(doc, () => firstText(doc, 'specCodeBlock').format(0, 5, { bold: {} }))
    expect(A.validateUpdate(code, 'design', room)).toEqual({ ok: false, reason: 'unknown_mark', name: 'bold' })
    const link = updateOf(doc, () => firstText(doc, 'paragraph').format(0, 4, { link: { href: 'https://example.com', onclick: 'x' } }))
    expect(A.validateUpdate(link, 'design', room)).toEqual({ ok: false, reason: 'unknown_attribute', name: 'onclick' })
    const value = updateOf(doc, () => firstText(doc, 'paragraph').format(0, 4, { bold: 'yes' }))
    expect(A.validateUpdate(value, 'design', room)).toEqual({ ok: false, reason: 'unknown_mark', name: 'bold' })
    // y-tiptap's key for an overlapping mark passes as that mark.
    const overlapping = updateOf(doc, () => firstText(doc, 'paragraph').format(0, 4, { 'bold--AbCd1234': {} }))
    expect(A.validateUpdate(overlapping, 'design', room)).toEqual(OK)
  })

  it('an attribute another node declares: refused on an element the update creates or the room has; passes by name alone without the room', () => {
    const doc = requirements()
    const room = copyOf(doc)
    const paragraph = firstElement(doc.getXmlFragment(SPEC_COLLAB_FIELD), 'paragraph')!
    const existing = updateOf(doc, () => paragraph.setAttribute('level', 2 as never))
    expect(A.validateUpdate(existing, 'requirements', room)).toEqual({ ok: false, reason: 'unknown_attribute', name: 'level' })
    expect(A.validateUpdate(existing, 'requirements')).toEqual(OK)
    const added = updateOf(doc, () => {
      const element = new Y.XmlElement('paragraph')
      element.setAttribute('level', 2 as never)
      doc.getXmlFragment(SPEC_COLLAB_FIELD).insert(0, [element])
    })
    expect(A.validateUpdate(added, 'requirements')).toEqual({ ok: false, reason: 'unknown_attribute', name: 'level' })
  })

  it('the order of children is not in an update: front matter after a block passes, and reading the document refuses it', () => {
    const doc = A.fromMarkdown('# Steering\n\nText.\n', 'steering')
    const { update, room } = changeOf(doc, () => {
      const front = new Y.XmlElement('frontMatter')
      front.insert(0, [new Y.XmlText('inclusion: always')])
      doc.getXmlFragment(SPEC_COLLAB_FIELD).insert(1, [front])
    })
    expect(A.validateUpdate(update, 'steering', room)).toEqual(OK)
    expect(() => A.toMarkdown(doc, 'steering')).toThrow(SpecSerializeError)
  })

  it('a name over 64 characters is cut in the result', () => {
    const doc = new Y.Doc()
    const long = 'x'.repeat(1000)
    const update = updateOf(doc, () => doc.getXmlFragment(SPEC_COLLAB_FIELD).insert(0, [new Y.XmlElement(long)]))
    expect(A.validateUpdate(update, 'requirements')).toEqual({ ok: false, reason: 'unknown_node', name: 'x'.repeat(64) })
  })

  it('every kind refuses a node no kind has, and accepts what every kind has', () => {
    for (const kind of ['requirements', 'bugfix', 'design', 'tasks', 'steering', 'product', 'system_design', 'skill'] as const) {
      const doc = new Y.Doc()
      const bad = updateOf(doc, () => doc.getXmlFragment(SPEC_COLLAB_FIELD).insert(0, [new Y.XmlElement('iframe')]))
      expect(A.validateUpdate(bad, kind)).toEqual({ ok: false, reason: 'unknown_node', name: 'iframe' })
      expect(A.validateUpdate(A.encodeState(A.fromMarkdown('# Title\n\nText with **bold**.\n\n- [ ] 1. Task\n', kind)), kind)).toEqual(OK)
    }
    expect(specSchema('requirements').nodes.iframe).toBeUndefined()
  })
})

describe('validateUpdate reads the update, not the document', () => {
  it('a 1 KB update on a 512 KB document takes under 1 ms (median of 21, printed)', () => {
    const markdown = sizedSpec(512 * 1024)
    const doc = A.fromMarkdown(markdown, 'design')
    const room = copyOf(doc)
    const text = firstText(doc, 'paragraph')
    const update = updateOf(doc, () => {
      text.insert(0, 'a'.repeat(400))
      text.format(0, 100, { bold: {} })
      const paragraph = new Y.XmlElement('paragraph')
      paragraph.insert(0, [new Y.XmlText('b'.repeat(400))])
      doc.getXmlFragment(SPEC_COLLAB_FIELD).insert(3, [paragraph])
    })
    expect(update.length).toBeGreaterThan(800)
    expect(update.length).toBeLessThan(1200)
    for (let k = 0; k < 5; k++) {
      A.validateUpdate(update, 'design', room)
      A.validateUpdate(update, 'design')
    }
    const time = (withRoom: boolean) => {
      const runs: number[] = []
      for (let k = 0; k < 21; k++) {
        const start = performance.now()
        const result = withRoom ? A.validateUpdate(update, 'design', room) : A.validateUpdate(update, 'design')
        runs.push(performance.now() - start)
        expect(result).toEqual(OK)
      }
      return median(runs)
    }
    const withRoom = time(true)
    const alone = time(false)
    console.log(`[spec-editor] validateUpdate of a ${update.length}-byte update on a ${markdown.length}-character document: median ${withRoom.toFixed(3)} ms with the room's document, ${alone.toFixed(3)} ms without`)
    expect(withRoom).toBeLessThan(1)
    expect(alone).toBeLessThan(1)
    // The budget is the median above; making the 512 KB document took 5.5 s on a busy macOS runner (1.3 s usually)
  }, 30_000)
})
