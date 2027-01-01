/**
 * Undo brings back what stood there, in the order in which it stood there (patches/yjs@13.6.33.patch, docs/adr/0005-realtime-editing.md).
 * Without the patch six steps are enough: cut a word, delete its paragraph, Undo, cut another word, Undo, Undo: "ghijkl" came back as "gijklh".
 */
import { describe, expect, test } from 'bun:test'
import { deleteSelection } from '@tiptap/pm/commands'
import { EditorState, TextSelection } from '@tiptap/pm/state'
import { defaultDeleteFilter, defaultProtectedNodes, initProseMirrorDoc, updateYFragment, ySyncPluginKey } from '@tiptap/y-tiptap'
import * as Y from 'yjs'
import { specSchema } from '../../schema.ts'
import { SPEC_COLLAB_FIELD, yjsAdapter } from '../adapter.ts'

const ME = 'me'
const START = ['abcdef', 'ghijkl', 'mnopqr']

const paragraph = (words: string) => {
  const [element, text] = [new Y.XmlElement('paragraph'), new Y.XmlText()]
  text.insert(0, words)
  element.insert(0, [text])
  return element
}
const textIn = (fragment: Y.XmlFragment, at: number) => (fragment.get(at) as Y.XmlElement).get(0) as Y.XmlText
const read = (fragment: Y.XmlFragment) => fragment.toArray().map((_, at) => textIn(fragment, at).toString())

function open(clientID = 5) {
  const doc = new Y.Doc()
  doc.clientID = clientID
  const seed = new Y.Doc()
  seed.clientID = 1
  seed.getXmlFragment('doc').insert(0, START.map(paragraph))
  Y.applyUpdate(doc, Y.encodeStateAsUpdate(seed))
  const fragment = doc.getXmlFragment('doc')
  const undo = new Y.UndoManager(fragment, { trackedOrigins: new Set([ME]), captureTimeout: 0 })
  return {
    doc, fragment, undo,
    cut: (at: number, from: number, length: number) => doc.transact(() => textIn(fragment, at).delete(from, length), ME),
    write: (at: number, from: number, words: string) => doc.transact(() => textIn(fragment, at).insert(from, words), ME),
    drop: (at: number) => doc.transact(() => fragment.delete(at, 1), ME),
  }
}

/** The same numbers on each machine. */
const byChance = (seed: number) => {
  let last = seed
  return () => {
    last = (last * 1664525 + 1013904223) >>> 0
    return last / 2 ** 32
  }
}

