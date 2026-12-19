/**
 * SAG-09 step 8: a doc citation leads to its heading. `moveToHeading` puts the caret in the heading whose slug the
 * citation names; `followCitedHeading` does it for `#<slug>` once the heading arrives (the text comes after the
 * editor is ready), once, and gives up on a hash that is no slug or after its wait.
 */
import { describe, expect, test } from 'bun:test'
import type { Editor } from '@tiptap/core'
import { EditorState, type Transaction } from '@tiptap/pm/state'
import { parseSpecMarkdown, specSchema } from '@nexgile/spec-editor'
import { CITED_HEADING_WAIT_MS, followCitedHeading, headingPosition, moveToHeading, slugOfHash } from '../cited-heading'

const schema = specSchema('requirements')
const docOf = (markdown: string) => schema.nodeFromJSON(parseSpecMarkdown(markdown, 'requirements').doc)
const DOC = ['# Requirements Document', '', '## Introduction', '', 'Sign in.', '', '### Requirement 2: Lockout timer', '', 'Locks for 10 minutes.', ''].join('\n')

/** An editor as far as these functions use one: its state, dispatch, focus and update events. */
function fakeEditor(markdown: string) {
  let state = EditorState.create({ schema, doc: docOf(markdown) })
  const listeners = new Set<() => void>()
  const scrolled: number[] = []
  const elementScrolls: Array<{ pos: number; options: unknown }> = []
  const calls: string[] = []
  const editor = {
    isDestroyed: false,
    get state() {
      return state
    },
    view: {
      dispatch(tr: Transaction) {
        calls.push('dispatch')
        if (tr.scrolledIntoView) scrolled.push(tr.selection.from)
        state = state.apply(tr)
      },
      focus() {
        calls.push('focus')
      },
      /** The heading's element (WI-3: scrolled to itself when the editor is not focused). */
      nodeDOM(pos: number) {
        return { scrollIntoView: (options: unknown) => elementScrolls.push({ pos, options }) }
      },
    },
    on(_event: string, fn: () => void) {
      listeners.add(fn)
    },
    off(_event: string, fn: () => void) {
      listeners.delete(fn)
    },
    /** The collaboration server's text arriving. */
    load(next: string) {
      state = EditorState.create({ schema, doc: docOf(next) })
      for (const fn of [...listeners]) fn()
    },
    listeners,
    scrolled,
    elementScrolls,
    calls,
  }
  return editor
}

const asEditor = (e: ReturnType<typeof fakeEditor>) => e as unknown as Editor

describe('a heading by its slug', () => {
  test('the caret goes into the heading and it scrolls into view; an unknown slug changes nothing', () => {
    const e = fakeEditor(DOC)
    const at = headingPosition(e, 'requirement-2-lockout-timer')
    expect(at).not.toBeNull()
    expect(moveToHeading(asEditor(e), 'requirement-2-lockout-timer')).toBe(true)
    expect(e.state.selection.$from.parent.textContent).toBe('Requirement 2: Lockout timer')
    expect(e.scrolled).toHaveLength(1)
    // not focused: the heading's element is scrolled to as well (ProseMirror scrolls only a focused editor)
    expect(e.elementScrolls).toEqual([{ pos: at!, options: { block: 'start' } }])
    e.calls.length = 0
    expect(moveToHeading(asEditor(e), 'requirement-2-lockout-timer', { focus: true })).toBe(true)
    // AGT-1: focused before the move, so ProseMirror scrolls (a chip in the agent drawer has the focus when pressed)
    expect(e.calls).toEqual(['focus', 'dispatch'])
    expect(e.elementScrolls).toHaveLength(1)
    expect(e.scrolled).toHaveLength(2)
    expect(moveToHeading(asEditor(e), 'requirement-9')).toBe(false)
    expect(e.scrolled).toHaveLength(2)
    expect(e.elementScrolls).toHaveLength(1)
  })

  test("a hash is a slug only when it is one: letters, digits and dashes, at most 100", () => {
    expect(slugOfHash('#requirement-2-lockout-timer')).toBe('requirement-2-lockout-timer')
    expect(slugOfHash('#%C3%A9tape-1')).toBe('étape-1')
    expect(slugOfHash('requirement-2')).toBeNull()
    expect(slugOfHash('#')).toBeNull()
    expect(slugOfHash('#a b')).toBeNull()
    expect(slugOfHash('#-a')).toBeNull()
    expect(slugOfHash('#%E0%A4%A')).toBeNull()
    expect(slugOfHash(`#${'a'.repeat(101)}`)).toBeNull()
  })
})

describe('an address with #<slug>', () => {
  test('goes to the heading once it arrives, then stops listening', () => {
    const e = fakeEditor('# Requirements Document\n')
    const timers: Array<() => void> = []
    let cleared = 0
    followCitedHeading(asEditor(e), '#requirement-2-lockout-timer', { set: (fn) => timers.push(fn), clear: () => cleared++ })
    expect(e.scrolled).toHaveLength(0)
    expect(e.listeners.size).toBe(1)
    e.load(DOC)
    expect(e.scrolled).toHaveLength(1)
    expect(e.listeners.size).toBe(0)
    expect(cleared).toBe(1)
    // later edits never move the caret again
    e.load(DOC)
    expect(e.scrolled).toHaveLength(1)
  })

  test('a heading already there is gone to at once; no hash or a heading that never comes: nothing, and it gives up', () => {
    const here = fakeEditor(DOC)
    followCitedHeading(asEditor(here), '#requirement-2-lockout-timer')
    expect(here.scrolled).toHaveLength(1)
    expect(here.listeners.size).toBe(0)

    const none = fakeEditor(DOC)
    followCitedHeading(asEditor(none), '')
    expect(none.listeners.size).toBe(0)

    const never = fakeEditor(DOC)
    let giveUp: (() => void) | null = null
    let waited = 0
    followCitedHeading(asEditor(never), '#requirement-9', { set: (fn, ms) => ((giveUp = fn), (waited = ms)), clear: () => {} })
    expect(never.listeners.size).toBe(1)
    expect(waited).toBe(CITED_HEADING_WAIT_MS)
    giveUp!()
    expect(never.listeners.size).toBe(0)
    never.load(DOC.replace('Lockout timer', 'Nine'))
    expect(never.scrolled).toHaveLength(0)
  })

  test('the stop it returns ends the wait (the page closed)', () => {
    const e = fakeEditor('# Requirements Document\n')
    const stop = followCitedHeading(asEditor(e), '#requirement-2-lockout-timer', { set: () => 1, clear: () => {} })
    stop()
    e.load(DOC)
    expect(e.scrolled).toHaveLength(0)
  })
})
