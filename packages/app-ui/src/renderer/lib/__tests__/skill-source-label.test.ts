import { describe, expect, it } from 'bun:test'
import type { TFunction } from 'i18next'
import type { LoadedSkill } from '@nexgile/shared/skills'
import en from '@nexgile/shared/i18n/locales/en.json'
import { skillSourceLabel } from '../skill-source-label'

const t = ((key: keyof typeof en, values: Record<string, string> = {}) =>
  en[key].replace(/\{\{(\w+)\}\}/g, (_, name: string) => values[name] ?? '?')) as unknown as TFunction
const label = (skill: Pick<LoadedSkill, 'source' | 'pluginName' | 'org'>) => skillSourceLabel(t, skill)

describe('where a skill comes from', () => {
  it('names each source by its own words, never a folder for a skill that came with the app or a plugin', () => {
    expect(label({ source: 'builtin' })).toBe('Included with Nexgile (read only)')
    expect(label({ source: 'plugin', pluginName: 'release-notes' })).toBe('Plugin: release-notes')
    expect(label({ source: 'project' })).toBe('Folder (this folder only)')
    expect(label({ source: 'global' })).toBe('Global (available in all workspaces)')
    expect(label({ source: 'workspace' })).toBe('Workspace')
  })

  it('names the organisation\'s repository and commit, or its library', () => {
    const org = { repository: 'acme/skills', sha: '0123456789abcdef' } as LoadedSkill['org']
    expect(label({ source: 'org', org })).toBe('Organisation: acme/skills at 0123456')
    expect(label({ source: 'org', org: { ...org!, library: { orgName: 'Acme' } } as LoadedSkill['org'] })).toBe("Organisation: Acme's Skills Library")
  })
})
