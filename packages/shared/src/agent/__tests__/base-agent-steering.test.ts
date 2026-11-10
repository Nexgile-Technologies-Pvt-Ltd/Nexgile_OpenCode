import { afterEach, beforeEach, describe, expect, it, beforeAll, afterAll } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import type { AgentEvent } from '@nexgile/core/types';
import { TestAgent, createMockBackendConfig, createMockSession, createMockWorkspace } from './test-utils.ts';
import { addTrustedFolder, removeTrustedFolder } from '../../config/trusted-folders.ts';

// Project folders under the temp folder are trusted here: project hooks and steering load only
// from trusted folders (issue #15, KR-130). The untrusted case has its own tests.
beforeAll(() => { addTrustedFolder(tmpdir()); });
afterAll(() => { removeTrustedFolder(tmpdir()); });

// Steering (E6-1) is added by BaseAgent.chat(), so both backends get it.

async function drain(iterator: AsyncGenerator<unknown>): Promise<void> {
  for await (const _ of iterator) { /* consume */ }
}

let tmp: string;
let workspaceRoot: string;
let projectRoot: string;

function makeAgent(): TestAgent {
  return new TestAgent(createMockBackendConfig({
    workspace: createMockWorkspace({ rootPath: workspaceRoot }),
    session: createMockSession({ workspaceRootPath: workspaceRoot, workingDirectory: projectRoot }),
  }));
}

/** Make the next chatImpl call emit these events (e.g. a tool_start) before completing. */
function emitDuringTurn(agent: TestAgent, events: AgentEvent[]): void {
  const original = agent['chatImpl'].bind(agent);
  agent['chatImpl'] = async function* (message, attachments, options) {
    for (const event of events) yield event;
    yield* original(message, attachments, options);
  };
}

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'base-agent-steering-'));
  workspaceRoot = join(tmp, 'workspace');
  projectRoot = join(tmp, 'repo');
  const steering = join(projectRoot, '.nexgile', 'steering');
  mkdirSync(workspaceRoot, { recursive: true });
  mkdirSync(steering, { recursive: true });
  writeFileSync(join(steering, 'tech.md'), '---\ninclusion: always\n---\nALWAYS-RULE');
  writeFileSync(join(steering, 'release.md'), '---\ninclusion: manual\n---\nMANUAL-RULE');
  writeFileSync(join(steering, 'py.md'), '---\ninclusion: fileMatch\nfileMatchPattern: "**/*.py"\n---\nPYTHON-RULE');
});

afterEach(() => {
  rmSync(tmp, { recursive: true, force: true });
});

describe('BaseAgent.chat steering', () => {
  it('puts steering before the message, keeps the resend clean, and does not repeat unchanged files', async () => {
    const agent = makeAgent();
    await drain(agent.chat('hello'));
    const first = agent.chatCalls[0]!.message;
    expect(first).toContain('<steering_context>');
    expect(first).toContain('ALWAYS-RULE');
    expect(first.indexOf('ALWAYS-RULE')).toBeLessThan(first.indexOf('hello'));
    expect(first).not.toContain('MANUAL-RULE');

    await drain(agent.chat('again'));
    expect(agent.chatCalls[1]!.message).not.toContain('ALWAYS-RULE');
  });

  it('includes a manual file referenced with [steering:name], shown to the model as #name', async () => {
    const agent = makeAgent();
    await drain(agent.chat('ship it per [steering:release]'));
    const message = agent.chatCalls[0]!.message;
    expect(message).toContain('MANUAL-RULE');
    expect(message).toContain('ship it per #release');
    expect(message).not.toContain('[steering:release]');
  });

  it('includes fileMatch files for files the agent touched earlier in the session', async () => {
    const agent = makeAgent();
    emitDuringTurn(agent, [{ type: 'tool_start', toolName: 'Read', toolUseId: 't1', input: { file_path: join(projectRoot, 'tools', 'gen.py') } }]);
    await drain(agent.chat('read the generator'));
    expect(agent.chatCalls[0]!.message).not.toContain('PYTHON-RULE');

    await drain(agent.chat('now change it'));
    expect(agent.chatCalls[1]!.message).toContain('PYTHON-RULE');
  });

  it('sends steering again after a compaction', async () => {
    const agent = makeAgent();
    emitDuringTurn(agent, [{ type: 'info', message: 'Compacted', compactionTrigger: 'auto' }]);
    await drain(agent.chat('one'));
    expect(agent.chatCalls[0]!.message).toContain('ALWAYS-RULE');
    await drain(agent.chat('two'));
    expect(agent.chatCalls[1]!.message).toContain('ALWAYS-RULE');
  });

  it('adds nothing to /compact or mini agents', async () => {
    const agent = makeAgent();
    await drain(agent.chat('/compact'));
    expect(agent.chatCalls[0]!.message).toBe('/compact');

    const mini = new TestAgent(createMockBackendConfig({
      workspace: createMockWorkspace({ rootPath: workspaceRoot }),
      session: createMockSession({ workspaceRootPath: workspaceRoot, workingDirectory: projectRoot }),
      systemPromptPreset: 'mini',
    }));
    await drain(mini.chat('edit the label'));
    expect(mini.chatCalls[0]!.message).toBe('edit the label');
  });
});
