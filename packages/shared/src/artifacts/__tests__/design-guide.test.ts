/**
 * ART-06 (#239): the look rules are one constant, used by UI Designer's instructions and by the
 * agent-facing artifacts guide (artifacts.md, ART-15), so the two never drift.
 */
import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  AI_LOOKS_TO_AVOID,
  AI_LOOKS_TO_AVOID_TEXT,
  AVOID_CHECKLIST,
  DESIGN_LOOK_RULES,
  DESIGN_TREATMENTS,
  PALETTE_RULE,
  TYPOGRAPHY_RULE,
  designGuideMarkdown,
  lookRulesFor,
} from '../design-guide.ts'
import { SPECIALIST_MODES } from '../../modes/specialist-modes.ts'

const REPO = join(import.meta.dir, '..', '..', '..', '..', '..')
const GUIDES = ['packages/agent-resources/resources/docs/artifacts.md']
const uiDesigner = () => SPECIALIST_MODES.find(m => m.slug === 'ui-designer')!

describe('design guide constant (ART-06)', () => {
  it("lists Claude's looks to avoid, including the ones the issue names", () => {
    const text = AI_LOOKS_TO_AVOID_TEXT
    for (const look of [
      'purple-to-blue gradient hero',
      'slate or zinc greys with one indigo or violet accent',
      'emoji as section markers',
      'everything centred',
      'warm cream (#F4F1EA) with a serif and terracotta',
    ]) expect(text).toContain(look)
    expect(AVOID_CHECKLIST.split('\n').filter(line => line.startsWith('- [ ] Not '))).toHaveLength(AI_LOOKS_TO_AVOID.length)
  })

  it('tells the agent to use the project tokens first and to name a palette from the subject, never indigo/violet', () => {
    expect(PALETTE_RULE).toContain("the person's own words first, then the project's own tokens, then your own choices for this subject")
    expect(PALETTE_RULE).toContain('Tailwind config')
    expect(PALETTE_RULE).toContain('CSS variables')
    expect(PALETTE_RULE).toContain('Name the choice in one line of your reply')
    expect(DESIGN_LOOK_RULES).not.toContain('indigo/violet accent')
  })

  it('keeps the clichés out without steering toward bare pages (ART-54)', () => {
    for (const look of ['purple-to-blue gradient hero on white', 'emoji as section markers', 'everything centred']) expect(AVOID_CHECKLIST).toContain(look)
    expect(AVOID_CHECKLIST).toContain('not a ban on finish')
    expect(AVOID_CHECKLIST).toContain('Depth, gradients, rounded surfaces and colour are right when they come from the chosen style')
    expect(AVOID_CHECKLIST).toContain('A bare page is a miss too')
    expect(DESIGN_TREATMENTS).not.toContain('few flourishes')
    expect(PALETTE_RULE).toContain('kit:styles/<style>.css')
    expect(PALETTE_RULE).toContain('No style is the default')
  })

  it('carries the treatment choice and the typography rule', () => {
    expect(DESIGN_TREATMENTS).toContain('Utilitarian')
    expect(DESIGN_TREATMENTS).toContain('Editorial')
    expect(TYPOGRAPHY_RULE).toContain('one display face for titles')
    expect(TYPOGRAPHY_RULE).toContain('one text face')
    expect(TYPOGRAPHY_RULE).toContain('one scale')
  })

  it('is used by both UI Designer and the guide', () => {
    expect(uiDesigner().roleDefinition).toContain(DESIGN_LOOK_RULES)
    for (const guide of GUIDES) {
      const text = readFileSync(join(REPO, guide), 'utf8')
      expect(text, guide).toContain(designGuideMarkdown())
    }
    // The mode imports the constant rather than holding a copy
    const source = readFileSync(join(import.meta.dir, '..', '..', 'modes', 'specialist-modes.ts'), 'utf8')
    expect(source).toContain("import { DESIGN_LOOK_RULES } from '../artifacts/design-guide.ts'")
  })

  it('gives each visual type its own palette rule, in the design guide\'s order, and never a default palette', () => {
    for (const type of ['slides', 'design', 'app', 'data'] as const) {
      const rules = lookRulesFor(type)
      expect(rules.startsWith('THE LOOK'), type).toBe(true)
      expect(rules, type).toMatch(/the one used last|There is no default palette/)
    }
    // The person, then the project, then the subject, as PALETTE_RULE says
    expect(lookRulesFor('slides')).toContain("the person's colours first, then the project's design system, then the subject")
    expect(lookRulesFor('design')).toContain('never slate or zinc with one indigo or violet accent')
    for (const type of ['slides', 'design', 'app'] as const) expect(lookRulesFor(type), type).toContain(AI_LOOKS_TO_AVOID_TEXT)
    expect(lookRulesFor('data')).not.toContain(AI_LOOKS_TO_AVOID_TEXT)
  })
})
