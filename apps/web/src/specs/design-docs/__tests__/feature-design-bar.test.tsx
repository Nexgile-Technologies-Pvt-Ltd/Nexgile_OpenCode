/**
 * SPC-09 step 8 (AC8): "Add low-level sections" on a high-level design inserts exactly the low-level headings it does
 * not have, in the template's order, as one transaction; in Suggesting that transaction is one suggestion. "Add to
 * Affects" puts a link in the Affects section (made at the end when there is none). The tab renders with
 * `react-dom/server`.
 */
import { describe, expect, test } from 'bun:test'
import { EditorState } from '@tiptap/pm/state'
import { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { parseSpecMarkdown, serializeSpecDoc, specSchema, suggestionsIn } from '@nexgile/spec-editor'
import { buildDesignTemplate } from '@nexgile/spec-model/flows'
import { render } from '../../__tests__/fixtures'
import { isPersonEdit, trackTransaction } from '../../suggestions/suggest-plugin'
import { addAffectsLink, addLowLevelSections, sectionNames } from '../feature-design'
import { FeatureDesignBar } from '../FeatureDesignBar'
import { designLevelOf, missingLowLevelHeadings, templateHeadings } from '../links-model'

function stateOf(markdown: string): EditorState {
  const schema = specSchema('design')
  return EditorState.create({ schema, doc: ProseMirrorNode.fromJSON(schema, parseSpecMarkdown(markdown, 'design').doc) })
}

const HIGH = buildDesignTemplate('Billing', 'high-level')
const headingsOf = (markdown: string) => markdown.split('\n').filter(l => l.startsWith('## ')).map(l => l.slice(3))

describe('the level and the missing sections', () => {
  test('a high-level design lacks the low-level sections the high-level template does not have', () => {
    const names = sectionNames(stateOf(HIGH).doc)
    expect(names).toEqual(templateHeadings('high-level'))
    expect(designLevelOf(names)).toBe('high-level')
    expect(missingLowLevelHeadings(names)).toEqual(['Modules and Files', 'Interfaces', 'Data Models', 'Algorithms and Logic', 'Error Handling', 'Testing Strategy'])
    expect(designLevelOf(templateHeadings('low-level'))).toBe('low-level')
  })
})

describe('Add low-level sections', () => {
  test('inserts exactly the missing headings, in the template order at the end, and changes nothing else', () => {
    const state = stateOf(HIGH)
    const tr = addLowLevelSections(state)!
    const after = serializeSpecDoc(tr.doc)
    const headings = headingsOf(after)
    // the template's low-level headings come in its order, the high-level ones the document had stay where they were
    const added = headings.filter(h => !templateHeadings('high-level').includes(h))
    expect(added).toEqual(['Modules and Files', 'Interfaces', 'Data Models', 'Algorithms and Logic', 'Error Handling', 'Testing Strategy'])
    // at the end, after every section the document had
    expect(headings.slice(0, 6)).toEqual(templateHeadings('high-level'))
    expect(headings.slice(6)).toEqual(added)
    // every line of the document before is still there, in order
    const lines = after.split('\n')
    let at = 0
    for (const line of HIGH.split('\n').filter(Boolean)) {
      at = lines.indexOf(line, at)
      expect(at).toBeGreaterThanOrEqual(0)
    }
    // nothing missing any more: no second transaction
    expect(addLowLevelSections(state.apply(tr))).toBeNull()
  })

  test('a document that has every section gets nothing', () => {
    expect(addLowLevelSections(stateOf(buildDesignTemplate('Billing', 'low-level')))).toBeNull()
  })

  test('in Suggesting the one transaction is one suggestion, and the document keeps its text', () => {
    const state = stateOf(HIGH)
    // typed structure is refused by Suggesting's writer: the helper makes the blocks one whole-block suggestion itself
    expect(trackTransaction(state, addLowLevelSections(state)!, { id: 'typed', mine: new Set() })).toEqual({ refused: 'structure' })
    const tr = addLowLevelSections(state, { suggestionId: 'sugg-1' })!
    expect(isPersonEdit(tr)).toBe(false)
    const found = suggestionsIn(tr.doc)
    expect([...found.keys()]).toEqual(['sugg-1'])
    expect(found.get('sugg-1')!.kind).toBe('insert')
    expect(found.get('sugg-1')!.inserted.split('\n').filter(Boolean)).toEqual(['Modules and Files', 'Interfaces', 'Data Models', 'Algorithms and Logic', 'Error Handling', 'Testing Strategy'])
  })
})

describe('Add to Affects', () => {
  test('the link goes at the end of the Affects section, made at the end of the document when there is none', () => {
    const first = stateOf(HIGH)
    const tr = addAffectsLink(first, '../../.nexgile/steering/design-billing.md', 'Billing service')!
    const once = serializeSpecDoc(tr.doc)
    expect(once.trimEnd().endsWith('## Affects\n\n[Billing service](../../.nexgile/steering/design-billing.md)')).toBe(true)
    const second = first.apply(tr)
    const again = serializeSpecDoc(addAffectsLink(second, '../../.nexgile/steering/design-auth.md', 'Auth')!.doc)
    expect(again.match(/## Affects/g)).toHaveLength(1)
    expect(again).toContain('[Billing service](../../.nexgile/steering/design-billing.md)\n\n[Auth](../../.nexgile/steering/design-auth.md)')
  })

  test('in Suggesting the heading and the line are one suggestion', () => {
    const state = stateOf(HIGH)
    expect(trackTransaction(state, addAffectsLink(state, '../../.nexgile/steering/design-billing.md', 'Billing service')!, { id: 'typed', mine: new Set() })).toEqual({ refused: 'structure' })
    const tr = addAffectsLink(state, '../../.nexgile/steering/design-billing.md', 'Billing service', { suggestionId: 'sugg-2' })!
    expect(isPersonEdit(tr)).toBe(false)
    const found = suggestionsIn(tr.doc)
    expect([...found.keys()]).toEqual(['sugg-2'])
    expect(found.get('sugg-2')!.inserted.split('\n').filter(Boolean)).toEqual(['Affects', 'Billing service'])
  })
})

describe('the Design level tab', () => {
  const draw = (allowed: string[], mode: 'editing' | 'suggesting' | 'viewing') => {
    const editor = { state: stateOf(HIGH), isDestroyed: false, isEditable: mode !== 'viewing', on() {}, off() {}, view: { dispatch() {}, focus() {} } }
    return render(<FeatureDesignBar ctx={{ orgId: 'o', projectId: 'p', specId: 's', documentId: 'd', kind: 'design', editor: editor as never, selection: null, allowed, mode }} />)
  }

  test('says the level and what is missing, and offers the two actions', () => {
    const html = draw(['document.edit', 'document.suggest'], 'editing')
    expect(html).toContain('data-feature-design-bar="high-level"')
    expect(html).toContain('data-feature-design-missing="6"')
    expect(html).toContain('Add low-level sections')
    expect(html).toContain('Add to Affects')
    expect(html).not.toContain('disabled=""')
    expect(draw(['document.suggest'], 'suggesting')).toContain('Add to Affects')
  })

  test('who reads now and may write finds them switched off; who may never write or suggest finds the level alone', () => {
    expect(draw(['document.edit', 'document.suggest'], 'viewing').match(/<button[^>]* disabled=""/g)).toHaveLength(2)
    const viewer = draw(['document.comment'], 'viewing')
    expect(viewer).toContain('data-feature-design-missing="6"')
    expect(viewer).not.toContain('<button')
    expect(viewer).not.toContain('Affects section')
  })
})
