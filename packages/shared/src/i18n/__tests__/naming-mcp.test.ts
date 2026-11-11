/**
 * MCP-12 (#177): no MCP surface calls an MCP server a "source". The MCP Servers page,
 * the MCP Marketplace, the install dialogs, the folder MCP review, the MCP variables
 * page, MCP logs, and the MCP parts of a server's own page and menus say "server".
 * Sources stays for API and local sources.
 *
 * Checked in every language file, with each language's word for "source".
 */
import { describe, expect, it } from 'bun:test'
import { readdirSync, readFileSync } from 'fs'
import { join } from 'path'
import en from '../locales/en.json'
import de from '../locales/de.json'
import es from '../locales/es.json'
import hu from '../locales/hu.json'
import ja from '../locales/ja.json'
import pl from '../locales/pl.json'
import zhHans from '../locales/zh-Hans.json'

/** Each language's word for a source ("erőforrás" and "リソース" are resources, not sources) */
const SOURCE_WORD: Record<string, { messages: Record<string, string>; word: RegExp }> = {
  en: { messages: en, word: /\bsources?\b/i },
  de: { messages: de, word: /quelle/i },
  es: { messages: es, word: /\bfuentes?\b|\borigen\b/i },
  hu: { messages: hu, word: /(?<!erő)forrás/i },
  ja: { messages: ja, word: /(?<!リ)ソース/ },
  pl: { messages: pl, word: /źródł/i },
  'zh-Hans': { messages: zhHans, word: /来源|数据源/ },
}

/** Strings only MCP surfaces show */
const MCP_PREFIXES = ['mcp.', 'mcpInstall.', 'mcpMarketplace.', 'mcpProject.', 'mcpServers.', 'settings.mcp.', 'settings.mcpEnvVars.', 'settings.mcpMarketplace.']

/** Strings of shared screens that are about an MCP server */
const MCP_KEYS = [
  'hooks.gallery.starter.figma-check.requires',
  'settings.directory.browseDesc',
  'settings.output.emptyMcp',
  'settings.plugins.claudeSync.mcpServersDesc',
  'sidebarMenu.deleteServer',
  'sourceInfo.deletedServer',
  'sourceInfo.envVarApproved',
  'sourceInfo.envVarsNotExpandedDesc',
  'sourceInfo.envVarsNotExpandedTitle',
  'sourceInfo.failedToDeleteServer',
  'sourceInfo.localMcpDisabled',
  'sourceInfo.sourceDisabled',
  'sourcesList.emptyDescription',
  'sourcesList.noMcpServers',
  'toast.deletedServer',
  'toast.failedToDeleteServer',
]

const isMcpKey = (key: string) => MCP_PREFIXES.some(prefix => key.startsWith(prefix)) || MCP_KEYS.includes(key)

describe('MCP-12 naming: an MCP server is never called a source', () => {
  for (const [language, { messages, word }] of Object.entries(SOURCE_WORD)) {
    it(`${language}: no MCP string says source`, () => {
      const offenders = Object.entries(messages)
        .filter(([key, value]) => isMcpKey(key) && word.test(value))
        .map(([key, value]) => `${key}: ${value}`)
      expect(offenders).toEqual([])
    })
  }

  it('every listed key exists', () => {
    expect(MCP_KEYS.filter(key => !(key in en))).toEqual([])
  })

  it('uses the reference labels', () => {
    const messages = en as Record<string, string>
    expect(messages['sidebarMenu.deleteServer']).toBe('Delete server')
    expect(messages['mcpServers.serverRow.delete']).toBe('Delete server')
    expect(messages['mcpInstall.scopeUser']).toBe('Global')
    expect(messages['mcpInstall.installedUser']).toBe('Added to your global mcp.json. It is listed under MCP Servers in every workspace.')
    expect(messages['mcpServers.origin.source']).toBeUndefined()
  })

  it('the MCP screens use no string that says source', () => {
    const renderer = join(import.meta.dir, '../../../../../apps/electron/src/renderer')
    const files = [
      ...readdirSync(join(renderer, 'components/mcp')).filter(name => name.endsWith('.tsx')).map(name => join(renderer, 'components/mcp', name)),
      ...readdirSync(join(renderer, 'pages/settings')).filter(name => /^Mcp.*\.tsx$/.test(name)).map(name => join(renderer, 'pages/settings', name)),
    ]
    expect(files.length).toBeGreaterThan(5)
    const messages = en as Record<string, string>
    const offenders: string[] = []
    for (const file of files) {
      const text = readFileSync(file, 'utf-8')
      for (const [, key] of text.matchAll(/\bt\(\s*['"`]([A-Za-z0-9_.-]+)['"`]/g)) {
        const value = messages[key!] ?? messages[`${key}_other`]
        if (value && SOURCE_WORD.en!.word.test(value)) offenders.push(`${file.slice(renderer.length + 1)} ${key}: ${value}`)
      }
    }
    expect(offenders).toEqual([])
  })
})
