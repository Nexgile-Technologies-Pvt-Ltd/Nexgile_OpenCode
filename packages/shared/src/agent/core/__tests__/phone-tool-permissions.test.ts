/** The phone of a cloud workspace (`phone_tool`, MCH-8) in each permission mode: it runs the project's own app, so it is a command, not a look. */
import { describe, expect, it } from 'bun:test';
import { shouldAllowToolInMode } from '../../mode-manager.ts';
import { getGuardedModeCall } from '../guarded-mode.ts';
import { shouldPromptInAskMode } from '../pre-tool-use.ts';

const TOOL = 'mcp__session__phone_tool';
const input = { command: 'click @e3' };
const workspaceRootPath = '/no-such-workspace';
const manager = (allowed: readonly string[] = []) => ({ isCommandWhitelisted: (name: string) => allowed.includes(name), getBaseCommand: (command: string) => command, isDomainWhitelisted: () => false });

describe('phone_tool in the permission modes', () => {
  it('Plan refuses it, a look at the screen too', () => {
    for (const command of ['click @e3', 'screenshot', 'start']) expect(shouldAllowToolInMode(TOOL, { command }, 'safe').allowed).toBe(false);
  });

  it('Manual asks and says what is done there, until the person allowed it for the chat', () => {
    expect(shouldPromptInAskMode(TOOL, input, manager(), { workspaceRootPath, activeSourceSlugs: [] })).toEqual({
      promptType: 'mcp_mutation', description: 'Use the phone of this workspace: click @e3', command: TOOL, remember: { kind: 'command', key: TOOL },
    });
    expect(shouldPromptInAskMode(TOOL, { command: ['type', 'two words'] }, manager(), { workspaceRootPath, activeSourceSlugs: [] })?.description).toBe('Use the phone of this workspace: type two words');
    expect(shouldPromptInAskMode(TOOL, input, manager([TOOL]), { workspaceRootPath, activeSourceSlugs: [] })).toBeNull();
  });

  it('Auto shows it to the reviewer with what is done there', () => {
    expect(getGuardedModeCall(TOOL, input, { workspaceRootPath, activeSourceSlugs: [], workingDirectory: '/repo' })).toMatchObject({ promptType: 'mcp_mutation', command: TOOL, arguments: input });
  });

  it('Bypass permissions runs it', () => {
    expect(shouldAllowToolInMode(TOOL, input, 'allow-all').allowed).toBe(true);
  });
});
