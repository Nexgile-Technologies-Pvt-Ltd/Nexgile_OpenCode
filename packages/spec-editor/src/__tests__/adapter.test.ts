import { describe, expect, it } from 'bun:test'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { yXmlFragmentToProsemirrorJSON } from '@tiptap/y-tiptap'
import * as Y from 'yjs'
import { SPEC_COLLAB_FIELD, SPEC_QUOTE_LIMITS, yjsAdapter as A, type SpecAnchor } from '../collab/adapter.ts'
import { parseSpecMarkdown, serializeSpecDoc } from '../codec.ts'
import type { SpecDocumentKind } from '../kinds.ts'
import { specSchema } from '../schema.ts'
import { SpecSerializeError } from '../serialize.ts'
import { insertTask, readSpecTasks, removeTask, setTaskMeta, setTaskState } from '../tasks.ts'
import { bindEditor, pmOf, recordUpdates, syncDocs, textAt, textPositions, yTypesOf } from './collab.ts'
import { baseSeed, byteDiff, changedLines, corpusFile, corpusFiles, editMarkdown, seededRandom } from './corpus.ts'

const TASKS = 'spec-parse-test-tasks/tasks.md'
const PLAN = 'tasks-md-test-plan/tasks.md'
const REQUIREMENTS = 'measured-requirements-ears/requirements.md'

/** A range's anchor with a quote found nowhere, so that only its relative positions can resolve it. */
function positionsOnly(anchor: SpecAnchor): SpecAnchor {
  return { ...anchor, quote: { exact: 'no such text \u0001', prefix: '', suffix: '' } }
}

/** The range of the only occurrence of `exact`. */
function rangeOf(doc: Y.Doc, kind: SpecDocumentKind, exact: string): { from: number; to: number } {
  const found = A.findQuote(doc, kind, { exact, prefix: '', suffix: '' })
  if (found.count !== 1) throw new Error(`"${exact}" occurs ${found.count} times`)
  return { from: found.from!, to: found.to! }
}

describe('the CRDT round trip: toMarkdown(fromMarkdown(md)) is md for every corpus file', () => {
  const files = corpusFiles()

  it('reads the corpus (not an empty set)', () => {
    expect(files.length).toBeGreaterThan(100)
  })

  for (const file of files) {
    it(file.name, () => {
      const doc = A.fromMarkdown(file.markdown, file.kind)
      expect(byteDiff(file.markdown, A.toMarkdown(doc, file.kind))).toBe('')
      // The whole state, applied to a new document, holds the same text.
      const copy = A.createDoc()
      A.applyUpdate(copy, A.encodeState(doc))
      expect(byteDiff(file.markdown, A.toMarkdown(copy, file.kind))).toBe('')
      // One fragment, under the name SPC-03 passes to Collaboration.configure({ field }).
      expect([...doc.share.keys()]).toEqual([SPEC_COLLAB_FIELD])
      expect([...copy.share.keys()]).toEqual([SPEC_COLLAB_FIELD])
    })
  }
})

