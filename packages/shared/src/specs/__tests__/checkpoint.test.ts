import { describe, expect, it } from 'bun:test'
import { claudeDisallowedToolsForMode, getAllModes, getModeBySlug, isToolOfferedInMode } from '../../modes/index.ts'
import {
  encodeSpecCheckpointReply,
  inferSpecMeta,
  parseSpecCheckpointAnswer,
  specCheckpointChoiceOf,
  specCheckpointOptions,
  specCheckpointResultWithWords,
} from '../checkpoint.ts'

// The answers of spec_checkpoint, as the Coding Agent's shared/specCheckpoint.ts has them
describe('spec checkpoint answers', () => {
  it('offers each phase its answers, in order', () => {
    expect(specCheckpointOptions('requirements', { hasCriteria: true, hasDesign: false })).toEqual(['proceedDesign', 'analyze', 'keepRefining'])
    expect(specCheckpointOptions('requirements', { hasCriteria: true, hasDesign: true, workflow: 'design-first' })).toEqual(['proceedTasks', 'analyze', 'keepRefining'])
    expect(specCheckpointOptions('bugfix', { hasCriteria: true, hasDesign: false, returned: true })).toEqual(['proceedDesign', 'analyze', 'stopHere', 'keepRefining'])
    expect(specCheckpointOptions('design', { hasCriteria: true, hasDesign: true, workflow: 'requirements-first' })).toEqual(['proceedTasks', 'keepRefining'])
    expect(specCheckpointOptions('design', { hasCriteria: false, hasDesign: true })).toEqual(['deriveRequirements', 'keepRefining'])
    expect(specCheckpointOptions('tasks', { hasCriteria: true, hasDesign: true, returned: true })).toEqual(['doneLater', 'runRequired', 'runAll', 'keepRefining'])
  })

  it('sends a bare choice as its wire value and words with Keep refining as an envelope', () => {
    expect(encodeSpecCheckpointReply({ choice: 'proceedDesign' })).toBe('Proceed to design')
    expect(encodeSpecCheckpointReply({ choice: 'keepRefining', feedback: '  ' })).toBe('Keep refining')
    const envelope = encodeSpecCheckpointReply({ choice: 'keepRefining', feedback: ' Shorter ' })
    expect(JSON.parse(envelope)).toEqual({ specCheckpoint: { choice: 'keepRefining', feedback: 'Shorter', comments: [] } })
    expect(specCheckpointChoiceOf('Run all tasks (incl. optional)')).toBe('runAll')
    expect(specCheckpointChoiceOf('Proceed')).toBeUndefined()
  })

  it('reads an answer back: a button offered, an envelope, else free text that keeps refining', () => {
    const offered = specCheckpointOptions('requirements', { hasCriteria: true, hasDesign: false })
    expect(parseSpecCheckpointAnswer('Proceed to design', offered)).toEqual({ choice: 'proceedDesign', feedback: '', comments: [], freeText: false })
    expect(parseSpecCheckpointAnswer('Proceed to design\nand keep it small', offered)).toMatchObject({ choice: 'proceedDesign', feedback: 'and keep it small' })
    // A button not offered at this checkpoint is the user's words
    expect(parseSpecCheckpointAnswer('Run required tasks', offered)).toEqual({ choice: 'keepRefining', feedback: 'Run required tasks', comments: [], freeText: true })
    expect(parseSpecCheckpointAnswer(encodeSpecCheckpointReply({ choice: 'keepRefining', feedback: 'Shorter' }), offered)).toEqual({ choice: 'keepRefining', feedback: 'Shorter', comments: [], freeText: false })
    expect(parseSpecCheckpointAnswer('{"specCheckpoint":{"choice":"nope"}}', offered).freeText).toBe(true)
    expect(parseSpecCheckpointAnswer('{not json', offered)).toMatchObject({ choice: 'keepRefining', freeText: true })
    expect(parseSpecCheckpointAnswer(undefined, offered)).toEqual({ choice: 'keepRefining', feedback: '', comments: [], freeText: true })
  })

  it('reads the workflow off the phase that came first', () => {
    expect(inferSpecMeta('requirements', { requirements: 'x' })).toEqual({ type: 'feature', workflow: 'requirements-first' })
    expect(inferSpecMeta('design', { design: 'x' })).toEqual({ type: 'feature', workflow: 'design-first' })
    expect(inferSpecMeta('bugfix', { bugfix: 'x' })).toEqual({ type: 'bugfix', workflow: 'requirements-first' })
    expect(inferSpecMeta('tasks', { requirements: 'x', tasks: 'y' })).toEqual({ type: 'feature', workflow: 'quick' })
  })

  it('puts the user words after the result', () => {
    expect(specCheckpointResultWithWords('R', { feedback: 'F', comments: [{ quote: 'Req 1', comment: 'Split' }, { quote: '', comment: 'More' }] })).toBe(
      'R\n\n<user_message>\nF\n</user_message>\n\n<review_comments>\n1. On "Req 1":\n<user_message>\nSplit\n</user_message>\n\n2. On the document:\n<user_message>\nMore\n</user_message>\n</review_comments>',
    )
    expect(specCheckpointResultWithWords('R', { feedback: '', comments: [] })).toBe('R')
  })
})

describe('spec_checkpoint is a Spec mode tool', () => {
  it('is offered in Spec mode only, in both backends', () => {
    expect(isToolOfferedInMode(getModeBySlug('spec')!, 'mcp__session__spec_checkpoint')).toBe(true)
    expect(claudeDisallowedToolsForMode(getModeBySlug('spec')!)).not.toContain('mcp__session__spec_checkpoint')
    for (const mode of getAllModes()) {
      if (mode.slug === 'spec') continue
      expect({ mode: mode.slug, offered: isToolOfferedInMode(mode, 'spec_checkpoint') }).toEqual({ mode: mode.slug, offered: false })
      expect(claudeDisallowedToolsForMode(mode)).toContain('mcp__session__spec_checkpoint')
    }
  })
})
