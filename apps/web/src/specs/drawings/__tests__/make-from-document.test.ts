/** KNW-5: which requirement a clickable design is asked for: the one that the caret stands in. */
import { describe, expect, test } from 'bun:test'
import { TextSelection, type EditorState } from '@tiptap/pm/state'
import { stateOf } from '../../sources/__tests__/fixtures'
import { requirementAtCaret } from '../make-from-document'

const TEXT = `# Requirements: Basket merge

## Introduction

One basket after the sign-in.

## Requirement 1: Put two baskets together

**User Story:** As a shopper, I want one basket, so that nothing is lost.

### Acceptance Criteria

1. WHEN a shopper signs in THE SYSTEM SHALL add the items of this phone
2. WHEN an item is in both THE SYSTEM SHALL keep the higher number

## Requirement 2: Tell what changed

### Acceptance Criteria

1. WHEN a price changed THE SYSTEM SHALL tell it

## Notes

Words of nobody.
`

/** The caret behind the first place where the document says `words`. */
function caretAt(state: EditorState, words: string): EditorState {
  let at = -1
  state.doc.descendants((node, pos) => {
    if (at < 0 && node.isText && node.text!.includes(words)) at = pos + node.text!.indexOf(words) + words.length
  })
  if (at < 0) throw new Error(`The text does not say “${words}”`)
  return state.apply(state.tr.setSelection(TextSelection.create(state.doc, at)))
}

describe('the requirement at the caret', () => {
  const state = stateOf(TEXT)
  test.each([
    ['Put two baskets', '1'],
    ['nothing is lost', '1'],
    ['higher number', '1'],
    ['Tell what', '2'],
    ['SHALL tell it', '2'],
  ])('“%s” is in requirement %s', (words, requirement) => {
    expect(requirementAtCaret(caretAt(state, words), 'requirements')).toBe(requirement)
  })
  test('outside of every requirement there is none: the whole document is asked for', () => {
    expect(requirementAtCaret(caretAt(state, 'One basket after'), 'requirements')).toBeNull()
    expect(requirementAtCaret(caretAt(state, 'Words of nobody'), 'requirements')).toBeNull()
    expect(requirementAtCaret(caretAt(stateOf('# Product\n\nA shop.\n'), 'A shop'), 'product')).toBeNull()
  })
  test('a number that stands there twice names none of them', () => {
    const twice = stateOf(TEXT.replace('## Requirement 2: Tell', '## Requirement 1: Tell'))
    expect(requirementAtCaret(caretAt(twice, 'SHALL tell it'), 'requirements')).toBeNull()
  })
})
