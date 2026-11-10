/**
 * NAM-04 (issue #200): Browser and MCP surface names, as in the Coding Agent.
 *
 * | Coding Agent | OpenCode before | Now |
 * | Browser panel | Browser pane / dock | "Browser panel" |
 * | Open window | Pop out ("Open in separate window") | "Open window" (BRW-13 adds Show window / Bring back) |
 * | Record test | Record (workflow) | "Record test" for journeys, "Record workflow" for the skill recorder |
 * | MCP Servers | Sources (MCP kind) | "MCP Servers" for MCP; "Sources" for API and local |
 * | MCP Marketplace | Directory | "MCP Marketplace" for MCP entries; Directory for plugins |
 * | Global / This project | User mcp.json / This workspace | "Global"; the folder's file is "This folder" (NAM-05) |
 *
 * Checked in every language file: each locale uses its own word for a surface everywhere.
 */
import { describe, expect, it } from 'bun:test';
import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';

const dir = join(import.meta.dir, '../locales');
const locales = Object.fromEntries(
  readdirSync(dir).filter(f => f.endsWith('.json')).map(f => [f.slice(0, -5), JSON.parse(readFileSync(join(dir, f), 'utf-8')) as Record<string, string>]),
);
const en = locales.en!;

describe('NAM-04 surface names (English)', () => {
  it('the browser surface is the Browser panel, and its pop-out is Open window', () => {
    expect(en['browser.panelName']).toBe('Browser panel');
    expect(en['browser.closePane']).toBe('Close Browser panel');
    expect(en['browser.popOut']).toBe('Open window');
    expect(en['browser.popOutHint']).toContain('cookies and sign-ins');
    expect(en['settings.browser.inlinePanel.label']).toBe('Use the inline Browser panel');
    expect(en['settings.browser.window.description']).toContain('Open window in the Browser panel');
  });

  it('Record test records a journey; the skill recorder keeps its own Record workflow entry', () => {
    expect(en['browser.journey.record']).toBe('Record test');
    expect(en['browser.workflow.record']).toBe('Record workflow');
  });

  it('MCP sources are MCP Servers; API and local sources stay Sources', () => {
    expect(en['sidebar.mcps']).toBe('MCP Servers');
    expect(en['settings.mcp.title']).toBe('MCP Servers');
    expect(en['sourcesList.noMcpServers']).toBe('No MCP servers configured.');
    expect(en['sidebarMenu.learnMoreMcp']).toBe('Learn More about MCP Servers');
    expect(en['sidebar.sources']).toBe('Sources');
    expect(en['mcpInstall.installedUser']).toContain('MCP Servers');
    expect(en['mcpInstall.installedWorkspace']).toContain('MCP Servers');
  });

  it('MCP entries are found in the MCP Marketplace; the Directory is for plugins', () => {
    expect(en['settings.mcpMarketplace.title']).toBe('MCP Marketplace');
    expect(en['mcpMarketplace.browseButton']).toBe('MCP Marketplace');
    expect(en['shortcuts.action.openMcpMarketplace']).toBe('Open MCP Marketplace');
    expect(en['settings.directory.title']).toBe('Directory');
    expect(en['settings.directory.description']).toBe('Discover plugins and connectors. MCP servers are in the MCP Marketplace.');
  });

  it('the user mcp.json is Global everywhere', () => {
    expect(en['mcpInstall.scopeUser']).toBe('Global');
    expect(en['mcpMarketplace.install.scopeGlobal']).toBe('Global');
    expect(en['shortcuts.action.openUserMcpConfig']).toBe('Edit Global MCP');
    expect(en['mcpServers.editGlobalMCP']).toBe('Edit Global MCP');
    // The folder's file keeps NAM-05's "folder" for the Coding Agent's "This project"
    expect(en['mcpMarketplace.install.scopeProject']).toBe('This folder');
    const userMcpJson = Object.entries(en).filter(([, value]) => /\buser mcp\.json\b|User MCP Config/.test(value));
    expect(userMcpJson).toEqual([]);
  });
});

describe('NAM-04 surface names (every language file)', () => {
  const OLD_ENGLISH = ['Open in separate window', 'Browse MCP servers', 'All workspaces (user mcp.json)', 'Open User MCP Config', 'MCPs'];

  for (const [lang, messages] of Object.entries(locales)) {
    it(`${lang}: one word per surface`, () => {
      // MCP sources are named as the MCP Servers settings page, MCP entries as the MCP Marketplace page
      expect(messages['sidebar.mcps']).toBe(messages['settings.mcp.title']!);
      expect(messages['mcpMarketplace.browseButton']).toBe(messages['settings.mcpMarketplace.title']!);
      // The user mcp.json is the same "Global" in the install dialog and the MCP Marketplace
      expect(messages['mcpInstall.scopeUser']).toBe(messages['mcpMarketplace.install.scopeGlobal']!);
      expect(messages['shortcuts.action.openUserMcpConfig']).toBe(messages['mcpServers.editGlobalMCP']!);
      // Settings → Browser names the Open window button by its own label
      expect(messages['settings.browser.window.description']).toContain(messages['browser.popOut']!);
      expect(messages['settings.browser.inlinePanel.description']).toContain(messages['browser.popOut']!);
      // Both recorders keep their own entries
      expect(messages['browser.journey.record']).toBeTruthy();
      expect(messages['browser.workflow.record']).toBeTruthy();
      expect(messages['browser.journey.record']).not.toBe(messages['browser.workflow.record']!);
      for (const key of ['browser.panelName', 'browser.popOutHint', 'sourcesList.noMcpServers']) expect(messages[key]).toBeTruthy();
      if (lang !== 'en') {
        for (const key of ['browser.popOut', 'mcpMarketplace.browseButton', 'sidebar.mcps', 'shortcuts.action.openUserMcpConfig']) {
          expect(OLD_ENGLISH).not.toContain(messages[key]!);
        }
      }
    });
  }

  it('German calls the panel Browser-Panel throughout', () => {
    expect(Object.entries(locales.de!).filter(([, value]) => value.includes('Browser-Bereich'))).toEqual([]);
  });
});
