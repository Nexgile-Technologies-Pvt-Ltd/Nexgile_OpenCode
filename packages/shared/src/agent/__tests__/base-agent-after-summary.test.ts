import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AgentEvent } from '@nexgile/core/types';
import type { BackendConfig } from '../backend/types.ts';
import { addTrustedFolder, removeTrustedFolder } from '../../config/trusted-folders.ts';
import { TestAgent, createMockBackendConfig, createMockSession, createMockWorkspace } from './test-utils.ts';

// A chat that is shortened in the middle of a turn: what the agent was told once is told again right then, and not a second time with the next message.

beforeAll(() => { addTrustedFolder(tmpdir()); });
afterAll(() => { removeTrustedFolder(tmpdir()); });

let root: string;
let workspaceRoot: string;
let repo: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'after-summary-'));
  [workspaceRoot, repo] = [join(root, 'workspace'), join(root, 'repo')];
  mkdirSync(workspaceRoot, { recursive: true });
  mkdirSync(join(repo, '.nexgile', 'steering'), { recursive: true });
  writeFileSync(join(repo, 'AGENTS.md'), 'FOLDER-RULE');
  writeFileSync(join(repo, '.nexgile', 'steering', 'release.md'), '---\ninclusion: manual\n---\nMANUAL-RULE');
  writeFileSync(join(repo, '.nexgile', 'steering', 'py.md'), '---\ninclusion: fileMatch\nfileMatchPattern: "**/*.py"\n---\nPYTHON-RULE');
  mkdirSync(join(workspaceRoot, 'skills', 'letters'), { recursive: true });
  writeFileSync(join(workspaceRoot, 'skills', 'letters', 'SKILL.md'), '---\nname: Letters\ndescription: LETTER-SKILL for guests\n---\nWrite a letter.');
});
afterEach(() => { rmSync(root, { recursive: true, force: true }); });

const makeAgent = (more: Partial<BackendConfig> = {}) => new TestAgent(createMockBackendConfig({
  workspace: createMockWorkspace({ rootPath: workspaceRoot }),
  session: createMockSession({ workspaceRootPath: workspaceRoot, workingDirectory: repo }),
  ...more,
}));

/** One turn in which the chat is shortened after `events`; `isSaid`: the engine put the text into the chat. */
async function shortenedTurn(agent: TestAgent, message: string, { maxChars = 50_000, isSaid = true, events = [] as AgentEvent[] } = {}): Promise<string | null> {
  let text: string | null = null;
  const original = agent['chatImpl'].bind(agent);
  agent['chatImpl'] = async function* (...given) {
    yield* events;
    text = await agent.contextAfterSummary(maxChars);
    yield { type: 'info', message: 'Compacted Conversation', compactionTrigger: 'auto', ...(isSaid && text !== null ? { isSaidAgain: true } : {}) };
    yield* original(...given);
  };
  await say(agent, message);
  agent['chatImpl'] = original;
  return text;
}
async function say(agent: TestAgent, message: string): Promise<string> {
  for await (const _ of agent.chat(message)) { /* to its end */ }
  return agent.chatCalls.at(-1)!.message;
}
const count = (text: string | null, part: string) => (text ?? '').split(part).length - 1;

