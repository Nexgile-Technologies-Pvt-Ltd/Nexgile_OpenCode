import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import type { AgentEvent } from '@nexgile/core/types';
import { CONFIG_DIR } from '../../config/paths.ts';
import { setSkillOverride } from '../../skills/override-store.ts';
import { invalidateSkillsCache } from '../../skills/storage.ts';
import { readSkillUsage } from '../../skills/usage.ts';
import { setSessionForSpecsAgent, setSessionPromptOnly } from '../session-scoped-tool-callback-registry.ts';
import { TestAgent, createMockBackendConfig, createMockSession, createMockWorkspace } from './test-utils.ts';

// The skill list (SKL-05) is added by BaseAgent.chat(), so both backends send it.

async function drain(iterator: AsyncGenerator<unknown>): Promise<void> {
  for await (const _ of iterator) { /* consume */ }
}

let tmp: string;
let workspaceRoot: string;
let skillsDir: string;

function writeSkill(slug: string, description: string): void {
  mkdirSync(join(skillsDir, slug), { recursive: true });
  writeFileSync(join(skillsDir, slug, 'SKILL.md'), `---\nname: ${slug}\ndescription: ${description}\n---\nSteps for ${slug}.\n`);
}

function makeAgent(): TestAgent {
  return new TestAgent(createMockBackendConfig({
    workspace: createMockWorkspace({ rootPath: workspaceRoot }),
    session: createMockSession({ workspaceRootPath: workspaceRoot, workingDirectory: join(tmp, 'repo') }),
  }));
}

function emitDuringTurn(agent: TestAgent, events: AgentEvent[]): void {
  const original = agent['chatImpl'].bind(agent);
  agent['chatImpl'] = async function* (message, attachments, options) {
    for (const event of events) yield event;
    yield* original(message, attachments, options);
  };
}

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'skill-list-agent-'));
  workspaceRoot = join(tmp, 'workspace');
  skillsDir = join(workspaceRoot, 'skills');
  mkdirSync(skillsDir, { recursive: true });
  mkdirSync(join(tmp, 'repo'), { recursive: true });
  writeFileSync(join(workspaceRoot, 'config.json'), JSON.stringify({ id: 'ws', name: 'ws', slug: 'ws' }));
  rmSync(join(CONFIG_DIR, 'skill-usage.json'), { force: true });
  writeSkill('alpha', 'ALPHA-DESCRIPTION');
  writeSkill('beta', 'BETA-DESCRIPTION');
  writeSkill('gamma', 'GAMMA-DESCRIPTION');
  invalidateSkillsCache();
});

afterEach(() => {
  rmSync(tmp, { recursive: true, force: true });
  invalidateSkillsCache();
});

