/**
 * ART-29 (#262): every Blank passes the checks an agent's `create_artifact` passes, and a tile's
 * Start carries the quickstart note for its type.
 */
import { describe, expect, it } from 'bun:test'
import { MAKE_NEW_TYPES, blankArtifactContent, blankArtifactRequest, isMakeNewType } from '../blank'
import { validateArtifactContent } from '../content-checks'
import { validateArtifactMeta } from '../validation'
import { artifactQuickstartTurnNote, parseQuickstartStyle, parseQuickstartTemplate, parseQuickstartType } from '../quickstart-note'
import { parseSheetContent } from '../../artifact-types/sheet/sheet'
import { parseWhiteboardContent } from '../../artifact-types/whiteboard/whiteboard'

describe('Blank', () => {
  it('makes the six tile types, in the row order', () => {
    expect([...MAKE_NEW_TYPES]).toEqual(['doc', 'slides', 'sheet', 'design', 'data', 'whiteboard'])
    expect(isMakeNewType('sheet')).toBe(true)
    expect(isMakeNewType('html')).toBe(false)
    expect(isMakeNewType(undefined)).toBe(false)
  })

  for (const type of MAKE_NEW_TYPES) {
    it(`a blank ${type} passes the content checks and the field rules`, async () => {
      const request = blankArtifactRequest(type, { name: `Untitled ${type}`, description: `A blank ${type} to fill in.` })
      expect(request.type).toBe(type)
      expect(validateArtifactMeta(request)).toEqual([])
      expect(await validateArtifactContent(type, request.content)).toEqual({ ok: true })
    })
  }

  it('doc, sheet and whiteboard start empty; the others from a starter', () => {
    expect(blankArtifactContent('doc', 'Untitled doc')).toBe('')
    const sheet = parseSheetContent(JSON.parse(blankArtifactContent('sheet', 'Untitled sheet')))
    expect(sheet.ok && Object.keys(sheet.content.sheets[0]!.cells)).toEqual([])
    const board = parseWhiteboardContent(JSON.parse(blankArtifactContent('whiteboard', 'Untitled board')))
    expect(board.ok).toBe(true)
    const deck = JSON.parse(blankArtifactContent('slides', 'Untitled deck'))
    expect(deck.slides).toEqual([{ layout: 'title', title: 'Untitled deck', subtitle: '' }])
    const design = JSON.parse(blankArtifactContent('design', 'Untitled design'))
    expect(design.frames).toHaveLength(1)
    const data = JSON.parse(blankArtifactContent('data', 'Untitled dashboard'))
    expect(data.data.tables.items.rows).toEqual([])
  })
})

describe('the quickstart note', () => {
  it('names the type and asks for the guide first, then the artifact', () => {
    const note = artifactQuickstartTurnNote('slides')!
    expect(note).toContain('<artifact_quickstart type="slides" />')
    expect(note).toContain('First call create_artifact with only type "slides"')
    expect(note.startsWith('<system-reminder>')).toBe(true)
    expect(note.endsWith('</system-reminder>')).toBe(true)
  })

  it('drops anything that is not a type', () => {
    expect(artifactQuickstartTurnNote('poster')).toBeNull()
    expect(artifactQuickstartTurnNote(undefined)).toBeNull()
    expect(artifactQuickstartTurnNote('<x>')).toBeNull()
    expect(parseQuickstartType('whiteboard')).toBe('whiteboard')
  })

  it('reads the chosen template and style first (ART-58)', () => {
    const note = artifactQuickstartTurnNote('data', { template: 'dashboard-executive', style: 'Midnight' })!
    expect(note).toContain('<artifact_quickstart type="html" template="dashboard-executive" style="midnight" />')
    expect(note).toContain('create_artifact with only type "html" and template "dashboard-executive"')
    expect(note).toContain('style "midnight"')
    expect(note).toContain('kit:styles/midnight.css')
  })

  it('applies a style the way each type writes it', () => {
    expect(artifactQuickstartTurnNote('slides', { style: 'editorial' })).toContain('"theme" to "editorial"')
    expect(artifactQuickstartTurnNote('data', { style: 'terminal' })).toContain('dashboard\'s "style" to "terminal"')
    expect(artifactQuickstartTurnNote('slides')).toContain('Choose the design style')
    expect(artifactQuickstartTurnNote('doc', { style: 'studio' })).not.toContain('style')
  })

  it('drops a template or style that does not exist', () => {
    const note = artifactQuickstartTurnNote('slides', { template: 'nope', style: 'neon' })!
    expect(note).toContain('<artifact_quickstart type="slides" />')
    expect(parseQuickstartTemplate('<script>')).toBeNull()
    expect(parseQuickstartStyle('')).toBeNull()
  })
})
