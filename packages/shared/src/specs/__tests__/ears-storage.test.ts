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

  it('LNG-3: an exported German spec is read as any other: its description, its criteria, its tasks and the check in the context', async () => {
    const { mkdirSync, mkdtempSync, rmSync, writeFileSync } = await import('fs');
    const { tmpdir } = await import('os');
    const { join } = await import('path');
    const { listSpecs, loadSpec } = await import('../storage.ts');
    const { formatSpecContext } = await import('../mentions.ts');
    const { buildStarterDocument } = await import('@nexgile/spec-model/starter-documents');
    const { validateBugfixMd } = await import('@nexgile/spec-model/bugfix');
    const root = mkdtempSync(join(tmpdir(), 'german-spec-'));
    const write = (slug: string, files: Record<string, string>) => {
      const dir = join(root, '.nexgile/specs', slug);
      mkdirSync(dir, { recursive: true });
      for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
    };
    const starter = (kind: 'requirements' | 'design' | 'tasks' | 'bugfix', description?: string) => buildStarterDocument(kind, 'Kasse', description, kind === 'bugfix' ? 'bugfix' : 'feature', undefined, undefined, { language: 'de' });
    try {
      write('kasse', {
        'requirements.md': starter('requirements', 'Kunden bezahlen an der Kasse.').replace(/^1\. .*$/m, '1. Die Kasse sollte schnell sein'),
        'design.md': starter('design'),
        'tasks.md': '# Umsetzungsplan: Kasse\n\n- [x] 1. Zahlung anzeigen\n  - _Requirements: 1.1_\n- [ ] 2. Beleg senden\n',
      });
      write('fehler', { 'bugfix.md': starter('bugfix', 'Die Summe fehlt.') });
      expect(listSpecs(root).map((s) => [s.name, s.type, s.description, s.taskProgress])).toEqual([
        ['fehler', 'bugfix', 'Die Summe fehlt.', { done: 0, total: 0 }],
        ['kasse', 'feature', 'Kunden bezahlen an der Kasse.', { done: 1, total: 2 }],
      ]);
      const spec = loadSpec(root, 'kasse')!;
      const parsed = parseRequirementsMd(spec.contents.requirements!);
      expect([parsed.language, parsed.requirements[0]!.criteria.map((c) => c.ears !== null)]).toEqual(['de', [false, true, true]]);
      expect(formatSpecContext(spec)).toContain('Criterion 1.1 uses "sollte"');
// the same findings as in English, each naming the German section
      const findings = (markdown: string) => validateBugfixMd(markdown).map((issue) => issue.message.replace(/^"[^"]*"/, ''));
      expect(findings(loadSpec(root, 'fehler')!.contents.bugfix!)).toEqual(findings(buildStarterDocument('bugfix', 'Kasse', 'Die Summe fehlt.', 'bugfix')));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
