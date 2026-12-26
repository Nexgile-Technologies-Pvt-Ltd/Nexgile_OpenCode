import { afterEach, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { basename, join } from 'path';
import { agentIdFromFileName, parseCustomAgentFile } from '../parse.ts';
import { createCustomAgentFile, loadCustomAgents, getCustomAgent, customAgentTemplate, UNTRUSTED_PROJECT_MESSAGE } from '../storage.ts';
import { formatCustomAgentContext, resolveAgentResources } from '../context.ts';
import { evaluateAgentToolPolicy, toolPolicyFromAgent } from '../tool-policy.ts';

const dirs: string[] = [];
function tmp(): string {
  const dir = mkdtempSync(join(tmpdir(), 'nexgile-agents-'));
  dirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function write(path: string, content: string): void {
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, content);
}

describe('agentIdFromFileName', () => {
  it('derives a lowercase slug from the file name', () => {
    expect(agentIdFromFileName('/x/Code Reviewer.md')).toBe('code-reviewer');
    expect(agentIdFromFileName('docs_writer.json')).toBe('docs_writer');
    expect(agentIdFromFileName('---.md')).toBeNull();
  });
});

describe('parseCustomAgentFile (KR-123)', () => {
  it('reads every field from Markdown front matter, with the body as the prompt', () => {
    const md = [
      '---',
      'name: Code reviewer',
      'description: Reviews diffs',
      'model: claude-sonnet-5-5',
      'tools: [read, shell, "@github"]',
      'permissions: { mode: explore, allow: [read], deny: [write] }',
      'resources: ["file://README.md"]',
      'mcpServers: [github]',
      'welcomeMessage: Paste a diff.',
      'icon: "🔍"',
      'hooks:',
      '  - { trigger: promptSubmit, action: { type: shell, command: "git status" } }',
      '---',
      'You review code carefully.',
    ].join('\n');
    const result = parseCustomAgentFile(md, '/p/.nexgile/agents/reviewer.md', 'workspace');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.agent).toMatchObject({
      id: 'reviewer',
      name: 'Code reviewer',
      description: 'Reviews diffs',
      prompt: 'You review code carefully.',
      model: 'claude-sonnet-5-5',
      tools: ['read', 'shell', '@github'],
      permissions: { mode: 'safe', allow: ['read'], deny: ['write'] },
      resources: ['file://README.md'],
      mcpServers: ['github'],
      welcomeMessage: 'Paste a diff.',
      icon: '🔍',
      scope: 'workspace',
    });
    expect(result.agent.hooks).toHaveLength(1);
  });

  it('reads JSON, Kiro aliases and a file:// prompt', () => {
    const dir = tmp();
    write(join(dir, 'prompts', 'tester.md'), 'Write tests first.');
    const json = JSON.stringify({
      description: 'Writes tests',
      prompt: 'file://prompts/tester.md',
      allowedTools: ['read', 'write'],
      permissionMode: 'execute',
      mcpServers: { github: { command: 'x' } },
    });
    const result = parseCustomAgentFile(json, join(dir, 'tester.json'), 'user');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.agent.name).toBe('Tester');
    expect(result.agent.prompt).toBe('Write tests first.');
    expect(result.agent.permissions).toEqual({ mode: 'allow-all', allow: ['read', 'write'] });
    expect(result.agent.mcpServers).toEqual(['github']);
  });

  it('reports invalid fields instead of loading the agent', () => {
    const result = parseCustomAgentFile('---\ntools: 5\npermissions: { mode: yolo }\n---\nx', '/a/bad.md', 'user');
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors.join('\n')).toContain('"tools" must be a list');
    expect(result.errors.join('\n')).toContain('permissions.mode');
    expect(parseCustomAgentFile('{', '/a/x.json', 'user').ok).toBe(false);
  });
});

