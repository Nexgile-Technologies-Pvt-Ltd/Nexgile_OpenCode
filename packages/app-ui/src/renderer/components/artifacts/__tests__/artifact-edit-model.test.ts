import { describe, expect, it } from 'bun:test'
import {
  artifactEditorKind,
  draftAction,
  editAfterNewVersion,
  editIsDirty,
  editStartsByHand,
  sourceEditorHasPreview,
  sourceEditorLanguage,
  type ArtifactEdit,
} from '../artifact-edit-model'

const edit = (text: string, base = 3, baseText = 'base'): ArtifactEdit => ({ base, baseText, start: baseText, text, stamp: 1 })

describe('editing an artifact in place (ART-39)', () => {
  it('edits doc with the rich editor and source types with the source editor', () => {
    expect(artifactEditorKind('doc')).toBe('doc')
    for (const type of ['code', 'html', 'svg', 'mermaid']) expect(artifactEditorKind(type)).toBe('source')
    // Sheets and whiteboards edit in their own renderers; the rest are not edited here
    for (const type of ['sheet', 'whiteboard', 'slides', 'data', 'design']) expect(artifactEditorKind(type)).toBeNull()
    expect(sourceEditorHasPreview('html')).toBe(true)
    expect(sourceEditorHasPreview('code')).toBe(false)
  })

  it('starts by hand on a text that is still empty: there are no words to select', () => {
    expect(editStartsByHand('doc', '')).toBe(true)
    expect(editStartsByHand('doc', ' \n\n')).toBe(true)
    expect(editStartsByHand('doc', '# Fees')).toBe(false)
    // Not read yet, or edited in its own view
    expect(editStartsByHand('doc', null)).toBe(false)
    expect(editStartsByHand('sheet', '')).toBe(false)
  })

  it('picks the source language Monaco has, else plain text', () => {
    const known = ['typescript', 'python', 'html', 'xml', 'plaintext']
    expect(sourceEditorLanguage('code', 'TS', known)).toBe('typescript')
    expect(sourceEditorLanguage('code', 'python', known)).toBe('python')
    expect(sourceEditorLanguage('code', 'cobol', known)).toBe('plaintext')
    expect(sourceEditorLanguage('code', undefined, known)).toBe('plaintext')
    expect(sourceEditorLanguage('svg', undefined, known)).toBe('xml')
    expect(sourceEditorLanguage('mermaid', undefined, known)).toBe('plaintext')
  })

  it('a version written while editing follows an untouched edit and conflicts with a changed one', () => {
    expect(editAfterNewVersion(null, 4)).toBe('none')
    expect(editAfterNewVersion(edit('base'), 3)).toBe('none')
    expect(editAfterNewVersion(edit('base'), 4)).toBe('follow')
    expect(editAfterNewVersion(edit('mine'), 4)).toBe('conflict')
    expect(editIsDirty(edit('mine'))).toBe(true)
  })

  it('autosave writes each new text once, and drops a draft whose text is back to the base', () => {
    expect(draftAction(edit('mine'), null, 3)).toBe('save')
    expect(draftAction(edit('mine'), 'mine', 3)).toBe('none')
    expect(draftAction(edit('base'), null, 3)).toBe('none')
    expect(draftAction(edit('base'), 'mine', 3)).toBe('discard')
    // Back to the base after the agent saved: still a draft on the old base (the banner decides)
    expect(draftAction(edit('base'), 'mine', 4)).toBe('save')
  })
})