describe('BaseAgent.chat skill list (SKL-05)', () => {
  it('is not sent to a session that works from its prompt alone: it has no tool to read a skill with', async () => {
    const sessionId = createMockSession().id;
    setSessionPromptOnly(sessionId, true);
    try {
      const agent = makeAgent();
      await drain(agent.chat('hello'));
      expect(agent.chatCalls[0]!.message).toBe('hello');
    } finally {
      setSessionPromptOnly(sessionId, false);
    }
  });

  it('sends the list before the message: Name only without its description, Slash only not at all', async () => {
    setSkillOverride('workspace', 'beta', 'name-only', workspaceRoot);
    setSkillOverride('workspace', 'gamma', 'slash-only', workspaceRoot);
    const agent = makeAgent();
    await drain(agent.chat('hello'));
    const message = agent.chatCalls[0]!.message;
    expect(message).toContain('<available_skills>');
    expect(message).toContain('<name>alpha</name>');
    expect(message).toContain('ALPHA-DESCRIPTION');
    expect(message).toContain('<name>beta</name>');
    expect(message).not.toContain('BETA-DESCRIPTION');
    expect(message).not.toContain('gamma');
    expect(message.indexOf('<available_skills>')).toBeLessThan(message.indexOf('hello'));
  });

  it('a Slash only skill still runs when the user asks for it by name', async () => {
    setSkillOverride('workspace', 'gamma', 'slash-only', workspaceRoot);
    const agent = makeAgent();
    await drain(agent.chat('[skill:gamma] go'));
    const message = agent.chatCalls[0]!.message;
    expect(message).toContain(join(skillsDir, 'gamma', 'SKILL.md'));
    expect(message).not.toContain('GAMMA-DESCRIPTION');
  });

  it('sends the list again only when it changed, as an update, and after a compaction', async () => {
    const agent = makeAgent();
    await drain(agent.chat('one'));
    expect(agent.chatCalls[0]!.message).toContain('<available_skills>');

    await drain(agent.chat('two'));
    expect(agent.chatCalls[1]!.message).not.toContain('<available_skills>');

    setSkillOverride('workspace', 'alpha', 'name-only', workspaceRoot);
    await drain(agent.chat('three'));
    const third = agent.chatCalls[2]!.message;
    expect(third).toContain('The available skills have changed.');
    expect(third).not.toContain('ALPHA-DESCRIPTION');
    setSkillOverride('workspace', 'alpha', null, workspaceRoot);

    emitDuringTurn(agent, [{ type: 'info', message: 'Compacted', compactionTrigger: 'auto' } as AgentEvent]);
    await drain(agent.chat('four'));
    await drain(agent.chat('five'));
    expect(agent.chatCalls[4]!.message).toContain('<available_skills>');
    expect(agent.chatCalls[4]!.message).not.toContain('The available skills have changed.');
  });

  it('counts a mention and a read of SKILL.md as one use each per message', async () => {
    const agent = makeAgent();
    emitDuringTurn(agent, [
      { type: 'tool_start', toolName: 'Read', toolUseId: 't1', input: { file_path: join(skillsDir, 'alpha', 'SKILL.md') } } as AgentEvent,
      { type: 'tool_start', toolName: 'Read', toolUseId: 't2', input: { file_path: join(skillsDir, 'beta', 'SKILL.md') } } as AgentEvent,
    ]);
    await drain(agent.chat('[skill:alpha] do it'));
    const usage = readSkillUsage();
    expect(usage.alpha!.count).toBe(1);
    expect(usage.beta!.count).toBe(1);
    expect(usage.gamma).toBeUndefined();
  });
});

describe('BaseAgent skills that wait for a file (SKL-06)', () => {
  const nestedSkill = () => {
    const dir = join(tmp, 'repo', 'apps', 'web', '.nexgile', 'skills', 'release-notes');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'SKILL.md'), '---\nname: release-notes\ndescription: WEB-RELEASE-NOTES\n---\nSteps.\n');
    invalidateSkillsCache();
    return join(dir, 'SKILL.md');
  };

  it('offers a skill in apps/web/.nexgile/skills only once the agent works on a file in apps/web', async () => {
    const { addTrustedFolder, removeTrustedFolder } = await import('../../config/trusted-folders.ts');
    addTrustedFolder(tmp);
    try {
      const skillMd = nestedSkill();
      const agent = makeAgent();
      await drain(agent.chat('hello'));
      expect(agent.chatCalls[0]!.message).not.toContain('WEB-RELEASE-NOTES');

      // A file elsewhere brings nothing; a file under apps/web brings the skill, once, after the tool's result
      expect(agent.fileSkillOfferFor({ file_path: join(tmp, 'repo', 'apps', 'api', 'server.ts') })).toBeNull();
      const offer = agent.fileSkillOfferFor({ file_path: join(tmp, 'repo', 'apps', 'web', 'src', 'page.tsx') });
      expect(offer).toContain('<name>apps-web:release-notes</name>');
      expect(offer).toContain('WEB-RELEASE-NOTES');
      expect(offer).toContain(skillMd.replace(/\\/g, '/'));
      expect(agent.fileSkillOfferFor({ file_path: join(tmp, 'repo', 'apps', 'web', 'src', 'other.tsx') })).toBeNull();

      // A message about a file in apps/web lists it from then on
      const fresh = makeAgent();
      await drain(fresh.chat(`look at [file:${join(tmp, 'repo', 'apps', 'web', 'src', 'page.tsx')}]`));
      expect(fresh.chatCalls[0]!.message).toContain('<name>apps-web:release-notes</name>');
      expect(fresh.fileSkillOfferFor({ file_path: join(tmp, 'repo', 'apps', 'web', 'a.ts') })).toBeNull();
    } finally {
      removeTrustedFolder(tmp);
    }
  });
});

