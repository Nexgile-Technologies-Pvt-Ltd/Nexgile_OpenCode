/**
 * AGT-1 steps 3 and 4: the agent drawer. It opens and closes (kept per browser with its width, 320 to 720 px), gives
 * the focus back to where it was, names what the page shows (the page's own target over the frame's list page), and
 * a removed chip sends the next question without a context until the person looks at something else. Alt+J (⌥J) is
 * the shortcut. The editor's target carries the selected passage (not one over 2,000 characters) and, when the
 * question is sent, the heading at the caret. The drawer as drawn: its title, close button, chip and the editor tab.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import type { Editor } from '@tiptap/core'
import { AGENT_CHAT_CONTEXT_PAGES } from '@nexgile/platform-client'
import { EditorState, TextSelection } from '@tiptap/pm/state'
import { parseSpecMarkdown, specSchema } from '@nexgile/spec-editor'
import { flagsStore } from '../../../../shell/flags'
import { en, render, textOf } from '../../../__tests__/fixtures'
import { AgentDrawerHost, AgentDrawerTab, AGENT_DRAWER_ID, askAgentCode } from '../AgentDrawer'
import {
  agentDrawerSnapshot,
  agentPageLeft,
  agentWentBack,
  agentShortcutLabel,
  chipOf,
  clampWidth,
  closeAgentDrawer,
  DRAWER_FROM_START_MIN_PX,
  DRAWER_WIDTH,
  foldAgentDrawer,
  framePageOf,
  isAgentShortcut,
  makeRoomForSteps,
  openAgentDrawer,
  openForPage,
  questionContext,
  readKept,
  removeAgentChip,
  resetAgentDrawer,
  restoreAgentChip,
  setAgentDrawerWidth,
  setAgentProject,
  setAgentSeat,
  setAgentTarget,
  toggleAgentDrawer,
  unfoldAgentDrawer,
  whenDocumentOpens,
  type AgentProject,
  type AgentTarget,
} from '../drawer-state'
import { chipQuote, editorAgentTarget, headingSlugBefore } from '../editor-target'
import type { ChatClient } from '../store'

const ORG = '01a2273d-97a2-7000-9e62-000000000001'
const PROJECT = '01a2273d-97a2-7000-9e62-000000000002'
const ITEM = '01a2273d-97a2-7000-9e62-0000000000c1'
const DOC = '01a2273d-97a2-7000-9e62-0000000000d1'
const OTHER_DOC = '01a2273d-97a2-7000-9e62-0000000000d2'
const project = { orgId: ORG, orgSlug: 'acme', projectId: PROJECT, projectKey: 'AGT' }
const itemsPage: AgentTarget = { context: { kind: 'page', page: 'items' }, label: 'Work items' }
const item: AgentTarget = { context: { kind: 'workItem', itemId: ITEM }, label: 'AGT-7 Lock the account' }

// ── a browser, as far as the drawer uses one ──────────────────────────────────────────────────────────────────────

const g = globalThis as Record<string, unknown>
/** The browser's storage, stubbed (the drawer keeps its open state and width there). */
const STORAGE = 'local' + 'Storage'
let stored: Record<string, string> = {}
let active: FakeElement | null = null
let toggle: FakeElement | null = null

class FakeElement {
  isConnected = true
  constructor(
    readonly name: string,
    readonly inDrawer = false,
  ) {}
  focus(): void {
    active = this
  }
  closest(selector: string): object | null {
    return selector === '[data-agent-drawer]' && this.inDrawer ? {} : null
  }
}

beforeEach(() => {
  stored = {}
  active = null
  toggle = new FakeElement('toggle')
  g.HTMLElement = FakeElement
  g[STORAGE] = {
    getItem: (k: string) => stored[k] ?? null,
    setItem: (k: string, v: string) => void (stored[k] = v),
  }
  g.document = {
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    get activeElement() {
      return active
    },
    querySelector: (selector: string) => (selector === '[data-agent-drawer-toggle]' ? toggle : null),
  }
  resetAgentDrawer()
})

afterEach(() => {
  delete g.HTMLElement
  delete g[STORAGE]
  delete g.document
})

