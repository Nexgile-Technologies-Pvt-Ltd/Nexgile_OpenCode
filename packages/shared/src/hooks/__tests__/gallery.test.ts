import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { STARTER_HOOK_CATEGORIES, STARTER_HOOKS, getStarterHook, starterHookDefinition } from '../gallery.ts';
import { isValidHookId, parseHookDefinition } from '../schema.ts';
import { matchesHookMatcher } from '../matcher.ts';
import { FILE_HOOK_TRIGGERS, resolveHookConfirm } from '../types.ts';

describe('starter hook gallery (E7-6, KR-93)', () => {
  it('has the Kiro examples: security scan, i18n sync, test coverage and Figma check', () => {
    for (const id of ['security-scan', 'i18n-sync', 'test-coverage', 'figma-check']) expect(getStarterHook(id)).toBeDefined();
    expect(getStarterHook('figma-check')?.requires).toContain('Figma');
  });

  it('every starter is a valid hook file with a unique id and a known category', () => {
    const ids = new Set<string>();
    for (const starter of STARTER_HOOKS) {
      expect(isValidHookId(starter.id)).toBe(true);
      expect(ids.has(starter.id)).toBe(false);
      ids.add(starter.id);
      expect(STARTER_HOOK_CATEGORIES).toContain(starter.category);
      for (const platform of ['darwin', 'linux', 'win32']) {
        const result = parseHookDefinition(starterHookDefinition(starter, platform), starter.id);
        expect(result.ok ? [] : result.messages).toEqual([]);
      }
      expect(starter.hook.description?.length).toBeGreaterThan(10);
    }
  });

  it('says of each file hook that the agent changes the file: PostFile events do not fire for the person\'s own edits', () => {
    const texts = JSON.parse(readFileSync(join(import.meta.dir, '../../i18n/locales/en.json'), 'utf8')) as Record<string, string>;
    const files = STARTER_HOOKS.filter(s => FILE_HOOK_TRIGGERS.includes(s.hook.trigger));
    expect(files.length).toBeGreaterThan(4);
    for (const { id, hook } of files) expect([id, /the agent (saves|changes)/.test(hook.description ?? '')]).toEqual([id, true]);
    // What the gallery shows is the text the hook keeps in hooks.json
    for (const { id, hook } of STARTER_HOOKS) expect(texts[`hooks.gallery.starter.${id}.description`]).toBe(hook.description!);
  });

  it('matches the files each starter is meant for', () => {
    const match = (id: string, filePath: string) => {
      const hook = getStarterHook(id)!.hook;
      return matchesHookMatcher({ trigger: hook.trigger, matcher: hook.matcher }, { filePath });
    };
    expect(match('security-scan', 'src/db/client.ts')).toBe(true);
    expect(match('security-scan', 'config/settings.yaml')).toBe(true);
    expect(match('security-scan', '.env.local')).toBe(true);
    expect(match('security-scan', 'README.md')).toBe(false);
    expect(match('i18n-sync', 'src/locales/en/common.json')).toBe(true);
    expect(match('i18n-sync', 'packages/app/i18n/en.json')).toBe(true);
    expect(match('i18n-sync', 'src/locales/de/common.json')).toBe(false);
    expect(match('test-coverage', 'lib/math.py')).toBe(true);
    for (const file of ['lte/gateway/c/core/mme.cpp', 'include/mme.h', 'db/billing.sql', 'src/cf_flow.erl', 'deploy/run.sh']) expect([file, match('security-scan', file), match('docs-update', file)]).toEqual([file, true, true]);
    expect(match('test-coverage', 'styles/site.css')).toBe(false);
    expect(match('figma-check', 'src/components/Button.tsx')).toBe(true);
    expect(match('figma-check', 'src/server/db.ts')).toBe(false);
    expect(match('lint-on-save', 'src/a.mjs')).toBe(true);
  });

  it('uses the cmd.exe spelling of NEXGILE_* variables on Windows', () => {
    const lint = getStarterHook('lint-on-save')!;
    const posix = starterHookDefinition(lint, 'darwin');
    const windows = starterHookDefinition(lint, 'win32');
    expect(posix.action).toEqual({ type: 'shell', command: 'npx --no-install eslint --fix "$NEXGILE_FILE_PATH"' });
    expect(windows.action).toEqual({ type: 'shell', command: 'npx --no-install eslint --fix "%NEXGILE_FILE_PATH%"' });
    expect(posix.enabled).toBe(true);
    // The starter itself is not changed
    expect(lint.hook.action).toEqual(posix.action);
  });

  it('includes Agent Stop starters that ask first (E7-5)', () => {
    const asking = STARTER_HOOKS.filter(s => s.hook.trigger === 'agentStop' && resolveHookConfirm(s.hook.confirm, s.hook.name));
    expect(asking.map(s => s.id)).toEqual(['tests-on-stop', 'review-before-done']);
  });
});
