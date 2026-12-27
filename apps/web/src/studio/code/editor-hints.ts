/**
 * What fits here, inside the editor (STU-6): the list of fields, names and values while somebody types or presses Ctrl+Space, and what a
 * word means when the pointer rests on it or somebody presses Ctrl+Shift+Space. What is offered comes from `@nexgile/agent-spec/hints`.
 *
 * Nothing is written that the person did not take: a list that opened by itself never keeps Enter from making a new line behind a word
 * that is already whole.
 */
import { autocompletion, closeCompletion, insertCompletionText, pickedCompletion, selectedCompletion, startCompletion, type Completion, type CompletionContext, type CompletionResult } from '@codemirror/autocomplete'
import { Prec, StateEffect, StateField, type EditorState, type Extension } from '@codemirror/state'
import { EditorView, hoverTooltip, keymap, showTooltip, type Command, type Tooltip } from '@codemirror/view'
import type { About, Hint, Hints, HintType } from '@nexgile/agent-spec/hints'

/** Null: nothing is known about the place, or nothing can be found out now. Undefined: something else was asked for meanwhile, so this has no answer. */
export interface HintsSource {
  hintsAt(text: string, offset: number): Promise<Hints | null | undefined>
  /** `isAsked`: somebody pressed for it. A pointer that only rests on the word waits behind everything else. */
  aboutAt(text: string, offset: number, isAsked: boolean): Promise<About | null | undefined>
}

/** The words of `editor-words.ts` for what a value is. */
export const TYPE_WORDS: Readonly<Record<Exclude<HintType, 'any'>, string>> = {
  text: 'text', whole: 'whole number', decimal: 'decimal number', money: 'amount of money', date: 'date', time: 'date and time', boolean: 'yes or no', list: 'list', group: 'group of fields',
}
const typeWord = (state: EditorState, type: HintType | undefined) => (type === undefined || type === 'any' ? undefined : state.phrase(TYPE_WORDS[type]))

/** What stands beside the label. */
export function detailOf(state: EditorState, { title, type, isRequired, isOptional }: Hint): string {
  return [isRequired && state.phrase('needed'), title ?? typeWord(state, type), isOptional && state.phrase('may be missing')].filter(Boolean).join(' · ')
}

function words(title: string | undefined, about: string | undefined): HTMLElement {
  const both = document.createElement('div')
  for (const [text, name] of [[title, 'cm-about-title'], [about, 'cm-about']] as const) {
    if (!text) continue
    const part = both.appendChild(document.createElement('p'))
    part.className = name
    part.dir = 'auto'
    part.textContent = text
  }
  return both
}

/** Writes a hint, and asks for the next ones where it leads to some. */
const take = ({ label, insert = label, kind, goesOn }: Hint) => (view: EditorView, completion: Completion, from: number, to: number): void => {
  const next = view.state.sliceDoc(to, to + 1)
  const isCall = kind === 'function'
  const written = !isCall ? insert : next === '(' ? label : `${insert})`
  // Between the brackets of a function, and behind the one that closes a reference
  const by = isCall ? (next === '(' ? 1 : -1) : kind === 'reference' && next === '}' && insert === label ? 1 : 0
  view.dispatch({ ...insertCompletionText(view.state, written, from, to), annotations: pickedCompletion.of(completion) })
  if (by !== 0) view.dispatch({ selection: { anchor: view.state.selection.main.head + by } })
  if (goesOn) startCompletion(view)
}

/** What was asked for stays right while the word gets longer. */
const FIELD = /^[\w-]*$/
const VALUE = /^[\w./:+-]*$/

interface Offered extends Completion {
  hint: Hint
}

/** The hints as the list of CodeMirror shows them, in their order. */
export function resultOf(state: EditorState, { from, to, hints }: Hints, isAsked: boolean): CompletionResult | null {
  const isEmpty = from === state.selection.main.head
  // Somebody who has written no letter yet may want to begin the next line by hand
  const shown = isAsked || !isEmpty ? hints : hints.filter(({ insert }) => !insert?.startsWith('\n'))
  if (shown.length === 0) return null
  return {
    from, to,
    validFor: shown.every(({ kind }) => kind === 'field') ? FIELD : VALUE,
    options: shown.map((hint, index): Offered => ({
      hint, label: hint.label, detail: detailOf(state, hint), sortText: String(index).padStart(6, '0'), boost: hint.isBest ? 20 : hint.isRequired ? 10 : 0,
      ...(hint.about && { info: () => words(undefined, hint.about) }),
      apply: take(hint),
    })),
  }
}