describe('open, close and the focus', () => {
  test('opening keeps the state, asks for the question box and remembers the focus; Escape (close) gives it back', () => {
    const button = new FakeElement('agent button')
    button.focus()
    openAgentDrawer()
    let s = agentDrawerSnapshot()
    expect(s.open).toBe(true)
    expect(s.focusRequest).toBe(1)
    expect(JSON.parse(stored['nexgile.specs.agentDrawer']!)).toEqual({ open: true, width: DRAWER_WIDTH.initial })
    // the drawer takes the focus (its question box)
    new FakeElement('question box', true).focus()
    closeAgentDrawer()
    s = agentDrawerSnapshot()
    expect(s.open).toBe(false)
    expect(active?.name).toBe('agent button')
    expect(JSON.parse(stored['nexgile.specs.agentDrawer']!)).toEqual({ open: false, width: DRAWER_WIDTH.initial })
  })

  test('a focus inside the drawer is not remembered: Alt+J pressed there again keeps the place to go back to', () => {
    const editor = new FakeElement('editor')
    editor.focus()
    openAgentDrawer()
    new FakeElement('question box', true).focus()
    openAgentDrawer()
    expect(agentDrawerSnapshot().focusRequest).toBe(2)
    closeAgentDrawer()
    expect(active?.name).toBe('editor')
  })

  test('the element that had the focus is gone (another page): the Agent button gets it; restoreFocus false moves nothing', () => {
    const row = new FakeElement('row')
    openAgentDrawer({ from: row as unknown as Element })
    row.isConnected = false
    closeAgentDrawer()
    expect(active?.name).toBe('toggle')

    const box = new FakeElement('question box', true)
    openAgentDrawer({ from: new FakeElement('link') as unknown as Element })
    box.focus()
    closeAgentDrawer({ restoreFocus: false })
    expect(active?.name).toBe('question box')
  })

  test('the toggle opens and closes; the open state and the width are kept per browser and read back', () => {
    toggleAgentDrawer({ from: new FakeElement('button') as unknown as Element })
    expect(agentDrawerSnapshot().open).toBe(true)
    setAgentDrawerWidth(512)
    toggleAgentDrawer()
    expect(agentDrawerSnapshot()).toMatchObject({ open: false, width: 512 })
    expect(readKept()).toEqual({ open: false, width: 512 })
    stored['nexgile.specs.agentDrawer'] = JSON.stringify({ open: true, width: 600 })
    resetAgentDrawer()
    expect(agentDrawerSnapshot()).toMatchObject({ open: true, width: 600, focusRequest: 0 })
  })

  test('widths stay between 320 and 720 px; a kept value that is not one gives closed at 400 px', () => {
    expect([clampWidth(100), clampWidth(320), clampWidth(500.4), clampWidth(9000), clampWidth(Number.NaN), clampWidth(Number.POSITIVE_INFINITY)]).toEqual([320, 320, 500, 720, 400, 400])
    setAgentDrawerWidth(10)
    expect(agentDrawerSnapshot().width).toBe(320)
    setAgentDrawerWidth(10_000)
    expect(agentDrawerSnapshot().width).toBe(720)
    expect(readKept({ getItem: () => '{not json' })).toEqual({ open: false, width: 400 })
    expect(readKept({ getItem: () => JSON.stringify({ open: 'yes', width: '500' }) })).toEqual({ open: false, width: 400 })
    expect(readKept({ getItem: () => JSON.stringify({ open: true, width: 2 }) })).toEqual({ open: true, width: 320 })
    expect(readKept({ getItem: () => null })).toEqual({ open: false, width: 400 })
    expect(readKept(null)).toEqual({ open: false, width: 400 })
    // a storage that refuses: the drawer still opens
    g[STORAGE] = {
      getItem: () => {
        throw new Error('blocked')
      },
      setItem: () => {
        throw new Error('full')
      },
    }
    openAgentDrawer()
    expect(agentDrawerSnapshot().open).toBe(true)
  })
})