describe('documents', () => {
  it('SPEC_COLLAB_FIELD is "doc", not the defaults of the converters ("prosemirror") or of Collaboration ("default")', () => {
    expect(SPEC_COLLAB_FIELD).toBe('doc')
    const doc = A.fromMarkdown(corpusFile(PLAN).markdown, 'tasks')
    expect(doc.getXmlFragment('prosemirror').length).toBe(0)
    expect(doc.getXmlFragment('default').length).toBe(0)
    expect(doc.getXmlFragment('doc').length).toBeGreaterThan(0)
  })

  it('two synced documents stay equal while both are edited, in either order of delivery', () => {
    const { markdown } = corpusFile(TASKS)
    const a = A.fromMarkdown(markdown, 'tasks')
    const b = A.createDoc()
    syncDocs(a, b)
    expect(A.toMarkdown(b, 'tasks')).toBe(markdown)
    A.edit(a, 'tasks', (tr) => setTaskState(tr, '2.1', 'x'), 'a')
    A.edit(b, 'tasks', (tr) => setTaskMeta(tr, '2.2', 'Item', 'SPC-10'), 'b')
    expect(A.toMarkdown(a, 'tasks')).toBe(A.toMarkdown(b, 'tasks'))
    const both = A.toMarkdown(a, 'tasks')
    expect(changedLines(markdown, both)).toEqual({
      removed: ['  - [ ] 2.1 Recompute the total\n'],
      added: ['  - [x] 2.1 Recompute the total\n', '    - _Item: SPC-10_\n'],
    })

    // Offline edits on both sides, merged later.
    const c = A.fromMarkdown(markdown, 'tasks')
    const d = A.createDoc()
    A.applyUpdate(d, A.encodeState(c))
    A.edit(c, 'tasks', (tr) => setTaskState(tr, '1.2', 'x'), 'c')
    A.edit(d, 'tasks', (tr) => setTaskState(tr, '2', '-'), 'd')
    const fromC = A.encodeState(c)
    A.applyUpdate(c, A.encodeState(d))
    A.applyUpdate(d, fromC)
    expect(A.toMarkdown(c, 'tasks')).toBe(A.toMarkdown(d, 'tasks'))
    expect(A.toMarkdown(c, 'tasks')).toContain('  - [x] 1.2 Add and remove items\n')
    expect(A.toMarkdown(c, 'tasks')).toContain('- [-] 2. Totals\n')
  })

  it('applyUpdate passes its origin to the document', () => {
    const doc = A.fromMarkdown(corpusFile(PLAN).markdown, 'tasks')
    const other = A.createDoc()
    const seen = recordUpdates(other)
    A.applyUpdate(other, A.encodeState(doc), 'sync')
    expect(seen.map((u) => u.origin)).toEqual(['sync'])
  })

  it('a new document reads as an empty text, and fromMarkdown("") as ""', () => {
    expect(A.toMarkdown(A.createDoc(), 'requirements')).toBe('')
    expect(A.toMarkdown(A.fromMarkdown('', 'requirements'), 'requirements')).toBe('')
  })

  it('reading content outside the schema throws SpecSerializeError naming the node, without document text, and deletes nothing', () => {
    const doc = A.fromMarkdown(corpusFile(PLAN).markdown, 'tasks')
    // Written past validateUpdate, as a document stored before a schema change could hold it.
    doc.transact(() => {
      const script = new Y.XmlElement('script')
      script.insert(0, [new Y.XmlText('secret words')])
      doc.getXmlFragment(SPEC_COLLAB_FIELD).insert(1, [script])
    })
    const state = A.encodeState(doc)
    const seen = recordUpdates(doc)
    for (const read of [
      () => A.toMarkdown(doc, 'tasks'),
      () => A.edit(doc, 'tasks', (tr) => setTaskState(tr, '1', 'x'), 'x'),
      () => A.applyMarkdown(doc, '# Plan\n', 'tasks', 'x'),
      () => A.anchorAt(doc, 'tasks', 1, 2),
      () => A.findQuote(doc, 'tasks', { exact: 'Plan', prefix: '', suffix: '' }),
    ]) {
      let error: unknown
      try {
        read()
      } catch (e) {
        error = e
      }
      expect(error).toBeInstanceOf(SpecSerializeError)
      expect((error as SpecSerializeError).nodeType).toBe('script')
      expect((error as Error).message).not.toContain('secret')
      expect((error as Error).message).not.toContain('Plan')
    }
    expect(seen).toEqual([])
    expect(A.encodeState(doc)).toEqual(state)

    // A node in the wrong place: the node that holds it is named.
    const misplaced = A.fromMarkdown('# Plan\n\n- [ ] 1. Task\n', 'tasks')
    misplaced.transact(() => {
      const list = misplaced.getXmlFragment(SPEC_COLLAB_FIELD).get(1) as Y.XmlElement
      list.insert(0, [new Y.XmlElement('heading')])
    })
    expect(() => A.toMarkdown(misplaced, 'tasks')).toThrow(SpecSerializeError)
    try {
      A.toMarkdown(misplaced, 'tasks')
    } catch (error) {
      expect((error as SpecSerializeError).nodeType).toBe('specTaskList')
    }
  })
})

describe('edit', () => {
  it(`setTaskState(tr, '2.1', 'x') on the corpus tasks.md changes only that line's state character`, () => {
    const { markdown } = corpusFile(TASKS)
    const doc = A.fromMarkdown(markdown, 'tasks')
    const seen = recordUpdates(doc)
    A.edit(doc, 'tasks', (tr) => setTaskState(tr, '2.1', 'x'), 'server')
    const after = A.toMarkdown(doc, 'tasks')
    expect(after.length).toBe(markdown.length)
    const differ = [...markdown].flatMap((ch, i) => (ch === after[i] ? [] : [i]))
    expect(differ).toHaveLength(1)
    expect(markdown[differ[0]!]).toBe(' ')
    expect(after[differ[0]!]).toBe('x')
    expect(markdown.slice(0, differ[0]!).split('\n').pop()).toBe('  - [')
    expect(seen.map((u) => u.origin)).toEqual(['server'])
    // One attribute value written over the old one, which it deletes; nothing else.
    const { structs, ds } = Y.decodeUpdate(seen[0]!.update)
    expect(structs).toHaveLength(1)
    expect((structs[0] as Y.Item).content).toBeInstanceOf(Y.ContentAny)
    expect((structs[0] as Y.Item).content.getContent()).toEqual(['x'])
    expect([...ds.clients.values()].flat().reduce((sum, range) => sum + range.len, 0)).toBe(1)
  })

  it('setTaskState on every task of every tasks corpus file gives what the transaction alone gives', () => {
    let edits = 0
    for (const file of corpusFiles().filter((f) => f.kind === 'tasks')) {
      const tasks = readSpecTasks(parseSpecMarkdown(file.markdown, 'tasks').doc)
      for (const task of tasks) {
        for (const state of ([' ', '-', 'x'] as const).filter((s) => s !== task.state)) {
          const doc = A.fromMarkdown(file.markdown, 'tasks')
          A.edit(doc, 'tasks', (tr) => setTaskState(tr, task.id, state), 'server')
          const expected = editMarkdown(file.markdown, 'tasks', (tr) => setTaskState(tr, task.id, state)).markdown
          expect(byteDiff(expected, A.toMarkdown(doc, 'tasks'))).toBe('')
          edits++
        }
      }
    }
    expect(edits).toBeGreaterThan(300)
  })

  it('setTaskMeta, insertTask and removeTask in one transaction (ids of one read) give what the transaction alone gives', () => {
    const { markdown } = corpusFile(TASKS)
    const change = (tr: Parameters<typeof setTaskState>[0]) => {
      setTaskMeta(tr, '1.1', 'Item', 'SPC-10')
      setTaskMeta(tr, '2.1', 'Branch', 'nexgile/batch-9/04-total')
      const added = insertTask(tr, { parentId: '2', title: 'Round the total', meta: { Requirements: '2.4' } })
      if (!added) throw new Error('insertTask found no task 2')
      setTaskState(tr, added, 'x')
      removeTask(tr, '2.2')
    }
    const doc = A.fromMarkdown(markdown, 'tasks')
    A.edit(doc, 'tasks', change, 'server')
    const expected = editMarkdown(markdown, 'tasks', change).markdown
    expect(byteDiff(expected, A.toMarkdown(doc, 'tasks'))).toBe('')
    expect(expected).toContain('_Item: SPC-10_')
    expect(expected).not.toContain('2.2 Property tests')
  })

  it('a change that does nothing emits no update', () => {
    const doc = A.fromMarkdown(corpusFile(TASKS).markdown, 'tasks')
    const seen = recordUpdates(doc)
    A.edit(doc, 'tasks', () => {}, 'server')
    A.edit(doc, 'tasks', (tr) => setTaskState(tr, '1', 'x'), 'server') // already x
    expect(seen).toEqual([])
  })

  it('a change that throws, or names no task, changes nothing', () => {
    const doc = A.fromMarkdown(corpusFile(TASKS).markdown, 'tasks')
    const before = A.encodeState(doc)
    const seen = recordUpdates(doc)
    expect(() =>
      A.edit(doc, 'tasks', (tr) => {
        setTaskState(tr, '2.1', 'x')
        throw new Error('stop')
      }, 'server'),
    ).toThrow('stop')
    // A step the document refuses throws in the transaction, before anything is written.
    expect(() => A.edit(doc, 'tasks', (tr) => tr.setNodeMarkup(0, tr.doc.type.schema.nodes.horizontalRule), 'server')).toThrow()
    let found: boolean | undefined
    A.edit(doc, 'tasks', (tr) => (found = setTaskState(tr, 'no-such-task', 'x')), 'server')
    expect(found).toBe(false)
    expect(seen).toEqual([])
    expect(A.encodeState(doc)).toEqual(before)
  })

  it('keeps the Yjs types of everything the change did not touch, so positions in it still resolve', () => {
    const doc = A.fromMarkdown(corpusFile(TASKS).markdown, 'tasks')
    const types = yTypesOf(doc.getXmlFragment(SPEC_COLLAB_FIELD))
    const anchor = positionsOnly(A.anchorAt(doc, 'tasks', rangeOf(doc, 'tasks', 'Add the cart type').from, rangeOf(doc, 'tasks', 'Add the cart type').to))
    A.edit(doc, 'tasks', (tr) => {
      setTaskState(tr, '2.1', 'x')
      setTaskMeta(tr, '2.2', 'Requirements', '2.3, 2.4')
    }, 'server')
    const after = new Set(yTypesOf(doc.getXmlFragment(SPEC_COLLAB_FIELD)))
    expect(types.filter((type) => !after.has(type) || type._item!.deleted)).toEqual([])
    const range = A.resolveAnchor(doc, 'tasks', anchor)
    expect(range && textAt(doc, 'tasks', range)).toBe('Add the cart type')
  })
})

