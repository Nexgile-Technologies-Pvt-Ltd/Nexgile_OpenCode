/** MCH-7: the agent that tries a program out may use it on the workspace's screen, though it works read-only like every other that tries something out. */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DEFAULT_MODES } from '../../../modes/index.ts';
import { isToolOfferedInMode } from '../../../modes/tool-groups.ts';
import { TRY_OUT_MODE_SLUG } from '../../../threads/try-out.ts';
import { cleanupModeState, initializeModeState } from '../../mode-manager.ts';
import { sessionTriesOut, setTryOutCallbacks } from '../../session-scoped-tool-callback-registry.ts';
import { runPreToolUseChecks } from '../pre-tool-use.ts';

const SESSION = 'try-out-screen';
const TOOL = 'mcp__session__computer_use';
const result = async () => ({ ok: true, message: '' });
let workspace: string;

const check = (action: string) => runPreToolUseChecks({
  toolName: TOOL, input: { action, app: 'Till', x: 1, y: 1 }, sessionId: SESSION, permissionMode: 'safe', canAsk: () => false,
  workspaceRootPath: workspace, workspaceId: 'ws', workingDirectory: workspace, activeSourceSlugs: [], allSourceSlugs: [], hasSourceActivation: false,
  permissionManager: { isCommandWhitelisted: () => false, getBaseCommand: (command: string) => command, isDomainWhitelisted: () => false },
}).type;

beforeEach(() => {
  workspace = mkdtempSync(join(tmpdir(), 'try-screen-'));
  initializeModeState(SESSION, 'safe');
});
afterEach(() => {
  setTryOutCallbacks(SESSION, undefined);
  cleanupModeState(SESSION);
  rmSync(workspace, { recursive: true, force: true });
});

describe('who may click on the screen', () => {
  it('only the agent that tries a program with a window out, for as long as it does', () => {
    expect([check('screenshot'), check('click')]).toEqual(['allow', expect.not.stringMatching('allow')]);
    setTryOutCallbacks(SESSION, { result });
    expect([sessionTriesOut(SESSION), check('click') === 'allow']).toEqual(['pages', false]);
    setTryOutCallbacks(SESSION, { result, onScreen: true });
    expect([sessionTriesOut(SESSION), check('click'), check('type')]).toEqual(['windows', 'allow', 'allow']);
    setTryOutCallbacks(SESSION, undefined);
    expect(check('click')).not.toBe('allow');
  });

  it('and its mode offers it the tool, with no command beside it', () => {
    const mode = DEFAULT_MODES.find(({ slug }) => slug === TRY_OUT_MODE_SLUG)!;
    expect([TOOL, 'mcp__session__try_result', 'Bash', 'mcp__session__dev_server', 'Read', 'Edit', 'mcp__session__batch_start_workers'].filter(name => isToolOfferedInMode(mode, name)))
      .toEqual([TOOL, 'mcp__session__try_result']);
  });
});