describe('open from the start beside the specification (DOC-7)', () => {
  const open = () => agentDrawerSnapshot().open
  const WIDE = DRAWER_FROM_START_MIN_PX

  test('for somebody who never chose, on a screen with the room; it goes with those pages, and nothing is kept of it', () => {
    openForPage(true, WIDE - 1)
    expect(open()).toBe(false)
    openForPage(true, WIDE)
    expect(open()).toBe(true)
    // on to another page of the specification, then to the work items
    openForPage(true, WIDE)
    expect(open()).toBe(true)
    openForPage(false, WIDE)
    expect(open()).toBe(false)
    expect(stored).toEqual({})
  })

  test('closed by the person, it stays closed; opened by them, it stays open on every page', () => {
    openForPage(true, WIDE)
    closeAgentDrawer()
    openForPage(false, WIDE)
    openForPage(true, WIDE)
    expect(open()).toBe(false)
    openAgentDrawer()
    openForPage(false, WIDE)
    expect(open()).toBe(true)
  })
})

describe('the steps to get started need the room (HLP-1)', () => {
  test('a drawer that opened by itself goes, which is no choice; one that the person opened is closed; a closed one stays as it is', () => {
    makeRoomForSteps()
    expect([agentDrawerSnapshot().open, stored]).toEqual([false, {}])
    openForPage(true, DRAWER_FROM_START_MIN_PX)
    makeRoomForSteps()
    expect([agentDrawerSnapshot().open, stored]).toEqual([false, {}])
    // the next page of the specification opens it again
    openForPage(true, DRAWER_FROM_START_MIN_PX)
    expect(agentDrawerSnapshot().open).toBe(true)
    openAgentDrawer()
    makeRoomForSteps()
    expect(agentDrawerSnapshot().open).toBe(false)
    openForPage(true, DRAWER_FROM_START_MIN_PX)
    expect(agentDrawerSnapshot().open).toBe(false)
  })
})

describe('folded while a side sheet has its room (UIK-2)', () => {
  const now = () => {
    const { open, folded } = agentDrawerSnapshot()
    return { open, folded }
  }

  test('only an open drawer folds; the sheet gives it back; neither is kept as a choice of the person', () => {
    foldAgentDrawer()
    expect(now()).toEqual({ open: false, folded: false })
    openAgentDrawer()
    const keptBefore = { ...stored }
    foldAgentDrawer()
    expect(now()).toEqual({ open: true, folded: true })
    expect(stored).toEqual(keptBefore)
    unfoldAgentDrawer()
    expect(now()).toEqual({ open: true, folded: false })
    expect(stored).toEqual(keptBefore)
  })

  test('that a sheet needs the room is known without the drawer too, for the steps to get started (HLP-1)', () => {
    foldAgentDrawer()
    expect(agentDrawerSnapshot().sheet).toBe(true)
    // it opens over the sheet, whose need stays
    openAgentDrawer()
    expect([agentDrawerSnapshot().sheet, agentDrawerSnapshot().folded]).toEqual([true, false])
    unfoldAgentDrawer()
    expect(agentDrawerSnapshot().sheet).toBe(false)
  })

  test('the edge and Alt+J open it over the sheet; closed there, it stays closed when the sheet goes', () => {
    openAgentDrawer()
    foldAgentDrawer()
    const asked = agentDrawerSnapshot().focusRequest
    toggleAgentDrawer()
    expect(now()).toEqual({ open: true, folded: false })
    expect(agentDrawerSnapshot().focusRequest).toBe(asked + 1)
    toggleAgentDrawer()
    unfoldAgentDrawer()
    expect(now()).toEqual({ open: false, folded: false })
  })

  test('drawn: the drawer is still there, hidden, with what was typed in it; its edge has the name and the shortcut', () => {
    setAgentProject(project, itemsPage)
    openAgentDrawer()
    const host = () => render(createElement(AgentDrawerHost, { client: { call: () => new Promise<never>(() => undefined) } as unknown as ChatClient }))
    expect(host()).not.toContain('data-agent-drawer-edge')
    foldAgentDrawer()
    const drawn = host()
    expect(drawn).toMatch(new RegExp(`<aside[^>]*id="${AGENT_DRAWER_ID}"[^>]*hidden=""`))
    expect(drawn).toMatch(/<button[^>]*aria-label="[^"]*Alt\+J[^"]*"[^>]*aria-expanded="false"[^>]*data-agent-drawer-edge=""/)
  })
})

