/**
 * Requirements in full depth on the page of a feature (DPH-1): **Insert requirement** and where it goes, the numbers of the
 * criteria while they are edited, a list of bullets that becomes a numbered one, and what the button of a criterion says.
 */
import { describe, expect, test } from 'bun:test'
import { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { EditorState, TextSelection } from '@tiptap/pm/state'
import { featureRequirementPlace, insertRequirement, languageOfDocument } from '../requirement-insert'
import { parseSpecMarkdown, serializeSpecDoc, specSchema } from '@nexgile/spec-editor'
import { parseFeatureRules } from '@nexgile/spec-model/feature-rules'
import type { SpecLanguage } from '@nexgile/spec-model/ears-languages'
import { criterionNumbersPlugin, numberDecorations } from '../criterion-numbers'
import { insertEarsVisible } from '../InsertEarsMenu'
import { outlineOf } from '../../editor/presence'
import { placeWords } from '../../connections/place-numbers'

const schema = specSchema('feature')
const open = (markdown: string, isOn = true) => EditorState.create({ doc: schema.nodeFromJSON(parseSpecMarkdown(markdown, 'feature').doc), plugins: [criterionNumbersPlugin(() => isOn)] })
const text = (state: EditorState) => serializeSpecDoc(state.doc)
const insert = (markdown: string, language: SpecLanguage = 'en') => {
  const state = open(markdown)
  const next = state.apply(insertRequirement(state, featureRequirementPlace(state.doc, language), language))
  return { state: next, text: text(next), selected: next.doc.textBetween(next.selection.from, next.selection.to) }
}
const NEW = '### <requirement title>\n\n**User Story:** As a <role>, I want <capability>, so that <benefit>\n\n#### Acceptance Criteria\n\n1. WHEN <trigger> THEN THE <system> SHALL <response>\n'
const DEEP = '### REQ-CO-001: Cancel in time\n\n**User Story:** As a customer, I want it.\n\n#### Acceptance Criteria\n\n1. One.\n2. Two.\n3. Three.\n'

describe('Insert requirement on the page of a feature', () => {
  test('goes after the last requirement, without a number: the platform gives it', () => {
    const made = insert(`# Cancel an order\n\n## Requirements\n\n${DEEP}\n## Behaviour and rules\n\n- A rule.\n`)
    expect(made.text).toBe(`# Cancel an order\n\n## Requirements\n\n${DEEP}\n${NEW}\n## Behaviour and rules\n\n- A rule.\n`)
    expect(made.selected).toBe('<requirement title>')
  })
  test('at the end of a section that has only rules of one line, and on an empty page', () => {
    expect(insert('# A\n\n## Requirements\n\n- REQ-A-001: A rule.\n').text).toBe(`# A\n\n## Requirements\n\n- REQ-A-001: A rule.\n\n${NEW}`)
    expect(insert('# A\n\n## Requirements\n').text).toBe(`# A\n\n## Requirements\n\n${NEW}`)
  })
  test('with its section where the page has none', () => {
    const made = insert('# A\n\n## Overview\n\nWords.\n\n## Behaviour and rules\n\n- A rule.\n')
    expect(made.text).toBe(`# A\n\n## Overview\n\nWords.\n\n## Requirements\n\n${NEW}\n## Behaviour and rules\n\n- A rule.\n`)
    expect(made.selected).toBe('<requirement title>')
    expect(insert('# A\n').text).toBe(`# A\n\n## Requirements\n\n${NEW}`)
  })
  test('never below what is not live', () => {
    const page = '# A\n\n## Requirements\n\n- A rule.\n\n### Not live\n\n- Another one.\n'
    expect(insert(page).text).toBe(page.replace('\n### Not live', `\n${NEW}\n### Not live`))
  })
  test('beside the last one at its level, and between groups', () => {
    const nested = '# A\n\n## Requirements\n\n### Paying\n\n#### REQ-A-001: Pay\n\n##### Acceptance Criteria\n\n1. One.\n\n### Refunds\n\n- A rule.\n'
    expect(insert(nested).text).toBe(nested.replace('\n### Refunds', `\n#${NEW.replace('#### Acc', '##### Acc')}\n### Refunds`))
  })
  test('in German and French', () => {
    for (const [language, page] of [['de', '# Storno\n\n## Anforderungen\n'], ['fr', '# Annuler\n\n## Exigences\n']] as const) {
      const made = insert(page, language)
      expect(made.text.match(/^## /gm)).toHaveLength(1)
      const filled = made.text.replace(/<[^>]*>/g, 'x')
      expect(parseFeatureRules(filled).map((r) => r.kind)).toEqual(['requirement', 'criterion'])
    }
  })
  test('in the language that the page shows, by its words or only by its headings, else in the one of the project', () => {
    const languageOf = (markdown: string, project?: SpecLanguage) => languageOfDocument(open(markdown).doc, project, 'feature')
    expect(languageOf('# Storno\n\n## Überblick\n\nEine bezahlte Bestellung wird nicht storniert, und der Kunde erfährt es.\n\n## Requirements\n')).toBe('de')
    expect(languageOf('# Storno\n\n## Anforderungen\n')).toBe('de')
    expect(languageOf('# Annuler\n\n## Exigences\n\n## Comportement et règles\n', 'de')).toBe('fr')
    expect(languageOf('# Cancel\n\n## Requirements\n', 'de')).toBe('de')
    expect(languageOf('# Cancel\n\n## Overview\n\nThe customer is told when the order is cancelled.\n\n## Requirements\n', 'de')).toBe('en')
    expect(languageOf('# Cancel\n\n```\n## Anforderungen\n```\n')).toBe('en')
  })
  test('shown to who edits a feature while the switch is on, and in every requirements document', () => {
    const ctx = { mode: 'editing' as const, editor: { isEditable: true } as never, orgId: 'o' }
    const said = (isOn: boolean) => ({ isSetOn: () => isOn })
    expect(insertEarsVisible({ ...ctx, kind: 'feature' }, said(true))).toBe(true)
    expect(insertEarsVisible({ ...ctx, kind: 'feature' }, said(false))).toBe(false)
    expect(insertEarsVisible({ ...ctx, kind: 'requirements' }, said(false))).toBe(true)
    expect(insertEarsVisible({ ...ctx, kind: 'feature', mode: 'viewing' }, said(true))).toBe(false)
  })
})

/** The place of the text block with these words. */
function placeOf(doc: ProseMirrorNode, words: string): { pos: number; node: ProseMirrorNode } {
  let found: { pos: number; node: ProseMirrorNode } | null = null
  doc.descendants((node, pos) => {
    if (!found && node.isTextblock && node.textContent === words) found = { pos, node }
  })
  if (!found) throw new Error(`no ${words}`)
  return found
}
/** Takes the item with these words out of its list. */
function without(state: EditorState, words: string): EditorState {
  const $at = state.doc.resolve(placeOf(state.doc, words).pos)
  return state.apply(state.tr.delete($at.before($at.depth), $at.after($at.depth)))
}

describe('the numbers of the criteria of a feature', () => {
  test('stay with their criteria, below the heading and below a label', () => {
    const page = `# A\n\n## Requirements\n\n${DEEP}`
    for (const isOn of [true, false]) expect(text(without(open(page, isOn), 'Two.'))).toContain('1. One.\n3. Three.')
    expect(text(without(open(page.replace('#### Acceptance Criteria', '**Acceptance Criteria:**')), 'Two.'))).toContain('1. One.\n3. Three.')
    // a reader sees the number that is written, and in any other list what the browser counts
    const shown = (markdown: string) => numberDecorations(without(open(markdown), 'Two.').doc).find().length
    expect([shown(page), shown(page.replace('#### Acceptance Criteria', '**Acceptance Criteria:**')), shown(page.replace('#### Acceptance Criteria', 'Steps:'))]).toEqual([1, 1, 0])
  })
  test('a list of bullets that somebody begins there becomes a numbered one, one that was there stays', () => {
    const page = '# A\n\n## Requirements\n\n### Cancel in time\n\n#### Acceptance Criteria\n\nx\n'
    const begin = (isOn: boolean, markdown = page) => {
      const state = open(markdown, isOn)
      const { pos, node } = placeOf(state.doc, 'x')
      const bullets = schema.nodes.bulletList!.create(null, schema.nodes.listItem!.create(null, schema.nodes.paragraph!.create()))
      const next = state.apply(state.tr.replaceWith(pos, pos + node.nodeSize, bullets))
      return next.apply(next.tr.insertText('It is cancelled.', pos + 3))
    }
    expect(text(begin(true))).toContain('\n1. It is cancelled.\n')
    expect(text(begin(false))).toContain('\n- It is cancelled.\n')
    expect(text(begin(true, page.replace('#### Acceptance Criteria', '#### Notes')))).toContain('\n- It is cancelled.\n')
    const there = open(page.replace('\nx\n', '\n- One.\n'))
    expect(text(there.apply(there.tr.insertText(' More.', placeOf(there.doc, 'One.').pos + 5)))).toContain('\n- One. More.\n')
  })
  test('the caret stays in the new list', () => {
    const state = open('# A\n\n## Requirements\n\n### Cancel in time\n\n#### Acceptance Criteria\n\nx\n')
    const { pos, node } = placeOf(state.doc, 'x')
    const tr = state.tr.replaceWith(pos, pos + node.nodeSize, schema.nodes.bulletList!.create(null, schema.nodes.listItem!.create(null, schema.nodes.paragraph!.create())))
    const next = state.apply(tr.setSelection(TextSelection.create(tr.doc, pos + 3)))
    expect(next.selection.$from.node(1).type.name).toBe('orderedList')
    expect(next.selection.from).toBe(pos + 3)
  })
})

test('the outline goes down to the requirements, and leaves out the heading that each of them has', () => {
  const { doc } = open(`# A\n\n## Requirements\n\n${DEEP}\n${DEEP.replace('REQ-CO-001: Cancel in time', 'REQ-CO-002: Tell the customer')}`)
  const said = outlineOf(doc, 'feature').map((entry) => `${entry.level} ${entry.text}`)
  expect(said).toEqual(['1 A', '2 Requirements', '3 REQ-CO-001: Cancel in time', '3 REQ-CO-002: Tell the customer'])
  expect(outlineOf(doc, 'requirements')).toHaveLength(6)
})

test('the button of a criterion says which one it is, and of which requirement', () => {
  const t = (key: string, values: Record<string, unknown>) => `${key} ${JSON.stringify(values)}`
  expect(placeWords('001.2', 'AC-MAT-001.2', t)).toBe('specs.connections.numberOfCriterion {"number":2,"requirement":"MAT-001"}')
  expect(placeWords('3.1', '3.1', t)).toBe('specs.connections.number {"place":"3.1"}')
  expect(placeWords('001', 'REQ-MAT-001', t)).toBe('specs.connections.number {"place":"001"}')
})
