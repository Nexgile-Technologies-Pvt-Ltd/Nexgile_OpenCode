import { describe, expect, it } from 'bun:test';
import {
  clampHookTimeout,
  hookIdFromName,
  isValidHookId,
  parseHookDefinition,
  serializeHookDefinition,
} from '../schema.ts';
import {
  BLOCKING_HOOK_TRIGGERS,
  DEFAULT_HOOK_TIMEOUT_SECONDS,
  HOOK_TRIGGERS,
  HOOK_TRIGGER_LABELS,
  MAX_HOOK_TIMEOUT_SECONDS,
  canHookTriggerBlock,
} from '../types.ts';

const valid = {
  version: 1,
  name: 'Lint on save',
  description: 'Runs the linter',
  enabled: true,
  trigger: 'fileSave',
  matcher: 'src/**/*.ts',
  action: { type: 'shell', command: 'bun run lint' },
  timeout: 60,
  confirm: { message: 'Run the linter?', options: [{ label: 'Run', value: 'run' }, { label: 'Skip', value: 'skip' }] },
};

describe('hook triggers', () => {
  it('lists every trigger with a label, and the blocking ones', () => {
    expect(HOOK_TRIGGERS).toHaveLength(13);
    for (const trigger of HOOK_TRIGGERS) expect(HOOK_TRIGGER_LABELS[trigger]).toBeTruthy();
    expect(HOOK_TRIGGER_LABELS.promptSubmit).toBe('Prompt Submit');
    expect(HOOK_TRIGGER_LABELS.manual).toBe('Manual');
    expect([...BLOCKING_HOOK_TRIGGERS].sort()).toEqual(['preTaskExecution', 'preToolUse', 'promptSubmit']);
    expect(canHookTriggerBlock('preToolUse')).toBe(true);
    expect(canHookTriggerBlock('postToolUse')).toBe(false);
  });
});

describe('parseHookDefinition', () => {
  it('accepts the full Kiro-style format', () => {
    const result = parseHookDefinition(valid, 'lint-on-save');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.hook).toEqual({ ...valid, trigger: 'fileSave', action: { type: 'shell', command: 'bun run lint' } } as never);
  });

  it('applies defaults: version, name from id, enabled, timeout', () => {
    const result = parseHookDefinition({ trigger: 'manual', action: { type: 'agent', prompt: 'Summarise' } }, 'summary');
    expect(result).toEqual({
      ok: true,
      hook: {
        version: 1,
        name: 'summary',
        enabled: true,
        trigger: 'manual',
        action: { type: 'agent', prompt: 'Summarise' },
        timeout: DEFAULT_HOOK_TIMEOUT_SECONDS,
      },
    });
  });

  it('clamps the timeout and accepts boolean confirm and matcher lists', () => {
    const result = parseHookDefinition({ ...valid, timeout: 99999, confirm: true, matcher: ['*.ts', '*.tsx'] }, 'x');
    expect(result.ok && result.hook.timeout).toBe(MAX_HOOK_TIMEOUT_SECONDS);
    expect(result.ok && result.hook.confirm).toBe(true);
    expect(result.ok && result.hook.matcher).toEqual(['*.ts', '*.tsx']);
    expect(clampHookTimeout(0.1)).toBe(1);
    expect(clampHookTimeout(undefined)).toBe(60);
  });

  it('ignores unknown keys', () => {
    expect(parseHookDefinition({ ...valid, futureField: 1 }, 'x').ok).toBe(true);
  });

  it('reports readable messages', () => {
    const bad = (raw: unknown) => {
      const r = parseHookDefinition(raw, 'x');
      return r.ok ? [] : r.messages;
    };
    expect(bad([])).toEqual(['A hook file must contain a JSON object']);
    expect(bad({ ...valid, trigger: 'onSave' })[0]).toContain('Unknown trigger "onSave"');
    expect(bad({ ...valid, trigger: undefined })).toContain('Missing "trigger"');
    expect(bad({ ...valid, action: { type: 'webhook', url: 'x' } })[0]).toContain('Unknown action type "webhook"');
    expect(bad({ ...valid, action: { type: 'shell', command: '  ' } })).toContain('action.command: Shell command cannot be empty');
    expect(bad({ ...valid, action: { type: 'agent' } }).join()).toContain('action.prompt');
    expect(bad({ ...valid, timeout: -1 }).join()).toContain('timeout');
    expect(bad({ ...valid, enabled: 'yes' }).join()).toContain('enabled');
    expect(bad({ ...valid, version: 2 })[0]).toContain('Unsupported hook file version 2');
    expect(bad({ ...valid, confirm: { options: [] } }).join()).toContain('confirm');
  });

  it('validates tool matchers: categories, @mcp and regexes', () => {
    const tool = (matcher: unknown) => parseHookDefinition({ ...valid, trigger: 'preToolUse', matcher }, 'x');
    expect(tool(['read', 'write', 'shell', 'web', 'spec', '*', '@mcp', '@mcp.linear', '^Bash$']).ok).toBe(true);
    const r = tool('([');
    expect(r.ok).toBe(false);
    expect(!r.ok && r.messages[0]).toContain('not a tool category');
  });
});

describe('ids and serialisation', () => {
  it('builds ids from names', () => {
    expect(hookIdFromName('Lint on save')).toBe('lint-on-save');
    expect(hookIdFromName('Ünïcode  & stuff!')).toBe('unicode-stuff');
    expect(hookIdFromName('!!!')).toBe('hook');
    expect(isValidHookId('lint-on-save')).toBe(true);
    expect(isValidHookId('../x')).toBe(false);
    expect(isValidHookId('.hidden')).toBe(false);
    expect(isValidHookId('a/b')).toBe(false);
  });

  it('serialises with version first and round-trips', () => {
    const parsed = parseHookDefinition(valid, 'x');
    if (!parsed.ok) throw new Error('invalid');
    const text = serializeHookDefinition(parsed.hook);
    expect(Object.keys(JSON.parse(text))[0]).toBe('version');
    const again = parseHookDefinition(JSON.parse(text), 'x');
    expect(again).toEqual(parsed);
  });
});