describe('a link in the drawer', () => {
  const follow = (innerWidth: number) => {
    g.window = { innerWidth }
    try {
      agentPageLeft()
    } finally {
      delete g.window
    }
  }

  test('on a phone the drawer makes way for what the link leads to, and leaves the focus to the page', () => {
    toggle!.focus()
    openAgentDrawer()
    active = null
    follow(767)
    expect(agentDrawerSnapshot().open).toBe(false)
    expect(active).toBeNull()
  })

  test('beside or over a part of the page it stays open', () => {
    openAgentDrawer()
    follow(768)
    expect(agentDrawerSnapshot().open).toBe(true)
  })
})

describe('SHL-6: no page of a phone begins behind the drawer', () => {
  const at = (innerWidth: number, pathname = '/list') => (g.window = { innerWidth, location: { pathname } })
  afterEach(() => {
    delete g.window
  })
  const seat = { top: 0, left: 0, width: 390, height: 600 }

  test.each([
    [390, false],
    [767, false],
    [768, true],
    [1440, true],
  ])('it was open last time, and the app starts at %i px', (width, isOpen) => {
    stored['nexgile.specs.agentDrawer'] = JSON.stringify({ open: true, width: 512 })
    at(width)
    resetAgentDrawer()
    expect(agentDrawerSnapshot()).toMatchObject({ open: isOpen, width: 512 })
  })

  test.each([
    [390, false],
    [768, true],
  ])('Back leads to another page at %i px', (width, isOpen) => {
    at(width, '/document')
    openAgentDrawer()
    at(width, '/list')
    agentWentBack()
    expect(agentDrawerSnapshot().open).toBe(isOpen)
  })

  test('Back to another place on the same page, or while it is closed, changes nothing', () => {
    at(390, '/document')
    openAgentDrawer()
    agentWentBack()
    expect(agentDrawerSnapshot().open).toBe(true)
    closeAgentDrawer({ restoreFocus: false })
    delete stored['nexgile.specs.agentDrawer']
    at(390, '/list')
    agentWentBack()
    expect(stored['nexgile.specs.agentDrawer']).toBeUndefined()
  })

  test.each([
    [390, false],
    [1440, true],
  ])('the page of a document goes, with the drawer in its panel or behind it, at %i px', (width, isOpen) => {
    for (const place of [seat, 'hidden'] as const) {
      at(width, '/document')
      openAgentDrawer()
      setAgentSeat(place)
      setAgentSeat(null)
      expect(agentDrawerSnapshot().open).toBe(isOpen)
    }
  })
})

describe('a question that is written for the page that opens', () => {
  const DOCUMENTS = '/o/lamps/specs/RL/s/basket'
  const at = (pathname: string) => (g.window = { innerWidth: 1440, location: { pathname } })
  const shows = (documentId: string) => setAgentTarget({ context: { kind: 'document', documentId }, label: documentId })
  /** Whether it has come true, a moment later. */
  const isTrue = async (promise: Promise<void>) => Promise.race([promise.then(() => true), new Promise<boolean>((done) => setTimeout(() => done(false), 5))])
  afterEach(() => {
    delete g.window
  })

  test('it waits until the page that opens has named its document; the one before does not count, nor does the list between them', async () => {
    at(`${DOCUMENTS}/requirements`)
    shows('requirements')
    const opens = whenDocumentOpens(`${DOCUMENTS}/tasks`)
    expect(await isTrue(opens)).toBe(false)
    at(`${DOCUMENTS}/tasks`)
    // the page before still stands there
    shows('requirements')
    expect(await isTrue(opens)).toBe(false)
    setAgentTarget(null)
    setAgentProject(project, itemsPage)
    expect(await isTrue(opens)).toBe(false)
    shows('tasks')
    expect(await isTrue(opens)).toBe(true)
  })

  test('on the page itself it waits for nothing, and while that page is still read for its document', async () => {
    at(`${DOCUMENTS}/tasks`)
    const reads = whenDocumentOpens(`${DOCUMENTS}/tasks`)
    expect(await isTrue(reads)).toBe(false)
    shows('tasks')
    expect(await isTrue(reads)).toBe(true)
    expect(await isTrue(whenDocumentOpens(`${DOCUMENTS}/tasks`))).toBe(true)
  })

  test('a page that never names one keeps nobody waiting', async () => {
    at('/list')
    const opens = whenDocumentOpens(`${DOCUMENTS}/tasks`, 20)
    expect(await isTrue(opens)).toBe(false)
    await opens
  })
})