describe('Undo in the shared document', () => {
  test('a word that was cut before its paragraph was deleted comes back at its place', () => {
    const page = open()
    page.cut(1, 2, 4)
    page.drop(1)
    page.undo.undo()
    page.cut(1, 1, 1)
    page.undo.undo()
    page.undo.undo()
    expect(read(page.fragment)).toEqual(START)
  })

  test('two words that stood apart, and came back as one piece, take the word between them again', () => {
    const page = open()
    page.cut(0, 2, 3)
    page.drop(0)
    page.undo.undo()
    page.cut(0, 1, 2)
    page.undo.undo()
    expect(read(page.fragment)).toEqual(['abf', 'ghijkl', 'mnopqr'])
    page.undo.undo()
    expect(read(page.fragment)).toEqual(START)
  })

  test('what somebody wrote in a paragraph that was deleted and came back goes alone when it is taken back', () => {
    const page = open()
    page.write(1, 3, 'X')
    page.drop(1)
    page.undo.undo()
    expect(read(page.fragment)).toEqual(['abcdef', 'ghiXjkl', 'mnopqr'])
    page.undo.undo()
    expect(read(page.fragment)).toEqual(START)
    page.undo.redo()
    page.undo.redo()
    expect(read(page.fragment)).toEqual(['abcdef', 'mnopqr'])
  })

  test('600 ways of 40 steps: each Undo gives what stood before, each Redo what stood after', () => {
    const steps = ['cut', 'cut', 'drop', 'write', 'undo', 'undo', 'undo', 'redo', 'redo']
    for (let way = 0; way < 600; way++) {
      const chance = byChance(way * 7919 + 13)
      const page = open()
      const states = [read(page.fragment)]
      let at = 0
      const log: string[] = []
      for (let step = 0; step < 40; step++) {
        const what = steps[Math.floor(chance() * steps.length)]!
        const [x, y, z] = [chance(), chance(), chance()]
        const paragraphAt = Math.floor(x * page.fragment.length)
        const length = page.fragment.length === 0 ? 0 : textIn(page.fragment, paragraphAt).length
        if (what === 'undo' && at > 0) {
          page.undo.undo()
          at--
        } else if (what === 'redo' && at + 1 < states.length) {
          page.undo.redo()
          at++
        } else if (page.fragment.length > 0 && (what === 'drop' || what === 'write' || (what === 'cut' && length > 0))) {
          const from = Math.floor(y * (what === 'write' ? length + 1 : length))
          if (what === 'drop') page.drop(paragraphAt)
          else if (what === 'write') page.write(paragraphAt, from, 'XYZ'.slice(0, 1 + Math.floor(z * 3)))
          else page.cut(paragraphAt, from, 1 + Math.floor(z * (length - from)))
          states.length = ++at
          states.push(read(page.fragment))
        } else continue
        log.push(`${what} ${paragraphAt}`)
        expect({ way, log, now: read(page.fragment) }).toEqual({ way, log, now: states[at]! })
      }
    }
  })

  test('400 pairs of people who write, delete and undo beside each other end with the same document, and no Undo ends in an error', () => {
    const steps = ['cut', 'cut', 'drop', 'write', 'undo', 'undo', 'redo', 'send', 'send']
    for (let pair = 0; pair < 400; pair++) {
      const chance = byChance(pair * 7919 + 13)
      const pages = [open(5), open(pair % 2 === 0 ? 9 : 3)]
      const send = () => {
        const [one, other] = pages.map(({ doc }) => Y.encodeStateAsUpdate(doc))
        Y.applyUpdate(pages[0]!.doc, other!)
        Y.applyUpdate(pages[1]!.doc, one!)
      }
      for (let step = 0; step < 40; step++) {
        const page = pages[chance() < 0.5 ? 0 : 1]!
        const what = steps[Math.floor(chance() * steps.length)]!
        const [x, y, z] = [chance(), chance(), chance()]
        if (what === 'send') send()
        else if (what === 'undo' || what === 'redo') page.undo[what]()
        else if (page.fragment.length > 0) {
          const at = Math.floor(x * page.fragment.length)
          const { length } = textIn(page.fragment, at)
          const from = Math.floor(y * length)
          if (what === 'drop') page.drop(at)
          else if (what === 'write') page.write(at, from, 'X')
          else if (length > 0) page.cut(at, from, 1 + Math.floor(z * (length - from)))
        }
      }
      send()
      expect({ pair, now: read(pages[0]!.fragment) }).toEqual({ pair, now: read(pages[1]!.fragment) })
    }
  })

  test('long stretches of a document, deleted in the editor and taken back again and again', () => {
    const markdown = '# Checkout\n\nSomebody pays **at once** with a [card](https://shop.example/card).\n\n```mermaid\nflowchart LR\n  A --> B\n```\n\n- One thing\n- Two things\n  - Under two\n\n| A | B |\n| --- | --- |\n| one | two |\n\n```ts\nrun(a)\n```\n\nThe end.\n'
    for (let way = 0; way < 12; way++) {
      const chance = byChance(way * 7919 + 13)
      const doc = yjsAdapter.fromMarkdown(markdown, 'design')
      const fragment = doc.getXmlFragment(SPEC_COLLAB_FIELD)
      const undo = new Y.UndoManager(fragment, { trackedOrigins: new Set([ySyncPluginKey]), captureTimeout: 0, deleteFilter: (item) => defaultDeleteFilter(item, defaultProtectedNodes) })
      const was = yjsAdapter.toMarkdown(doc, 'design')
      for (let turn = 0; turn < 25; turn++) {
        const { doc: shown, mapping } = initProseMirrorDoc(fragment, specSchema('design'))
        const places: number[] = []
        shown.descendants((node, pos) => {
          if (node.isTextblock) for (let at = 0; at <= node.content.size; at++) places.push(pos + 1 + at)
        })
        const from = Math.floor(chance() * (places.length - 1))
        const to = Math.min(places.length - 1, from + 1 + Math.floor(chance() * (chance() < 0.5 ? 40 : 250)))
        const state = EditorState.create({ doc: shown, selection: TextSelection.create(shown, places[from]!, places[to]!) })
        let next = state
        deleteSelection(state, (tr) => {
          next = state.apply(tr)
        })
        doc.transact(() => updateYFragment(doc, fragment, next.doc, { mapping, isOMark: new Map() }), ySyncPluginKey)
        expect(yjsAdapter.toMarkdown(doc, 'design')).not.toBe(was)
        undo.undo()
        expect({ way, turn, now: yjsAdapter.toMarkdown(doc, 'design') }).toEqual({ way, turn, now: was })
      }
    }
  })
})
