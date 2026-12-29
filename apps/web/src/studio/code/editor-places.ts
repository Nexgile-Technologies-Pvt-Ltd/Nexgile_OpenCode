/**
 * The places of a text that a person still has to decide about, because somebody else changed the same (STU-6). The words that stand
 * there are the person's own. They are marked, the place moves with the text around it, and undoing a decision brings the place back.
 */
import { invertedEffects, isolateHistory } from '@codemirror/commands'
import { StateEffect, StateField, type ChangeDesc, type EditorState, type Extension, type Range, type TransactionSpec } from '@codemirror/state'
import { Decoration, EditorView, type DecorationSet } from '@codemirror/view'
import type { Undecided } from '@nexgile/agent-spec/merge'

export const NO_PLACES: readonly Undecided[] = []

/** What is written at the beginning of a place belongs to it, and what is written behind its last line does not. */
const moved = (places: readonly Undecided[], changes: ChangeDesc): readonly Undecided[] => places.map((place) => ({ ...place, from: changes.mapPos(place.from, -1), to: changes.mapPos(place.to, -1) }))

export const setPlaces = StateEffect.define<readonly Undecided[]>({ map: moved })

const field = StateField.define<readonly Undecided[]>({
  create: () => NO_PLACES,
  update(places, transaction) {
    let next = transaction.docChanged && places.length > 0 ? moved(places, transaction.changes) : places
    for (const effect of transaction.effects) if (effect.is(setPlaces)) next = effect.value
    return next.length === 0 ? NO_PLACES : next
  },
})
/** The same object until something about them is different. */
export const placesIn = (state: EditorState): readonly Undecided[] => state.field(field)

const [line, gone] = [Decoration.line({ class: 'cm-undecided' }), Decoration.line({ class: 'cm-undecided-gone' })]
function marks(state: EditorState): DecorationSet {
  const found: Range<Decoration>[] = []
  for (const { from, to } of placesIn(state)) {
    // Nothing of the person stands there: a rule above the next line
    if (from === to) found.push(gone.range(state.doc.lineAt(from).from))
    for (let at = from; at < to; at = state.doc.lineAt(at).to + 1) found.push(line.range(state.doc.lineAt(at).from))
  }
  return Decoration.set(found, true)
}

/** One place is decided: the other person's words are written there, or the text stays. */
export function decided(state: EditorState, index: number, takeTheirs: boolean): TransactionSpec {
  const places = placesIn(state)
  const { from, to, theirs } = places[index]!
  const changes = state.changes(takeTheirs ? { from, to, insert: theirs } : [])
  return { changes, effects: setPlaces.of(moved(places.filter((_, at) => at !== index), changes)), annotations: isolateHistory.of('full'), userEvent: 'input.decide' }
}

/** One for all editors: the browser keeps the rules of each theme for as long as the page is open. */
const theme = EditorView.theme({
  // A bar at the beginning of the line, which moves no letter
  '.cm-undecided': { background: 'linear-gradient(var(--info-solid), var(--info-solid)) left / 3px 100% no-repeat var(--info-tint)' },
  '.cm-undecided-gone': { borderTop: '2px solid var(--info-solid)' },
})

export const editorPlaces = (places: readonly Undecided[]): Extension => [
  field.init(() => places),
  EditorView.decorations.compute([field, 'doc'], marks),
  invertedEffects.of(({ startState }) => (placesIn(startState).length > 0 ? [setPlaces.of(placesIn(startState))] : [])),
  theme,
]