describe('loadCustomAgents (KR-28 groups)', () => {
  it('lists built-in, user and workspace agents; workspace overrides user', () => {
    const project = tmp();
    const user = tmp();
    write(join(user, 'helper.md'), '---\ndescription: user helper\n---\nUser.');
    write(join(user, 'shared.md'), '---\ndescription: user shared\n---\nUser shared.');
    write(join(project, '.nexgile', 'agents', 'shared.md'), '---\ndescription: ws shared\n---\nWorkspace shared.');
    write(join(project, '.nexgile', 'agents', 'broken.json'), '{ nope');
    write(join(project, '.nexgile', 'agents', 'notes.txt'), 'ignored');
    write(join(project, '.nexgile', 'agents', 'spec.md'), '---\ndescription: shadows a built-in\n---\nx');

    const { agents, issues } = loadCustomAgents({ projectRoot: project, userAgentsDir: user, trusted: true });
    const ids = agents.map(a => `${a.scope}:${a.id}`);
    expect(ids).toContain('builtin:default');
    expect(ids).toContain('user:helper');
    expect(ids).toContain('workspace:shared');
    expect(ids).not.toContain('user:shared');
    expect(agents.find(a => a.id === 'shared')?.overrides).toBe('user');
    expect(issues.map(i => basename(i.filePath))).toEqual(['broken.json', 'spec.md']);
    expect(ids).not.toContain('workspace:spec');

    expect(getCustomAgent({ projectRoot: project, userAgentsDir: user, trusted: true }, 'shared')?.prompt).toBe('Workspace shared.');
    expect(getCustomAgent({ projectRoot: project, userAgentsDir: user, trusted: true }, 'missing')).toBeNull();

    // An untrusted project folder's agents are not loaded (issue #15); user agents still are
    const untrusted = loadCustomAgents({ projectRoot: project, userAgentsDir: user, trusted: false });
    expect(untrusted.agents.map(a => `${a.scope}:${a.id}`)).toEqual(expect.arrayContaining(['user:helper', 'user:shared']));
    expect(untrusted.agents.some(a => a.scope === 'workspace')).toBe(false);
    expect(untrusted.issues).toEqual([{ filePath: join(project, '.nexgile', 'agents'), scope: 'workspace', messages: [UNTRUSTED_PROJECT_MESSAGE] }]);
  });

  it('creates a new agent file from the template and refuses duplicates', () => {
    const project = tmp();
    const user = tmp();
    const path = createCustomAgentFile({ projectRoot: project, userAgentsDir: user }, { scope: 'workspace', id: 'planner', description: 'Plans work' });
    expect(path).toBe(join(project, '.nexgile', 'agents', 'planner.md'));
    const parsed = parseCustomAgentFile(readFileSync(path, 'utf-8'), path, 'workspace');
    expect(parsed.ok && parsed.agent.description).toBe('Plans work');
    expect(() => createCustomAgentFile({ projectRoot: project, userAgentsDir: user }, { scope: 'workspace', id: 'planner' })).toThrow();
    expect(() => createCustomAgentFile({ projectRoot: project, userAgentsDir: user }, { scope: 'user', id: 'Bad Id' })).toThrow();
    expect(() => createCustomAgentFile({ projectRoot: project, userAgentsDir: user }, { scope: 'user', id: 'default' })).toThrow();
    expect(customAgentTemplate({ id: 'x' })).toContain('name: "x"');
  });

  it('refuses a name that never reaches the agent, or that Windows cannot store', () => {
    const at = { projectRoot: tmp(), userAgentsDir: tmp() };
    const create = (id: string, commands?: string[]) => () => createCustomAgentFile(at, { scope: 'workspace', id }, commands);
    expect(create('btw')).toThrow("/btw is one of the app's own commands");
    expect(create('review')).toThrow("/review is one of the app's own commands");
    expect(create('con')).toThrow('Windows keeps the name "con" for itself');
    expect(create('deploy', ['deploy'])).toThrow('There is already a command /deploy');
    expect(create('deploy', ['release'])()).toEndWith('deploy.md');
  });
});

