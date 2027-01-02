/** Whatever a model can hold, there is room to work right behind a summary: else the next one comes with the next file (#2305). */
import { expect, test } from 'bun:test'
import { afterSummaryCharacters } from '../../shared/src/agent/core/after-summary.ts'
import { getSessionToolProxyDefs } from '../../shared/src/agent/backend/pi/session-tool-defs.ts'
import { piMcpToolDefs } from '../../shared/src/agent/pi-agent/subprocess.ts'
import { DEFAULT_MCP_TOOL_SETTINGS, estimateToolDefinitionTokens, SMALL_CONTEXT_WINDOW } from '../../shared/src/mcp-config/tool-settings.ts'
import { ensureConfigDir } from '../../shared/src/config/storage.ts'
import { getSystemPrompt } from '../../shared/src/prompts/system.ts'
import { createCraftSettingsManager } from './session-settings.ts'
import { summaryTokensFor } from './summary-length.ts'

const noServers = { getConnectedSlugs: () => [], isMcpSource: () => false, getProxyToolDefs: () => [] }
// The list of the tools asks the settings whether the browser is one of them
ensureConfigDir()
const own = getSessionToolProxyDefs({ profile: 'default', hasEnabledSources: true, includeTeamTools: true })

// The second number is the person's own "Compact context at"
const windows: [number, number | null][] = [
  ...[32_000, 48_000, 65_535, 65_536, 80_000, 96_000, 100_000, 110_000, 128_000, 131_072, 200_000].map((window): [number, null] => [window, null]),
  [1_000_000, 100_000], [1_000_000, 200_000],
]

test.each(windows)('a window of %p tokens, shortened at %p, has a fifth of it free behind a summary', (contextWindow, compactAt) => {
  const autoCompactWindow = compactAt ?? undefined
  const room = Math.min(contextWindow, autoCompactWindow ?? Infinity)
  const tools = estimateToolDefinitionTokens(piMcpToolDefs(noServers, DEFAULT_MCP_TOOL_SETTINGS, () => [], contextWindow, own).filter(def => !def.deferred))
  const instructions = getSystemPrompt('', undefined, '/tmp/w', '/tmp/w', undefined, undefined, true, undefined, 'default', undefined, undefined, undefined,
    'code', undefined, undefined, undefined, contextWindow < SMALL_CONTEXT_WINDOW).length / 4
  const { reserveTokens, keepRecentTokens } = createCraftSettingsManager('main', { autoCompactWindow }).getCompactionSettings({ provider: 'own', id: 'own', contextWindow })
  const behind = tools + instructions + keepRecentTokens + summaryTokensFor(room) + afterSummaryCharacters(room) / 4
  expect((contextWindow - reserveTokens - behind) / room).toBeGreaterThan(0.2)
})