/** Behind these a list opens by itself, and behind each letter. */
const OPENS = /[\w-]$|\$\{\s*$|[:-] $|["'.(]$/

function complete(source: () => HintsSource) {
  return async (context: CompletionContext): Promise<CompletionResult | null> => {
    const { state, pos, explicit, view } = context
    if (state.readOnly || (!explicit && !OPENS.test(state.sliceDoc(Math.max(0, pos - 40), pos)))) return null
    const found = await source().hintsAt(state.doc.toString(), pos)
    const result = found && resultOf(state, found, explicit)
    // Somebody would wait for the list
    if (!result && found !== undefined && explicit && view && !context.aborted) answer(view, state.phrase('Nothing to offer here'))
    return result ?? null
  }
}

/** Enter behind a word that is already whole makes a new line, although the list still shows that word. */
const enterBehindWhole: Command = (view) => {
  const option = selectedCompletion(view.state) as Offered | null
  if (!option || option.hint.goesOn || (option.hint.insert ?? option.label) !== option.label) return false
  const { head } = view.state.selection.main
  const line = view.state.doc.lineAt(head)
  if (head === line.to && line.text.endsWith(option.label)) closeCompletion(view)
  return false
}

// --- What a word means --------------------------------------------------------------------------------------------------------------------

const tooltipOf = (state: EditorState, { from, to, title, about, type }: About): Tooltip => {
  const what = typeWord(state, type)
  return { pos: from, end: to, above: true, create: () => ({ dom: words(what ? `${title} · ${what}` : title, about) }) }
}

const explain = StateEffect.define<Tooltip | null>()
/** What was asked with Ctrl+Shift+Space or with the button. It goes with the next move of the cursor. */
const explained = StateField.define<Tooltip | null>({
  create: () => null,
  update(shown, transaction) {
    for (const effect of transaction.effects) if (effect.is(explain)) return effect.value
    return transaction.docChanged || transaction.selection ? null : shown
  },
  provide: (field) => showTooltip.from(field),
})

/** Said and shown at the cursor, because whoever pressed a button and sees nothing takes it for broken. */
function answer(view: EditorView, text: string): void {
  const tooltip: Tooltip = { pos: view.state.selection.main.head, above: true, create: () => ({ dom: words(undefined, text) }) }
  view.dispatch({ effects: [explain.of(tooltip), EditorView.announce.of(text)] })
}

export function explainAtCursor(source: () => HintsSource): Command {
  return (view) => {
    const { state } = view
    void source().aboutAt(state.doc.toString(), state.selection.main.head, true).then((about) => {
      if (about === undefined || view.state.doc !== state.doc || !view.state.selection.eq(state.selection)) return
      if (!about) return answer(view, state.phrase('Nothing is known about this word'))
      const tooltip = tooltipOf(state, about)
      view.dispatch({ effects: [explain.of(tooltip), EditorView.announce.of([about.title, about.about].filter(Boolean).join('. '))] })
    })
    return true
  }
}
const closeExplained: Command = (view) => {
  if (view.state.field(explained) === null) return false
  view.dispatch({ effects: explain.of(null) })
  return true
}

const theme = EditorView.theme({
  '.cm-tooltip.cm-tooltip-autocomplete > ul': { minWidth: 'min(16rem, 90vw)', maxWidth: 'min(40rem, 90vw)', maxHeight: '18em', fontFamily: 'var(--font-mono)' },
  '.cm-tooltip.cm-tooltip-autocomplete > ul > li': { display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: '1.5em', minHeight: '24px', padding: '3px 10px 3px 7px', borderInlineStart: '3px solid transparent', lineHeight: '1.4' },
  '.cm-tooltip.cm-tooltip-autocomplete > ul > li[aria-selected]': { color: 'var(--text)', backgroundColor: 'var(--fill-selected)', borderInlineStartColor: 'var(--accent-solid)' },
  '.cm-completionLabel': { flexShrink: '0', maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis' },
  '.cm-completionMatchedText': { textDecoration: 'none', fontWeight: '700' },
  '.cm-completionDetail': { minWidth: '0', marginLeft: '0', overflow: 'hidden', textOverflow: 'ellipsis', color: 'var(--text-secondary)', fontFamily: 'var(--font-sans)', fontStyle: 'normal' },
  '.cm-tooltip.cm-completionInfo': { padding: '6px 10px', whiteSpace: 'normal' },
  '.cm-about, .cm-about-title': { padding: '0 10px', overflowWrap: 'anywhere' },
  '.cm-about:only-child': { paddingBlock: '6px' },
  '.cm-completionInfo .cm-about': { padding: '0' },
  '.cm-about-title': { paddingTop: '6px', fontWeight: '600' },
  '.cm-about-title:last-child, .cm-about-title + .cm-about': { paddingBottom: '6px' },
})

/** `source` is asked at each question, so that it can know the newest files. */
export const editorHints = (source: () => HintsSource): Extension => [
  Prec.highest(keymap.of([{ key: 'Enter', run: enterBehindWhole }])),
  autocompletion({ override: [complete(source)], icons: false }),
  explained,
  hoverTooltip(async (view, position) => {
    const about = await source().aboutAt(view.state.doc.toString(), position, false)
    return about && position >= about.from && position <= about.to ? tooltipOf(view.state, about) : null
  }, { hideOnChange: true }),
  keymap.of([{ key: 'Ctrl-Shift-Space', run: explainAtCursor(source) }, { key: 'Escape', run: closeExplained }]),
  EditorView.domEventHandlers({ blur: (_, view) => { closeExplained(view) } }),
  theme,
]