describe('the Specs agent', () => {
  it('is offered no skill for a file that it reads: it changes none, and took the offer for a text of the file', () => {
    mkdirSync(join(skillsDir, 'pages'), { recursive: true });
    writeFileSync(join(skillsDir, 'pages', 'SKILL.md'), '---\nname: pages\ndescription: PAGES-DESCRIPTION\npaths: "**/*.html"\n---\nSteps.\n');
    invalidateSkillsCache();
    const read = { file_path: join(tmp, 'repo', 'board.html') };
    expect(makeAgent().fileSkillOfferFor(read)).toContain('PAGES-DESCRIPTION');
    const agent = makeAgent();
    const sessionId = agent['config'].session!.id;
    setSessionForSpecsAgent(sessionId, true);
    try {
      expect(agent.fileSkillOfferFor(read)).toBeNull();
    } finally {
      setSessionForSpecsAgent(sessionId, false);
    }
  });
});

describe('BaseAgent servers started by skills (MCP-11)', () => {
  function fakePool() {
    const started: Array<{ slug: string; config: unknown }> = [];
    return {
      started,
      pool: {
        addSkillServer: async (slug: string, config: unknown) => { started.push({ slug, config }); },
        removeSkillServer: async () => {},
        getTools: () => [{ name: 'query' }],
        disconnectAll: async () => {},
      },
    };
  }

  function skillWithServer(slug: string): { skillMd: string; key: () => string } {
    writeSkill(slug, 'A skill with a server.');
    writeFileSync(join(skillsDir, slug, 'mcp.json'), JSON.stringify({ mcpServers: { db: { command: 'node', args: ['${NEXGILE_SKILL_DIR}/server.mjs'] } } }));
    invalidateSkillsCache();
    return {
      skillMd: join(skillsDir, slug, 'SKILL.md'),
      key: () => require('../../skills/skill-mcp.ts').listSkillMcpServers(workspaceRoot)[0]?.key,
    };
  }

  it('a read of its SKILL.md starts its approved server in this session, and the next tool result says so', async () => {
    const { recordSkillMcpDecision, skillMcpApprovalKey, readSkillMcpFile, resetSkillMcpRegistryForTests } = await import('../../skills/skill-mcp.ts');
    resetSkillMcpRegistryForTests();
    const { skillMd } = skillWithServer('db-skill');
    recordSkillMcpDecision(skillMcpApprovalKey('global', readSkillMcpFile(join(skillsDir, 'db-skill'))!.servers[0]!.hash, undefined), true);
    const { pool, started } = fakePool();
    const agent = new TestAgent(createMockBackendConfig({
      workspace: createMockWorkspace({ rootPath: workspaceRoot }),
      session: createMockSession({ workspaceRootPath: workspaceRoot, workingDirectory: join(tmp, 'repo') }),
      mcpPool: pool as never,
    }));
    agent.noteSkillUsed(skillMd);
    for (let i = 0; i < 50 && started.length === 0; i++) await new Promise(r => setTimeout(r, 10));
    await new Promise(r => setTimeout(r, 10));
    expect(started).toEqual([{ slug: 'skill-db-skill-db', config: { type: 'stdio', command: 'node', args: [`${join(skillsDir, 'db-skill')}/server.mjs`] } }]);
    expect(agent.fileSkillOfferFor({ file_path: join(tmp, 'repo', 'x.ts') })).toContain('mcp__skill-db-skill-db__query');
    agent.destroy();
  });

  it('a skill mentioned in the message starts its server before the turn; an unapproved one waits and the turn is told', async () => {
    const { resetSkillMcpRegistryForTests, listSkillMcpServers } = await import('../../skills/skill-mcp.ts');
    resetSkillMcpRegistryForTests();
    skillWithServer('wait-skill');
    const { pool, started } = fakePool();
    const agent = new TestAgent(createMockBackendConfig({
      workspace: createMockWorkspace({ rootPath: workspaceRoot }),
      session: createMockSession({ workspaceRootPath: workspaceRoot, workingDirectory: join(tmp, 'repo') }),
      mcpPool: pool as never,
    }));
    await drain(agent.chat('[skill:ws:wait-skill] go'));
    expect(started).toEqual([]);
    expect(listSkillMcpServers(workspaceRoot)[0]).toMatchObject({ skill: 'wait-skill', state: 'pending-approval' });
    expect(agent.chatCalls[0]!.message).toContain('waits for the person\'s approval');
    agent.destroy();
    expect(listSkillMcpServers(workspaceRoot)).toEqual([]);
  });
});
