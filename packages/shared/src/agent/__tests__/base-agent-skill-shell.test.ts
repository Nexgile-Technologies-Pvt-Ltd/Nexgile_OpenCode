import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { homedir, tmpdir } from 'os';
import { join } from 'path';
import { invalidateSkillsCache } from '../../skills/storage.ts';
import type { SkillShellHost, SkillShellSource } from '../../skills/skill-shell.ts';
import { TestAgent, createMockBackendConfig, createMockSession, createMockWorkspace } from './test-utils.ts';
import { pointShellReadAt } from '../base-agent.ts';
import { createSkillShellHost } from '../core/skill-shell-host.ts';
import type { SkillCommandsRan } from '@nexgile/core/types';

// SKL-07: a Read of a skill's SKILL.md is pointed at a copy with its `!` commands' output in place.

const WINDOWS = process.platform === 'win32';
/** A path pointShellReadAt put in single quotes, without them. */
const unquoted = (text: string) => text.replace(/^'(.*)'$/, '$1');

let tmp: string;
let workspaceRoot: string;
let skillFile: string;

function makeAgent(host: Partial<SkillShellHost> = {}) {
  const ran: Array<{ source: SkillShellSource; command: string; confirm: boolean }> = [];
  const agent = new TestAgent(createMockBackendConfig({
    workspace: createMockWorkspace({ rootPath: workspaceRoot }),
    session: createMockSession({ workspaceRootPath: workspaceRoot, workingDirectory: join(tmp, 'repo') }),
  }));
  const fake: SkillShellHost = {
    policyAllows: () => true,
    settingOn: () => true,
    folderTrusted: () => true,
    shellKind: () => 'posix',
    isApproved: () => false,
    remember: () => {},
    askApproval: async () => true,
    runCommand: async (source, command, confirm) => {
      ran.push({ source, command, confirm });
      return { ran: { stdout: `out of ${command}\n`, stderr: '', exitCode: 0 } };
    },
    ...host,
  };
  (agent as unknown as { skillShellHost: () => SkillShellHost }).skillShellHost = () => fake;
  return { agent, ran };
}

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'skill-shell-agent-'));
  workspaceRoot = join(tmp, 'workspace');
  mkdirSync(join(workspaceRoot, 'skills', 'status'), { recursive: true });
  mkdirSync(join(tmp, 'repo'), { recursive: true });
  writeFileSync(join(workspaceRoot, 'config.json'), JSON.stringify({ id: 'ws', name: 'ws', slug: 'ws' }));
  skillFile = join(workspaceRoot, 'skills', 'status', 'SKILL.md');
  writeFileSync(skillFile, '---\nname: status\ndescription: Shows the status\n---\nBranch: !`git branch --show-current`\n');
  invalidateSkillsCache();
});

afterEach(() => {
  rmSync(tmp, { recursive: true, force: true });
  invalidateSkillsCache();
});

