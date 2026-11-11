/**
 * MCP-08 (#173): an MCP prompt's arguments are asked for, then the prompt runs.
 *
 * - `buildMcpPromptCommandText` writes the values the dialog collected as a command the host
 *   reads back to the same values (quotes, spaces, backslashes and new lines survive);
 * - `mcpPromptMissingArguments` says when a typed command lacks a required argument, so the
 *   composer asks instead of sending.
 */
import { describe, expect, it } from 'bun:test';
import {
  buildMcpPromptCommandText,
  mapMcpPromptArguments,
  mcpPromptMissingArguments,
  parseMcpPromptCommand,
  parseNamedArguments,
  quoteArgumentValue,
} from '../mcp-prompts.ts';

const SPECS = [{ name: 'pr', required: true }, { name: 'tone' }, { name: 'focus', required: true }];
const GROUPS = [
  {
    sourceSlug: 'gh',
    sourceName: 'GitHub',
    prompts: [
      { name: 'summarize', description: 'Summarize a PR', arguments: SPECS },
      { name: 'standup' },
    ],
  },
];

function roundTrip(values: Record<string, string>): Record<string, string> {
  const text = buildMcpPromptCommandText('gh', 'summarize', values, SPECS);
  const parsed = parseMcpPromptCommand(text)!;
  expect(parsed).toMatchObject({ sourceSlug: 'gh', promptName: 'summarize' });
  return mapMcpPromptArguments(parsed.args, SPECS).values;
}

describe('buildMcpPromptCommandText', () => {
  it('writes the values in the declared order, quoting only when needed', () => {
    expect(buildMcpPromptCommandText('gh', 'summarize', { focus: 'tests and docs', pr: '42' }, SPECS))
      .toBe('/mcp__gh__summarize pr=42 focus="tests and docs"');
    expect(buildMcpPromptCommandText('gh', 'standup', {})).toBe('/mcp__gh__standup');
    // Empty values are left out
    expect(buildMcpPromptCommandText('gh', 'summarize', { pr: '7', tone: '' }, SPECS)).toBe('/mcp__gh__summarize pr=7');
  });

  it('reads back to the same values', () => {
    const cases: Array<Record<string, string>> = [
      { pr: '42', focus: 'security' },
      { pr: '42', tone: 'short and "friendly"', focus: "the author's notes" },
      { pr: 'C:\\repo\\pr', focus: 'line one\nline two' },
      { pr: '1', focus: 'ends with a backslash \\' },
      { pr: 'tone=loud', focus: '"quoted"' },
    ];
    for (const values of cases) expect(roundTrip(values)).toEqual(values);
  });

  it('quotes a value with spaces, quotes or backslashes', () => {
    expect(quoteArgumentValue('plain')).toBe('plain');
    expect(quoteArgumentValue('')).toBe('""');
    expect(quoteArgumentValue('a b')).toBe('"a b"');
    expect(quoteArgumentValue('say "hi"')).toBe('"say \\"hi\\""');
    expect(parseNamedArguments('x="say \\"hi\\"" "a\\\\b"')).toEqual({ named: { x: 'say "hi"' }, positional: ['a\\b'] });
  });
});

describe('mcpPromptMissingArguments', () => {
  it('names the required arguments a typed command lacks, with what was typed', () => {
    const result = mcpPromptMissingArguments('/mcp__gh__summarize 42', GROUPS);
    expect(result?.prompt.name).toBe('summarize');
    expect(result?.group.sourceName).toBe('GitHub');
    expect(result?.values).toEqual({ pr: '42' });
    expect(result?.missing).toEqual(['focus']);
    expect(mcpPromptMissingArguments('/mcp__gh__summarize', GROUPS)?.missing).toEqual(['pr', 'focus']);
  });

  it('lets a complete command, a prompt without arguments and unknown commands through', () => {
    expect(mcpPromptMissingArguments('/mcp__gh__summarize pr=1 focus=docs', GROUPS)).toBeNull();
    expect(mcpPromptMissingArguments('/mcp__gh__standup', GROUPS)).toBeNull();
    expect(mcpPromptMissingArguments('/mcp__gh__unknown', GROUPS)).toBeNull();
    expect(mcpPromptMissingArguments('/mcp__other__summarize', GROUPS)).toBeNull();
    expect(mcpPromptMissingArguments('summarize 42', GROUPS)).toBeNull();
  });
});
