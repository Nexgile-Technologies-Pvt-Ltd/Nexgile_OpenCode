/**
 * Somebody who may only suggest corrects what they just suggested: against a stand-in for the server that writes as it does
 * (`proposeTyped` on a shared document of its own), and whose requests, answers and changes arrive in any order. What the document
 * says once everything is accepted has to be what they typed; and Undo, all the way, gives back the text as it was.
 */
import { describe, expect, test } from 'bun:test'
import { Slice } from '@tiptap/pm/model'
import { EditorState, Plugin, TextSelection, type Transaction } from '@tiptap/pm/state'
import { initProseMirrorDoc, ySyncPluginKey } from '@tiptap/y-tiptap'
import * as Y from 'yjs'
import { PlatformApiError, type CreateSuggestionBody } from '@nexgile/platform-client'
import { decideSuggestion, editInTurn, proposeSuggestion, proposeTyped, SPEC_COLLAB_FIELD, specSchema, suggestionsIn, SuggestionTargetError, TYPED_ON_MS, yjsAdapter, type SpecDocumentKind } from '@nexgile/spec-editor'
import { collabAnchor, DRAFT_SEND_MS, draftsOf, installSuggestRemote, placeOf, rangeOfPlace } from '../suggest-remote'
import type { SuggestionAnswer } from '../typed-history'
import { fakeEditor, fakeTimers, settle } from './fake-editor'

const KIND: SpecDocumentKind = 'design'
const TEXT = 'The session expires after 15 minutes of inactivity.'
const schema = specSchema(KIND)

type Doc = EditorState['doc']
const PARAGRAPH = 1
const paragraph = (doc: Doc) => doc.child(PARAGRAPH)
const startOf = (doc: Doc) => doc.child(0).nodeSize + 1
const isStruck = (node: { marks: readonly { type: { name: string } }[] }) => node.marks.some((mark) => mark.type === schema.marks.suggestionDelete)

/** The letters of the paragraph as they are once every suggestion is accepted, each with its place. */
function letters(doc: Doc): { letter: string; at: number }[] {
  const out: { letter: string; at: number }[] = []
  paragraph(doc).forEach((node, offset) => {
    if (node.isText && !isStruck(node)) for (let i = 0; i < node.text!.length; i++) out.push({ letter: node.text![i]!, at: startOf(doc) + offset + i })
  })
  return out
}
const accepted = (doc: Doc) => letters(doc).map((one) => one.letter).join('')

let worlds = 0

const DAY = 24 * 3600_000

/**
 * One page of a Commenter and the server, with everything between them on hold until a test lets it through. `before` writes what
 * stood there when the page was opened: suggestion `yesterday` is theirs.
 */
