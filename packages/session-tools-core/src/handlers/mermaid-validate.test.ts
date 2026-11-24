import { describe, expect, it } from 'bun:test';
import { handleMermaidValidate } from './mermaid-validate.ts';

function parseResult(result: Awaited<ReturnType<typeof handleMermaidValidate>>) {
  return JSON.parse(result.content[0]!.text) as { valid: boolean; message?: string; error?: string; suggestion?: string };
}

describe('handleMermaidValidate', () => {
  it('accepts xychart-beta diagrams supported by the renderer', async () => {
    const result = await handleMermaidValidate({} as any, {
      code: [
        'xychart-beta',
        '  title "Monthly Revenue"',
        '  x-axis [Jan, Feb, Mar]',
        '  y-axis "Revenue" 0 --> 100',
        '  bar [25, 45, 80]',
        '  line [20, 50, 70]',
      ].join('\n'),
    });

    expect(result.isError).toBeUndefined();
    expect(parseResult(result).valid).toBe(true);
  });

  it('accepts YAML frontmatter before the diagram', async () => {
    const result = await handleMermaidValidate({} as any, {
      code: [
        '---',
        'title: Frontmatter Example',
        '---',
        'graph LR',
        '  A --> B',
      ].join('\n'),
    });

    expect(result.isError).toBeUndefined();
    expect(parseResult(result).valid).toBe(true);
  });

  it('returns an error for invalid diagrams', async () => {
    const result = await handleMermaidValidate({} as any, {
      code: 'notADiagram\n  A --> B',
    });

    expect(result.isError).toBe(true);
    expect(parseResult(result).valid).toBe(false);
  });

  it('names the diagram types the app draws when the type is one it does not (gantt, pie)', async () => {
    for (const code of ['gantt\n  dateFormat YYYY-MM-DD\n  section Build\n  Core :a1, 2026-01-05, 2026-01-30', 'pie title Shares\n  "A" : 40\n  "B" : 60']) {
      const result = await handleMermaidValidate({} as any, { code });
      expect(result.isError).toBe(true);
      const parsed = parseResult(result);
      expect(parsed.valid).toBe(false);
      expect(parsed.suggestion).toContain('The app draws only flowchart (graph), sequenceDiagram, stateDiagram-v2, classDiagram, erDiagram and xychart-beta');
    }
  });

  // ART-62 (#304): a live run validated the flowchart, then answered with a block in chat
  it('a valid result says a diagram the person asked for is a mermaid artifact', async () => {
    const result = await handleMermaidValidate({} as any, { code: 'flowchart TD\n  A --> B' });
    expect(parseResult(result).message).toContain('is a `mermaid` artifact: make it with `create_artifact`');
  });

  it('refuses a flowchart node named end, which Mermaid and the exports refuse', async () => {
    const result = await handleMermaidValidate({} as any, { code: 'flowchart TD\n  credit --> end([Case closed])' });
    expect(result.isError).toBe(true);
    expect(parseResult(result).error).toContain('names a node `end`');
  });
});