/**
 * The blocks of a document in order, with a key that is equal when their Markdown is equal: every
 * textblock, or (`topLevel`) the top-level blocks only.
 */
function blocksOf(pm: ProseMirrorNode, topLevel: boolean): { from: number; to: number; key: string; text: string }[] {
  const out: { from: number; to: number; key: string; text: string }[] = []
  pm.descendants((node, pos) => {
    if (!topLevel && !node.isTextblock) return true
    // The hash of the next block is not the block's own text.
    const { srcNext: _next, ...attrs } = node.attrs
    const content = node.content.toJSON() as unknown[] | null
    const key = JSON.stringify([node.type.name, attrs, topLevel ? content?.map((child) => ({ ...(child as object), attrs: { ...(child as { attrs?: object }).attrs, srcNext: undefined } })) : content])
    out.push({ from: pos + 1, to: pos + node.nodeSize - 1, key, text: node.textBetween(0, node.content.size, '\n', '\uFFFC') })
    return false
  })
  return out
}

/** The pairs of a longest common subsequence of two key lists. */
function lcs(a: string[], b: string[]): [number, number][] {
  const table = Array.from({ length: a.length + 1 }, () => new Uint32Array(b.length + 1))
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) table[i]![j] = a[i] === b[j] ? table[i + 1]![j + 1]! + 1 : Math.max(table[i + 1]![j]!, table[i]![j + 1]!)
  const pairs: [number, number][] = []
  for (let i = 0, j = 0; i < a.length && j < b.length; ) {
    if (a[i] === b[j]) pairs.push([i++, j++])
    else if (table[i + 1]![j]! >= table[i]![j + 1]!) i++
    else j++
  }
  return pairs
}

