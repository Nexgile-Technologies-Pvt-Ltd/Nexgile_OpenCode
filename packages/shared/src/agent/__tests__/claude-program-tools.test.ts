/**
 * The tools of the Claude program change with its versions, and a mode offers only what it also allows: what is offered and then refused costs the model a
 * step each time, and its description with every request. So the program itself is asked here, as a chat starts it.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { query } from '@anthropic-ai/claude-agent-sdk';
import { getModeBySlug } from '../../modes/index.ts';
import { claudeDisallowedToolsForMode, isToolOfferedInMode } from '../../modes/tool-groups.ts';
import { removeFolderNow } from '../../utils/remove-folder.ts';
import { CLAUDE_TOOLS_NOT_IN_THE_APP } from '../claude-agent/mini-agent.ts';
import { getDefaultOptions } from '../options.ts';

// Where a Claude program runs this test itself, its variables turn on more tools
const before = Object.entries(process.env).filter(([name]) => name.startsWith('CLAUDE'));
let home: string;
beforeAll(() => {
  home = mkdtempSync(join(tmpdir(), 'program-tools-'));
  for (const [name] of before) delete process.env[name];
  process.env.CLAUDE_CONFIG_DIR = home;
});
afterAll(() => {
  delete process.env.CLAUDE_CONFIG_DIR;
  for (const [name, value] of before) process.env[name] = value;
  removeFolderNow(home);
});

/** What the program offers in a mode; it says so before it asks a model. */
const heard = new Map<string, Promise<string[]>>();
const offered = (slug: string): Promise<string[]> => heard.get(slug) ?? heard.set(slug, ask(slug)).get(slug)!;
async function ask(slug: string): Promise<string[]> {
  const chat = query({
    prompt: 'Hello',
    options: {
      ...getDefaultOptions({ ANTHROPIC_API_KEY: 'sk-made-up', ANTHROPIC_BASE_URL: 'http://127.0.0.1:9', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' }),
      cwd: home,
      model: 'claude-opus-5-6',
      tools: { type: 'preset', preset: 'claude_code' },
      disallowedTools: [...CLAUDE_TOOLS_NOT_IN_THE_APP, ...claudeDisallowedToolsForMode(getModeBySlug(slug)!)],
    },
  });
  try {
    for await (const message of chat) if (message.type === 'system' && message.subtype === 'init') return message.tools;
    return [];
  } finally {
    chat.close();
  }
}

describe('the tools of the Claude program', () => {
  for (const slug of ['plan', 'explore', 'coordinator']) {
    it(`${slug}: offers none that the mode refuses`, async () => {
      const mode = getModeBySlug(slug)!;
      const tools = await offered(slug);
      expect(tools).toContain('Read');
      expect(tools.filter(name => !isToolOfferedInMode(mode, name))).toEqual([]);
    }, 30_000);
  }

  it('a to-do list is the one that the chat and the card of a thread show, and a mode that plans and the coordinator have it too', async () => {
    for (const slug of ['code', 'plan', 'coordinator']) {
      const tools = await offered(slug);
      expect(tools).toContain('TodoWrite');
      expect(tools.filter(name => name.startsWith('TaskC') || name.startsWith('TaskU'))).toEqual([]);
    }
  }, 60_000);
});
