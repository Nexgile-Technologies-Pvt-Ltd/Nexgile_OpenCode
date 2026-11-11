import { describe, expect, it } from 'bun:test';
import { getToolCategories, isMcpSourceTool, parseMcpToolName, toolMatchesAnyPattern, toolMatchesPattern } from '../tool-categories.ts';

describe('tool categories', () => {
  it('classifies built-in tools (PascalCase and Pi lowercase)', () => {
    expect(getToolCategories('Read')).toEqual(['read']);
    expect(getToolCategories('grep')).toEqual(['read']);
    expect(getToolCategories('Edit')).toEqual(['write']);
    expect(getToolCategories('Bash')).toEqual(['shell']);
    expect(getToolCategories('WebFetch')).toEqual(['web']);
    expect(getToolCategories('mcp__session__browser_tool')).toEqual(['web']);
    expect(getToolCategories('mcp__session__spec_task_update')).toEqual(['spec']);
    expect(getToolCategories('mcp__github__create_issue')).toEqual([]);
  });

  it('parses MCP tool names and tells sources from app tools', () => {
    expect(parseMcpToolName('mcp__my_server__do_it')).toEqual({ server: 'my_server', tool: 'do_it' });
    expect(parseMcpToolName('Read')).toBeNull();
    expect(isMcpSourceTool('mcp__github__x')).toBe(true);
    expect(isMcpSourceTool('mcp__session__spawn_session')).toBe(false);
  });

  it('matches categories, @mcp, @source, @builtin, wildcards and names', () => {
    expect(toolMatchesPattern('Write', 'write')).toBe(true);
    expect(toolMatchesPattern('Write', 'read')).toBe(false);
    expect(toolMatchesPattern('mcp__github__x', '@mcp')).toBe(true);
    expect(toolMatchesPattern('Read', '@mcp')).toBe(false);
    expect(toolMatchesPattern('Read', '@builtin')).toBe(true);
    expect(toolMatchesPattern('mcp__github__x', '@github')).toBe(true);
    expect(toolMatchesPattern('mcp__github__x', '@github/x')).toBe(true);
    expect(toolMatchesPattern('mcp__github__x', '@github/y')).toBe(false);
    expect(toolMatchesPattern('mcp__linear__x', '@github')).toBe(false);
    expect(toolMatchesPattern('mcp__github__list', 'mcp__github__*')).toBe(true);
    expect(toolMatchesPattern('bash', 'Bash')).toBe(true);
    expect(toolMatchesPattern('mcp__session__spawn_session', 'spawn_session')).toBe(true);
    expect(toolMatchesPattern('Anything', '*')).toBe(true);
    expect(toolMatchesAnyPattern('Edit', ['read', 'write'])).toBe(true);
    expect(toolMatchesAnyPattern('Edit', [])).toBe(false);
  });
});