describe('the chip and the context a question carries', () => {
  test("the page's own target wins over the frame's list page; without either, nothing", () => {
    expect(chipOf(agentDrawerSnapshot())).toBeNull()
    expect(questionContext(agentDrawerSnapshot())).toBeNull()
    setAgentProject(project, itemsPage)
    expect(chipOf(agentDrawerSnapshot())?.label).toBe('Work items')
    expect(questionContext(agentDrawerSnapshot())).toEqual({ kind: 'page', page: 'items' })
    // a page's target, set before the frame's effect ran (descendants' effects run first), is kept
    resetAgentDrawer()
    const s = { frame: itemsPage, target: item, removed: null }
    expect(chipOf(s)).toBe(item)
    expect(questionContext(s)).toEqual({ kind: 'workItem', itemId: ITEM })
  })

  test('removing the chip sends null until the person looks at something else; it can be put back', () => {
    const removed = { frame: itemsPage, target: item, removed: JSON.stringify(item.context) }
    expect(chipOf(removed)).toBeNull()
    expect(questionContext(removed)).toBeNull()
    // another target (another work item) is not the one removed
    const next: AgentTarget = { context: { kind: 'workItem', itemId: '01a2273d-97a2-7000-9e62-0000000000c2' }, label: 'AGT-8 Unlock' }
    expect(chipOf({ ...removed, target: next })).toBe(next)

    setAgentProject(project, itemsPage)
    removeAgentChip()
    expect(questionContext(agentDrawerSnapshot())).toBeNull()
    restoreAgentChip()
    expect(questionContext(agentDrawerSnapshot())).toEqual({ kind: 'page', page: 'items' })
  })

  test('another project or page keeps the open state; leaving the projects closes nothing but takes the project away', () => {
    setAgentProject(project, itemsPage)
    openAgentDrawer()
    setAgentProject({ ...project, projectId: '01a2273d-97a2-7000-9e62-000000000003', projectKey: 'OTH' }, { context: { kind: 'page', page: 'feedback' }, label: 'Feedback' })
    expect(agentDrawerSnapshot()).toMatchObject({ open: true, project: { projectKey: 'OTH' } })
    setAgentProject(null, null)
    expect(agentDrawerSnapshot()).toMatchObject({ open: true, project: null, frame: null })
  })

  test('the context as it is when the question is sent (the heading at the caret then)', () => {
    let heading = 'introduction'
    const target: AgentTarget = { context: { kind: 'document', documentId: DOC }, label: 'Login: Requirements', contextNow: () => ({ kind: 'document', documentId: DOC, headingId: heading }) }
    expect(questionContext({ frame: null, target, removed: null })).toEqual({ kind: 'document', documentId: DOC, headingId: 'introduction' })
    heading = 'requirement-2-lockout-timer'
    expect(questionContext({ frame: null, target, removed: null })).toEqual({ kind: 'document', documentId: DOC, headingId: 'requirement-2-lockout-timer' })
  })
})

describe('the shortcut', () => {
  const key = (over: Partial<KeyboardEvent>) => ({ code: 'KeyJ', key: 'j', altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, ...over }) as KeyboardEvent
  test('Alt+J, and ⌥J on a Mac (which types ∆): no other modifier, no other key', () => {
    expect(isAgentShortcut(key({ altKey: true }))).toBe(true)
    expect(isAgentShortcut(key({ altKey: true, key: '∆' }))).toBe(true)
    // a layout where the key in J's place is another letter, but j is typed with Alt
    expect(isAgentShortcut(key({ altKey: true, code: 'KeyY', key: 'j' }))).toBe(true)
    expect(isAgentShortcut(key({}))).toBe(false)
    expect(isAgentShortcut(key({ altKey: true, shiftKey: true }))).toBe(false)
    expect(isAgentShortcut(key({ altKey: true, ctrlKey: true }))).toBe(false)
    expect(isAgentShortcut(key({ altKey: true, metaKey: true }))).toBe(false)
    expect(isAgentShortcut(key({ ctrlKey: true, code: 'KeyL', key: 'l' }))).toBe(false)
    expect(isAgentShortcut(key({ altKey: true, code: 'KeyK', key: 'k' }))).toBe(false)
    expect([agentShortcutLabel(true), agentShortcutLabel(false)]).toEqual(['⌥J', 'Alt+J'])
  })

  test("the frame's tab as a list page: none for the Agent page", () => {
    const pages: string[] = ['specs', 'items', 'feedback', 'product', 'design', 'skills', 'knowledge', 'automations', 'history', 'settings']
    expect(pages.map(framePageOf) as Array<string | null>).toEqual(pages)
    // every list page the API takes (a tab added to the frame and to the API is named to the agent)
    expect([...AGENT_CHAT_CONTEXT_PAGES].sort() as string[]).toEqual([...pages].sort())
    expect([framePageOf('ask'), framePageOf(null), framePageOf('nope')]).toEqual([null, null, null])
  })
})

