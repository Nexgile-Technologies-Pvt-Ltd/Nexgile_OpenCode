import { describe, expect, it } from 'bun:test'
import type { TFunction } from 'i18next'
import type { SkillsCatalogSourceStatus } from '@nexgile/shared/skills/marketplace/types'
import en from '@nexgile/shared/i18n/locales/en.json'
import { skillsSourceProblemText } from '../skills-source-problem-text'

const t = ((key: string, values: Record<string, string>) =>
  (en as Record<string, string>)[key]!.replace(/\{\{(\w+)\}\}/g, (_, name: string) => values[name]!)) as unknown as TFunction
const source = { id: 'anthropic', name: 'Anthropic', state: 'error', error: 'GitHub does not accept the saved token' } as unknown as SkillsCatalogSourceStatus

describe('a source of the skills marketplace that failed', () => {
  it('says why, with a saved list or without one', () => {
    expect(skillsSourceProblemText(source, t)).toBe('Anthropic: GitHub does not accept the saved token')
    expect(skillsSourceProblemText({ ...source, fromCache: true }, t)).toBe('Anthropic: GitHub does not accept the saved token. Showing the list saved last time')
  })

  it("does not repeat the network rules, which the line above it names", () => {
    expect(skillsSourceProblemText({ ...source, fromCache: true }, t, true)).toBe('Anthropic: showing the list saved last time')
  })
})