describe('applyMarkdown: exactly B, and the CRDT items of unchanged blocks stay in place', () => {
  const plan = corpusFile(PLAN).markdown
  const requirements = corpusFile(REQUIREMENTS).markdown
  const nested = corpusFile('edge-nested-lists/design.md').markdown
  const cases: [string, SpecDocumentKind, string, string][] = [
    ['change one task title', 'tasks', plan, plan.replace('Implement the data models', 'Implement the models')],
    ['tick one task', 'tasks', plan, plan.replace('- [ ] 1. Set', '- [x] 1. Set')],
    ['add a task under 2', 'tasks', plan, plan.replace('- [-] 3.', '  - [ ] 2.3 Add the Order model\n- [-] 3.')],
    ['delete task 3', 'tasks', plan, plan.replace('- [-] 3. Wire the API\n', '')],
    ['edit criterion 1.2', 'requirements', requirements, requirements.replace('ask before sharing', 'ask the owner before sharing')],
    ['add a requirement', 'requirements', requirements, requirements + '\n### Requirement 3\n\n**User Story:** As an owner, I want a list of links, so that I can revoke them.\n\n#### Acceptance Criteria\n\n1. WHEN the owner opens Links THEN the system SHALL list every active link\n'],
    ['move a section', 'requirements', requirements, requirements.replace('## Introduction\n\nPeople share a note by link.\n\n', '') + '\n## Introduction\n\nPeople share a note by link.\n'],
    ['change a deeply nested list item', 'design', nested, nested.replace(/^(\s{4,}[-*] \S.*)$/m, '$1 (changed)')],
    ['B = A', 'tasks', plan, plan],
    ['B is empty', 'requirements', requirements, ''],
    ['A is empty', 'requirements', '', requirements],
    ['CRLF line endings', 'tasks', corpusFile('edge-crlf/tasks.md').markdown, corpusFile('edge-crlf/tasks.md').markdown.replace('[ ]', '[x]')],
    ['no final newline', 'tasks', corpusFile('edge-no-final-newline/tasks.md').markdown, corpusFile('edge-no-final-newline/tasks.md').markdown + ' more'],
    ['add a final newline', 'tasks', corpusFile('edge-no-final-newline/tasks.md').markdown, corpusFile('edge-no-final-newline/tasks.md').markdown + '\n'],
    ['another file of the same kind', 'tasks', plan, corpusFile(TASKS).markdown],
  ]

  for (const [name, kind, before, after] of cases) {
    it(name, () => expectApplied(kind, before, after))
  }

  it('random line edits of every tasks and requirements corpus file keep every unchanged top-level block (seeded)', () => {
    const seed = baseSeed()
    const random = seededRandom(seed)
    let runs = 0
    for (const file of corpusFiles().filter((f) => f.kind === 'tasks' || f.kind === 'requirements')) {
      const lines = file.markdown.split(/(?<=\n)/)
      if (lines.length < 3) continue
      for (let k = 0; k < 4; k++) {
        const next = [...lines]
        const at = Math.floor(random() * next.length)
        const what = Math.floor(random() * 4)
        if (what === 0) next.splice(at, 1)
        else if (what === 1) next.splice(at, 0, next[Math.floor(random() * next.length)]!)
        else if (what === 2) next[at] = next[at]!.replace(/(\S+)(\r?\n?)$/, '$1 edited$2')
        else next.splice(at, 0, '\n')
        const markdown = next.join('')
        try {
          expectApplied(file.kind, file.markdown, markdown, true)
        } catch (error) {
          throw new Error(`${file.name}, run ${k}, seed ${seed}: ${(error as Error).message}`)
        }
        runs++
      }
    }
    expect(runs).toBeGreaterThan(200)
  })
})

describe('applyMarkdown while somebody types: what Markdown cannot say stays under their cursor (#2231)', () => {
  /** The shared text of the line that says `words`. */
  const lineOf = (doc: Y.Doc, words: string): Y.XmlText => {
    const look = (at: Y.XmlFragment): Y.XmlText[] => at.toArray().flatMap((node) => (node instanceof Y.XmlText ? (node.toString() === words ? [node] : []) : node instanceof Y.XmlElement ? look(node) : []))
    return look(doc.getXmlFragment(SPEC_COLLAB_FIELD))[0]!
  }
  const text = '# One\n\nThe first.\n\nI type\n\n- an item\n- my item\n\nThe last.\n'

  for (const [name, line, change] of [
    ['a line of its own, and another line changed', 'I type', ['The first.', 'The second.']],
    ['a line of its own, and the one before it went', 'I type', ['The first.\n\n', '']],
    ['a line of its own, and the next block changed', 'I type', ['an item', 'some item']],
    ['an item, and the item before it changed', 'my item', ['an item', 'some item']],
    ['an item, and something else changed', 'my item', ['The last.', 'The end.']],
  ] as Array<[string, string, [string, string]]>) {
    it(`the space before the next word: ${name}`, () => {
      const doc = A.fromMarkdown(text, 'design')
      const typed = lineOf(doc, line)
      typed.insert(typed.length, ' by ')
      A.applyMarkdown(doc, text.replace(line, `${line} by`).replace(...change), 'design', 'import')
      typed.insert(typed.length, 'hand')
      expect(A.toMarkdown(doc, 'design')).toBe(text.replace(line, `${line} by hand`).replace(...change))
    })
  }

  it('the empty line that somebody just began, also after a line that changed', () => {
    for (const change of [['The last.', 'The end.'], ['I type', 'I typed']] as Array<[string, string]>) {
      const doc = A.fromMarkdown(text, 'design')
      const line = new Y.XmlElement('paragraph')
      const typed = new Y.XmlText()
      line.insert(0, [typed])
      doc.getXmlFragment(SPEC_COLLAB_FIELD).insert(3, [line])
      A.applyMarkdown(doc, text.replace(...change), 'design', 'import')
      expect(A.toMarkdown(doc, 'design')).toBe(text.replace(...change))
      typed.insert(0, 'A new line.')
      expect(A.toMarkdown(doc, 'design')).toBe(text.replace(...change).replace('\n\n- an item', '\n\nA new line.\n\n- an item'))
    }
  })

  it('an empty line at the very start stays one, whatever else is new', () => {
    const doc = A.fromMarkdown(text, 'design')
    const lines = doc.getXmlFragment(SPEC_COLLAB_FIELD)
    lines.insert(0, [new Y.XmlElement('paragraph')])
    const before = lines.length
    A.applyMarkdown(doc, text.replace('I type', 'New.\n\nAlso new.\n\nI type'), 'design', 'import')
    expect(lines.length).toBe(before + 2)
  })

  it('spaces and empty lines anywhere in every corpus file: the document says the new text to the letter (seeded)', () => {
    const seed = baseSeed()
    const random = seededRandom(seed)
    let stayed = 0
    for (const file of corpusFiles().filter((f) => f.kind === 'tasks' || f.kind === 'requirements' || f.kind === 'design')) {
      const doc = A.fromMarkdown(file.markdown, file.kind)
      const at = doc.getXmlFragment(SPEC_COLLAB_FIELD)
      const spaces: Y.XmlText[] = []
      for (let k = 0; k < 4; k++) {
        const node = at.get(Math.floor(random() * at.length))
        if (node instanceof Y.XmlElement && node.nodeName === 'paragraph' && node.get(0) instanceof Y.XmlText) {
          const words = node.get(0) as Y.XmlText
          words.insert(words.length, ' ')
          spaces.push(words)
        }
        if (random() < 0.5) at.insert(Math.floor(random() * (at.length + 1)), [new Y.XmlElement('paragraph')])
      }
      const lines = A.toMarkdown(doc, file.kind).split(/(?<=\n)/)
      const i = Math.floor(random() * lines.length)
      lines[i] = lines[i]!.replace(/(\S+)(\r?\n?)$/, '$1 edited$2')
      const markdown = lines.join('')
      A.applyMarkdown(doc, markdown, file.kind, 'import')
      if (A.toMarkdown(doc, file.kind) !== markdown) throw new Error(`${file.name}, seed ${seed}: ${byteDiff(markdown, A.toMarkdown(doc, file.kind))}`)
      stayed += spaces.filter((words) => words.parent !== null && words.toString().endsWith(' ')).length
    }
    expect(stayed).toBeGreaterThan(20)
  })
})

