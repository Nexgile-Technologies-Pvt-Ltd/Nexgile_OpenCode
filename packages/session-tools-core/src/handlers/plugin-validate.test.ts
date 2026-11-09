import { describe, it, expect } from 'bun:test';
import { handlePluginValidate, PLUGINS_UNAVAILABLE } from './plugin-validate.ts';
import type { PluginToolRegisterResult, SessionToolContext } from '../context.ts';

function ctxWith(result: PluginToolRegisterResult, calls: string[] = []): SessionToolContext {
  return {
    plugins: {
      register: async (name: string) => {
        calls.push(name);
        return result;
      },
    },
  } as unknown as SessionToolContext;
}

const text = (r: { content: Array<{ type: string; text?: string }> }) => r.content.map(c => c.text ?? '').join('\n');

describe('plugin_validate handler', () => {
  it('rejects a bad plugin name without calling the backend', async () => {
    const calls: string[] = [];
    const result = await handlePluginValidate(ctxWith({ success: true, path: '/x', issues: [] }, calls), { pluginName: '../evil' });
    expect(result.isError).toBe(true);
    expect(calls).toEqual([]);
  });

  it('says so when plugins are not available', async () => {
    const result = await handlePluginValidate({} as unknown as SessionToolContext, { pluginName: 'notes' });
    expect(result.isError).toBe(true);
    expect(text(result)).toContain(PLUGINS_UNAVAILABLE);
  });

  it('reports what a registered plugin provides', async () => {
    const calls: string[] = [];
    const result = await handlePluginValidate(ctxWith({
      success: true,
      path: '/ws/plugins/notes',
      issues: [{ severity: 'warning', file: 'agents/a.md', message: 'Agent has no system prompt text' }],
      summary: { skills: ['/jot'], commands: ['/notes:add'], agents: ['notes:helper'], sources: ['notes'], keywords: ['notes'] },
    }, calls), { pluginName: 'notes' });
    expect(calls).toEqual(['notes']);
    expect(result.isError).toBe(false);
    const out = text(result);
    expect(out).toContain('is valid and installed');
    expect(out).toContain('Commands: /notes:add');
    expect(out).toContain('Activation keywords: notes');
    expect(out).toContain('Warning in agents/a.md');
  });

  it('lists the problems of an invalid plugin', async () => {
    const result = await handlePluginValidate(ctxWith({
      success: false,
      path: '/ws/plugins/notes',
      error: 'The plugin is not valid',
      issues: [{ severity: 'error', file: 'skills/x/SKILL.md', message: 'Skill folder has no SKILL.md' }],
    }), { pluginName: 'notes' });
    expect(result.isError).toBe(true);
    expect(text(result)).toContain('Error in skills/x/SKILL.md: Skill folder has no SKILL.md');
    expect(text(result)).toContain('call plugin_validate again');
  });
});
