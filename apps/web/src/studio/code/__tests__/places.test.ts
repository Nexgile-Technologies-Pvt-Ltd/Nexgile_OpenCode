/** The places that a person still has to decide, inside the editor: they move with the text, and undoing brings one back. */
import { describe, expect, test } from 'bun:test'
import { history, redo, undo } from '@codemirror/commands'
import { EditorState, type TransactionSpec } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import type { Undecided } from '@nexgile/agent-spec/merge'
import { decided, editorPlaces, NO_PLACES, placesIn, setPlaces } from '../editor-places'

const TEXT = 'id: refund\ntitle: Mine\nkind: ask\ndeadline: 1h\n'
/** The title is another one, and the person deleted a line above the deadline. */
const PLACES: Undecided[] = [{ from: 11, to: 23, theirs: 'title: Theirs\n' }, { from: 33, to: 33, theirs: 'to: role:x\n' }]

function setUp(places: readonly Undecided[] = PLACES) {
  let state = EditorState.create({ doc: TEXT, extensions: [history(), editorPlaces(places)] })
  const dispatch = (spec: TransactionSpec) => { state = state.update(spec).state }
  const run = (command: typeof undo) => command({ state, dispatch: (transaction) => { state = transaction.state } })
  return { dispatch, run, text: () => state.doc.toString(), state: () => state, mine: () => placesIn(state).map(({ from, to }) => state.sliceDoc(from, to)) }
}

describe('places to decide', () => {
  test('all editors share one set of rules, which the browser keeps for as long as the page is open', () => {
    const rules = () => setUp().state().facet(EditorView.styleModule)
    const first = rules()
    expect(first.length).toBeGreaterThan(0)
    expect(rules().every((one, i) => one === first[i])).toBe(true)
  })
  test('their text is written, or mine stays, and the other places go on', () => {
    const one = setUp()
    expect(one.mine()).toEqual(['title: Mine\n', ''])
    one.dispatch(decided(one.state(), 0, true))
    expect([one.text(), one.mine()]).toEqual([TEXT.replace('Mine', 'Theirs'), ['']])
    one.dispatch(decided(one.state(), 0, true))
    expect(one.text()).toBe('id: refund\ntitle: Theirs\nkind: ask\nto: role:x\ndeadline: 1h\n')
    expect(placesIn(one.state())).toBe(NO_PLACES)

    const other = setUp()
    other.dispatch(decided(other.state(), 1, false))
    other.dispatch(decided(other.state(), 0, false))
    expect([other.text(), other.mine()]).toEqual([TEXT, []])
  })
  test('they move with what is written before them, and what is written inside belongs to them', () => {
    const { dispatch, mine, state, text } = setUp()
    dispatch({ changes: { from: 0, insert: '# first\n' } })
    dispatch({ changes: { from: state().doc.line(3).to, insert: ' and more' } })
    dispatch({ changes: { from: state().doc.line(3).from, insert: '# mine\n' } })
    expect(mine()).toEqual(['# mine\ntitle: Mine and more\n', ''])
    // At the beginning of the next line is no longer inside
    dispatch({ changes: { from: state().doc.line(5).from, insert: '# after\n' } })
    expect(mine()).toEqual(['# mine\ntitle: Mine and more\n', ''])
    dispatch(decided(state(), 0, true))
    expect(text()).toBe('# first\nid: refund\ntitle: Theirs\n# after\nkind: ask\ndeadline: 1h\n')
  })
  test('undoing a decision brings the place back, one at a time, and redoing takes it away again', () => {
    const { dispatch, run, mine, state, text } = setUp()
    dispatch(decided(state(), 0, true))
    dispatch(decided(state(), 0, false))
    expect(mine()).toEqual([])
    run(undo)
    expect([text(), mine()]).toEqual([TEXT.replace('Mine', 'Theirs'), ['']])
    run(undo)
    expect([text(), mine()]).toEqual([TEXT, ['title: Mine\n', '']])
    run(redo)
    expect([text(), mine()]).toEqual([TEXT.replace('Mine', 'Theirs'), ['']])
  })
  test('a place whose text was deleted stays one, also after the deletion is taken back', () => {
    const { dispatch, run, mine, state } = setUp()
    dispatch({ changes: { from: 5, to: 30 }, userEvent: 'delete' })
    expect(mine()).toEqual(['', ''])
    run(undo)
    expect(mine()).toEqual(['title: Mine\n', ''])
    dispatch({ changes: { from: 0, to: state().doc.length, insert: 'x' } })
    dispatch({ effects: setPlaces.of([]) })
    expect(placesIn(state())).toBe(NO_PLACES)
  })
})
