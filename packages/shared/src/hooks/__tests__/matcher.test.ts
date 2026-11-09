import { describe, expect, it } from 'bun:test';
import { join } from 'node:path';
import {
  canonicalToolName,
  getToolCategories,
  matchesHookMatcher,
  matchesToolMatcher,
  mcpServerOfTool,
} from '../matcher.ts';

describe('tool categories (both backends)', () => {
  it('maps Claude SDK tool names', () => {
    expect(getToolCategories('Read')).toEqual(['read']);
    expect(getToolCategories('Glob')).toEqual(['read']);
    expect(getToolCategories('Grep')).toEqual(['read']);
    expect(getToolCategories('Write')).toEqual(['write']);
    expect(getToolCategories('Edit')).toEqual(['write']);
    expect(getToolCategories('MultiEdit')).toEqual(['write']);
    expect(getToolCategories('NotebookEdit')).toEqual(['write']);
    expect(getToolCategories('Bash')).toEqual(['shell']);
    expect(getToolCategories('WebFetch')).toEqual(['web']);
    expect(getToolCategories('WebSearch')).toEqual(['web']);
    expect(getToolCategories('TodoWrite')).toEqual([]);
    expect(getToolCategories('mcp__linear__list_issues')).toEqual([]);
  });

  it("maps Pi's lowercase tool names", () => {
    expect(canonicalToolName('bash')).toBe('Bash');
    expect(getToolCategories('read')).toEqual(['read']);
    expect(getToolCategories('grep')).toEqual(['read']);
    expect(getToolCategories('find')).toEqual(['read']);
    expect(getToolCategories('ls')).toEqual(['read']);
    expect(getToolCategories('write')).toEqual(['write']);
    expect(getToolCategories('edit')).toEqual(['write']);
    expect(getToolCategories('bash')).toEqual(['shell']);
    expect(getToolCategories('web_fetch')).toEqual(['web']);
    expect(getToolCategories('web_search')).toEqual(['web']);
  });

  it('recognises spec tools by name, with or without the session prefix', () => {
    expect(getToolCategories('spec_update_task')).toEqual(['spec']);
    expect(getToolCategories('mcp__session__spec_update_task')).toEqual(['spec']);
    expect(getToolCategories('session__updateSpec')).toEqual(['spec']);
    expect(getToolCategories('inspect_file')).toEqual([]);
  });

  it('knows MCP servers, not session tools', () => {
    expect(mcpServerOfTool('mcp__linear__list_issues')).toBe('linear');
    expect(mcpServerOfTool('mcp__session__project_memory_append')).toBeNull();
    expect(mcpServerOfTool('Read')).toBeNull();
  });
});

describe('matchesToolMatcher', () => {
  it('matches categories, any, @mcp and @mcp.<server>', () => {
    expect(matchesToolMatcher('*', 'anything')).toBe(true);
    expect(matchesToolMatcher('shell', 'Bash')).toBe(true);
    expect(matchesToolMatcher('shell', 'bash')).toBe(true);
    expect(matchesToolMatcher('write', 'Read')).toBe(false);
    expect(matchesToolMatcher('@mcp', 'mcp__github__get_issue')).toBe(true);
    expect(matchesToolMatcher('@mcp', 'Bash')).toBe(false);
    expect(matchesToolMatcher('@mcp.github', 'mcp__github__get_issue')).toBe(true);
    expect(matchesToolMatcher('@mcp.github', 'mcp__linear__get_issue')).toBe(false);
  });

  it('falls back to a regex on the raw and canonical names', () => {
    expect(matchesToolMatcher('^Bash$', 'bash')).toBe(true);
    expect(matchesToolMatcher('^bash$', 'bash')).toBe(true);
    expect(matchesToolMatcher('Edit|Write', 'MultiEdit')).toBe(true);
    expect(matchesToolMatcher('mcp__linear__.*', 'mcp__linear__create_issue')).toBe(true);
    expect(matchesToolMatcher('([', 'Bash')).toBe(false);
  });
});

describe('matchesHookMatcher', () => {
  const root = join('/', 'proj');

  it('matches file globs relative to the project root', () => {
    const hook = { trigger: 'fileSave' as const, matcher: 'src/**/*.ts' };
    expect(matchesHookMatcher(hook, { filePath: 'src/a/b.ts' })).toBe(true);
    expect(matchesHookMatcher(hook, { filePath: join(root, 'src', 'a.ts'), projectRoot: root })).toBe(true);
    expect(matchesHookMatcher(hook, { filePath: join(root, 'lib', 'a.ts'), projectRoot: root })).toBe(false);
    expect(matchesHookMatcher(hook, {})).toBe(false);
    expect(matchesHookMatcher({ trigger: 'fileCreate', matcher: ['*.md', '*.txt'] }, { filePath: 'docs/x.md' })).toBe(true);
  });

  it('matches tool matchers for tool triggers', () => {
    const hook = { trigger: 'preToolUse' as const, matcher: ['write', '@mcp.github'] };
    expect(matchesHookMatcher(hook, { toolName: 'Edit' })).toBe(true);
    expect(matchesHookMatcher(hook, { toolName: 'edit' })).toBe(true);
    expect(matchesHookMatcher(hook, { toolName: 'mcp__github__create_issue' })).toBe(true);
    expect(matchesHookMatcher(hook, { toolName: 'Read' })).toBe(false);
    expect(matchesHookMatcher(hook, {})).toBe(false);
  });

  it('matches everything without a matcher, and ignores matchers of other triggers', () => {
    expect(matchesHookMatcher({ trigger: 'fileSave' }, { filePath: 'x' })).toBe(true);
    expect(matchesHookMatcher({ trigger: 'preToolUse' }, { toolName: 'Bash' })).toBe(true);
    expect(matchesHookMatcher({ trigger: 'promptSubmit', matcher: 'whatever' }, {})).toBe(true);
  });
});

describe('task trigger matchers (E7-4)', () => {
  it('match spec names by glob; empty matches every spec', () => {
    const pre = (matcher?: string | string[]) => ({ trigger: 'preTaskExecution' as const, matcher });
    expect(matchesHookMatcher(pre(), { specName: 'checkout' })).toBe(true);
    expect(matchesHookMatcher(pre(['billing-*', 'checkout']), { specName: 'checkout' })).toBe(true);
    expect(matchesHookMatcher(pre('billing-*'), { specName: 'billing-invoices' })).toBe(true);
    expect(matchesHookMatcher({ trigger: 'postTaskExecution', matcher: 'billing-*' }, { specName: 'checkout' })).toBe(false);
    expect(matchesHookMatcher(pre('checkout'), {})).toBe(false);
  });
});