/**
 * Applies B to a document holding A (and synced to a second one), then checks that both give B,
 * that one update was sent (none when A = B), and that every block A and B share (a longest common
 * subsequence of their textblocks, or of their top-level blocks with `topLevel`) keeps its Yjs
 * types: its relative positions resolve to the same text. A textblock that moves into another
 * block (a heading put in the middle of a task list) cannot keep them: Yjs never moves an item.
 */
function expectApplied(kind: SpecDocumentKind, before: string, after: string, topLevel = false): void {
  const doc = A.fromMarkdown(before, kind)
  const peer = A.createDoc()
  syncDocs(doc, peer)
  const old = pmOf(doc, kind)
  const blocks = blocksOf(old, topLevel)
  const next = blocksOf(specSchema(kind).nodeFromJSON(parseSpecMarkdown(after, kind).doc), topLevel)
  const kept = lcs(
    blocks.map((b) => b.key),
    next.map((b) => b.key),
  ).filter(([i]) => blocks[i]!.text !== '')
  const anchors = kept.map(([i]) => positionsOnly(A.anchorAt(doc, kind, blocks[i]!.from, blocks[i]!.to)))
  const seen = recordUpdates(doc)
  A.applyMarkdown(doc, after, kind, 'restore')
  expect(byteDiff(after, A.toMarkdown(doc, kind))).toBe('')
  expect(byteDiff(after, A.toMarkdown(peer, kind))).toBe('')
  expect(seen.map((u) => u.origin)).toEqual(before === after ? [] : ['restore'])
  const now = pmOf(doc, kind)
  const nowBlocks = blocksOf(now, topLevel)
  const landed = new Set<number>()
  kept.forEach(([i], k) => {
    const range = A.resolveAnchor(doc, kind, anchors[k]!)
    expect(range).not.toBeNull()
    expect(now.textBetween(range!.from, range!.to, '\n', '￼')).toBe(blocks[i]!.text)
    // The whole of one block of B equal to it (a repeated block may be kept at either copy), and no other kept block's.
    const m = nowBlocks.findIndex((block) => block.from === range!.from && block.to === range!.to)
    expect(m).not.toBe(-1)
    expect(nowBlocks[m]!.key).toBe(blocks[i]!.key)
    expect(landed.has(m)).toBe(false)
    landed.add(m)
  })
}

