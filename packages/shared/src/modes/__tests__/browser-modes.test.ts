import { describe, expect, it } from 'bun:test';
import { getModeBySlug } from '../builtin.ts';
import {
  BROWSER_ACT_REMEMBER_KEY,
  BROWSERLESS_MODES,
  browserAskPrompt,
  browserCommandRefusal,
} from '../browser-modes.ts';
import { getModePromptSection } from '../prompt.ts';
import { isToolOfferedInMode } from '../tool-groups.ts';
import { browserCommandNames } from '../../agent/browser-tool-runtime.ts';

const mode = (slug: string) => {
  const found = getModeBySlug(slug);
  if (!found) throw new Error(`no mode ${slug}`);
  return found;
};
const none = () => false;

describe('browser per mode (Coding Agent browserCalls.ts)', () => {
  it('offers no browser in the eight browserless modes, and the browser in Code, Debug, Tester', () => {
    for (const slug of BROWSERLESS_MODES) {
      const m = getModeBySlug(slug);
      if (!m) continue;
      for (const tool of ['mcp__session__browser_tool', 'browser_tool', 'mcp__session__browser_request_takeover']) {
        expect(isToolOfferedInMode(m, tool)).toBe(false);
      }
    }
    for (const slug of ['code', 'debug', 'tester', 'testgen', 'api-tester']) {
      expect(isToolOfferedInMode(mode(slug), 'mcp__session__browser_tool')).toBe(true);
    }
    // The mode's own line says so
    expect(getModePromptSection(mode('chat'))).not.toContain('use MCP sources and the browser');
  });

  it('every browserless mode exists in this app', () => {
    for (const slug of BROWSERLESS_MODES) expect(getModeBySlug(slug)?.slug).toBe(slug);
  });

  it('reads the commands of a call: batches, array mode, quotes', () => {
    expect(browserCommandNames('click-at 350 200')).toEqual(['click-at']);
    expect(browserCommandNames('fill @e1 "a; b"; Click @e3; route */api --status 500')).toEqual(['fill', 'click', 'route']);
    expect(browserCommandNames(['evaluate', 'var x = 1; x'])).toEqual(['evaluate']);
    expect(browserCommandNames('')).toEqual([]);
    expect(browserCommandNames(undefined)).toEqual([]);
  });

  it('the mouse at a point and request mocking only in the testing modes; mocking never in a thread', () => {
    expect(browserCommandRefusal(mode('code'), ['snapshot', 'click-at'])).toStartWith('The browser command "click-at" (the mouse at a point of the page) is not allowed in Code mode');
    expect(browserCommandRefusal(mode('debug'), ['mouse-wheel'])).toContain('not allowed in Debug mode');
    expect(browserCommandRefusal(mode('code'), ['route'])).toStartWith('The browser command "route" (request mocking) is not allowed in Code mode');
    expect(browserCommandRefusal(mode('code'), ['network-state'])).toContain('request mocking');
    expect(browserCommandRefusal(mode('code'), ['click', 'fill', 'snapshot', 'hover'])).toBeUndefined();
    for (const slug of ['tester', 'testgen', 'api-tester']) {
      expect(browserCommandRefusal(mode(slug), ['click-at', 'drag', 'route', 'route-list'])).toBeUndefined();
    }
    expect(browserCommandRefusal(mode('tester'), ['route'], true)).toBe('The browser command "route" (request mocking) is not allowed in a project thread: its report must show the app as it is.');
    expect(browserCommandRefusal(mode('tester'), ['click-at'], true)).toBeUndefined();
  });

  it('Ask level: a testing mode runs browser steps unasked, other modes ask for steps that act, evaluate always asks', () => {
    expect(browserAskPrompt('tester', 'mcp__session__browser_tool', ['click'], 'click @e3', none)).toBeNull();
    expect(browserAskPrompt('code', 'mcp__session__browser_tool', ['snapshot'], 'snapshot', none)).toBeNull();
    expect(browserAskPrompt('code', 'browser_tool', ['screenshot', 'console'], 'screenshot; console', none)).toBeNull();
    expect(browserAskPrompt('code', 'mcp__session__browser_tool', ['navigate'], 'navigate http://localhost:3000', none))
      .toEqual({ promptType: 'mcp_mutation', description: 'Browser: navigate http://localhost:3000', command: 'navigate http://localhost:3000', remember: { kind: 'command', key: BROWSER_ACT_REMEMBER_KEY } });
    expect(browserAskPrompt('code', 'mcp__session__browser_tool', ['snapshot', 'click'], 'snapshot; click @e2', none)?.description).toBe('Browser: snapshot; click @e2');
    expect(browserAskPrompt('code', 'mcp__session__browser_handle_dialog', [], '', none)?.description).toBe("Browser: answer the page's dialog");
    expect(browserAskPrompt('code', 'mcp__session__browser_request_takeover', [], '', none)).toBeNull();
    expect(browserAskPrompt('tester', 'mcp__session__browser_tool', ['evaluate'], 'evaluate document.title', none)?.description).toBe('Browser: run JavaScript in the page: evaluate document.title');
    // "Always Allow" for the session
    expect(browserAskPrompt('code', 'browser_tool', ['click'], 'click @e2', key => key === BROWSER_ACT_REMEMBER_KEY)).toBeNull();
    expect(browserAskPrompt('code', 'Read', [], '', none)).toBeNull();
  });
});
