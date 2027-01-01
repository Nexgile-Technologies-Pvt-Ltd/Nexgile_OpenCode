/**
 * The review bar (LIV-5), without a browser: how documents and changes are named, which change comes after a
 * decision, what is said of changes that went without the person, the decisions that Undo knows, what bringing one back says, what bar
 * and box tell each other, how far the text scrolls, where the card at a change stands, and the bar and the card as drawn. The two
 * documents, two people and the server in between are in `e2e/specs/specs-review-dock.e2e.ts`.
 */
import { afterEach, describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import type { PlatformClient, RequirementSource, Suggestion } from '@nexgile/platform-client'
import { N, parseSpecMarkdown, specSchema } from '@nexgile/spec-editor'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { EditorState, type Transaction } from '@tiptap/pm/state'
import { en, render, textOf } from '../../__tests__/fixtures'
import { cardPlace } from '../change-card'
import { ChangeCard, sourcesOfChange } from '../ChangeCard'
import { scrollFor } from '../change-view'
import { barKeyLabel, changeAfter, changeAuthor, changedDocumentName, describeChange, isBarKey, wentWords, wordsOfChange } from '../dock-model'
import { clearOpenChanges, goThrough, openChangeOf, openCounts, openReview, setOpenChanges, wentThrough } from '../open-review'
import { ReviewDockView, type ReviewDockViewProps } from '../ReviewDock'
import { undoDecision, undoWords } from '../undo-decision'
import { createUndoStack, decidedCounts, KEPT_ENTRIES, KEPT_MS, type DecidedEntry } from '../undo-stack'

const ME = '01a2273d-97a2-7000-9e62-0000000000b1'
const BEN = '01a2273d-97a2-7000-9e62-0000000000b2'
const CHAT = '01a2273d-97a2-7000-9e62-0000000000c1'
const DOC = '01a2273d-97a2-7000-9e62-0000000000d1'
const OTHER = '01a2273d-97a2-7000-9e62-0000000000d2'
const ORG = '01a2273d-97a2-7000-9e62-0000000000a0'
const PROJECT = '01a2273d-97a2-7000-9e62-0000000000a1'
const t = (key: string, values?: Record<string, unknown>) => en(key, values)

const record = (id: string, over: Partial<Suggestion> = {}): Suggestion => ({
  id,
  projectId: PROJECT,
  documentId: DOC,
  authorUserId: ME,
  authorName: 'Olivia Owner',
  source: 'agent',
  sourceRef: { agentChatId: CHAT },
  kind: 'replace',
  quote: { exact: 'added', prefix: '', suffix: '' },
  beforeText: 'the numbers are added',
  afterText: 'the higher number is kept',
  truncated: false,
  note: null,
  status: 'pending',
  decidedBy: null,
  decidedByName: null,
  decidedAt: null,
  decisionNote: null,
  answersThreadId: null,
  createdAt: '2026-12-28T10:00:00.000Z',
  updatedAt: '2026-12-28T10:00:00.000Z',
  ...over,
})

describe('how documents and changes are named', () => {
  test('requirements by their spec, the other parts with the part behind it, a project document by its title', () => {
    expect(changedDocumentName({ specName: 'Basket merge', title: 'Requirements', kind: 'requirements' }, t)).toBe('Basket merge')
    expect(changedDocumentName({ specName: 'Checkout service', title: 'Design', kind: 'design' }, t)).toBe('Checkout service (design)')
    expect(changedDocumentName({ specName: 'Checkout service', title: 'Tasks', kind: 'tasks' }, t)).toBe('Checkout service (tasks)')
    expect(changedDocumentName({ specName: 'Checkout service', title: 'openapi.yaml', kind: 'contract' }, t)).toBe('Checkout service (contract)')
    expect(changedDocumentName({ specName: null, title: 'Product overview', kind: 'product' }, t)).toBe('Product overview')
  })

  test('a change with its number, who it is from and what it does', () => {
    expect(changeAuthor(record('a'), t)).toBe('Agent, for Olivia Owner')
    expect(changeAuthor(record('a', { source: 'person' }), t)).toBe('Olivia Owner')
    expect(describeChange(record('a'), 1, 4, t)).toBe('Change 2 of 4. Agent, for Olivia Owner: “the numbers are added” becomes “the higher number is kept”.')
    expect(describeChange(record('a', { kind: 'insert', beforeText: '', afterText: 'A guest\n  is told.' }), 0, 1, t)).toBe('Change 1 of 1. Agent, for Olivia Owner: adds “A guest is told.”.')
    expect(describeChange(record('a', { kind: 'delete', afterText: '' }), 0, 2, t)).toBe('Change 1 of 2. Agent, for Olivia Owner: removes “the numbers are added”.')
    // a replacement whose new words were typed away, or whose old ones were empty, says what it does now
    expect(describeChange(record('a', { afterText: '' }), 0, 2, t)).toContain('removes')
    expect(describeChange(record('a', { beforeText: '' }), 0, 2, t)).toContain('adds')
    expect(wordsOfChange(record('a', { afterText: 'word '.repeat(40) }), t).length).toBeLessThanOrEqual(61)
  })
})

describe('which change comes after a decision', () => {
  const order = ['a', 'b', 'c', 'd']
  const after = (gone: string[], left: string[]) => changeAfter(order, new Set(gone), new Set(left))
  test('the next one in the text, the one before when it was the last, none when none is left', () => {
    expect(after(['a'], ['b', 'c', 'd'])).toBe('b')
    expect(after(['b'], ['a', 'c', 'd'])).toBe('c')
    expect(after(['d'], ['a', 'b', 'c'])).toBe('c')
    expect(after(['c'], ['a'])).toBe('a')
    expect(after(['a'], [])).toBeNull()
  })
  test('a decision that took others with it, and ones that somebody else decided meanwhile, are passed over', () => {
    expect(after(['a', 'b'], ['c', 'd'])).toBe('c')
    expect(after(['b'], ['a', 'd'])).toBe('d')
    // what was decided stood in no list any more: the first one that is left
    expect(after(['x'], ['c', 'd'])).toBe('c')
  })
})

describe('what is said of changes that went without the person', () => {
  const went = (over: Partial<Suggestion>) => record('a', { afterText: 'the higher number is kept', ...over })
  test('the agent took one back, somebody decided, the text is gone', () => {
    expect(wentWords([went({ status: 'withdrawn' })], ME, t)).toEqual(['The agent took back its change “the higher number is kept”.'])
    expect(wentWords([went({ status: 'withdrawn', source: 'person', authorName: 'Ben Editor' })], ME, t)).toEqual(['Ben Editor took back the change “the higher number is kept”.'])
    expect(wentWords([went({ status: 'accepted', decidedBy: BEN, decidedByName: 'Ben Editor' })], ME, t)).toEqual(['Ben Editor accepted “the higher number is kept”.'])
    expect(wentWords([went({ status: 'rejected', decidedBy: BEN, decidedByName: 'Ben Editor' })], ME, t)).toEqual(['Ben Editor rejected “the higher number is kept”.'])
    expect(wentWords([went({ status: 'outdated', decidedBy: ME })], ME, t)).toEqual(['The text that “the higher number is kept” was to change is gone, and the change with it.'])
  })
  test('nothing of what the person did themselves, nor of what still waits; one line for each who did the same', () => {
    expect(wentWords([went({ status: 'accepted', decidedBy: ME }), went({ status: 'pending' })], ME, t)).toEqual([])
    const ben = { decidedBy: BEN, decidedByName: 'Ben Editor' }
    expect(wentWords([went({ status: 'accepted', ...ben }), went({ status: 'rejected', ...ben }), went({ status: 'accepted', ...ben }), went({ status: 'withdrawn' }), went({ status: 'withdrawn' })], ME, t)).toEqual([
      'Ben Editor accepted 2 changes.',
      'Ben Editor rejected “the higher number is kept”.',
      'The agent took back 2 changes.',
    ])
    // whose account is gone
    expect(wentWords([went({ status: 'accepted', decidedBy: null, decidedByName: null })], ME, t)[0]).toMatch(/^Somebody accepted/)
  })
})

test('the key that leads to the bar and back, by its place on the keyboard', () => {
  const key = (over: Partial<KeyboardEvent> = {}) => ({ code: 'Backslash', altKey: true, ctrlKey: false, metaKey: false, shiftKey: false, isComposing: false, ...over }) as KeyboardEvent
  expect(isBarKey(key())).toBe(true)
  expect(isBarKey(key({ code: 'IntlBackslash' }))).toBe(true)
  for (const over of [{ altKey: false }, { ctrlKey: true }, { metaKey: true }, { shiftKey: true }, { isComposing: true }, { code: 'KeyA' }]) expect(isBarKey(key(over))).toBe(false)
  expect([barKeyLabel(true), barKeyLabel(false)]).toEqual(['⌥\\', 'Alt+\\'])
})

// ── the decisions that Undo knows ────────────────────────────────────────────

const memory = (stored: Record<string, string> = {}) => ({ stored, getItem: (k: string) => stored[k] ?? null, setItem: (k: string, v: string) => void (stored[k] = v), removeItem: (k: string) => void delete stored[k] })
const part = (over: Partial<DecidedEntry['parts'][number]> = {}) => ({ documentId: DOC, name: 'Basket merge', href: '/x', id: 's1', count: 1, ...over })
const decision = (over: Partial<Omit<DecidedEntry, 'key' | 'at'>> = {}) => ({ orgId: ORG, projectId: PROJECT, chatId: CHAT, decision: 'accept' as const, parts: [part()], ...over })

describe('the decisions of this window', () => {
  test('the last decision is on top, also when the server answered an earlier one later; one that decided nothing is none', () => {
    let now = 1000
    const stack = createUndoStack(null, 'x', () => now)
    stack.add(decision({ parts: [part({ id: 'second' })] }), 900)
    stack.add(decision({ parts: [part({ id: 'first' })] }), 800)
    now = 1100
    stack.add(decision({ parts: [part({ id: 'third' })] }))
    stack.add(decision({ parts: [part({ id: 'nothing', count: 0 })] }))
    expect(stack.entries().map((e) => e.parts[0]!.id)).toEqual(['third', 'second', 'first'])
    expect(new Set(stack.entries().map((e) => e.key)).size).toBe(3)
  })

  test('a reload keeps them, for a day and at most a hundred; what cannot be read is none', () => {
    let now = 1000
    const storage = memory()
    const stack = createUndoStack(storage, 'x', () => now)
    stack.add(decision())
    now += KEPT_MS - 1
    stack.add(decision({ decision: 'reject' }))
    expect(createUndoStack(storage, 'x', () => now).entries().map((e) => e.decision)).toEqual(['reject', 'accept'])
    expect(createUndoStack(storage, 'x', () => now + 1).entries().map((e) => e.decision)).toEqual(['reject'])
    for (let i = 0; i < KEPT_ENTRIES + 5; i++) stack.add(decision())
    expect(stack.entries()).toHaveLength(KEPT_ENTRIES)
    for (const broken of ['{', 'null', '{"a":1}', '[1,null,{"key":"k"}]']) expect(createUndoStack(memory({ x: broken }), 'x').entries()).toEqual([])
    const one = JSON.stringify([{ ...decision(), key: 'k', at: now }, { ...decision(), key: 'k2', at: now, parts: [] }, { ...decision(), key: 'k3', at: now, decision: 'other' }])
    expect(createUndoStack(memory({ x: one }), 'x', () => now).entries().map((e) => e.key)).toEqual(['k'])
  })

  test('a storage that refuses keeps the decisions of the page; readers hear of each change once', () => {
    const stack = createUndoStack({ getItem: () => { throw new Error('refused') }, setItem: () => { throw new Error('full') }, removeItem: () => undefined }, 'x')
    let heard = 0
    const stop = stack.subscribe(() => heard++)
    stack.add(decision())
    stack.remove('unknown')
    expect([stack.entries().length, heard]).toEqual([1, 1])
    stack.remove(stack.entries()[0]!.key)
    stop()
    stack.add(decision())
    expect([stack.entries().length, heard]).toEqual([1, 2])
  })

  test('what was accepted and rejected: of a chat in all its documents, else in the one document', () => {
    const stack = createUndoStack(null, 'x')
    stack.add(decision({ parts: [part({ count: 3 }), part({ documentId: OTHER, count: 2 })] }))
    stack.add(decision({ decision: 'reject' }))
    stack.add(decision({ chatId: null, parts: [part({ count: 5 })] }))
    expect(decidedCounts(stack.entries(), { chatId: CHAT, documentId: DOC })).toEqual({ accept: 5, reject: 1 })
    expect(decidedCounts(stack.entries(), { chatId: null, documentId: DOC })).toEqual({ accept: 8, reject: 1 })
    expect(decidedCounts(stack.entries(), { chatId: null, documentId: OTHER })).toEqual({ accept: 2, reject: 0 })
  })
})

describe('bringing a decision back', () => {
  const server = (answers: Record<string, unknown>) => {
    const asked: unknown[] = []
    const client = { call: async (_id: string, args: { params: { documentId: string }; body: unknown }) => {
      asked.push([args.params.documentId, args.body])
      const answer = answers[args.params.documentId]
      if (answer instanceof Error) throw answer
      return answer
    } } as unknown as Pick<PlatformClient, 'call'>
    return { client, asked }
  }
  const failed = (status: number, code = status === 403 ? 'forbidden' : undefined) => Object.assign(new Error('no'), { status, ...(code ? { code } : {}) })
  const both = decision({ parts: [part({ count: 4 }), part({ documentId: OTHER, name: 'Checkout service (design)', id: 's9' })] })

  test('asks each document once, with one of its changes, and says what waits again there', async () => {
    const stack = createUndoStack(null, 'x')
    stack.add(both)
    expect(undoWords(stack.entries()[0]!, t)).toBe('Undo: 5 changes accepted in Basket merge, Checkout service (design)')
    const { client, asked } = server({ [DOC]: { undone: [record('s1'), record('s2')], refused: [] }, [OTHER]: { undone: [], refused: [{ id: 's9', reason: 'changed' }] } })
    const done = await undoDecision(client, stack, stack.entries()[0]!, t)
    expect(asked).toEqual([[DOC, { ids: ['s1'] }], [OTHER, { ids: ['s9'] }]])
    expect(done.words).toEqual(['2 changes in Basket merge wait again.', 'The text in Checkout service (design) was changed since, so your decision stays.'])
    expect([[...done.back], done.problem, done.left]).toEqual([[[DOC, ['s1', 's2']]], null, null])
    expect(stack.entries()).toEqual([])
  })

  test('each reason has its sentence', async () => {
    for (const reason of ['waiting', 'not_yours', 'not_kept', 'changed', 'gone'] as const) {
      const stack = createUndoStack(null, 'x')
      stack.add(decision())
      const { words } = await undoDecision(server({ [DOC]: { undone: [], refused: [{ id: 's1', reason }] } }).client, stack, stack.entries()[0]!, t)
      expect(words).toHaveLength(1)
      expect(words[0]).toContain('Basket merge')
    }
  })

  test('a server that does not answer keeps the decision for another try, or what of it had no answer; one that refuses for good does not', async () => {
    const tried = async (answers: Record<string, unknown>) => {
      const stack = createUndoStack(null, 'x')
      stack.add(both)
      const { left, problem } = await undoDecision(server(answers).client, stack, stack.entries()[0]!, t)
      // what can be tried again is what the bar and the box find in the list
      if (left) expect(stack.entries()).toEqual([left])
      return [left?.parts.map((p) => p.documentId) ?? null, problem !== null, stack.entries().flatMap((e) => e.parts).length]
    }
    expect(await tried({ [DOC]: failed(503), [OTHER]: failed(503) })).toEqual([[DOC, OTHER], true, 2])
    expect(await tried({ [DOC]: failed(403), [OTHER]: failed(403) })).toEqual([null, true, 0])
    // the document is approved: nothing to try again now, and still there once it is open again
    expect(await tried({ [DOC]: failed(409, 'document_locked'), [OTHER]: failed(409, 'document_locked') })).toEqual([null, true, 2])
    // only the document that nobody answered for: the box that says "Try again" has its Undo for it
    expect(await tried({ [DOC]: { undone: [record('s1')], refused: [] }, [OTHER]: failed(503) })).toEqual([[OTHER], true, 1])
  })
})

// ── bar and box ──────────────────────────────────────────────────────────────

describe('what the bar tells the box', () => {
  afterEach(() => clearOpenChanges(DOC))
  test('the changes of the chat in the open document, by what they do; other chats, people and documents are not counted', () => {
    setOpenChanges(DOC, [record('a'), record('b', { kind: 'insert' }), record('c', { kind: 'delete' }), record('d', { source: 'person', sourceRef: {} }), record('e', { sourceRef: { agentChatId: OTHER } }), record('f', { kind: 'insert', sourceRef: { agentChatId: CHAT.toUpperCase() } })].map(openChangeOf))
    expect(openCounts(openReview(), DOC, CHAT)).toEqual({ adds: 2, takes: 2 })
    expect(openCounts(openReview(), OTHER, CHAT)).toBeNull()
    expect(openCounts(null, DOC, CHAT)).toBeNull()
    // another document's bar that goes late takes nothing away
    clearOpenChanges(OTHER)
    expect(openReview()?.documentId).toBe(DOC)
    // the same changes are no news
    const before = openReview()
    setOpenChanges(DOC, [...before!.changes])
    expect(openReview()).toBe(before)
    setOpenChanges(DOC, [])
    expect(openCounts(openReview(), DOC, CHAT)).toEqual({ adds: 0, takes: 0 })
  })
  test('going to a document is over once its bar showed the first change', () => {
    goThrough(DOC)
    wentThrough()
    expect(openReview()).toBeNull()
  })
})

test('the text scrolls only for a change that is not in sight, to the middle, or to the top of a high one', () => {
  const view = { top: 100, bottom: 700 }
  expect(scrollFor({ from: 140, to: 660 }, view)).toBe(0)
  expect(scrollFor({ from: 300, to: 400 }, view)).toBe(0)
  expect(scrollFor({ from: 900, to: 1000 }, view)).toBe(550)
  expect(scrollFor({ from: -300, to: -200 }, view)).toBe(-650)
  // its card is hidden behind the bar
  expect(scrollFor({ from: 600, to: 690 }, view)).toBe(245)
  expect(scrollFor({ from: 100, to: 1400 }, view)).toBe(-8)
  expect(scrollFor({ from: 900, to: 2000 }, view)).toBe(792)
  // a low window has no room to spare around it, and shows all of it where that is possible
  const low = { top: 160, bottom: 280 }
  expect(scrollFor({ from: 170, to: 270 }, low)).toBe(0)
  expect(scrollFor({ from: 170.6, to: 270.6 }, low)).toBe(0)
  expect(scrollFor({ from: 200, to: 300 }, low)).toBe(30)
  expect(scrollFor({ from: 200, to: 310 }, low)).toBe(32)
})

// ── the card at the change ───────────────────────────────────────────────────

describe('where the card stands', () => {
  const schema = specSchema('feature')
  const ID = 'ids'
  const mark = (name: string) => schema.marks[name]!.create({ suggestionId: ID })
  function changed(markdown: string, change: (tr: Transaction, blocks: Array<{ node: ProseMirrorNode; pos: number }>) => void): ProseMirrorNode {
    const state = EditorState.create({ schema, doc: schema.nodeFromJSON(parseSpecMarkdown(markdown, 'feature').doc) })
    const blocks: Array<{ node: ProseMirrorNode; pos: number }> = []
    state.doc.descendants((node, pos) => void (node.isTextblock && blocks.push({ node, pos })))
    const tr = state.tr
    change(tr, blocks)
    return tr.doc
  }
  const markAll = (tr: Transaction, blocks: Array<{ node: ProseMirrorNode; pos: number }>) => blocks.forEach(({ node, pos }) => tr.addMark(pos + 1, pos + 1 + node.content.size, mark(N.suggestionInsert)))
  const TEXT = 'One.\n\nTwo.\n\nThree.\n'

  test('after its paragraph, in one frame with it', () => {
    const doc = changed(TEXT, (tr, [, two]) => tr.addMark(two!.pos + 1, two!.pos + 3, mark(N.suggestionDelete)))
    const at = cardPlace(doc, ID)!
    expect(at.block && doc.textBetween(at.block.from, at.block.to)).toBe('Two.')
    expect(at.at).toBe(at.block!.to)
    expect(cardPlace(doc, 'gone')).toBeNull()
  })

  test('two places in one paragraph are one; paragraphs that follow each other have it after the last one, without a frame', () => {
    const twice = changed('A guest and a guest.\n', (tr, [one]) => tr.addMark(one!.pos + 3, one!.pos + 8, mark(N.suggestionInsert)).addMark(one!.pos + 15, one!.pos + 20, mark(N.suggestionInsert)))
    expect(cardPlace(twice, ID)!.block).not.toBeNull()
    const all = changed(TEXT, markAll)
    expect(cardPlace(all, ID)).toEqual({ at: all.content.size, block: null })
  })

  test('one that is spread over the document has it at its first place', () => {
    const doc = changed(TEXT, (tr, blocks) => markAll(tr, [blocks[0]!, blocks[2]!]))
    const at = cardPlace(doc, ID)!
    expect(at).toEqual({ at: doc.child(0).nodeSize, block: null })
  })

  test('in a cell of a table it stands inside, for nothing else may stand in a row', () => {
    const doc = changed('| A | B |\n| --- | --- |\n| one | two |\n', (tr, blocks) => {
      const { node, pos } = blocks.at(-1)!
      tr.addMark(pos + 1, pos + 1 + node.content.size, mark(N.suggestionInsert))
    })
    const at = cardPlace(doc, ID)!
    const $at = doc.resolve(at.at)
    const names = Array.from({ length: $at.depth + 1 }, (_, d) => $at.node(d).type.name)
    expect(names.some((name) => name === N.specTableCell || name === N.specTableHeader)).toBe(true)
  })
})

describe('the card as drawn', () => {
  const source = (over: Partial<RequirementSource>) => ({ id: 'r1', kind: 'knowledge', readable: true, name: 'checkout-rules.docx', headingPath: ['Rules', 'Baskets'], suggestionId: 'a', ...over }) as unknown as RequirementSource
  test('what the change rests on, each thing once, with the heading in the file', () => {
    const found = sourcesOfChange('a', [source({}), source({ id: 'r2' }), source({ id: 'r3', suggestionId: 'other' }), source({ id: 'r4', headingPath: ['Rules', 'Prices'] })], '/o/acme/specs/SHOP/s/x', t)
    expect(found.map((s) => s.name)).toEqual(['checkout-rules.docx, Baskets', 'checkout-rules.docx, Prices'])
    expect(sourcesOfChange('b', [source({})], '/', t)).toEqual([])
  })
  const card = (over: Partial<Parameters<typeof ChangeCard>[0]> = {}) => render(createElement(ChangeCard, { record: record('a'), label: 'Change 1 of 2.', sources: [], canDecide: true, deciding: null, busy: false, mac: false, onDecide: () => undefined, ...over }))
  test('who it is from and Reject and Accept; who may not decide sees no button', () => {
    expect(textOf(card())).toContain('Agent, for Olivia Owner')
    expect(card()).toContain('data-change-decision="accept"')
    const others = card({ canDecide: false })
    expect(others).not.toContain('<button')
    expect(textOf(others)).toContain('Agent, for Olivia Owner')
  })
  test('the note is shown, and no more sources than fit, with how many more', () => {
    const html = card({ record: record('a', { note: 'The newer rule wins.' }), sources: ['one', 'two', 'three', 'four'].map((name) => ({ id: name, name, href: null })) })
    expect(textOf(html)).toContain('The newer rule wins.')
    expect(textOf(html)).toContain('and 2 more')
    expect(textOf(html)).not.toContain('three')
  })
})

describe('the bar as drawn', () => {
  const none = () => undefined
  const bar = (over: Partial<ReviewDockViewProps> = {}) => render(createElement(ReviewDockView, {
    index: 0, total: 4, hidden: 0, isReading: false, canDecide: true, whoDecides: null, busy: null, nextBusy: false, place: { position: 1, documents: 3 }, next: { name: 'Checkout service (design)' },
    decided: { accept: 0, reject: 0 }, undo: null, approveFile: null, note: null, problem: null, canRetry: false, announcement: '', menu: [], mac: false, back: null,
    onStep: none, onDecideAll: none, onNext: none, onUndo: none, onApprove: none, onShowAll: none, onRetry: none, onCloseNote: none, onFollowNote: none, onClose: none, onBack: none, ...over,
  }))
  const button = (html: string, name: string) => html.match(new RegExp(`<button[^>]*data-dock-${name}=""[^>]*>`))?.[0] ?? null

  test('DFT-6: at the end of the changes of one answer it leads back to the list; not while a document is left, nor in another review', () => {
    const done = { index: -1, total: 0, decided: { accept: 2, reject: 0 }, next: null, back: 'Code and documents' }
    expect(button(bar(done), 'back')).not.toBeNull()
    expect(textOf(bar(done))).toContain(t('specs.suggestions.dock.back', { name: 'Code and documents' }))
    for (const over of [{ ...done, back: null }, { ...done, next: { name: 'Checkout service (design)' } }, { back: 'Code and documents' }]) expect(button(bar(over), 'back')).toBeNull()
  })
  test('the change of how many, both buttons for all, the document of how many and the next one', () => {
    const html = bar()
    expect(textOf(html).replace(/\s+/g, ' ')).toContain('1 of 4 changes')
    expect(html).toContain('data-dock-counter="1/4"')
    for (const words of ['Reject all', 'Accept all', 'Document 1 of 3', 'Next: Checkout service (design)']) expect(textOf(html)).toContain(words)
    expect(button(html, 'previous')).toContain('aria-disabled="true"')
    expect(button(html, 'next')).not.toContain('aria-disabled')
    expect(button(bar({ index: 3 }), 'next')).toContain('aria-disabled="true"')
    expect(textOf(bar({ total: 1 })).replace(/\s+/g, ' ')).toContain('1 of 1 change')
  })

  test('one document has no "Document 1 of 1"; nothing to go to has no Next', () => {
    const html = bar({ place: { position: 1, documents: 1 }, next: null })
    expect(html).not.toContain('data-dock-place')
    expect(button(html, 'next-document')).toBeNull()
    // the line in front of the way on is not drawn with nothing behind it
    expect(html).not.toContain('review-dock-documents')
    expect(bar({ place: { position: 1, documents: 1 } })).toContain('review-dock-documents')
  })

  test('who may not decide steps through the changes, without a button that decides, and reads who can', () => {
    const html = bar({ canDecide: false, whoDecides: 'Editors of this project accept or reject them.' })
    for (const name of ['reject-all', 'accept-all', 'undo']) expect(button(html, name)).toBeNull()
    expect(textOf(html)).toContain('Editors of this project accept or reject them.')
    expect(button(html, 'next')).not.toBeNull()
  })

  test('while a decision is on its way every button that decides is off, and the pressed one says so', () => {
    const html = bar({ busy: 'acceptAll', undo: 'Undo: 1 change accepted in Basket merge' })
    for (const name of ['reject-all', 'accept-all', 'undo']) expect(button(html, name)).toContain('aria-disabled="true"')
    expect(button(html, 'accept-all')).toContain('aria-busy="true"')
    expect(button(html, 'reject-all')).not.toContain('aria-busy')
    // the server has not said yet what the last decision did
    expect(button(bar({ undo: 'Undo', undoWaits: true }), 'undo')).toContain('aria-disabled="true"')
  })

  test('all decided: what was accepted and rejected, Undo, Approve and Next; the bar can be closed then only', () => {
    const html = bar({ index: -1, total: 0, decided: { accept: 8, reject: 1 }, undo: 'Undo: 1 change accepted in Basket merge', approveFile: 'requirements.md', next: null })
    expect(textOf(html)).toContain('All changes are decided. 8 accepted, 1 rejected')
    for (const name of ['undo', 'approve', 'close']) expect(button(html, name)).not.toBeNull()
    expect(html).not.toContain('data-dock-counter')
    expect(textOf(bar({ index: -1, total: 0 }))).toContain('All changes here are decided.')
    expect(button(bar(), 'close')).toBeNull()
    // the filters leave some out
    const some = bar({ index: -1, total: 0, hidden: 2 })
    expect(textOf(some)).toContain('All of these are decided.')
    expect(textOf(some)).toContain('Show 2 other changes')
  })

  test('while the changes are read it does not say that all is decided', () => {
    const html = bar({ index: -1, total: 0, isReading: true })
    expect(textOf(html)).toContain('Reading the changes…')
    expect(textOf(html)).not.toContain('All changes are decided')
  })

  test('changes that could not be read: neither "all decided" nor "reading", and a way to try again', () => {
    const html = bar({ index: -1, total: 0, isReading: true, notRead: { isTrying: false, onTryAgain: () => {} } })
    expect(textOf(html)).toContain('The changes could not be read. Retry')
    expect(textOf(html)).not.toContain('Reading the changes…')
    expect(textOf(html)).not.toContain('decided')
    expect(html).toMatch(/role="alert"[^>]*data-dock-not-read/)
    expect(button(html, 'close')).toBeNull()
    expect(button(bar({ index: -1, total: 0, isReading: true, notRead: { isTrying: true, onTryAgain: () => {} } }), 'read-again')).toContain('aria-busy="true"')
    // what was read before stays on the screen
    expect(bar({ notRead: { isTrying: false, onTryAgain: () => {} } })).not.toContain('data-dock-not-read')
  })

  test('a failure stays with Retry where trying again helps; a note can be closed and may lead to its document', () => {
    const html = bar({ problem: 'specs.suggestions.errors.unavailable', canRetry: true, note: { words: ['2 changes in Checkout service (design) wait again.'], link: { href: '/there', documentId: OTHER, words: 'Open Checkout service (design)' } } })
    expect(html).toContain('role="alert"')
    expect(button(html, 'retry')).not.toBeNull()
    expect(button(html, 'close-note')).not.toBeNull()
    expect(html).toContain('href="/there"')
    expect(button(bar({ problem: 'specs.suggestions.errors.unavailable' }), 'retry')).toBeNull()
  })
})
