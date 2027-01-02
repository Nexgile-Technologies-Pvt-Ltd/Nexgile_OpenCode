/**
 * The editor of one file at a time (STU-6), made with CodeMirror. It keeps the undo steps, the selection and the scroll place of each file
 * while the page is open.
 *
 * The text belongs to the person who types: what comes from outside, such as a save that brought in somebody else's change, is put in as the
 * smallest difference, so that the cursor stays, and undoing never takes it back.
 *
 * With the keyboard: Tab indents, unless the person switched that off. F8 goes to the next finding. Ctrl+Space shows what fits here, and
 * Ctrl+Shift+Space what the word at the cursor means. Escape first closes what is open in the editor, and then leaves it.
 */
import { forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { closeBrackets, closeBracketsKeymap, startCompletion } from '@codemirror/autocomplete'
import { defaultKeymap, history, historyKeymap, indentWithTab, redo, redoDepth, undo, undoDepth } from '@codemirror/commands'
import { bracketMatching, foldGutter, foldKeymap, indentOnInput } from '@codemirror/language'
import { highlightSelectionMatches, search, searchKeymap } from '@codemirror/search'
import { Annotation, Compartment, EditorState, Prec, Transaction, type Extension, type StateEffect } from '@codemirror/state'
import { drawSelection, EditorView, highlightActiveLine, highlightActiveLineGutter, highlightSpecialChars, keymap, lineNumbers } from '@codemirror/view'
import type { Finding } from '@nexgile/agent-spec/check'
import type { Undecided } from '@nexgile/agent-spec/merge'
import { editorFindings, showFindings } from './editor-findings'
import { editorHints, explainAtCursor, type HintsSource } from './editor-hints'
import { decided, editorPlaces, placesIn, setPlaces } from './editor-places'
import { wordsOfEditor } from './editor-words'
import { isFindInFiles } from './keys'
import { highlighting, indentOf, languageOf } from './languages'
import { samePlaces, Told } from './told'

/**
 * Signs without a picture that the editor does not mark by itself: letters of tags (but for the flags of England, Scotland and Wales, which
 * are made of them), fillers, and marks of direction. `@nexgile/agent-spec/signs` has the whole rule, and the check says where one stands.
 */
const MORE_UNSEEN = /(?<!\u{1f3f4}[\u{e0000}-\u{e007f}]*)[\u{e0000}-\u{e007f}]|[\u115f\u1160\u180e\u202a-\u202c\u2060-\u2065\u2068\u206a-\u206f\u2800\u3164\uffa0\ue000-\uf8ff]/u

/** A change that no person typed here. */
const fromOutside = Annotation.define<boolean>()
/** The page hears of typed letters at most this often, and at the latest this long after the last one. */
const TELL_AFTER_MS = 150

const theme = EditorView.theme({
  '&': { height: '100%', color: 'var(--text)', backgroundColor: 'var(--surface-paper)', fontSize: 'var(--fs-label-sm)' },
  '&.cm-focused': { outline: 'none' },
  // Two characters that melt into one would hide what the file says
  '.cm-scroller': { fontFamily: 'var(--font-mono)', fontVariantLigatures: 'none', lineHeight: '1.6', overflow: 'auto' },
  '.cm-content': { caretColor: 'var(--text)', padding: '8px 0' },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--text)' },
  '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection': { backgroundColor: 'var(--selection)' },
  '.cm-gutters': { color: 'var(--text-tertiary)', backgroundColor: 'var(--surface-paper)', borderRight: '1px solid var(--border-subtle)' },
  '.cm-activeLine, .cm-activeLineGutter': { backgroundColor: 'var(--fill-hover)' },
  '.cm-activeLineGutter': { color: 'var(--text)' },
  '.cm-selectionMatch': { backgroundColor: 'var(--info-tint)' },
  '&.cm-focused .cm-matchingBracket': { backgroundColor: 'var(--accent-tint-strong)' },
  '&.cm-focused .cm-nonmatchingBracket': { backgroundColor: 'var(--destructive-tint)' },
  '.cm-foldPlaceholder': { color: 'var(--text-secondary)', backgroundColor: 'var(--fill-hover)', border: '1px solid var(--border)' },
  '.cm-specialChar': { color: 'var(--destructive-text)' },
  '.cm-panels': { color: 'var(--text)', backgroundColor: 'var(--surface-navigator)', borderColor: 'var(--border)' },
  '.cm-panels.cm-panels-top': { borderBottom: '1px solid var(--border)' },
  '.cm-panel.cm-search': { padding: '6px 32px 6px 8px', display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px', fontFamily: 'var(--font-sans)' },
  '.cm-panel.cm-search br': { flexBasis: '100%', height: '0', content: '""' },
  '.cm-panel.cm-search input, .cm-panel.cm-search button, .cm-panel.cm-search label': { margin: '0', fontSize: 'var(--fs-label-sm)' },
  '.cm-panel.cm-search label': { display: 'inline-flex', alignItems: 'center', gap: '4px', minHeight: '28px' },
  '.cm-panel.cm-search input[type=checkbox]': { width: '16px', height: '16px', accentColor: 'var(--accent-solid)' },
  '.cm-panel.cm-search [name=close]': { width: '28px', height: '28px', top: '4px', insetInlineEnd: '4px', fontSize: '1.125rem' },
  '.cm-textfield': { minHeight: '28px', padding: '2px 8px', color: 'var(--text)', backgroundColor: 'var(--surface-paper)', border: '1px solid var(--border-control)', borderRadius: '6px' },
  '.cm-button': { minHeight: '28px', padding: '2px 10px', color: 'var(--text)', background: 'var(--surface-paper)', border: '1px solid var(--border-control)', borderRadius: '6px' },
  '.cm-tooltip': { maxWidth: 'min(32rem, 90vw)', color: 'var(--text)', backgroundColor: 'var(--surface-raised)', border: '1px solid var(--border)', borderRadius: '6px', fontFamily: 'var(--font-sans)', fontSize: 'var(--fs-label-sm)' },
  '.cm-searchMatch': { backgroundColor: 'var(--info-tint)', outline: '1px solid var(--info-border)' },
  '.cm-searchMatch.cm-searchMatch-selected': { backgroundColor: 'var(--selection)' },
})

/** The two weights of the editor's letters (packages/ui's fonts.css). */
const WEIGHTS = [400, 500]
/** Two that say nothing. With the other one the editor measures its lines again. The page keeps every theme that it ever had, so none is made for that. */
const measuring = new Compartment()
const [SAYS_NOTHING, NOR_THIS] = [EditorView.theme({}), EditorView.theme({})]
/**
 * Measures the lines once the letters of this text are there: with other letters a long line breaks elsewhere, and until the editor knows, a
 * click lands in the wrong line. It waits by itself only for letters that were already on their way when it was made, which Safari's are not.
 */
async function measureWithLetters(editor: EditorView, text: string, isWanted: () => boolean): Promise<void> {
  const { fontSize, fontFamily } = getComputedStyle(editor.contentDOM)
  await Promise.allSettled(WEIGHTS.map((weight) => document.fonts.load(`${weight} ${fontSize} ${fontFamily}`, text)))
  if (isWanted()) editor.dispatch({ effects: measuring.reconfigure(measuring.get(editor.state) === SAYS_NOTHING ? NOR_THIS : SAYS_NOTHING) })
}

export interface EditorProps {
  path: string
  text: string
  /** Where somebody else changed the same, until the person has decided. */
  places: readonly Undecided[]
  readOnly: boolean
  /** What a screen reader calls the text, and the element that explains its keys. */
  label: string
  describedBy: string
  /** What the check found in this file, and the text that it read. Null: it has not read this file yet. */
  findings: { text: string; found: readonly Finding[] } | null
  /** What fits at a place, for the file that is open. */
  hints: HintsSource
  /** Tab goes to the next part of the page instead of indenting. */
  tabMovesOn: boolean
  /** A long line goes on to the right in place of below: in a narrow place, the shape of the code would be lost. */
  isNarrow?: boolean
  onText(path: string, text: string, places: readonly Undecided[]): void
  /** Escape was pressed, and nothing in the editor needed it. */
  onLeave(): void
  onPlace(place: EditorPlace): void
}

/** Where the cursor is, and what the buttons beside the text can do there. */
export interface EditorPlace {
  line: number
  column: number
  canUndo: boolean
  canRedo: boolean
}
export type EditorCommand = 'undo' | 'redo' | 'fits' | 'about'
export interface EditorLine {
  number: number
  text: string
}

export interface EditorHandle {
  /** Tells what was typed in this moment. */
  flush(): void
  focus(): void
  /** Another text for the whole file, as if the person had typed it, so that they can undo it. */
  replace(text: string): void
  /** One of the places is decided: with the words of the other person, or with what stands there. */
  decide(index: number, takeTheirs: boolean): void
  /** Puts the cursor at the beginning of a line, in the middle of the window, or selects words of the line. */
  goTo(line: number, words?: { at: number; length: number }): void
  /** What the keys do, for whoever has none. Returns the line in which the cursor is then: after Undo it is the one that has changed. */
  press(command: EditorCommand): EditorLine
}

/** So long after a press in the text a focus still comes from it, also from a long one on a phone. */
const PRESS_MS = 1500

/**
 * Whoever comes back to the text with the keys is where they were. While the focus is somewhere else, the editor may make its lines anew,
 * and the browser then leaves its own cursor behind the last of them. The editor sometimes took that for a choice of the person, and they
 * were at the end of the file. A press with a mouse or a finger says itself where the cursor goes.
 */
function placeAfterKeys(): Extension {
  let pressed = -Infinity
  return EditorView.domEventObservers({
    pointerdown: () => { pressed = performance.now() },
    blur: () => { pressed = -Infinity },
    // It has the focus already: this only puts the browser's cursor where the editor's is
    focus: (_, view) => { if (performance.now() - pressed > PRESS_MS) view.focus() },
  })
}

/** The part that is different, so that everything else in the editor stays where it is. */
export function smallestChange(from: string, to: string): { from: number; to: number; insert: string } {
  let start = 0
  const most = Math.min(from.length, to.length)
  while (start < most && from.charCodeAt(start) === to.charCodeAt(start)) start++
  let end = 0
  while (end < most - start && from.charCodeAt(from.length - 1 - end) === to.charCodeAt(to.length - 1 - end)) end++
  return { from: start, to: from.length - end, insert: to.slice(start, to.length - end) }
}

export const Editor = forwardRef<EditorHandle, EditorProps>(function Editor(props, ref) {
  const { path, text, places, readOnly, label, describedBy, findings, tabMovesOn, isNarrow = false } = props
  const { t, i18n } = useTranslation()
  const place = useRef<HTMLDivElement>(null)
  const view = useRef<EditorView | null>(null)
  const now = useRef(props)
  now.current = props
  /** What the page knows of each file: the text it gave, or the last one it was told. */
  const known = useRef(new Map<string, { text: string; places: readonly Undecided[] }>())
  const told = useRef(new Told())
  const left = useRef(new Map<string, { state: EditorState; scroll: StateEffect<unknown> }>())
  const shown = useRef(path)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const changing = useRef(new Compartment()).current

  const tell = useRef(() => {
    const { state } = view.current!
    const [text, places] = [state.doc.toString(), placesIn(state)]
    const before = known.current.get(shown.current)
    if (before?.text === text && before.places === places) return false
    known.current.set(shown.current, { text, places })
    told.current.tell(text, places)
    now.current.onText(shown.current, text, places)
    return true
  }).current
  const flush = useRef(() => {
    if (timer.current === null) return
    clearTimeout(timer.current)
    timer.current = null
    tell()
  }).current
  const typed = useRef(() => {
    if (timer.current !== null) return
    tell()
    const again = () => { timer.current = tell() ? setTimeout(again, TELL_AFTER_MS) : null }
    timer.current = setTimeout(again, TELL_AFTER_MS)
  }).current

  /** What can be different the next time that a file is shown. */
  const settings = (): Extension => [
    EditorState.readOnly.of(readOnly),
    // Focusable without it, but the checks for accessibility do not know that of an editable element
    EditorView.contentAttributes.of({ tabindex: '0', 'aria-label': label, 'aria-describedby': describedBy, 'data-code-text': path, ...(readOnly && { 'aria-readonly': 'true' }) }),
    EditorState.phrases.of(wordsOfEditor(t)),
    tabMovesOn ? [] : keymap.of([indentWithTab]),
  ]
  const stateOf = (doc: string, places: readonly Undecided[]): EditorState => EditorState.create({
    doc,
    extensions: [
      changing.of(settings()),
      // A lone carriage return is a character of the file, and is shown as one. What is pasted has the line ends of its own system.
      EditorState.lineSeparator.of('\n'),
      EditorView.clipboardInputFilter.of((pasted) => pasted.replace(/\r\n?/g, '\n')),
      indentOf(path),
      isNarrow ? [] : EditorView.lineWrapping,
      lineNumbers(), foldGutter(), highlightActiveLineGutter(), highlightActiveLine(), highlightSpecialChars({ addSpecialChars: MORE_UNSEEN }), highlightSelectionMatches(),
      history(), drawSelection(), indentOnInput(), bracketMatching(), closeBrackets(), search({ top: true }),
      languageOf(path), highlighting, editorFindings, editorPlaces(places), editorHints(() => now.current.hints), theme, measuring.of([]),
      // The page looks in all files. With Caps Lock the editor would take the same keys for Ctrl+F.
      Prec.highest(EditorView.domEventHandlers({ keydown: isFindInFiles })),
      keymap.of([...closeBracketsKeymap, ...defaultKeymap, ...searchKeymap, ...historyKeymap, ...foldKeymap]),
      Prec.lowest(keymap.of([{ key: 'Escape', run: () => { flush(); now.current.onLeave(); return true } }])),
      EditorView.domEventHandlers({ blur: () => { flush() } }),
      placeAfterKeys(),
      EditorView.updateListener.of((update) => {
        if ((update.docChanged || placesIn(update.state) !== placesIn(update.startState)) && !update.transactions.some((one) => one.annotation(fromOutside))) typed()
        if (update.docChanged || update.selectionSet) tellPlace(update.state)
      }),
    ],
  })
  const tellPlace = (state: EditorState) => {
    const { head } = state.selection.main
    const line = state.doc.lineAt(head)
    now.current.onPlace({ line: line.number, column: [...line.text.slice(0, head - line.from)].length + 1, canUndo: undoDepth(state) > 0, canRedo: redoDepth(state) > 0 })
  }

  useLayoutEffect(() => {
    const editor = new EditorView({ parent: place.current!, state: stateOf(text, places) })
    view.current = editor
    known.current.set(path, { text, places })
    tellPlace(editor.state)
    return () => {
      flush()
      editor.destroy()
      view.current = null
    }
    // One editor for the life of the page: the effects below bring it what is new
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useLayoutEffect(() => {
    const editor = view.current!
    if (shown.current === path) return
    flush()
    left.current.set(shown.current, { state: editor.state, scroll: editor.scrollSnapshot() })
    shown.current = path
    told.current.clear()
    const before = left.current.get(path)
    if (!before) known.current.set(path, { text, places })
    editor.setState(before?.state ?? stateOf(text, places))
    if (before) editor.dispatch({ effects: before.scroll })
    tellPlace(editor.state)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path])

  useLayoutEffect(() => {
    const editor = view.current!
    if (told.current.isOlder(text, places)) return
    const before = known.current.get(path)
    // What was typed since may not have been told yet: only another text or other places change something in the editor
    if (before?.text === text && samePlaces(before.places, places)) return
    known.current.set(path, { text, places })
    const typed = editor.state.doc.toString()
    editor.dispatch({ ...(typed !== text && { changes: smallestChange(typed, text) }), effects: setPlaces.of(places), annotations: [fromOutside.of(true), Transaction.addToHistory.of(false)] })
  }, [path, text, places])

  useEffect(() => {
    let isShown = true
    const editor = view.current!
    void measureWithLetters(editor, editor.state.doc.toString(), () => isShown)
    return () => { isShown = false }
  }, [path])

  useEffect(() => {
    const editor = view.current!
    // Of a text that is not here any more: the editor has moved the old marks with the text, and the next answer is on its way
    if (findings?.text === editor.state.doc.toString()) editor.dispatch(showFindings(editor.state, findings.found))
  }, [path, findings])

  useEffect(() => {
    view.current!.dispatch({ effects: changing.reconfigure(settings()) })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, readOnly, label, describedBy, tabMovesOn, i18n.language])

  useImperativeHandle(ref, () => ({
    flush,
    focus: () => view.current!.focus(),
    replace(text) {
      const editor = view.current!
      editor.dispatch({ changes: smallestChange(editor.state.doc.toString(), text), userEvent: 'input' })
      flush()
    },
    decide(index, takeTheirs) {
      const editor = view.current!
      if (placesIn(editor.state)[index]) editor.dispatch(decided(editor.state, index, takeTheirs))
      flush()
    },
    goTo(line, words) {
      const editor = view.current!
      const { from, to } = editor.state.doc.line(Math.min(Math.max(1, line), editor.state.doc.lines))
      const anchor = Math.min(from + (words?.at ?? 0), to)
      editor.dispatch({ selection: { anchor, head: Math.min(anchor + (words?.length ?? 0), editor.state.doc.length) }, effects: EditorView.scrollIntoView(anchor, { y: 'center' }) })
    },
    press(command) {
      const editor = view.current!
      if (command === 'undo') undo(editor)
      else if (command === 'redo') redo(editor)
      else {
        // The arrows go through the list, and both go away when the text loses the focus
        editor.focus()
        void (command === 'fits' ? startCompletion(editor) : explainAtCursor(() => now.current.hints)(editor))
      }
      const { number, text } = editor.state.doc.lineAt(editor.state.selection.main.head)
      return { number, text }
    },
  }), [flush])

  return <div ref={place} className="min-h-0 min-w-0 flex-1 overflow-hidden" dir="ltr" data-code-editor="" />
})
