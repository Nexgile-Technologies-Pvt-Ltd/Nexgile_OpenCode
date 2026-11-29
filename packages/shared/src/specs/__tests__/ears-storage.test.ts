import { describe, expect, it } from 'bun:test';
import { EARS_PATTERNS, parseRequirementsMd } from '@nexgile/spec-model/ears';

describe('EARS in specs', () => {
  it('new feature specs start from the EARS template and the agent prompt teaches EARS', async () => {
    const { mkdtempSync, readFileSync, rmSync } = await import('fs');
    const { tmpdir } = await import('os');
    const { join } = await import('path');
    const { createSpec } = await import('../storage.ts');
    const { getSpecAgentPrompt } = await import('@nexgile/spec-model/spec-agent-prompt');
    const root = mkdtempSync(join(tmpdir(), 'ears-spec-'));
    try {
      const spec = createSpec(root, 'Dark mode', 'feature', { description: 'A dark theme.' });
      const md = readFileSync(join(spec.path, 'requirements.md'), 'utf-8');
      const parsed = parseRequirementsMd(md);
      expect(parsed.introduction).toBe('A dark theme.');
      expect(parsed.requirements[0]!.criteria.map((c) => c.text)).toEqual([
        'WHEN <trigger> THEN THE <system> SHALL <response>',
        'IF <unwanted condition> THEN THE <system> SHALL <response>',
        'WHILE <state> THE <system> SHALL <response>',
      ]);
      expect(parsed.requirements[0]!.criteria.every((c) => c.ears)).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
    const prompt = getSpecAgentPrompt({ specsDir: '/p/.nexgile/specs' });
    for (const p of EARS_PATTERNS) expect(prompt).toContain(p.template);
  });

  it('the #spec context flags criteria that are not EARS', async () => {
    const { formatSpecContext } = await import('../mentions.ts');
    const ctx = formatSpecContext({
      name: 'x',
      type: 'feature',
      path: '/p/x',
      docs: [{ kind: 'requirements', fileName: 'requirements.md', path: '/p/x/requirements.md', exists: true }],
      updatedAt: 0,
      taskProgress: { done: 0, total: 0 },
      contents: { requirements: '### Requirement 1: A\n\n#### Acceptance Criteria\n\n1. It should be fast\n' },
    });
    expect(ctx).toContain('<ears_check issues="1">');
    expect(ctx).toContain('Criterion 1.1 uses "should"');
  });
});