describe('anchors', () => {
  const { markdown } = corpusFile(REQUIREMENTS)
  const words = 'copy a read-only link'

  it('an anchor on a criterion resolves to the same words after 50 seeded edits around it through a second synced document, and to null once they are deleted', () => {
    const seed = baseSeed()
    const random = seededRandom(seed)
    const doc = A.fromMarkdown(markdown, 'requirements')
    const peer = A.createDoc()
    syncDocs(doc, peer)
    const anchor = A.anchorAt(doc, 'requirements', rangeOf(doc, 'requirements', words).from, rangeOf(doc, 'requirements', words).to)
    expect(anchor.quote.exact).toBe(words)
    expect(anchor.quote.prefix.endsWith('THEN the system SHALL ')).toBe(true)
    // Stored as jsonb by SPC-04 and SPC-05.
    const stored = JSON.parse(JSON.stringify(anchor)) as SpecAnchor
    const log: string[] = []
    let split = false
    let byPositions = 0
    for (let k = 0; k < 50; k++) {
      const pm = pmOf(peer, 'requirements')
      const current = A.resolveAnchor(peer, 'requirements', stored)!
      const outside = textPositions(pm).filter((p) => p <= current.from || p >= current.to)
      const at = outside[Math.floor(random() * outside.length)]!
      const what = Math.floor(random() * 5)
      log.push(`${what}@${at}`)
      A.edit(peer, 'requirements', (tr) => {
        if (what === 0) tr.insertText(['note ', 'x', ' shared', '1.5 KB '][Math.floor(random() * 4)]!, at)
        else if (what === 1) {
          // Delete up to 3 characters next to `at`, inside its block and away from the words.
          const $at = tr.doc.resolve(at)
          const [from, to] = at <= current.from ? [Math.max(at - 3, $at.start()), at] : [at, Math.min(at + 3, $at.end())]
          if (to > from) tr.delete(from, to)
        } else if (what === 2) tr.split(at)
        else if (what === 3) tr.insert(tr.doc.content.size, specSchema('requirements').nodes.paragraph!.create(null, specSchema('requirements').text(`Added paragraph ${k}.`)))
        else tr.insertText('Requirement ', tr.doc.resolve(at).start())
      }, 'peer-edit')
      const range = A.resolveAnchor(doc, 'requirements', stored)
      if (!range || textAt(doc, 'requirements', range) !== words) throw new Error(`lost after edit ${k} (${log.join(' ')}), seed ${seed}`)
      // Splitting the block that holds the words writes them as new text; until then the relative positions resolve them.
      const $words = pm.resolve(current.from)
      if (what === 2 && at >= $words.start() && at <= $words.end()) split = true
      if (A.resolveAnchor(doc, 'requirements', positionsOnly(stored))) byPositions++
      else expect(split).toBe(true)
    }
    console.log(`[spec-editor] anchor after 50 edits (seed ${seed}): ${byPositions} resolved by relative positions, ${50 - byPositions} by the quote${split ? ' (its block was split)' : ''}`)
    expect(A.toMarkdown(doc, 'requirements')).toBe(A.toMarkdown(peer, 'requirements'))
    const range = A.resolveAnchor(peer, 'requirements', stored)!
    A.edit(peer, 'requirements', (tr) => tr.delete(range.from, range.to), 'peer-edit')
    expect(A.resolveAnchor(doc, 'requirements', stored)).toBeNull()
  })

  it('text typed at either end of the range stays outside it', () => {
    const doc = A.fromMarkdown(markdown, 'requirements')
    const { from, to } = rangeOf(doc, 'requirements', words)
    const anchor = positionsOnly(A.anchorAt(doc, 'requirements', from, to))
    A.edit(doc, 'requirements', (tr) => tr.insertText('X', to), 'x')
    A.edit(doc, 'requirements', (tr) => tr.insertText('Y', from), 'x')
    const range = A.resolveAnchor(doc, 'requirements', anchor)!
    expect(textAt(doc, 'requirements', range)).toBe(words)
    expect(textAt(doc, 'requirements', { from: range.from - 1, to: range.to + 1 })).toBe(`Y${words}X`)
  })

  it('a range over two blocks, an empty range and the whole document resolve to what they named', () => {
    const doc = A.fromMarkdown(markdown, 'requirements')
    const first = rangeOf(doc, 'requirements', 'People share')
    const second = rangeOf(doc, 'requirements', 'Requirement 1')
    const across = A.anchorAt(doc, 'requirements', first.from, second.to)
    expect(across.quote.exact).toBe('People share a note by link.\nRequirements\nRequirement 1')
    // A quote with the line ending of a block boundary at either end names the same characters.
    expect(A.findQuote(doc, 'requirements', { exact: '\nRequirements\n', prefix: '', suffix: 'Requirement 1' })).toEqual({ count: 1, from: second.from - 'Requirements'.length - 2, to: second.from - 2 })
    expect(A.resolveAnchor(doc, 'requirements', positionsOnly(across))).toEqual({ from: first.from, to: second.to })
    expect(A.resolveAnchor(doc, 'requirements', { quote: across.quote })).toEqual({ from: first.from, to: second.to })

    const empty = A.anchorAt(doc, 'requirements', first.from, first.from)
    expect(empty.quote.exact).toBe('')
    expect(A.resolveAnchor(doc, 'requirements', empty)).toEqual({ from: first.from, to: first.from })

    const size = pmOf(doc, 'requirements').content.size
    const all = A.anchorAt(doc, 'requirements', 0, size)
    expect(A.resolveAnchor(doc, 'requirements', all)).toEqual({ from: 0, to: size })
  })

  it('a quote holds no half of an emoji, wherever its context is cut, and still finds its words', () => {
    for (let n = 60; n < 68; n++) {
      const doc = A.fromMarkdown(`# Requirements\n\n🛒${'a'.repeat(n)}WORD${'b'.repeat(n)}🛒 end\n`, 'requirements')
      const { from, to } = rangeOf(doc, 'requirements', 'WORD')
      const { quote } = A.anchorAt(doc, 'requirements', from, to)
      expect([n, quote.prefix.isWellFormed(), quote.suffix.isWellFormed(), quote.exact]).toEqual([n, true, true, 'WORD'])
      expect(A.resolveAnchor(doc, 'requirements', { quote })).toEqual({ from, to })
    }
  })

  it('anchorAt refuses a range that is not in the document, and one longer than the quote limit', () => {
    const doc = A.fromMarkdown(markdown, 'requirements')
    const size = pmOf(doc, 'requirements').content.size
    for (const [from, to] of [
      [-1, 2],
      [5, 4],
      [0, size + 1],
      [1.5, 3],
      [Number.NaN, 3],
    ] as const) {
      expect(() => A.anchorAt(doc, 'requirements', from, to)).toThrow(RangeError)
    }
    const long = A.fromMarkdown('word '.repeat(1000) + '\n', 'requirements')
    expect(() => A.anchorAt(long, 'requirements', 1, 1 + SPEC_QUOTE_LIMITS.exact + 1)).toThrow(RangeError)
    expect(A.anchorAt(long, 'requirements', 1, 1 + SPEC_QUOTE_LIMITS.exact).quote.exact).toHaveLength(SPEC_QUOTE_LIMITS.exact)
  })

  it('an anchor whose relative positions do not resolve falls back to its quote: found when unique, null when absent or repeated', () => {
    const doc = A.fromMarkdown(markdown, 'requirements')
    const { from, to } = rangeOf(doc, 'requirements', words)
    const anchor = A.anchorAt(doc, 'requirements', from, to)
    const elsewhere = A.anchorAt(A.fromMarkdown(markdown, 'requirements'), 'requirements', from, to)
    for (const broken of [
      { ...anchor, start: { foo: 1 }, end: { bar: 2 } },
      { ...anchor, start: 'nonsense', end: 42 },
      { ...anchor, start: null, end: null },
      // Positions of another document (other client ids).
      { ...anchor, start: elsewhere.start, end: elsewhere.end },
      { quote: anchor.quote },
    ]) {
      expect(A.resolveAnchor(doc, 'requirements', broken as SpecAnchor)).toEqual({ from, to })
    }
    const missing = { quote: { exact: 'not in the document', prefix: '', suffix: '' } }
    expect(A.resolveAnchor(doc, 'requirements', missing)).toBeNull()
    const repeated = { quote: { exact: 'the system SHALL', prefix: '', suffix: '' } }
    expect(A.resolveAnchor(doc, 'requirements', repeated)).toBeNull()
  })

  it('when the context changed: a quoted text of 16 or more characters that occurs once is found; a shorter one needs 8 characters of its context, and more of it than any other copy', () => {
    const doc = A.fromMarkdown('The owner sees a badge on the note.\n\nA badge here too.\n\nThe system SHALL copy a read-only link.\n', 'requirements')
    // The context changed on both sides (a split before, words typed after).
    const long = { exact: 'copy a read-only link', prefix: 'Other words before ', suffix: ' and after' }
    expect(A.resolveAnchor(doc, 'requirements', { quote: long })).toEqual(rangeOf(doc, 'requirements', 'copy a read-only link'))
    const sees = { exact: 'badge', prefix: 'The owner sees a ', suffix: ' in the list' }
    const first = A.findQuote(doc, 'requirements', { exact: 'badge', prefix: 'sees a ', suffix: '' })
    expect(A.resolveAnchor(doc, 'requirements', { quote: sees })).toEqual({ from: first.from!, to: first.to! })
    // Too little context kept, or two copies keep as much: nothing is guessed.
    expect(A.resolveAnchor(doc, 'requirements', { quote: { exact: 'badge', prefix: 'xx a ', suffix: ' xx' } })).toBeNull()
    expect(A.resolveAnchor(doc, 'requirements', { quote: { exact: 'badge', prefix: 'zzzzzzzzzzzz', suffix: 'zzzzzzzzzzzz' } })).toBeNull()
    const single = A.fromMarkdown('Only one badge.\n', 'requirements')
    expect(A.resolveAnchor(single, 'requirements', { quote: { exact: 'badge', prefix: 'Not this one ', suffix: ' at all' } })).toBeNull()
    expect(A.resolveAnchor(single, 'requirements', { quote: { exact: 'badge', prefix: 'There is only one ', suffix: ' at all' } })).toEqual(rangeOf(single, 'requirements', 'badge'))
  })

  it('an anchor on words whose block is split just before them, while the next block changes, still resolves', () => {
    const doc = A.fromMarkdown(markdown, 'requirements')
    const peer = A.createDoc()
    syncDocs(doc, peer)
    const { from, to } = rangeOf(doc, 'requirements', words)
    const anchor = A.anchorAt(doc, 'requirements', from, to)
    A.edit(peer, 'requirements', (tr) => tr.split(from - 3), 'peer-edit')
    expect(A.resolveAnchor(doc, 'requirements', positionsOnly(anchor))).toBeNull()
    A.edit(peer, 'requirements', (tr) => tr.insertText('Also: ', rangeOf(peer, 'requirements', 'IF the note').from), 'peer-edit')
    const range = A.resolveAnchor(doc, 'requirements', anchor)
    expect(range && textAt(doc, 'requirements', range)).toBe(words)
  })

  it('findQuote counts every occurrence; prefix and suffix tell them apart', () => {
    const doc = A.fromMarkdown('One link here.\n\nTwo link there.\n\naaa\n', 'requirements')
    expect(A.findQuote(doc, 'requirements', { exact: 'link', prefix: '', suffix: '' })).toEqual({ count: 2 })
    const once = A.findQuote(doc, 'requirements', { exact: 'link', prefix: 'Two ', suffix: ' there' })
    expect(once.count).toBe(1)
    expect(textAt(doc, 'requirements', { from: once.from!, to: once.to! })).toBe('link')
    expect(A.findQuote(doc, 'requirements', { exact: 'link', prefix: '', suffix: ' here' }).count).toBe(1)
    expect(A.findQuote(doc, 'requirements', { exact: 'chain', prefix: '', suffix: '' })).toEqual({ count: 0 })
    // Overlapping occurrences count.
    expect(A.findQuote(doc, 'requirements', { exact: 'aa', prefix: '', suffix: '' })).toEqual({ count: 2 })
    // Across two blocks.
    const across = A.findQuote(doc, 'requirements', { exact: 'here.\nTwo', prefix: '', suffix: '' })
    expect(across.count).toBe(1)
    expect(textAt(doc, 'requirements', { from: across.from!, to: across.to! })).toBe('here.\nTwo')
    // An empty quote names nothing.
    expect(A.findQuote(doc, 'requirements', { exact: '', prefix: 'One', suffix: '' })).toEqual({ count: 0 })
  })

  it('findQuote and resolveAnchor refuse quotes over the limits (4,000 / 64 / 64) or of the wrong shape', () => {
    const doc = A.fromMarkdown('Text.\n', 'requirements')
    const at = (exact: number, prefix: number, suffix: number) => ({ exact: 'a'.repeat(exact), prefix: 'a'.repeat(prefix), suffix: 'a'.repeat(suffix) })
    expect(A.findQuote(doc, 'requirements', at(4000, 64, 64))).toEqual({ count: 0 })
    for (const quote of [at(4001, 0, 0), at(1, 65, 0), at(1, 0, 65)]) {
      expect(() => A.findQuote(doc, 'requirements', quote)).toThrow(RangeError)
      expect(() => A.resolveAnchor(doc, 'requirements', { quote })).toThrow(RangeError)
    }
    for (const quote of [null, {}, { exact: 1, prefix: '', suffix: '' }, { exact: 'a', prefix: '' }]) {
      expect(() => A.findQuote(doc, 'requirements', quote as never)).toThrow(TypeError)
    }
  })

  it('a quote with an image or a line break in it is found as written in the quote', () => {
    const doc = A.fromMarkdown('See ![flow](flow.png) here,\\\nthen stop.\n', 'design')
    const all = A.anchorAt(doc, 'design', 1, pmOf(doc, 'design').content.size - 1)
    expect(all.quote.exact).toBe('See ￼ here,\nthen stop.')
    expect(A.resolveAnchor(doc, 'design', { quote: all.quote })).toEqual({ from: 1, to: pmOf(doc, 'design').content.size - 1 })
  })
})

