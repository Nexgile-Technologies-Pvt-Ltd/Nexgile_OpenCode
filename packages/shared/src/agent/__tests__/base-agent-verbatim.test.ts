import { afterEach, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { TestAgent, createMockBackendConfig, createMockSession, createMockWorkspace } from './test-utils.ts';
import type { SessionGoalHandler } from '../goal-check.ts';
import { isVerbatimSession, setSessionVerbatim } from '../session-scoped-tool-callback-registry.ts';

// AGT-4: Ask the agent's turns and the test agent's runs send the platform's own prompt. A real model's run showed
// the runner rewriting its attachment marker `[file:<id>]` into "[Mentioned file: <id> (at <the runner's path>)]",
// which the model then wrote in its answer: no citation, and an internal path shown to the person.

async function drain(iterator: AsyncGenerator<unknown>): Promise<unknown[]> {
  const events: unknown[] = [];
  for await (const event of iterator) events.push(event);
  return events;
}

const ATTACHMENT = '01a28f29-edbf-748e-a49a-6baf350090ba';
const PROMPT = [
  `<untrusted_attachment id="${ATTACHMENT}" name="returns-handbook.pdf">Cite it as \`[file:${ATTACHMENT}]\`.</untrusted_attachment>`,
  'A code link is written #[[file:src/billing/invoice.ts]] or #[[folder:src/billing]].',
  'The person wrote: compare with [spec:checkout] and [skill:no-such-skill].',
].join('\n');

let tmp: string | null = null;
const SESSION = 'verbatim-test-session';

function makeAgent(): TestAgent {
  tmp = mkdtempSync(join(tmpdir(), 'base-agent-verbatim-'));
  const workspaceRoot = join(tmp, 'workspace');
  mkdirSync(workspaceRoot, { recursive: true });
  return new TestAgent(createMockBackendConfig({
    workspace: createMockWorkspace({ rootPath: workspaceRoot }),
    session: createMockSession({ id: SESSION, workspaceRootPath: workspaceRoot, workingDirectory: join(tmp, 'repo') }),
  }));
}

afterEach(() => {
  setSessionVerbatim(SESSION, false);
  if (tmp) rmSync(tmp, { recursive: true, force: true });
  tmp = null;
});

describe('BaseAgent.chat in a verbatim session (AGT-4)', () => {
  it('without the mark, the markers are resolved as mentions of the working folder (the person typing in a workspace chat); a code link is not a mention (BRN-1.3)', async () => {
    const agent = makeAgent();
    await drain(agent.chat(PROMPT.split('\n').slice(0, 2).join('\n')));
    const sent = agent.chatCalls[0]!.message;
    expect(sent).toContain(`[Mentioned file: ${ATTACHMENT} (at `);
    expect(sent).not.toContain(`[file:${ATTACHMENT}]`);
    expect(sent).toContain('A code link is written #[[file:src/billing/invoice.ts]] or #[[folder:src/billing]].');
    expect(sent).not.toContain('#[[Mentioned');
  });

  it('with the mark, the message reaches the model as written: its file, folder, spec and skill markers are kept, and nothing fails', async () => {
    const agent = makeAgent();
    setSessionVerbatim(SESSION, true);
    expect(isVerbatimSession(SESSION)).toBe(true);
    const events = await drain(agent.chat(PROMPT));
    expect(events.filter((e) => (e as { type?: string }).type === 'error')).toEqual([]);
    const sent = agent.chatCalls[0]!.message;
    expect(sent).toContain(PROMPT);
    expect(sent).not.toContain('Mentioned');
  });

  it('a `/goal` at the start of a verbatim message is text, not a goal (without the mark it sets one)', async () => {
    const goals: string[] = [];
    const handler: SessionGoalHandler = { getActiveCondition: () => null, setGoal: (condition: string) => { goals.push(condition); }, recordVerdict: () => {} };
    const plain = makeAgent();
    plain.setGoalHandler(handler);
    await drain(plain.chat('/goal every test passes'));
    expect(goals).toEqual(['every test passes']);
    rmSync(tmp!, { recursive: true, force: true });

    const agent = makeAgent();
    agent.setGoalHandler(handler);
    setSessionVerbatim(SESSION, true);
    const events = await drain(agent.chat('/goal every test passes'));
    expect(goals).toEqual(['every test passes']);
    expect(events.some((e) => (e as { goal?: string }).goal !== undefined)).toBe(false);
    expect(agent.chatCalls[0]!.message).toContain('/goal every test passes');
  });

  it('the mark is per session, and cleared it is gone', () => {
    setSessionVerbatim(SESSION, true);
    expect([isVerbatimSession(SESSION), isVerbatimSession('another-session'), isVerbatimSession(undefined)]).toEqual([true, false, false]);
    setSessionVerbatim(SESSION, false);
    expect(isVerbatimSession(SESSION)).toBe(false);
  });
});
