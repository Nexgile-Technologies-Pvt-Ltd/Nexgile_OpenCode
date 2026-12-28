/** KNW-3: a private page becomes a requirement with everything that stood in it. */
import { describe, expect, test } from 'bun:test'
import { asRequirement, titleOfPage } from '../requirement-text.ts'

describe('the text of a page as a requirement', () => {
  const made = (markdown: string, title = 'Gift cards', name = 'gift-cards.md') => asRequirement(markdown, title, name)
  test('begins with the title in the place of the heading that was only its name', () => {
    expect(made('# Gift cards\n\nA buyer pays.\n')).toBe('# Gift cards\n\nA buyer pays.\n')
    expect(made('# gift-cards\n\nA buyer pays.\n')).toBe('# Gift cards\n\nA buyer pays.\n')
    expect(made('# **Gift** _Cards_ #\n\nA buyer pays.\n')).toBe('# Gift cards\n\nA buyer pays.\n')
    // the page had this name, and gets another one there
    expect(made('# gift-cards\n\nA buyer pays.\n', 'Vouchers')).toBe('# Vouchers\n\nA buyer pays.\n')
    expect(made('# Подарки\n\nA buyer pays.\n', 'Подарки', 'x.md')).toBe('# Подарки\n\nA buyer pays.\n')
  })
  test('a heading that says something else stays below the title', () => {
    expect(made('# Gift cards not before May\n\nA buyer pays.\n')).toBe('# Gift cards\n\n## Gift cards not before May\n\nA buyer pays.\n')
    expect(made('---\nowner: pia\n---\n\n# Why we wait\n\n## Later\n')).toBe('---\nowner: pia\n---\n\n# Gift cards\n\n## Why we wait\n\n## Later\n')
  })
  test('a text without a heading gets one, and one that begins lower keeps it', () => {
    expect(made('A buyer pays.\n')).toBe('# Gift cards\n\nA buyer pays.\n')
    expect(made('## Rules\n\n- One.\n')).toBe('# Gift cards\n\n## Rules\n\n- One.\n')
    expect(made('')).toBe('# Gift cards\n\n')
  })
  test('the title is the name of the page, without the ending of a file', () => {
    expect(['ideas.md', 'Ideas.MARKDOWN', 'v1.2 of the plan', '.md', 'Ideas'].map(titleOfPage)).toEqual(['ideas', 'Ideas', 'v1.2 of the plan', '.md', 'Ideas'])
  })
})
