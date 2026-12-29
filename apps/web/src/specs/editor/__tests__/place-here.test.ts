/**
 * QAL (#1865), **Copy link to this place**: which place of a text it takes. The cursor or what is marked, while it can be seen; for whoever only
 * reads, or has scrolled away from the cursor, what stands at the height where people read.
 */
import { describe, expect, test } from 'bun:test'
import { EditorState, TextSelection } from '@tiptap/pm/state'
import { parseSpecMarkdown, specSchema } from '@nexgile/spec-editor'
import { placeHere, placeName } from '../place-here'

const schema = specSchema('requirements')
const DOC = `# Requirements Document

## Words we use

Basket: what somebody wants to buy.

### Requirement 1: Survives sign-in

#### Acceptance Criteria

1. WHEN a customer signs in THE SYSTEM SHALL keep the basket.
2. WHEN there are two baskets THE SYSTEM SHALL join them.

### Requirement 2: Old baskets

#### Acceptance Criteria

1. WHEN 90 days pass THE SYSTEM SHALL empty the basket.
`
const WINDOW = { innerHeight: 900 }
const EACH = 100

/** Each block of the text is 100 pixels high; `scrolled` pixels are above the window. */
function anEditor(markdown: string, { scrolled = 0, win = WINDOW as object | null } = {}) {
  let state = EditorState.create({ schema, doc: schema.nodeFromJSON(parseSpecMarkdown(markdown, 'requirements').doc) })
  const lineOf = (pos: number) => {
    let line = -1
    state.doc.descendants((node, at) => {
      if (node.isTextblock && at <= pos) line++
      return !node.isTextblock
    })
    return Math.max(0, line)
  }
  const editor = {
    isDestroyed: false,
    get state() {
      return state
    },
    view: { dom: { parentElement: null, ownerDocument: { defaultView: win } }, coordsAtPos: (pos: number) => ({ top: lineOf(pos) * EACH - scrolled }) },
  }
  const find = (words: string) => {
    let found = -1
    state.doc.descendants((node, at) => {
      if (node.isText && node.text!.includes(words)) found = at + node.text!.indexOf(words)
    })
    if (found < 0) throw new Error(`no ${words}`)
    return found
  }
  return {
    editor: editor as unknown as Parameters<typeof placeHere>[0],
    mark(words: string, isOnlyCaret = true) {
      const at = find(words)
      state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, at, isOnlyCaret ? at : at + words.length)))
    },
    destroy: () => void (editor.isDestroyed = true),
  }
}
const here = (page: ReturnType<typeof anEditor>) => placeHere(page.editor, 'requirements')?.anchor.id ?? null

describe('the cursor', () => {
  test('in a criterion, in the words of a requirement and in a heading: the place that it is in', () => {
    const page = anEditor(DOC)
    for (const [words, place] of [['two baskets', '1.2'], ['signs in THE', '1.1'], ['Survives', '1'], ['what somebody', '#words-we-use']] as const) {
      page.mark(words)
      expect(here(page), words).toBe(place)
      page.mark(words, false)
      expect(here(page), `${words}, marked`).toBe(place)
    }
  })

  test('that cannot be seen any more is no longer where the person is', () => {
    const page = anEditor(DOC, { scrolled: 700 })
    page.mark('signs in THE')
    expect(here(page)).toBe('2.1')
  })
})

describe('somebody who only reads', () => {
  test('gets what stands in the upper third of the window', () => {
    const at = (scrolled: number) => here(anEditor(DOC, { scrolled }))
    expect([at(0), at(200), at(300), at(400)]).toEqual(['1', '1.1', '1.2', '2'])
    expect(at(5_000), 'at the very end the last one').toBe('2.1')
  })

  test('at the top of a text whose first place comes later: its beginning', () => {
    expect(here(anEditor(`Before it all.\n\n${'A line.\n\n'.repeat(12)}### Requirement 1: Late\n\nText.\n`))).toBeNull()
  })
})

test('no text, a text without a place, and no window: no place, and nothing fails', () => {
  expect(placeHere(null, 'requirements')).toBeNull()
  expect(here(anEditor('Only a line.\n'))).toBeNull()
  expect(here(anEditor(DOC, { win: null }))).toBeNull()
  const gone = anEditor(DOC)
  gone.destroy()
  expect(here(gone)).toBeNull()
})

test('a place is called what a person calls it', () => {
  const page = anEditor(DOC)
  const name = (words: string) => {
    page.mark(words)
    return placeName(placeHere(page.editor, 'requirements')!.anchor)
  }
  expect([name('two baskets'), name('Survives'), name('what somebody')]).toEqual(['1.2', '1 Survives sign-in', 'Words we use'])
  expect(placeName({ id: '3', kind: 'requirement', text: '' })).toBe('3')
})
