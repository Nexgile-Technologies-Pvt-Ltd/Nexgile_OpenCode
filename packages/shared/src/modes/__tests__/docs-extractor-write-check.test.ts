import { describe, expect, it } from 'bun:test';
import { resolveSessionMode } from '../builtin';
import { evaluateModeToolUse } from '../policy';
import { DOCS_EXTRACTOR_TURN_CONTEXT } from '../docs-extractor-context';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { stringify } from 'yaml';

const path = 'agent_generated/docs-extraction/EXTRACT-feature.yaml';
const decide = (content: string, slug = 'docs-extractor', tool = 'Write', file = path) =>
  evaluateModeToolUse(resolveSessionMode(slug), tool, { file_path: file, content });

describe('Docs Extractor report writes', () => {
  it('rejects observed malformed values before writing, in both backend tool casings', () => {
    for (const text of ['api: "/api" proxied to backend', 'type: object ({"calculations": [...]})', 'default: "" (empty string)', 'label: "0" (initial value)']) {
      for (const tool of ['Write', 'write']) {
        const result = decide(text, 'docs-extractor', tool);
        expect(result.type).toBe('block');
        if (result.type === 'block') expect(result.reason).toContain('report was not written: invalid YAML');
      }
    }
  });
  it('accepts quoted and block scalars, empty defaults and ordinary YAML collections', () => {
    expect(decide('api: |-\n  "/api" proxied to backend\ndefault: ""\noperators: ["+", "-", "*", "/"]\nunknown: null\n')).toEqual({ type: 'allow' });
    expect(decide('type: \'object ({"calculations": [...]})\'')).toEqual({ type: 'allow' });
  });
  it('rejects duplicate keys, multiple documents and non-mapping reports', () => {
    for (const text of ['value: 1\nvalue: 2', 'value: 1\n---\nvalue: 2', '', 'scalar', '- item']) expect(decide(text).type).toBe('block');
  });
  it('retains other modes, other formats and path/permission boundaries', () => {
    expect(decide('api: "/api" trailing', 'code').type).toBe('allow');
    expect(decide('# Notes\napi: "/api" trailing', 'docs-extractor', 'Write', path.replace('.yaml', '.md')).type).toBe('allow');
    expect(decide('{}', 'docs-extractor', 'Write', 'src/app.yaml').type).toBe('block');
    expect(decide('{}', 'docs-extractor', 'Write', 'agent_generated/docs-extraction/../../app.yaml').type).toBe('block');
    expect(evaluateModeToolUse(resolveSessionMode('docs-extractor'), 'Read', { file_path: 'src/app.yaml' }).type).toBe('allow');
  });
  it('requires scoped evidence for absences and propagated errors, including the final summary', () => {
    expect(DOCS_EXTRACTOR_TURN_CONTEXT).toContain('evidence_kind: inference');
    expect(DOCS_EXTRACTOR_TURN_CONTEXT).toContain('not an exhaustive exception list');
    expect(DOCS_EXTRACTOR_TURN_CONTEXT).toContain('final chat summary too');
    expect(DOCS_EXTRACTOR_TURN_CONTEXT).toContain('Fix known inaccurate claims and weak citations');
    expect(DOCS_EXTRACTOR_TURN_CONTEXT).toContain('separate top-level claims list');
  });
  it('checks source ranges and multiline quotes against current files before a complete write', () => {
    const root = mkdtempSync(join(tmpdir(), 'docs-citations-'));
    try {
      writeFileSync(join(root, 'source.py'), 'def run():\r\n    first()\r\n\r\n    second()\r\n');
      const check = (evidence: unknown, slug = 'docs-extractor') => evaluateModeToolUse(resolveSessionMode(slug), 'Write', {
        file_path: path, content: stringify({ evidence }),
      }, { workingDirectory: root });
      expect(check({ code_file: 'source.py:1-4', code_quote: 'def run():\n    first()\n\n    second()' }).type).toBe('allow');
      expect(check({ code_file: 'source.py:1', code_quote: 'def run():\n    first()' }).type).toBe('block');
      expect(check({ code_file: 'source.py:1-4', code_quote: 'first()\nsecond()' }).type).toBe('block');
      expect(check({ code_file: 'source.py:1-4', code_quote: 'def run():\nfirst()' }).type).toBe('block');
      expect(check({ code_file: 'source.py:2-4', code_quote: 'first()\n\nsecond()' }).type).toBe('allow');
      expect(check({ source_ranges: ['source.py:0-4'] }).type).toBe('block');
      expect(check({ source: 'source.py:5' }).type).toBe('block');
      expect(check({ source: 'source.py:3-2' }).type).toBe('block');
      expect(check({ source: 'missing.py:1' }).type).toBe('block');
      expect(check({ source: 'source.py:99' }, 'code').type).toBe('allow');
      writeFileSync(join(root, 'source.py'), 'changed()\n');
      expect(check({ code_file: 'source.py:1', code_quote: 'def run():' }).type).toBe('block');
      expect(check({ code_file: null, code_quote: null, status: 'UNVERIFIABLE' }).type).toBe('allow');
    } finally { rmSync(root, { recursive: true, force: true }); }
  });
});