describe('a headless TipTap editor with enableContentCheck loads every corpus document through the adapter', () => {
  for (const file of corpusFiles()) {
    it(file.name, () => {
      const doc = A.fromMarkdown(file.markdown, file.kind)
      const bound = bindEditor(doc, file.kind)
      try {
        expect(bound.errors).toEqual([])
        const { editor } = bound
        // The check Collaboration runs on every remote change when enableContentCheck is on.
        editor.schema.nodeFromJSON(yXmlFragmentToProsemirrorJSON(doc.getXmlFragment(SPEC_COLLAB_FIELD))).check()
        expect(editor.state.doc.textContent).toBe(pmOf(doc, file.kind).textContent)
        expect(editor.state.doc.toJSON()).toEqual(pmOf(doc, file.kind).toJSON())
        // The editor holds the document losslessly.
        expect(byteDiff(file.markdown, serializeSpecDoc(editor.getJSON()))).toBe('')
      } finally {
        bound.destroy()
      }
    })
  }

  it('typing in the editor reaches a second synced document', () => {
    const { markdown } = corpusFile(PLAN)
    const doc = A.fromMarkdown(markdown, 'tasks')
    const peer = A.createDoc()
    syncDocs(doc, peer)
    const bound = bindEditor(doc, 'tasks')
    try {
      const at = rangeOf(doc, 'tasks', 'Wire the API').to
      bound.editor.chain().setTextSelection(at).insertContent({ type: 'text', text: ' and the CLI' }).run()
      expect(bound.errors).toEqual([])
      expect(A.toMarkdown(peer, 'tasks')).toBe(markdown.replace('Wire the API', 'Wire the API and the CLI'))
    } finally {
      bound.destroy()
    }
  })
})

