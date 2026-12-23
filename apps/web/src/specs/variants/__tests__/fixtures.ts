/** A project for four countries and two editions, for the tests of SCP-10. */
import { EditorState, TextSelection } from '@tiptap/pm/state'
import type { ProjectVariants } from '@nexgile/spec-model/variant-marks'
import { parseSpecMarkdown, serializeSpecDoc, specSchema, type SpecDocumentKind } from '@nexgile/spec-editor'

export const COUNTRIES: ProjectVariants = [
  {
    name: 'Country',
    variants: [
      { code: 'DE', name: 'Germany' },
      { code: 'AT', name: 'Austria' },
      { code: 'FR', name: 'France' },
      { code: 'CH', name: 'Switzerland' },
    ],
  },
]
export const EDITIONS: ProjectVariants = [...COUNTRIES, { name: 'Edition', variants: [{ code: 'STD', name: 'Standard' }, { code: 'PRO', name: 'Professional' }] }]

export const RETURNS = `# Requirements: Returns

### Requirement 1: Send back

**User Story:** As a customer, I want to send goods back, so that I get my money

#### Acceptance Criteria

1. WHEN a customer asks THEN THE shop SHALL take goods back within 14 days for 5 EUR
2. THE shop SHALL answer within {Hours to answer} hours
   _Variants: not CH_
   _Value: Hours to answer: 24; DE, AT: 12_
3. THE shop SHALL send a receipt
`

export const markdownOf = (state: EditorState): string => serializeSpecDoc(state.doc)

/** The document in an editor, with the caret (or the selection) at these words. */
export function stateAt(markdown: string, words: string, { kind = 'requirements', selected = false }: { kind?: SpecDocumentKind; selected?: boolean } = {}): EditorState {
  const schema = specSchema(kind)
  const state = EditorState.create({ schema, doc: schema.nodeFromJSON(parseSpecMarkdown(markdown, kind).doc) })
  let from = -1
  state.doc.descendants((node, pos) => {
    const at = node.isText ? node.text!.indexOf(words) : -1
    if (from < 0 && at >= 0) from = pos + at
  })
  if (from < 0) throw new Error(`no "${words}" in the document`)
  return state.apply(state.tr.setSelection(TextSelection.create(state.doc, from, selected ? from + words.length : from)))
}