// ── the editor's target ──────────────────────────────────────────────────────────────────────────────────────────

const schema = specSchema('requirements')
const DOC_MD = ['# Requirements Document', '', '## Introduction', '', 'Sign in with a password.', '', '### Requirement 2: Lockout timer', '', 'Locks for 10 minutes.', '', '## !!!', '', 'No slug here.', ''].join('\n')

function fakeEditor(markdown: string, caret: (doc: EditorState['doc']) => number) {
  const doc = schema.nodeFromJSON(parseSpecMarkdown(markdown, 'requirements').doc)
  let state = EditorState.create({ schema, doc })
  state = state.apply(state.tr.setSelection(TextSelection.near(state.doc.resolve(caret(state.doc)))))
  return { isDestroyed: false, state, view: { dispatch() {}, focus() {} } } as unknown as Editor
}

/** The position just inside the first text block that contains `text`. */
function at(doc: EditorState['doc'], text: string): number {
  let found = -1
  doc.descendants((node, pos) => {
    if (found >= 0) return false
    if (node.isTextblock && node.textContent.includes(text)) found = pos + 1 + node.textContent.indexOf(text)
    return found < 0
  })
  if (found < 0) throw new Error(`no ${text}`)
  return found
}

describe("the editor's target", () => {
  test('the heading at the caret is the last one before it with a slug', () => {
    const editor = fakeEditor(DOC_MD, (d) => at(d, 'Locks for'))
    expect(headingSlugBefore(editor.state.doc, editor.state.selection.from)).toBe('requirement-2-lockout-timer')
    expect(headingSlugBefore(editor.state.doc, at(editor.state.doc, 'Sign in'))).toBe('introduction')
    // under a heading of punctuation only: the one before it
    expect(headingSlugBefore(editor.state.doc, at(editor.state.doc, 'No slug'))).toBe('requirement-2-lockout-timer')
    // in the first heading: that heading; before any heading: none
    expect(headingSlugBefore(editor.state.doc, 1)).toBe('requirements-document')
    const plain = fakeEditor('Before any heading.\n\n# Title\n', () => 1)
    expect(headingSlugBefore(plain.state.doc, 1)).toBeNull()
  })

  test("under a heading an earlier one shares (each requirement's Acceptance Criteria), it is the nearest above that a citation reaches", () => {
    const md = ['# Requirements', '', '### Requirement 1: Two steps', '', '#### Acceptance Criteria', '', 'First criterion.', '', '### Requirement 2: Lockout', '', '#### Acceptance Criteria', '', 'Second criterion.', ''].join('\n')
    const editor = fakeEditor(md, (d) => at(d, 'Second criterion'))
    // a citation's #acceptance-criteria would lead to Requirement 1's: the requirement's own heading does not
    expect(headingSlugBefore(editor.state.doc, editor.state.selection.from)).toBe('requirement-2-lockout')
    // under the first of them, that one
    expect(headingSlugBefore(editor.state.doc, at(editor.state.doc, 'First criterion'))).toBe('acceptance-criteria')
  })

  test('a selection goes with the question and shows, shortened, on the chip; the heading is read when it is sent', () => {
    const editor = fakeEditor(DOC_MD, (d) => at(d, 'Locks for'))
    const from = at(editor.state.doc, 'Locks')
    const live = { current: editor }
    const target = editorAgentTarget({ documentId: DOC, title: 'Login: Requirements', editor, selection: { from, to: from + 'Locks for 10'.length, text: 'Locks for 10' } }, live)
    expect(target.context).toEqual({ kind: 'document', documentId: DOC, selection: { exact: 'Locks for 10', suffix: ' minutes.' } })
    expect(target.label).toBe('Login: Requirements')
    expect(target.quote).toBe('Locks for 10')
    expect(target.quoteTooLong).toBeUndefined()
    expect(target.contextNow!()).toEqual({ kind: 'document', documentId: DOC, selection: { exact: 'Locks for 10', suffix: ' minutes.' }, headingId: 'requirement-2-lockout-timer' })
    // the editor gone: the context as it was
    live.current = { ...editor, isDestroyed: true } as Editor
    expect(target.contextNow!()).toEqual(target.context)
    // a citation of another document leaves the page
    expect(target.onCiteHere!({ kind: 'doc', documentId: OTHER_DOC, blockId: 'introduction', title: 'x', specSlug: null } as never)).toBe(false)
  })

  test('a passage over 2,000 characters does not go: the chip says so and the question carries the document only', () => {
    const long = `${'Word '.repeat(450)}end.`
    const editor = fakeEditor(`# Title\n\n${long}\n`, (d) => at(d, 'Word'))
    const from = at(editor.state.doc, 'Word')
    const target = editorAgentTarget({ documentId: DOC, title: 'Doc', editor, selection: { from, to: from + long.length, text: long } }, { current: editor })
    expect(target.context).toEqual({ kind: 'document', documentId: DOC })
    expect(target.quoteTooLong).toBe(true)
    expect(target.quote).toBeUndefined()
    // a blank selection, or none: the document alone, no quote and no warning
    const none = editorAgentTarget({ documentId: DOC, title: 'Doc', editor, selection: null }, { current: editor })
    expect(none.context).toEqual({ kind: 'document', documentId: DOC })
    expect([none.quote, none.quoteTooLong]).toEqual([undefined, undefined])
    const empty = editorAgentTarget({ documentId: DOC, title: 'Doc', editor, selection: { from, to: from, text: '' } }, { current: editor })
    expect(empty.context).toEqual({ kind: 'document', documentId: DOC })
  })

  test("AGT-3.2: the editor declares its document's skills (a requirements document's, a design's); without a kind, none", () => {
    const editor = fakeEditor('# Title\n\nText.\n', (d) => at(d, 'Text'))
    expect(editorAgentTarget({ documentId: DOC, title: 'Doc', kind: 'requirements', editor, selection: null }, { current: editor }).skills).toEqual(['requirements'])
    expect(editorAgentTarget({ documentId: DOC, title: 'Doc', kind: 'design', editor, selection: null }, { current: editor }).skills).toEqual(['design'])
    expect(editorAgentTarget({ documentId: DOC, title: 'Doc', kind: 'tasks', editor, selection: null }, { current: editor }).skills).toEqual(['work_items'])
    expect(editorAgentTarget({ documentId: DOC, title: 'Doc', kind: 'steering', editor, selection: null }, { current: editor }).skills).toEqual([])
    expect(editorAgentTarget({ documentId: DOC, title: 'Doc', editor, selection: null }, { current: editor }).skills).toBeUndefined()
  })

  test("the chip's quote: one line, at most 80 characters, never half an emoji", () => {
    expect(chipQuote('  two\n lines  ')).toBe('two lines')
    const long = 'a'.repeat(79) + '😀tail'
    expect(chipQuote(long)).toBe(`${'a'.repeat(79)}…`)
    expect(chipQuote('b'.repeat(80))).toBe('b'.repeat(80))
    expect(chipQuote('b'.repeat(81))).toBe(`${'b'.repeat(80)}…`)
  })
})

