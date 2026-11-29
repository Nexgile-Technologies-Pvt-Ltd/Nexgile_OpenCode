import { describe, expect, it } from 'bun:test';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DEFAULT_MODES } from '../builtin.ts';
import {
  MERMAID_SCRIPT_FALLBACK,
  MERMAID_SCRIPT_PLACEHOLDER,
  SPEC_AUDIT_SCRIPT_FALLBACK,
  SPEC_AUDIT_SCRIPT_PLACEHOLDER,
  locateFirst,
  mermaidScriptCandidates,
  resolvePromptPlaceholders,
  specAuditScriptCandidates,
} from '../prompt-placeholders.ts';
import { getSessionModePromptSection, getSessionModeSwitchNotice } from '../session-prompt.ts';
import { AGENT_RESOURCES_ROOT } from '@nexgile/agent-resources';

const REPO_ROOT = join(import.meta.dir, '..', '..', '..', '..', '..');

describe('mode prompt placeholders (the Coding Agent\'s prompt-placeholders.ts)', () => {
  it('the modes that use them still carry the placeholders', () => {
    const using = (placeholder: string) =>
      DEFAULT_MODES.filter(mode => `${mode.roleDefinition}\n${mode.customInstructions ?? ''}`.includes(placeholder)).map(mode => mode.slug).sort();
    expect(using(SPEC_AUDIT_SCRIPT_PLACEHOLDER)).toEqual(['spec-bootstrap', 'spec-sync']);
    expect(using(MERMAID_SCRIPT_PLACEHOLDER)).toEqual(['code-architect', 'db-architect']);
  });

  it('replaces every occurrence with the given paths and leaves other text alone', () => {
    const text = `run node "${SPEC_AUDIT_SCRIPT_PLACEHOLDER}" then again "${SPEC_AUDIT_SCRIPT_PLACEHOLDER}"; cp "${MERMAID_SCRIPT_PLACEHOLDER}" x`;
    const out = resolvePromptPlaceholders(text, { specAuditScript: '/opt/a$&b/spec-audit.mjs', mermaidScript: '/opt/m.js' });
    expect(out).toBe('run node "/opt/a$&b/spec-audit.mjs" then again "/opt/a$&b/spec-audit.mjs"; cp "/opt/m.js" x');
    const plain = 'nothing to replace';
    expect(resolvePromptPlaceholders(plain)).toBe(plain);
  });

  it('finds the first existing candidate, with forward slashes, else the fallback', () => {
    expect(locateFirst(['C:\\a\\x.mjs', '/b/x.mjs'], 'fb', p => p === 'C:\\a\\x.mjs')).toBe('C:/a/x.mjs');
    expect(locateFirst(['/a', '/b'], 'fb', p => p === '/b')).toBe('/b');
    expect(locateFirst(['/a'], 'fb', () => false)).toBe('fb');
    expect(locateFirst(['/a', '/b'], 'fb', p => { if (p === '/a') throw new Error('EACCES'); return true; })).toBe('/b');
    expect(SPEC_AUDIT_SCRIPT_FALLBACK).toBe('scripts/spec-audit.mjs');
    expect(MERMAID_SCRIPT_FALLBACK).toBe('dist/vendor/mermaid.min.js');
  });

  it('the app ships the audit script and the Mermaid runtime', () => {
    const script = join(AGENT_RESOURCES_ROOT, 'resources', 'modes', 'spec-audit.mjs');
    expect(existsSync(script)).toBe(true);
    expect(readFileSync(script, 'utf8')).toContain('Implements all nine audits');
    expect(existsSync(join(REPO_ROOT, 'node_modules', 'mermaid', 'dist', 'mermaid.min.js'))).toBe(true);
    const copy = readFileSync(join(REPO_ROOT, 'apps', 'electron', 'scripts', 'copy-assets.ts'), 'utf8');
    expect(copy).toContain("require.resolve('mermaid/dist/mermaid.min.js')");
    expect(copy).toContain("join('dist', 'resources', 'vendor')");
  });

  it('from the repository root, the candidates name the shipped files', () => {
    const cwd = process.cwd();
    try {
      process.chdir(REPO_ROOT);
      expect(locateFirst(specAuditScriptCandidates(), 'fb')).toEndWith('packages/agent-resources/resources/modes/spec-audit.mjs');
      expect(locateFirst(mermaidScriptCandidates(), 'fb')).toEndWith('node_modules/mermaid/dist/mermaid.min.js');
    } finally {
      process.chdir(cwd);
    }
  });

  it('a Spec Bootstrap / Spec Sync / architect session never sees a placeholder, and the script runs', () => {
    const cwd = process.cwd();
    const project = mkdtempSync(join(tmpdir(), 'mode-placeholders-'));
    try {
      process.chdir(REPO_ROOT);
      for (const slug of ['spec-bootstrap', 'spec-sync', 'db-architect', 'code-architect']) {
        const section = getSessionModePromptSection(slug, { workingDirectory: project });
        const notice = getSessionModeSwitchNotice(slug, { workingDirectory: project });
        for (const text of [section, notice]) {
          expect(text).not.toContain('{{NEXGILE_');
        }
      }
      const section = getSessionModePromptSection('spec-sync', { workingDirectory: project });
      const match = section.match(/node "([^"]+spec-audit\.mjs)" --root \./);
      expect(match).not.toBeNull();
      // The audit command the mode is told to run works: an empty wiki fails its audits (exit 1), never "Cannot find module"
      mkdirSync(join(project, 'docs', 'wiki'), { recursive: true });
      writeFileSync(join(project, 'docs', 'wiki', 'index.md'), '# Index\n');
      let status = 0;
      let output = '';
      try {
        output = execFileSync('node', [match![1]!, '--root', project], { encoding: 'utf8' });
      } catch (error) {
        const e = error as { status: number; stdout: string };
        status = e.status;
        output = e.stdout;
      }
      expect(status).toBe(1);
      expect(output).toContain('FAIL');
      expect(section).toContain(match![1]!);
      const architect = getSessionModePromptSection('code-architect', { workingDirectory: project });
      expect(architect).toMatch(/cp "[^"]+\/mermaid\.min\.js" "agent_generated\/architecture\/diagrams\/mermaid\.min\.js"/);
    } finally {
      process.chdir(cwd);
      rmSync(project, { recursive: true, force: true });
    }
  });
});
