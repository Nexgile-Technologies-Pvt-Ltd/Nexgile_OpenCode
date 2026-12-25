/**
 * The findings of the check inside the editor (STU-6): a line under the place, a mark beside the number of the line, and the words when the
 * pointer rests on one of them. F8 goes to the next one, and Shift+F8 to the one before.
 */
import { forEachDiagnostic, lintGutter, setDiagnostics, type Diagnostic } from '@codemirror/lint'
import type { EditorState, Extension, Text, TransactionSpec } from '@codemirror/state'
import { EditorView, keymap, type Command } from '@codemirror/view'
import type { Finding } from '@nexgile/agent-spec/check'

/** Where a finding stands in the text. One about the whole file stands in its first line. */
export function rangeOf(doc: Text, { line = 1, column }: Pick<Finding, 'line' | 'column'>): { from: number; to: number } {
  const { from, text } = doc.line(Math.min(Math.max(1, line), doc.lines))
  // The column counts characters as a person does, and the editor counts the halves of an emoji
  const at = column === undefined ? Infinity : [...text].slice(0, column - 1).join('').length
  const to = text.trimEnd().length
  // Without a column, or with one behind the words, it is the whole line
  const start = at < to ? at : Math.min(to, text.length - text.trimStart().length)
  return { from: from + start, to: from + to }
}

function words({ message, fix }: Finding): HTMLElement {
  const both = document.createElement('div')
  for (const [text, name] of [[message, 'cm-finding'], [fix, 'cm-finding-fix']] as const) {
    if (!text) continue
    const part = both.appendChild(document.createElement('p'))
    part.className = name
    part.dir = 'auto'
    part.textContent = text
  }
  return both
}

export const showFindings = (state: EditorState, findings: readonly Finding[]): TransactionSpec => setDiagnostics(state, findings.map((finding): Diagnostic => ({
  ...rangeOf(state.doc, finding), severity: finding.severity, message: `${finding.message} ${finding.fix}`.trim(), renderMessage: () => words(finding),
})))

const theme = EditorView.theme({
  '.cm-lintRange': { backgroundImage: 'none', paddingBottom: '0', textDecorationLine: 'underline', textDecorationStyle: 'wavy', textDecorationSkipInk: 'none', textUnderlineOffset: '3px' },
  '.cm-lintRange-error': { textDecorationColor: 'var(--destructive)' },
  '.cm-lintRange-warning': { textDecorationColor: 'var(--info-solid)', textDecorationStyle: 'dotted' },
  '.cm-lintRange-active': { backgroundColor: 'var(--fill-selected)' },
  '.cm-gutter-lint': { width: '1.25em' },
  // The shape says the same as the color
  '.cm-lint-marker': { width: '0.6em', height: '0.6em', margin: '0.4em auto 0' },
  '.cm-lint-marker-error': { content: 'none', borderRadius: '50%', backgroundColor: 'var(--destructive)' },
  '.cm-lint-marker-warning': { content: 'none', border: '2px solid var(--info-solid)', transform: 'rotate(45deg)' },
  '.cm-tooltip': { maxWidth: 'min(32rem, 90vw)', color: 'var(--text)', backgroundColor: 'var(--surface-raised)', border: '1px solid var(--border)', borderRadius: '6px', fontFamily: 'var(--font-sans)', fontSize: 'var(--fs-label-sm)' },
  '.cm-diagnostic': { padding: '6px 10px', marginLeft: '0', borderLeft: 'none', overflowWrap: 'anywhere' },
  '.cm-diagnostic + .cm-diagnostic': { borderTop: '1px solid var(--border-subtle)' },
  '.cm-finding-fix': { color: 'var(--text-secondary)' },
})

const goBy = (by: 1 | -1): Command => (view) => {
  const places: number[] = []
  forEachDiagnostic(view.state, (_, from) => places.push(from))
  places.sort((a, b) => a - b)
  const { head } = view.state.selection.main
  const next = by === 1 ? (places.find((at) => at > head) ?? places[0]) : (places.filter((at) => at < head).at(-1) ?? places.at(-1))
  if (next === undefined) return false
  view.dispatch({ selection: { anchor: next }, scrollIntoView: true })
  return true
}

export const editorFindings: Extension = [lintGutter(), theme, keymap.of([{ key: 'F8', run: goBy(1), shift: goBy(-1) }])]