describe('resolveAnchors (SPC-05: the open comment threads of a document, placed at once)', () => {
  const { markdown } = corpusFile(REQUIREMENTS)

  it('answers what resolveAnchor answers for each anchor, in order: by positions, by the quote, and null once the text is gone', () => {
    const doc = A.fromMarkdown(markdown, 'requirements')
    const peer = A.createDoc()
    syncDocs(doc, peer)
    const words = 'copy a read-only link'
    const { from, to } = rangeOf(doc, 'requirements', words)
    const first = A.anchorAt(doc, 'requirements', from, to)
    const anchors: Array<SpecAnchor | { quote: SpecAnchor['quote'] }> = [
      JSON.parse(JSON.stringify(first)) as SpecAnchor,
      positionsOnly(first),
      { quote: first.quote },
      { quote: { exact: 'no such text \u0001', prefix: '', suffix: '' } },
    ]
    const one = (d: Y.Doc) => anchors.map((a) => A.resolveAnchor(d, 'requirements', a))
    expect(A.resolveAnchors(doc, 'requirements', anchors)).toEqual(one(doc))
    expect(A.resolveAnchors(doc, 'requirements', anchors).slice(0, 3).map((r) => r && textAt(doc, 'requirements', r))).toEqual([words, words, words])
    expect(A.resolveAnchors(doc, 'requirements', anchors)[3]).toBeNull()
    expect(A.resolveAnchors(doc, 'requirements', [])).toEqual([])
    // the anchored words deleted by another writer: every anchor of them is orphaned, in its place in the answer
    const range = A.resolveAnchor(peer, 'requirements', anchors[0]!)!
    A.edit(peer, 'requirements', (tr) => tr.delete(range.from, range.to), 'peer-edit')
    expect(A.resolveAnchors(doc, 'requirements', anchors)).toEqual([null, null, null, null])
    expect(A.resolveAnchors(doc, 'requirements', anchors)).toEqual(one(doc))
  })
})
