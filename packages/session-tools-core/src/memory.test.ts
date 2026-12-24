import { describe, expect, it } from 'bun:test';
import {
  checkMemoryWrite,
  containsSecret,
  detectSensitiveTopics,
  memoryPolicyAllowsTool,
  resolveMemoryPolicy,
  type MemorySettings,
} from './memory.ts';
import { getSessionToolNames } from './tool-defs.ts';

const learn: MemorySettings = { mode: 'learn', includeSensitive: false };

describe('resolveMemoryPolicy (KR-105, CW-44, CW-59, KR-106)', () => {
  it('uses and learns by default', () => {
    expect(resolveMemoryPolicy({ settings: learn, hasProject: true })).toEqual({
      mode: 'learn', accountMemory: true, projectMemory: true, includeSensitive: false,
    });
  });

  it('turns everything off when the app setting is Off, whatever the session says', () => {
    const policy = resolveMemoryPolicy({ settings: { ...learn, mode: 'off' }, sessionMemoryEnabled: true, hasProject: true });
    expect(policy).toMatchObject({ mode: 'off', accountMemory: false, projectMemory: false, reason: 'setting' });
  });

  it('turns memory off for one session with its switch', () => {
    expect(resolveMemoryPolicy({ settings: learn, sessionMemoryEnabled: false, hasProject: true }))
      .toMatchObject({ mode: 'off', accountMemory: false, projectMemory: false, reason: 'session' });
  });

  it('keeps memory readable but not writable in Use only', () => {
    expect(resolveMemoryPolicy({ settings: { ...learn, mode: 'read' }, hasProject: true }))
      .toMatchObject({ mode: 'read', accountMemory: true, projectMemory: true, reason: 'setting' });
  });

  it('makes sub-agents read-only', () => {
    expect(resolveMemoryPolicy({ settings: learn, readOnly: true, hasProject: true }))
      .toMatchObject({ mode: 'read', projectMemory: true, reason: 'subagent' });
  });

  it('drops account memory for a project that does not use it', () => {
    expect(resolveMemoryPolicy({ settings: learn, hasProject: true, projectUsesAccountMemory: false }))
      .toMatchObject({ mode: 'learn', accountMemory: false, projectMemory: true });
    // Without a project the switch does not apply.
    expect(resolveMemoryPolicy({ settings: learn, hasProject: false, projectUsesAccountMemory: false }).accountMemory).toBe(true);
  });
});

describe('memory tool filtering', () => {
  it('offers read and write tools in Use and learn', () => {
    const names = getSessionToolNames({ memory: { mode: 'learn', accountMemory: true } });
    expect(names.has('memory_read')).toBe(true);
    expect(names.has('project_memory_append')).toBe(true);
    expect(names.has('update_user_preferences')).toBe(true);
  });

  it('withholds write tools in Use only', () => {
    const names = getSessionToolNames({ memory: { mode: 'read', accountMemory: true } });
    expect(names.has('memory_read')).toBe(true);
    expect(names.has('project_memory_append')).toBe(false);
    expect(names.has('update_user_preferences')).toBe(false);
  });

  it('withholds every memory tool when Off', () => {
    const names = getSessionToolNames({ memory: { mode: 'off', accountMemory: false } });
    expect(names.has('memory_read')).toBe(false);
    expect(names.has('project_memory_append')).toBe(false);
    expect(names.has('update_user_preferences')).toBe(false);
    // Other tools stay.
    expect(names.has('SubmitPlan')).toBe(true);
  });

  it('withholds only the account write tool when a project does not use account memory', () => {
    expect(memoryPolicyAllowsTool('update_user_preferences', { mode: 'learn', accountMemory: false })).toBe(false);
    expect(memoryPolicyAllowsTool('project_memory_append', { mode: 'learn', accountMemory: false })).toBe(true);
  });

  it('keeps memory_read in the coding profile when memory is on', () => {
    const names = getSessionToolNames({ profile: 'coding', hasProject: true, memory: { mode: 'read', accountMemory: true } });
    expect(names.has('memory_read')).toBe(true);
    expect(names.has('project_memory_append')).toBe(false);
  });
});

describe('sensitive-topic filter (CW-45)', () => {
  it('finds sensitive categories', () => {
    expect(detectSensitiveTopics('The user was diagnosed with ADHD')).toContain('health');
    expect(detectSensitiveTopics('They are Muslim and pray at noon')).toContain('religion');
    expect(detectSensitiveTopics('User mentioned they are gay')).toContain('sexuality');
    expect(detectSensitiveTopics('Voted for the green party')).toContain('politics');
    expect(detectSensitiveTopics('Their salary is 90k')).toContain('finances');
  });

  it('leaves ordinary project notes alone', () => {
    expect(detectSensitiveTopics('Fix the race condition in the queue; tests use bun.')).toEqual([]);
    expect(detectSensitiveTopics('The consent page needs a JS click. Use the staging account.')).toEqual([]);
  });

  it('spots secrets', () => {
    expect(containsSecret('api_key = sk-ant-abcdefghijklmnopqrstuv')).toBe(true);
    expect(containsSecret('password: hunter22')).toBe(true);
    expect(containsSecret('The password reset flow sends an email.')).toBe(false);
  });

  it('rejects sensitive writes unless the setting allows them', () => {
    const off = resolveMemoryPolicy({ settings: learn, hasProject: true });
    const result = checkMemoryWrite('User is pregnant, keep meetings short', off, 'account');
    expect(result.allowed).toBe(false);
    if (!result.allowed) {
      expect(result.reason).toBe('sensitive');
      expect(result.topics).toContain('health');
    }
    const on = resolveMemoryPolicy({ settings: { ...learn, includeSensitive: true }, hasProject: true });
    expect(checkMemoryWrite('User is pregnant, keep meetings short', on, 'account').allowed).toBe(true);
  });

  it('never saves secrets, even with sensitive topics allowed', () => {
    const on = resolveMemoryPolicy({ settings: { ...learn, includeSensitive: true }, hasProject: true });
    const result = checkMemoryWrite('token: ghp_abcdefghijklmnopqrstuvwxyz0123456789', on, 'project');
    expect(result).toMatchObject({ allowed: false, reason: 'secret' });
  });

  it('refuses writes outside learn mode and account writes in projects without account memory', () => {
    expect(checkMemoryWrite('x', resolveMemoryPolicy({ settings: { ...learn, mode: 'read' }, hasProject: true }), 'project'))
      .toMatchObject({ allowed: false, reason: 'mode' });
    expect(checkMemoryWrite('x', resolveMemoryPolicy({ settings: learn, readOnly: true, hasProject: true }), 'project'))
      .toMatchObject({ allowed: false, reason: 'mode' });
    expect(checkMemoryWrite('x', resolveMemoryPolicy({ settings: learn, hasProject: true, projectUsesAccountMemory: false }), 'account'))
      .toMatchObject({ allowed: false, reason: 'account-memory' });
  });

  it('refuses a workstream note in a session of no workstream, with what to tell the person', () => {
    const none = resolveMemoryPolicy({ settings: learn, hasProject: false });
    const result = checkMemoryWrite('Our p95 limit is 250 ms.', none, 'project');
    expect(result).toMatchObject({ allowed: false, reason: 'no-workstream' });
    if (!result.allowed) {
      expect(result.message).toContain('in no workstream');
      expect(result.message).toContain('Tell the user that it was not remembered');
    }
    // The account memory of such a session is written as before
    expect(checkMemoryWrite('Prefers short answers.', none, 'account')).toEqual({ allowed: true });
  });
});
