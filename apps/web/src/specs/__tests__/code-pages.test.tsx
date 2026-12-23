/**
 * CIX-9 in the project's settings: the code page of a repository's mainframe files. What is drawn; saving, two tabs, the
 * roles and the kill switch are in `e2e/specs-code-page.e2e.ts`.
 */
import { describe, expect, test } from 'bun:test'
import { CODE_PAGES, type SpecProjectRepository } from '@nexgile/platform-client'
import en from '@nexgile/shared/i18n/locales/en.json'
import { CodePagesSetting, codePageName, codePageRegion } from '../components/CodePages'
import { render, textOf } from './fixtures'

const words = en as Record<string, string>
const repository = (fullName: string, codePage?: SpecProjectRepository['codePage']): SpecProjectRepository => ({
  id: crypto.randomUUID(),
  gitRepositoryId: crypto.randomUUID(),
  fullName,
  defaultBranch: 'main',
  removed: false,
  agentReads: 'kept_open',
  agentReadsChosen: false,
  specsRoot: '.nexgile/specs',
  steeringRoot: '.nexgile/steering',
  workspaceId: null,
  connectedBy: null,
  connectedAt: '2026-12-22T10:00:00.000Z',
  ...(codePage === undefined ? {} : { codePage }),
})
const setting = (...repositories: SpecProjectRepository[]) =>
  render(<CodePagesSetting orgId="o" projectId="p" repositories={repositories} client={{ call: async () => { throw new Error('nothing is asked for while it is drawn') } }} />)

describe('the code pages', () => {
  test('each has its number and the countries it is for, and the ones with the euro sign those of the page they replace', () => {
    expect(CODE_PAGES.map(codePageName)).toContain('IBM-1047')
    const labels = CODE_PAGES.map((page) => {
      const { key, regionKey } = codePageRegion(page)
      expect([page, typeof words[key], typeof words[regionKey]]).toEqual([page, 'string', 'string'])
      return words[key]!.replace('{{page}}', codePageName(page)).replace('{{region}}', words[regionKey]!)
    })
    expect(new Set(labels).size).toBe(CODE_PAGES.length)
    expect(labels).toContain('IBM-273 (Germany, Austria)')
    expect(labels).toContain('IBM-1141 (Germany, Austria, with the euro sign)')
  })
})

describe('the setting', () => {
  test('a labelled list for each repository with its saved page, and no button before a change', () => {
    const html = setting(repository('acme/pay', 'ibm1141'), repository('acme/shop', null), repository('acme/older'))
    expect([...html.matchAll(/data-code-page-of="([^"]+)"/g)].map(m => m[1])).toEqual(['acme/pay', 'acme/shop', 'acme/older'])
    expect(html.match(/<option[^>]*>/g)).toHaveLength(3 * (CODE_PAGES.length + 1))
    expect([...html.matchAll(/<option value="([^"]*)" selected="">/g)].map(m => m[1])).toEqual(['ibm1141', '', ''])
    for (const id of html.matchAll(/<select id="([^"]+)"/g)) expect(html).toContain(`<label for="${id[1]}"`)
    expect(html).not.toContain('data-code-page-save')
    expect(html).not.toContain('disabled=""')
    expect(textOf(html)).toContain('Code page of acme/pay')
  })

  test("a repository's name is text", () => {
    const html = setting(repository('acme/<img src=x onerror=alert(1)>'))
    expect(html).not.toContain('<img')
    expect(html).toContain('acme/&lt;img src=x onerror=alert(1)&gt;')
  })
})
