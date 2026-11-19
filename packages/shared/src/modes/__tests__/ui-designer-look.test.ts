/**
 * ART-06 (#239): UI Designer's default look is not the generic AI look. Its instructions carry the shared
 * look rules (artifacts/design-guide.ts) in place of the fixed slate + indigo/violet palette, and keep every
 * token discipline rule.
 */
import { describe, expect, it } from 'bun:test'
import { AI_LOOKS_TO_AVOID, DESIGN_LOOK_RULES } from '../../artifacts/design-guide.ts'
import { getModePromptSection } from '../prompt.ts'
import { SPECIALIST_MODES } from '../specialist-modes.ts'

const mode = () => SPECIALIST_MODES.find(m => m.slug === 'ui-designer')!
const prompt = () => getModePromptSection(mode())

describe('UI Designer look (ART-06)', () => {
  it('no longer names a fixed palette, polish or products to imitate', () => {
    for (const phrase of [
      'indigo/violet accent',
      'slate/zinc grays',
      'FORTUNE 500',
      'Stripe, Linear, Notion level',
      'Subtle gradients',
      '12px-radius cards',
      'titles 1.5rem bold',
      'Sidebar + content layouts',
    ]) expect(prompt(), phrase).not.toContain(phrase)
  })

  it('runs the avoid list as a checklist before writing', () => {
    const text = prompt()
    expect(text).toContain('AVOID THE AI LOOK')
    for (const look of AI_LOOKS_TO_AVOID) expect(text).toContain(`- [ ] Not ${look}`)
    expect(text).toContain('check the plan against\n   AVOID THE AI LOOK and change anything that matches')
  })

  it('puts the project tokens first and names a palette from the subject otherwise', () => {
    const text = prompt()
    expect(text).toContain(DESIGN_LOOK_RULES)
    expect(text).toContain("the project's\ntokens come first, by their own names and values")
    expect(text).toContain('choose the palette and type for this subject (DESIGN)')
    expect(text).toContain('the palette choice in one plain line')
    expect(text).toContain('There is no default look')
  })

  it('keeps every token discipline rule', () => {
    const text = prompt()
    expect(text).toContain('Every color is a token, never a raw value in a component')
    expect(text).toContain('A translucent color (an overlay, tint, border, text, focus ring or gradient stop) is a token of its own')
    expect(text).toContain('a box-shadow uses a shadow token (var(--shadow-md)), never an rgba() written in place')
    expect(text).toContain('Design tokens as CSS custom properties on `:root`')
    expect(text).toContain('turn every color it finds outside the `:root` blocks into a token')
  })

  it('prompt snapshot', () => {
    expect(prompt()).toMatchSnapshot()
  })
})