describe('what the agent is told again behind a summary', () => {
  it('has the rules of the folder, the skills and the state of the session, once each', async () => {
    const text = await shortenedTurn(makeAgent(), 'Write the texts');
    expect(text).toStartWith('<after_summary>\n');
    expect(text).toEndWith('\n</after_summary>');
    for (const part of ['FOLDER-RULE', 'LETTER-SKILL', '<session_state>']) expect([part, count(text, part)]).toEqual([part, 1]);
    expect(text).not.toContain('MANUAL-RULE');
  });

  it('has the rules that this turn brought along: a named one, and those of a file it touched since', async () => {
    const touched: AgentEvent = { type: 'tool_start', toolName: 'Read', toolUseId: 't1', input: { file_path: join(repo, 'tools', 'gen.py') } };
    const text = await shortenedTurn(makeAgent(), 'Ship it per [steering:release]', { events: [touched] });
    expect([count(text, 'MANUAL-RULE'), count(text, 'PYTHON-RULE')]).toEqual([1, 1]);
  });

  it('is not said once more with the next message, except what changed since', async () => {
    const agent = makeAgent();
    await shortenedTurn(agent, 'one');
    const next = await say(agent, 'two');
    expect([count(next, 'FOLDER-RULE'), count(next, 'LETTER-SKILL')]).toEqual([0, 0]);
    writeFileSync(join(repo, 'AGENTS.md'), 'NEW-RULE');
    expect(count(await say(agent, 'three'), 'NEW-RULE')).toBe(1);
  });

  it('comes with the next message when it did not reach the chat', async () => {
    const agent = makeAgent();
    await shortenedTurn(agent, 'one', { isSaid: false });
    const next = await say(agent, 'two');
    expect([count(next, 'FOLDER-RULE'), count(next, 'LETTER-SKILL')]).toEqual([1, 1]);
  });

  it('is the same after each summary', async () => {
    const agent = makeAgent();
    const [first, second] = [await shortenedTurn(agent, 'one'), await shortenedTurn(agent, 'two')];
    for (const text of [first, second]) expect([count(text, 'FOLDER-RULE'), count(text, 'LETTER-SKILL')]).toEqual([1, 1]);
  });

  it('begins with what the host has to say, and lives without it when the host fails', async () => {
    const asked: number[] = [];
    const text = await shortenedTurn(makeAgent({ getStandingContext: async (maxChars: number) => { asked.push(maxChars); return 'HOST-TASK'; } }), 'one', { maxChars: 20_000 });
    expect(text!.indexOf('HOST-TASK')).toBeLessThan(text!.indexOf('FOLDER-RULE'));
    expect(asked).toHaveLength(1);
    expect(asked[0]!).toBeLessThanOrEqual(20_000);
    const without = await shortenedTurn(makeAgent({ getStandingContext: () => { throw new Error('gone') } }), 'one');
    expect(count(without, 'FOLDER-RULE')).toBe(1);
  });

  it.each([2_000, 10_000, 60_000])('stays within %i characters, and what did not fit comes with the next message', async maxChars => {
    writeFileSync(join(repo, 'AGENTS.md'), `FOLDER-RULE ${'Long rule. '.repeat(3_000)}`);
    writeFileSync(join(repo, 'big.txt'), 'referenced '.repeat(8_000));
    writeFileSync(join(repo, '.nexgile', 'steering', 'all.md'), '---\ninclusion: always\n---\nALL-RULE #[[file:big.txt]]');
    for (let n = 0; n < 40; n++) {
      mkdirSync(join(workspaceRoot, 'skills', `skill-${n}`), { recursive: true });
      writeFileSync(join(workspaceRoot, 'skills', `skill-${n}`, 'SKILL.md'), `---\nname: Skill ${n}\ndescription: ${'What it is for. '.repeat(12)}\n---\nDo it.`);
    }
    const agent = makeAgent({ getStandingContext: room => 'h'.repeat(Math.floor(room / 2)) });
    const text = await shortenedTurn(agent, 'one', { maxChars });
    expect(text!.length).toBeLessThanOrEqual(maxChars);
    expect(count(text, '<session_state>')).toBeLessThanOrEqual(1);
    expect(text!.includes('FOLDER-RULE') || text!.includes(join(repo, 'AGENTS.md'))).toBe(true);
    // The list of skills is there at once or with the next message, never twice
    expect(count(text, '<available_skills>\n') + count(await say(agent, 'two'), '<available_skills>\n')).toBe(1);
  });

  it('is nothing for /compact, where the next message brings it, and for a mini agent', async () => {
    const agent = makeAgent();
    expect(await shortenedTurn(agent, '/compact')).toBeNull();
    expect(count(await say(agent, 'two'), 'FOLDER-RULE')).toBe(1);
    expect(await shortenedTurn(makeAgent({ systemPromptPreset: 'mini' }), 'one')).toBeNull();
  });
});