function world(random: () => number = () => 0, before: (tr: Transaction) => void = () => {}) {
  const server = yjsAdapter.fromMarkdown(`# Design\n\n${TEXT}\n`, KIND)
  yjsAdapter.edit(server, KIND, before, 'server')
  const page = new Y.Doc()
  Y.applyUpdate(page, Y.encodeStateAsUpdate(server))
  const changes: Uint8Array[] = []
  server.on('update', (update: Uint8Array) => changes.push(update))
  let now = 1_000_000
  // what a page knows of a decision it knows by id
  const world = ++worlds
  let n = 0
  const records = new Map<string, { status: string; at: number }>([['yesterday', { status: 'pending', at: now - DAY }]])
  const asked: CreateSuggestionBody[] = []
  const requests: (() => void)[] = []
  const answers: (() => void)[] = []

  const read = (doc: Y.Doc) => yjsAdapter.read(doc, KIND)
  const errorOf = (status: number, code: PlatformApiError['code']) => new PlatformApiError({ status, code, message: code })
  const create = (body: CreateSuggestionBody): SuggestionAnswer => {
    const { relative, quote } = body.anchor as { relative: { start: unknown; end: unknown }; quote?: { exact: string; prefix: string; suffix: string } }
    const range = yjsAdapter.resolveAnchor(server, KIND, { ...relative, quote: { exact: '', prefix: '', suffix: '', ...quote } } as never)
    if (!range) throw errorOf(409, 'anchor_not_found')
    const edit = { id: `${world}-${++n}`, from: body.kind === 'insert' ? range.to : range.from, to: range.to, ...(body.text === undefined ? {} : { text: body.text }) }
    const own = new Set([...records].filter(([, one]) => one.status === 'pending').map(([id]) => id))
    const recent = new Set([...own].filter((id) => now - records.get(id)!.at < TYPED_ON_MS))
    let ids: string[] = []
    try {
      if (body.typed) server.transact(() => editInTurn(yjsAdapter, server, KIND, (tr) => (ids = proposeTyped(tr, { ...edit, own, recent })), 'server'), 'server')
      else yjsAdapter.edit(server, KIND, (tr) => (proposeSuggestion(tr, { ...edit, kind: body.kind }), (ids = [edit.id])), 'server')
    } catch (error) {
      if (error instanceof SuggestionTargetError) throw errorOf(400, 'validation_failed')
      throw error
    }
    const marks = suggestionsIn(read(server))
    for (const id of ids) records.set(id, { status: marks.has(id) ? 'pending' : 'withdrawn', at: now })
    const id = ids.at(-1)!
    return { id, status: records.get(id)!.status, beforeText: marks.get(id)?.deleted ?? '', afterText: marks.get(id)?.inserted ?? '', truncated: false }
  }
  const withdraw = (id: string) => {
    if (records.get(id)?.status !== 'pending') throw errorOf(409, 'already_decided')
    yjsAdapter.edit(server, KIND, (tr) => void decideSuggestion(tr, id, 'reject'), 'server')
    records.set(id, { status: 'withdrawn', at: now })
  }
  const ask = <T>(work: () => T) =>
    new Promise<T>((resolve, reject) => {
      requests.push(() => {
        let answer: () => void
        try {
          const made = work()
          answer = () => resolve(made)
        } catch (error) {
          answer = () => reject(error as Error)
        }
        answers.push(answer)
      })
    })

  const fragment = page.getXmlFragment(SPEC_COLLAB_FIELD)
  const mapping = new Map<unknown, unknown>()
  const drawn = () => {
    const fresh = initProseMirrorDoc(fragment, schema)
    mapping.clear()
    for (const [k, v] of fresh.mapping) mapping.set(k, v)
    return fresh.doc
  }
  const binding = { doc: page, type: fragment, mapping }
  const { editor, view } = fakeEditor(EditorState.create({ schema, doc: drawn(), plugins: [new Plugin({ key: ySyncPluginKey, state: { init: () => ({ doc: page, type: fragment, binding }), apply: (_tr, value: object) => value } })] }))
  const timers = fakeTimers()
  const said: string[] = []
  installSuggestRemote(editor as never, {
    api: { create: (body) => (asked.push(body), ask(() => create(body))), withdraw: (id) => ask(() => withdraw(id)) },
    anchor: (state, from, to) => collabAnchor(KIND, state, from, to),
    t: (k) => k,
    isOwn: (id) => id === 'yesterday',
    onRefused: (reason) => said.push(reason),
    onNotUndone: (reason) => said.push(reason),
    setTimer: timers.setTimer,
    clearTimer: timers.clearTimer,
  })
  const { props } = view.state.plugins[0]! as unknown as { props: { handleTextInput: (v: unknown, from: number, to: number, text: string) => boolean; handleKeyDown: (v: unknown, event: object) => boolean } }

  /** The next change of the server, as the binding of the editor brings it: the text anew, the caret at its place in the shared document. */
  const change = () => {
    const { from, to } = view.state.selection
    const [start, end] = [placeOf(view.state, from, from)!, placeOf(view.state, to, to)!]
    Y.applyUpdate(page, changes.shift()!)
    const tr = view.state.tr.replace(0, view.state.doc.content.size, new Slice(drawn().content, 0, 0))
    const [a, b] = [rangeOfPlace(view.state, start), rangeOfPlace(view.state, end)]
    if (a && b) tr.setSelection(TextSelection.create(tr.doc, a.from, Math.max(a.from, b.from)))
    view.dispatch(tr.setMeta(ySyncPluginKey, { isChangeOrigin: true }))
  }
  /** One thing that is on its way arrives, any of them. */
  const step = async (): Promise<boolean> => {
    const ways = [...(requests.length ? [() => requests.shift()!()] : []), ...(answers.length ? [() => answers.shift()!()] : []), ...(changes.length ? [change] : [])]
    if (ways.length === 0) return false
    ways[Math.floor(random() * ways.length)]!()
    await settle()
    return true
  }
  const pause = async () => {
    timers.run(DRAFT_SEND_MS)
    await settle()
  }
  const quiet = async () => {
    await settle()
    for (let i = 0; i < 400; i++) {
      if (await step()) continue
      if (!timers.pending().includes(DRAFT_SEND_MS)) return
      await pause()
    }
    throw new Error('it never ends')
  }
  const select = (from: number, to = from) => view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, from, to)))
  const key = (name: string, more: object = {}) => props.handleKeyDown(view, { key: name, code: '', ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, isComposing: false, ...more })
  return {
    view,
    said,
    asked,
    step,
    pause,
    quiet,
    select,
    key,
    type: (text: string) => {
      const { from, to } = view.state.selection
      props.handleTextInput(view, from, to, text)
    },
    undo: () => key('z', { ctrlKey: true }),
    redo: () => key('z', { ctrlKey: true, shiftKey: true }),
    later: (ms: number) => void (now += ms),
    server: () => read(server),
    waiting: () => [...suggestionsIn(read(server)).values()].map((s) => [s.kind, s.deleted, s.inserted]),
    records,
    /** An Editor changes the text itself. */
    somebody: (edit: (tr: Transaction) => void) => yjsAdapter.edit(server, KIND, edit, 'server'),
    decide: (id: string, decision: 'accept' | 'reject') => {
      yjsAdapter.edit(server, KIND, (tr) => void decideSuggestion(tr, id, decision), 'server')
      records.set(id, { status: `${decision}ed`, at: now })
    },
    at: (text: string, isBehind = false) => {
      const all = letters(view.state.doc)
      const index = all.map((one) => one.letter).join('').indexOf(text)
      if (index < 0) throw new Error(`no "${text}"`)
      return isBehind ? all[index + text.length - 1]!.at + 1 : all[index]!.at
    },
  }
}