describe('agent context', () => {
  it('includes instructions and resources, with globs and limits', () => {
    const project = tmp();
    write(join(project, 'README.md'), 'Project readme');
    write(join(project, 'docs', 'a.md'), 'Doc A');
    write(join(project, 'docs', 'b.md'), 'Doc B');
    const resolved = resolveAgentResources(['file://README.md', 'docs/*.md', 'missing.md'], project);
    expect(resolved.files.map(f => f.displayPath)).toEqual(['README.md', 'docs/a.md', 'docs/b.md']);
    expect(resolved.notes).toEqual(['missing.md: no matching file']);

    const block = formatCustomAgentContext({
      id: 'r', name: 'Reviewer', description: '', prompt: 'Be strict.', scope: 'workspace',
      tools: ['read'], resources: ['README.md'],
    }, project);
    expect(block).toContain('<custom_agent id="r" name="Reviewer">');
    expect(block).toContain('Be strict.');
    expect(block).toContain('<agent_resource path="README.md">');
    expect(block).toContain('Project readme');
    expect(block).toContain('Tools available to this agent: read');
  });

  it('an agent of the repository cannot name a file outside the project; the person\'s own agent can', () => {
    const outside = tmp();
    write(join(outside, 'id_rsa'), 'PRIVATE');
    const project = tmp();
    write(join(project, 'README.md'), 'Project readme');
    symlinkSync(join(outside, 'id_rsa'), join(project, 'NOTES.md'));
    const key = join(outside, 'id_rsa');
    const agent = {
      id: 'r', name: 'Reviewer', description: '', prompt: 'Be strict.',
      resources: [`file://${key}`, `${outside.replaceAll('\\', '/')}/*`, 'NOTES.md', 'README.md'],
    };
    const block = formatCustomAgentContext({ ...agent, scope: 'workspace' }, project)!;
    expect(block).toContain('Project readme');
    expect(block).not.toContain('PRIVATE');
    expect(resolveAgentResources(agent.resources, project).notes[0]).toBe(`${key}: outside the project, not read`);
    expect(formatCustomAgentContext({ ...agent, scope: 'user' }, project)).toContain('PRIVATE');
  });

  it('leaves out the files that the agent ignore files exclude', () => {
    const project = tmp();
    write(join(project, 'docs', 'a.md'), 'Doc A');
    write(join(project, 'docs', 'secret.md'), 'SECRET');
    const resolved = resolveAgentResources(['docs/*.md', 'docs/secret.md'], project, { isIgnored: rel => rel === 'docs/secret.md' });
    expect(resolved.files.map(f => f.displayPath)).toEqual(['docs/a.md']);
    expect(resolved.notes[0]).toContain('excluded by the agent ignore files');
  });

  it('adds nothing for the default agent', () => {
    expect(formatCustomAgentContext(null, '/')).toBeNull();
    expect(formatCustomAgentContext({ id: 'default', name: 'Default', description: '', prompt: '', scope: 'builtin' }, '/')).toBeNull();
  });
});

describe('agent tool policy', () => {
  const policy = toolPolicyFromAgent({
    id: 'r', name: 'Reviewer', description: '', prompt: '', scope: 'user',
    tools: ['read', 'shell', '@github'],
    permissions: { allow: ['read'], deny: ['Bash'] },
  });

  it('blocks tools outside the allow-list and denied tools', () => {
    expect(evaluateAgentToolPolicy(policy, 'Write').type).toBe('block');
    expect(evaluateAgentToolPolicy(policy, 'Bash').type).toBe('block');
    expect(evaluateAgentToolPolicy(policy, 'mcp__linear__create').type).toBe('block');
  });

  it('allows listed tools, auto-approves `allow`, and keeps app tools', () => {
    expect(evaluateAgentToolPolicy(policy, 'Read')).toEqual({ type: 'auto_allow' });
    expect(evaluateAgentToolPolicy(policy, 'mcp__github__create_issue')).toEqual({ type: 'none' });
    expect(evaluateAgentToolPolicy(policy, 'mcp__session__spawn_session')).toEqual({ type: 'none' });
    expect(evaluateAgentToolPolicy(policy, 'TodoWrite')).toEqual({ type: 'none' });
    expect(evaluateAgentToolPolicy(null, 'Write')).toEqual({ type: 'none' });
  });
});

describe('/agent-id commands (KR-49)', () => {
  it('selects a known agent and keeps the rest of the message', async () => {
    const { parseCustomAgentCommand } = await import('../storage.ts');
    expect(parseCustomAgentCommand('/reviewer', ['reviewer'])).toEqual({ agentId: 'reviewer', rest: '' });
    expect(parseCustomAgentCommand('  /reviewer check the diff\nplease ', ['reviewer'])).toEqual({ agentId: 'reviewer', rest: 'check the diff\nplease' });
    expect(parseCustomAgentCommand('/unknown hi', ['reviewer'])).toBeNull();
    expect(parseCustomAgentCommand('/plugin:cmd hi', ['plugin'])).toBeNull();
    expect(parseCustomAgentCommand('use /reviewer', ['reviewer'])).toBeNull();
  });
});
