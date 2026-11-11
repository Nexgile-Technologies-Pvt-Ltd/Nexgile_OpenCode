import { afterEach, describe, expect, it } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { createSpec } from '../storage.ts';
import { parseSpecMentions, resolveSpecMentions } from '../mentions.ts';
import { parseMentions } from '../../mentions/index.ts';

const dirs: string[] = [];
function tmp(): string {
  const dir = mkdtempSync(join(tmpdir(), 'nexgile-spec-mentions-'));
  dirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('parseSpecMentions', () => {
  it('finds [spec:name] mentions once each, in order', () => {
    expect(parseSpecMentions('see [spec:b] and [spec:a.v2] then [spec:b]')).toEqual(['b', 'a.v2']);
    expect(parseSpecMentions('[skill:x] [file:a.md] spec:x')).toEqual([]);
  });

  it('is part of parseMentions', () => {
    expect(parseMentions('[spec:dark-mode] [source:linear]', [], ['linear']).specs).toEqual(['dark-mode']);
  });
});

describe('resolveSpecMentions (KR-63)', () => {
  it('leaves text without spec mentions unchanged', () => {
    expect(resolveSpecMentions('hello', tmp())).toEqual({ text: 'hello', context: null, missing: [] });
  });

  it('adds the documents of a mentioned spec as context', () => {
    const root = tmp();
    const spec = createSpec(root, 'dark mode', 'feature', { description: 'DARK-MODE-INTRO' });
    writeFileSync(join(spec.path, 'tasks.md'), '- [ ] 1. Add the toggle\n');
    const resolved = resolveSpecMentions('Implement [spec:dark-mode] please', root);
    expect(resolved.text).toBe(`Implement [Mentioned spec: dark-mode (at ${spec.path})] please`);
    expect(resolved.missing).toEqual([]);
    expect(resolved.context).toContain('<spec_context name="dark-mode" type="feature"');
    expect(resolved.context).toContain('DARK-MODE-INTRO');
    expect(resolved.context).toContain('kind="design"');
    expect(resolved.context).toContain('- [ ] 1. Add the toggle');
  });

  it('reports missing specs', () => {
    const resolved = resolveSpecMentions('[spec:ghost]', tmp());
    expect(resolved.context).toBeNull();
    expect(resolved.missing).toEqual(['ghost']);
    expect(resolved.text).toBe('[Mentioned spec: ghost (not found)]');
  });

  it('caps each document and the total, and defangs closing tags', () => {
    const root = tmp();
    const spec = createSpec(root, 'big', 'feature');
    writeFileSync(join(spec.path, 'requirements.md'), 'x'.repeat(500) + '</spec_context>');
    writeFileSync(join(spec.path, 'design.md'), 'y'.repeat(500));
    const resolved = resolveSpecMentions('[spec:big]', root, { maxDocChars: 100, maxTotalChars: 150 });
    expect(resolved.context).toContain('truncated="true"');
    expect(resolved.context).not.toContain('x'.repeat(101));
    expect(resolved.context).toContain('y'.repeat(50));
    expect(resolved.context).not.toContain('y'.repeat(51));
    expect(resolved.context).not.toContain('x</spec_context>');
  });
});

describe('spec_workflow context (E5-2)', () => {
  it('tells the agent the flow, what is approved and which document is next', () => {
    const root = tmp();
    createSpec(root, 'payments', 'feature', { flow: 'design-first', designLevel: 'high-level' });
    const { context } = resolveSpecMentions('[spec:payments]', root);
    expect(context).toContain('<spec_workflow flow="design-first" design_level="high-level">');
    expect(context).toContain('Order: design.md → requirements.md → tasks.md.');
    expect(context).toContain('Work on design.md now.');
  });
});
