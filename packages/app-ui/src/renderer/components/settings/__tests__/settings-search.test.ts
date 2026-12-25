/** The search of the settings window finds the settings on a page, not only the page's name (../settings-search.ts). */
import { describe, expect, test } from 'bun:test'
import en from '@nexgile/shared/i18n/locales/en.json'
import { SETTINGS_PAGES } from '../../../../shared/settings-registry'
import { searchSettingsPages, settingsOfPage } from '../settings-search'

const texts = en as Record<string, string>
const t = (key: string) => texts[key] ?? key
const pages = SETTINGS_PAGES.filter(p => !('parent' in p))
const search = (query: string, offered: (name: string) => boolean = () => true) =>
  searchSettingsPages(pages, query, t, texts, offered).map(f => (f.setting ? `${f.page.id}: ${f.setting}` : f.page.id))

describe('searchSettingsPages', () => {
  test('a setting is found by its name, and the page says which one', () => {
    expect(search('timeout')).toContain('ai: Command timeout')
    expect(search('command timeout')).toEqual(['ai: Command timeout'])
    expect(search('sandbox')[0]).toMatch(/^app: .*[Ss]andbox/)
    expect(search('awake')[0]).toMatch(/^app: /)
  })

  test('pages whose own name or description has it come first and name no setting', () => {
    expect(search('appearance')[0]).toBe('appearance')
    const found = search('model')
    const firstSetting = found.findIndex(f => f.includes(':'))
    expect(found.slice(firstSetting).every(f => f.includes(':'))).toBe(true)
  })

  test('a page shown inside another is found through its parent, and nothing typed shows every page', () => {
    expect(search('marketplace')).toContain('mcp')
    expect(search('  ')).toEqual(pages.map(p => p.id))
    expect(search('zzqx')).toEqual([])
  })

  test('a section the host leaves out is not found, nor are errors and buttons', () => {
    expect(search('proxy')).toContain('app: HTTP proxy')
    expect(search('proxy', name => name !== 'setNetworkProxySettings')).not.toContain('app: HTTP proxy')
    expect(search('awake', name => name !== 'setKeepAwakeWhileRunning' && name !== 'setBackgroundSettings')).toEqual([])
    expect(settingsOfPage('app', texts, () => true).map(s => s.name)).not.toContain(texts['settings.sandbox.saveFailed'])
  })
})
