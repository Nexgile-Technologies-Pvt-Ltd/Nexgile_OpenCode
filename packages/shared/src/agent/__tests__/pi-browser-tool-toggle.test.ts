/**
 * Pi `browser_tool` toggle test.
 *
 * Verifies that when `getBrowserToolEnabled()` returns false, the Pi backend
 * does not register `mcp__session__browser_tool` — matching Claude's gate.
 *
 * Both backends filter through `getSessionToolDefs` (session-tools-core), whose
 * `includeBrowser` option is covered by tool-defs-filtering.test.ts. Pi reaches it
 * through `getSessionToolProxyDefs` (backend/pi/session-tool-defs.ts) during
 * subprocess setup. To avoid spinning up a full subprocess, we do a textual
 * contract check that the gate is still wired; if the setting is no longer passed
 * or Pi stops using the shared helper, the test fails so the regression is caught.
 */

import { describe, it, expect } from 'bun:test'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

// PiAgent's code is pi-agent.ts plus its method modules in pi-agent/ (issue #90).
const piAgentDir = join(__dirname, '..', 'pi-agent')
const readPiAgentSource = () => [
  readFileSync(join(__dirname, '..', 'pi-agent.ts'), 'utf-8'),
  ...readdirSync(piAgentDir).filter((f) => f.endsWith('.ts')).map((f) => readFileSync(join(piAgentDir, f), 'utf-8')),
].join('\n')

describe('pi-agent browser_tool toggle (contract)', () => {
  const piAgentSource = readPiAgentSource()
  const proxyDefsSource = readFileSync(join(__dirname, '..', 'backend', 'pi', 'session-tool-defs.ts'), 'utf-8')

  it('registers session tools through the shared proxy-defs helper', () => {
    expect(piAgentSource).toContain('getSessionToolProxyDefs(')
  })

  it('passes the Settings > Browser gate (and Coding mode\'s "Check UI changes") to the shared tool filter', () => {
    expect(proxyDefsSource).toMatch(/import \{[^}]*\bisBrowserToolAvailable\b[^}]*\} from ['"]\.\.\/\.\.\/\.\.\/config\/storage(\.ts)?['"]/)
    expect(proxyDefsSource).toContain('includeBrowser: isBrowserToolAvailable(profileOptions?.profile)')
  })

  it('offers the Office add-in tools only while the add-ins are turned on (#71)', () => {
    expect(proxyDefsSource).toMatch(/import \{[^}]*\bgetOfficeAddinsEnabled\b[^}]*\} from ['"]\.\.\/\.\.\/\.\.\/config\/storage(\.ts)?['"]/)
    expect(proxyDefsSource).toContain('includeOffice: getOfficeAddinsEnabled()')
  })

  // script_sandbox has no isolation backend on Windows: both backends offer tools for this platform only
  it('offers only the tools that run on this platform, as Claude does', () => {
    const claudeToolsSource = readFileSync(join(__dirname, '..', 'session-scoped-tools.ts'), 'utf-8')
    expect(proxyDefsSource).toContain('platform: process.platform')
    expect(claudeToolsSource).toContain('platform: process.platform')
  })
})