/** Numbers that look random and are the same in every run. */
function chance(seed: number): () => number {
  let a = seed
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const say = (w: ReturnType<typeof world>, text: string, over: string) => {
  w.select(w.at(over), w.at(over, true))
  w.type(text)
}

describe('somebody corrects what they just suggested', () => {
  test('a slip, seen after a pause: the suggestion says what they meant, and nobody has to decide a second one', async () => {
    const w = world()
    say(w, '30 minuts', '15 minutes')
    await w.quiet()
    w.key('Backspace')
    await w.quiet()
    w.type('es')
    await w.quiet()
    expect(w.waiting()).toEqual([['replace', '15 minutes', '30 minutes']])
    expect([w.said, draftsOf(w.view.state)]).toEqual([[], []])
    // each Undo takes back one of the three, and Redo makes them again
    const was = ['30 minut', '30 minuts', null]
    for (const text of was) {
      w.undo()
      await w.quiet()
      expect(w.waiting()).toEqual(text === null ? [] : [['replace', '15 minutes', text]])
    }
    for (const text of ['30 minuts', '30 minut', '30 minutes']) {
      w.redo()
      await w.quiet()
      expect(w.waiting()).toEqual([['replace', '15 minutes', text]])
    }
    expect(w.said).toEqual([])
  })

  test('a day later, on a page that was opened anew: a letter in its words belongs to it, a word behind them is one of its own', async () => {
    const w = world(undefined, (tr) => {
      const at = startOf(tr.doc) + TEXT.indexOf(' of')
      proposeSuggestion(tr, { id: 'yesterday', kind: 'insert', from: at, to: at, text: ' withot any sign' })
    })
    w.select(w.at('t any'))
    w.type('u')
    await w.quiet()
    expect(w.waiting()).toEqual([['insert', '', ' without any sign']])
    say(w, ' kind', ' sign')
    await w.quiet()
    expect(w.waiting()).toEqual([['insert', '', ' without any kind']])
    w.later(DAY)
    w.select(w.at(' kind', true))
    w.type(' of it')
    await w.quiet()
    expect(w.waiting()).toEqual([
      ['insert', '', ' without any kind'],
      ['insert', '', ' of it'],
    ])
    for (let i = 0; i < 3; i++) {
      w.undo()
      await w.quiet()
    }
    // theirs of yesterday says what it said, and stays: Undo is about this page
    expect(w.waiting()).toEqual([['insert', '', ' withot any sign']])
    expect(w.undo()).toBe(true)
    await w.quiet()
    expect([w.waiting().length, w.said]).toEqual([1, []])
  })

  test('taken away letter by letter, with pauses: the suggestion is gone, and the words of the text stay', async () => {
    const w = world()
    w.select(w.at('15 minutes', true))
    w.type(' or')
    await w.quiet()
    for (let i = 0; i < 3; i++) {
      w.key('Backspace')
      await w.quiet()
    }
    expect([w.waiting(), paragraph(w.server()).textContent]).toEqual([[], TEXT])
    // one more takes a letter of the text, and only one, however slow
    w.key('Backspace')
    await w.quiet()
    w.key('Backspace')
    await w.quiet()
    expect(w.waiting()).toEqual([['delete', 'es', '']])
    expect(w.said).toEqual([])
  })

  test('a word, a line, and what is struck already: Backspace and Delete take what stands there', async () => {
    const w = world()
    w.select(w.at(' of inactivity'))
    w.key('Backspace', { ctrlKey: true })
    await w.quiet()
    w.key('Backspace', { altKey: true })
    await w.quiet()
    expect(w.waiting()).toEqual([['delete', '15 minutes', '']])
    w.key('Delete', { ctrlKey: true })
    await w.quiet()
    expect(accepted(w.server())).toBe('The session expires after  inactivity.')
    w.type('soon or later')
    w.key('Backspace', { ctrlKey: true })
    w.key('Backspace', { ctrlKey: true })
    await w.quiet()
    expect(accepted(w.server())).toBe('The session expires after soon  inactivity.')
    // a line ends at what is struck, and the next one goes on before that
    w.key('Backspace', { metaKey: true })
    await w.quiet()
    expect(accepted(w.server())).toBe('The session expires after  inactivity.')
    w.key('Backspace', { metaKey: true })
    await w.quiet()
    expect(accepted(w.server())).toBe(' inactivity.')
    w.key('Delete', { metaKey: true })
    await w.quiet()
    expect(accepted(w.server())).toBe('')
    expect(w.said).toEqual([])
  })

  test('the same words again are no suggestion', async () => {
    const w = world()
    say(w, 'expires', 'expires')
    await w.quiet()
    expect([w.asked, w.waiting(), draftsOf(w.view.state), w.said]).toEqual([[], [], [], []])
  })
})

describe('corrected while the words are on their way', () => {
  test('Backspace takes the last letter of them, not the one of the text before it', async () => {
    const w = world()
    w.select(w.at('15 minutes', true))
    w.type(' and why')
    await w.pause()
    expect(draftsOf(w.view.state)).toMatchObject([{ status: 'sending' }])
    for (let i = 0; i < 4; i++) w.key('Backspace')
    await w.pause()
    w.type(' how')
    await w.quiet()
    expect(accepted(w.server())).toBe('The session expires after 15 minutes and how of inactivity.')
    expect([w.waiting(), w.said]).toEqual([[['insert', '', ' and how']], []])
  })

  test('all of them, and more than all: nothing is left, and then the text before them goes', async () => {
    const w = world()
    w.select(w.at('15 minutes', true))
    w.type('ab')
    await w.pause()
    for (let i = 0; i < 4; i++) w.key('Backspace')
    await w.quiet()
    expect(w.waiting()).toEqual([['delete', 'es', '']])
    expect(w.said).toEqual([])
  })

  test('typed and corrected in two places at once: each has its own', async () => {
    const w = world()
    say(w, '30', '15')
    w.select(w.at('session', true))
    w.type(' token')
    await w.pause()
    w.key('Backspace')
    w.key('Backspace')
    w.key('Backspace')
    w.type('ol')
    await w.quiet()
    expect(accepted(w.server())).toBe('The session tool expires after 30 minutes of inactivity.')
    expect(w.waiting()).toEqual([
      ['insert', '', ' tool'],
      ['replace', '15', '30'],
    ])
  })
})

describe('somebody else is there too', () => {
  test('decided meanwhile: what they type in the words is a suggestion about the text, and Undo says why the first one stays', async () => {
    const w = world()
    say(w, '30 minuts', '15 minutes')
    await w.quiet()
    w.decide(w.records.keys().toArray().at(-1)!, 'accept')
    await w.quiet()
    w.select(w.at('minuts', true))
    w.key('Backspace')
    w.type('es')
    await w.quiet()
    expect(accepted(w.server())).toBe('The session expires after 30 minutes of inactivity.')
    expect(w.waiting()).toEqual([['replace', 's', 'es']])
    w.undo()
    await w.quiet()
    expect([w.waiting(), w.said]).toEqual([[], []])
    w.undo()
    await w.quiet()
    expect(w.said).toEqual(['specs.suggestions.errors.alreadyDecided'])
    expect(accepted(w.server())).toBe('The session expires after 30 minuts of inactivity.')
  })

  test('an Editor takes the line away in which they are typing: the words stay, and say that their place is gone', async () => {
    const w = world()
    w.select(w.at('15 minutes', true))
    w.type(' or so')
    w.somebody((tr) => tr.delete(tr.doc.child(0).nodeSize, tr.doc.content.size))
    await w.step()
    expect(draftsOf(w.view.state)).toMatchObject([{ text: ' or so', status: 'refused', reason: 'specs.suggestions.errors.anchorNotFound' }])
    expect(w.waiting()).toEqual([])
  })

  test('an Editor writes in the same line meanwhile: their words are left alone, by the correction and by its Undo', async () => {
    const w = world()
    say(w, '30 minuts', '15 minutes')
    await w.quiet()
    w.somebody((tr) => tr.insertText('user ', startOf(tr.doc) + 4))
    await w.quiet()
    w.select(w.at('minuts', true))
    w.key('Backspace')
    w.type('es')
    await w.quiet()
    expect(accepted(w.server())).toBe('The user session expires after 30 minutes of inactivity.')
    expect(w.waiting()).toEqual([['replace', '15 minutes', '30 minutes']])
    w.undo()
    w.undo()
    w.undo()
    await w.quiet()
    expect([accepted(w.server()), w.said]).toEqual(['The user session expires after 15 minutes of inactivity.', []])
  })
})

describe('any edits, one after the other', () => {
  test('the text is what they typed, each Undo takes back one of them, and Redo makes them again (80 people)', async () => {
    for (let seed = 1; seed <= 80; seed++) {
      const random = chance(seed)
      const w = world(random)
      const pick = (n: number) => Math.floor(random() * n)
      const was = [TEXT]
      const log: string[] = []
      for (let i = 0; i < 8; i++) {
        const all = letters(w.view.state.doc)
        const text = was.at(-1)!
        const from = pick(all.length + 1)
        const to = Math.min(all.length, from + (pick(3) === 0 ? 0 : pick(9)))
        const typed = from === to || pick(3) > 0 ? ['x', ' and', 'e', ' of', '15', 'ä b'][pick(6)]! : ''
        const next = text.slice(0, from) + typed + text.slice(to)
        log.push(`${from}-${to} "${typed}"`)
        if (next === text) continue
        const place = from < all.length && pick(2) ? all[from]!.at : from > 0 ? all[from - 1]!.at + 1 : all[0]!.at
        if (from === to) w.select(place)
        else w.select(all[from]!.at, all[to - 1]!.at + 1)
        if (typed) w.type(typed)
        else w.key('Backspace')
        await w.quiet()
        w.later(pick(2) ? 1000 : 40_000)
        was.push(next)
        expect([seed, log, w.said, accepted(w.server())]).toEqual([seed, log, [], next])
        expect(accepted(w.view.state.doc)).toBe(next)
      }
      for (let i = was.length - 2; i >= 0; i--) {
        w.undo()
        await w.quiet()
        expect([seed, log, i, w.said, accepted(w.server())]).toEqual([seed, log, i, [], was[i]!])
        if (pick(3) === 0) w.later(40_000)
      }
      expect([seed, log, w.waiting()]).toEqual([seed, log, []])
      expect(paragraph(w.server()).textContent).toBe(TEXT)
      for (const next of was.slice(1)) {
        w.redo()
        await w.quiet()
        expect([seed, log, w.said, accepted(w.server())]).toEqual([seed, log, [], next])
      }
    }
  }, 60_000)
})

describe('typed on while everything is still on its way', () => {
  test('letters, Backspace and Delete, with pauses, and with requests, answers and changes that arrive in between: the text is what they typed (150 people)', async () => {
    for (let seed = 1; seed <= 150; seed++) {
      const random = chance(seed)
      const w = world(random)
      const pick = (n: number) => Math.floor(random() * n)
      let caret = pick(TEXT.length + 1)
      let text = TEXT
      const log: string[] = [`at ${caret}`]
      w.select(startOf(w.view.state.doc) + caret)
      for (let i = 0; i < 25; i++) {
        const what = pick(12)
        if (what < 4) {
          const letter = 'abc '[pick(4)]!
          log.push(`"${letter}"`)
          w.type(letter)
          text = text.slice(0, caret) + letter + text.slice(caret++)
        } else if (what < 7) {
          log.push('back')
          w.key('Backspace')
          if (caret > 0) text = text.slice(0, --caret) + text.slice(caret + 1)
        } else if (what < 8) {
          log.push('delete')
          w.key('Delete')
          text = text.slice(0, caret) + text.slice(caret + 1)
        } else if (what < 10) {
          log.push('pause')
          await w.pause()
        } else log.push(`arrives ${await w.step()}`)
      }
      await w.quiet()
      expect([seed, log, w.said, accepted(w.server())]).toEqual([seed, log, [], text])
      expect(accepted(w.view.state.doc)).toBe(text)
      expect(draftsOf(w.view.state)).toEqual([])
      // one place, one suggestion, however many pauses there were
      expect([seed, log, w.waiting().length <= 2, w.waiting()]).toEqual([seed, log, true, w.waiting()])
      while (w.waiting().length > 0) {
        w.undo()
        await w.quiet()
        if (log.push('undo') > 60) break
      }
      expect([seed, log, w.said, accepted(w.server()), w.waiting()]).toEqual([seed, log, [], TEXT, []])
    }
  }, 60_000)
})