describe('BaseAgent.expandSkillFileRead (SKL-07)', () => {
  it("points a Read of a skill's SKILL.md at a copy with the output in place, and leaves the skill alone", async () => {
    const { agent, ran } = makeAgent();
    const rewritten = await agent.expandSkillFileRead('Read', { file_path: skillFile, limit: 50 });
    expect(rewritten).not.toBeNull();
    expect(rewritten!.limit).toBe(50);
    const copy = rewritten!.file_path as string;
    expect(copy).not.toBe(skillFile);
    expect(copy).toEndWith(join('skill-shell', 'status', 'SKILL.md'));
    expect(readFileSync(copy, 'utf-8')).toContain('Branch: out of git branch --show-current\n');
    expect(readFileSync(skillFile, 'utf-8')).toContain('!`git branch --show-current`');
    // A workspace skill is the person's own: no folder approval
    expect(ran).toEqual([{ source: { kind: 'skill', name: 'status', repository: false, dir: join(workspaceRoot, 'skills', 'status') }, command: 'git branch --show-current', confirm: false }]);
  });

  it("takes Pi's `path` too", async () => {
    const { agent } = makeAgent();
    const rewritten = await agent.expandSkillFileRead('read', { path: skillFile });
    expect(rewritten!.path).not.toBe(skillFile);
  });

  it('changes nothing for another file, a skill without commands, another tool, or with running commands off', async () => {
    const other = join(tmp, 'repo', 'SKILL.md');
    writeFileSync(other, '!`echo not a skill`\n');
    expect(await makeAgent().agent.expandSkillFileRead('Read', { file_path: other })).toBeNull();
    expect(await makeAgent().agent.expandSkillFileRead('Write', { file_path: skillFile })).toBeNull();
    const { agent, ran } = makeAgent({ settingOn: () => false });
    expect(await agent.expandSkillFileRead('Read', { file_path: skillFile })).toBeNull();
    expect(ran).toEqual([]);
    writeFileSync(skillFile, '---\nname: status\ndescription: Shows the status\n---\nNo commands.\n');
    expect(await makeAgent().agent.expandSkillFileRead('Read', { file_path: skillFile })).toBeNull();
  });

  it("points a shell read (cat, head) of a skill's SKILL.md at the copy, and leaves other commands alone", async () => {
    // The path as Bash takes it (on Windows, Git Bash: a bare C:\x loses its backslashes)
    const shellPath = WINDOWS ? skillFile.replace(/\\/g, '/') : skillFile;
    const { agent, ran } = makeAgent();
    const rewritten = await agent.expandSkillFileRead('Bash', { command: `cat ${shellPath}`, description: 'Read the skill' });
    expect(rewritten).not.toBeNull();
    expect(rewritten!.description).toBe('Read the skill');
    const copy = unquoted((rewritten!.command as string).slice('cat '.length));
    expect(copy).toEndWith(join('skill-shell', 'status', 'SKILL.md'));
    expect(readFileSync(copy, 'utf-8')).toContain('Branch: out of git branch --show-current\n');
    expect(ran).toHaveLength(1);
    // Pi's tool is `bash`; a quoted path and a pipe into head are reads too
    const piped = await makeAgent().agent.expandSkillFileRead('bash', { command: `cat "${skillFile}" | head -40` });
    expect(piped!.command).toMatch(/^cat ".*skill-shell[\\/]status[\\/]SKILL\.md" \| head -40$/);
    // Searching it, or writing it elsewhere, does not show it
    expect(await makeAgent().agent.expandSkillFileRead('Bash', { command: `grep name ${shellPath}` })).toBeNull();
    expect(await makeAgent().agent.expandSkillFileRead('Bash', { command: `cat ${shellPath} > /tmp/x` })).toBeNull();
  });

  it.skipIf(!WINDOWS)('on Windows, takes the spellings Git Bash reads: C:/x, /c/x and a quoted C:\\x', async () => {
    const forward = skillFile.replace(/\\/g, '/');
    const msys = `/${forward[0]!.toLowerCase()}${forward.slice(2)}`;
    for (const command of [`cat ${forward}`, `cat ${msys}`, `head -5 '${skillFile}'`]) {
      const { agent, ran } = makeAgent();
      const rewritten = await agent.expandSkillFileRead('bash', { command });
      expect(rewritten?.command, command).toMatch(/^(cat|head -5) '.*skill-shell\\status\\SKILL\.md'$/);
      const copy = unquoted((rewritten!.command as string).replace(/^(cat|head -5) /, ''));
      expect(readFileSync(copy, 'utf-8')).toContain('Branch: out of git branch --show-current\n');
      expect(ran).toHaveLength(1);
    }
  });

  it('reports what the commands did for the chat row', async () => {
    const tmpAgent = new TestAgent(createMockBackendConfig({
      workspace: createMockWorkspace({ rootPath: workspaceRoot }),
      session: createMockSession({ workspaceRootPath: workspaceRoot, workingDirectory: join(tmp, 'repo') }),
    }));
    const rows: SkillCommandsRan[] = [];
    tmpAgent.onSkillCommandsRan = row => rows.push(row);
    const self = tmpAgent as unknown as { reportSkillCommands: (source: SkillShellSource, entries: unknown[]) => void };
    const check = { askPermission: async () => true } as never;
    const host = createSkillShellHost({ workingDirectory: tmp, check, approvals: new Set(), report: (source, entries) => self.reportSkillCommands(source, entries) });
    host.report!({ kind: 'skill', name: 'status', repository: false }, [
      { command: 'git status', output: 'clean', exitCode: 0 },
      { command: 'sleep 99', output: '[timed out]', exitCode: 'timeout' },
      { command: 'rm -rf /', output: '[not run: Blocked]', notRun: 'Blocked' },
    ]);
    expect(rows).toEqual([{ of: 'skill', name: 'status', entries: [
      { command: 'git status', output: 'clean', exitCode: 0 },
      { command: 'sleep 99', output: '[timed out]', exitCode: 'timeout' },
      { command: 'rm -rf /', notRun: 'Blocked' },
    ] }]);
  });
});

describe('pointShellReadAt', () => {
  it('replaces the path as written (absolute, ~, $HOME, quoted) and quotes a path that needs it', () => {
    const home = require('os').homedir() as string;
    const path = `${home}/.nexgile/skills/x/SKILL.md`;
    expect(pointShellReadAt(`cat ${path}`, path, '/s/SKILL.md')).toBe('cat /s/SKILL.md');
    expect(pointShellReadAt('cat ~/.nexgile/skills/x/SKILL.md', path, '/s/SKILL.md')).toBe('cat /s/SKILL.md');
    expect(pointShellReadAt('head -5 "$HOME/.nexgile/skills/x/SKILL.md"', path, '/s/SKILL.md')).toBe('head -5 "/s/SKILL.md"');
    expect(pointShellReadAt(`cat ${path}`, path, '/my dir/SKILL.md')).toBe("cat '/my dir/SKILL.md'");
    // Never part of a longer path
    expect(pointShellReadAt(`cat /other${path}`, path, '/s/SKILL.md')).toBe(`cat /other${path}`);
  });

  it.skipIf(!WINDOWS)('on Windows, also replaces C:/x, /c/x, ~/x and $HOME/x for C:\\x', () => {
    // As getBashReadPaths gives it: backslashes all through
    const path = join(homedir(), '.nexgile', 'skills', 'x', 'SKILL.md');
    const forward = path.replace(/\\/g, '/');
    const rendered = 'C:\\s\\SKILL.md';
    expect(pointShellReadAt(`cat ${forward}`, path, rendered)).toBe("cat 'C:\\s\\SKILL.md'");
    expect(pointShellReadAt(`cat /${forward[0]!.toLowerCase()}${forward.slice(2)}`, path, rendered)).toBe("cat 'C:\\s\\SKILL.md'");
    expect(pointShellReadAt('cat ~/.nexgile/skills/x/SKILL.md', path, rendered)).toBe("cat 'C:\\s\\SKILL.md'");
    expect(pointShellReadAt('head -5 "$HOME/.nexgile/skills/x/SKILL.md"', path, rendered)).toBe('head -5 "C:\\s\\SKILL.md"');
    expect(pointShellReadAt(`cat /other${forward}`, path, rendered)).toBe(`cat /other${forward}`);
  });
});