// ── as drawn ─────────────────────────────────────────────────────────────────────────────────────────────────────

const client = {
  async call() {
    return { items: [], nextCursor: null }
  },
  async events() {
    return new Response(new ReadableStream())
  },
} as unknown as ChatClient

describe('the drawer as drawn', () => {
  beforeAll(() => askAgentCode.load())

  test('nothing without a project or while closed', () => {
    expect(render(createElement(AgentDrawerHost, { client }))).toBe('')
    setAgentProject(project, itemsPage)
    expect(render(createElement(AgentDrawerHost, { client }))).toBe('')
  })

  test('open: a titled region with its close button, the shortcut, the resize edge and the chip with its ×', () => {
    setAgentProject(project, itemsPage)
    openAgentDrawer()
    const html = render(createElement(AgentDrawerHost, { client }))
    expect(html).toContain(`id="${AGENT_DRAWER_ID}"`)
    expect(html).toMatch(/<aside[^>]*aria-labelledby="([^"]+)"[\s\S]*<h2 id="\1"/)
    expect(html).toContain(`aria-label="${en('specs.agent.drawer.close')}"`)
    expect(html).toContain('role="separator"')
    expect(html).toContain(`aria-label="${en('specs.agent.drawer.resize')}"`)
    expect(html).toContain('aria-valuenow="400"')
    expect(html).toContain('data-agent-chip="page"')
    expect(html).toContain(`aria-label="${en('specs.agent.drawer.removeChip', { label: 'Work items' })}"`)
    // a full-screen sheet below 768 px, over the page from 768 px, beside it from 1280 px
    expect(html).toMatch(/<aside[^>]*class="fixed inset-0 [^"]*md:w-\[var\(--agent-drawer-w\)\][^"]*xl:sticky/)
    expect(textOf(html)).toContain(en('specs.agent.drawer.title'))
  })

  test('DOC-7: beside the specification, a new chat offers to write it to a person who may write', () => {
    const starters = (over: Partial<AgentProject>, frame: AgentTarget) => {
      resetAgentDrawer()
      setAgentProject({ ...project, ...over }, frame)
      openAgentDrawer()
      return (render(createElement(AgentDrawerHost, { client })).match(/data-spec-starter="/g) ?? []).length
    }
    const specsPage: AgentTarget = { context: { kind: 'page', page: 'specs' }, label: 'Specs' }
    expect(starters({ canWrite: true }, specsPage)).toBe(4)
    expect(starters({ canWrite: true }, itemsPage)).toBe(0)
    // a viewer asks, and is not offered what they cannot do
    expect(starters({ canWrite: false }, specsPage)).toBe(0)
  })

  test('in full depth the box of a new chat is at the lower end from the start, under the four offers; without the switch it follows them', () => {
    const before = flagsStore.isSetOn
    const drawn = (isOn: boolean) => {
      flagsStore.isSetOn = (_scope, key) => isOn && key === 'specs.full_depth'
      resetAgentDrawer()
      setAgentProject({ ...project, canWrite: true }, { context: { kind: 'page', page: 'specs' }, label: 'Specs' })
      openAgentDrawer()
      const html = render(createElement(AgentDrawerHost, { client }))
      return { html, dock: html.indexOf('data-chat-dock=""'), offers: html.lastIndexOf('data-spec-starter="'), box: html.indexOf('data-chat-question') }
    }
    try {
      const inDepth = drawn(true)
      expect(inDepth.offers).toBeGreaterThan(-1)
      expect(inDepth.dock).toBeGreaterThan(inDepth.offers)
      expect(inDepth.box).toBeGreaterThan(inDepth.dock)
      const asBefore = drawn(false)
      expect(asBefore.dock).toBe(-1)
      expect(asBefore.box).toBeGreaterThan(asBefore.offers)
    } finally {
      flagsStore.isSetOn = before
    }
  })

  test('the chip removed: the words say so and offer it back; a passage too long says why it is not sent', () => {
    setAgentProject(project, itemsPage)
    openAgentDrawer()
    removeAgentChip()
    let html = render(createElement(AgentDrawerHost, { client }))
    expect(html).toContain('data-agent-chip-none')
    expect(textOf(html)).toContain(en('specs.agent.drawer.noContext'))
    expect(textOf(html)).toContain(en('specs.agent.drawer.restoreChip', { label: 'Work items' }))
    restoreAgentChip()

    resetAgentDrawer()
    setAgentProject(project, null)
    openAgentDrawer()
    html = render(createElement(AgentDrawerHost, { client }))
    // no list page (and no target): no chip, and nothing to put back
    expect(html).toContain('data-agent-chip-none')
    expect(html).not.toContain('data-agent-chip-restore')
  })

  test('the editor tab: what moved where, with the shortcut, and Open the agent while the drawer is closed', () => {
    const closed = render(createElement(AgentDrawerTab))
    expect(textOf(closed)).toContain(en('specs.agent.drawer.tabNote', { keys: 'Alt+J' }).slice(0, 40))
    expect(closed).toContain('data-agent-drawer-open')
    openAgentDrawer()
    expect(render(createElement(AgentDrawerTab))).not.toContain('data-agent-drawer-open')
  })
})
