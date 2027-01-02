import { afterEach, describe, expect, it } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { resolveCraftAgentDir } from './agent-dir.ts';

describe('resolveCraftAgentDir', () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  it('is an empty folder outside of the session, where no command of the agent writes', () => {
    const sessionPath = mkdtempSync(join(tmpdir(), 'craft-pi-session-'));
    dirs.push(sessionPath);
    mkdirSync(join(sessionPath, '.pi-agent', 'extensions'), { recursive: true });
    const agentDir = resolveCraftAgentDir({ sessionPath } as { agentDir?: string });
    expect(agentDir.startsWith(sessionPath)).toBe(false);
    expect(readdirSync(agentDir)).toEqual([]);
  });

  it('prefers an agentDir sent by the host', () => {
    const root = mkdtempSync(join(tmpdir(), 'craft-pi-host-'));
    dirs.push(root);
    const agentDir = resolveCraftAgentDir({ agentDir: join(root, 'host-agent') });
    expect(agentDir).toBe(join(root, 'host-agent'));
    expect(existsSync(agentDir)).toBe(true);
  });

  it('is the same temporary folder for the whole process, never the global ~/.pi/agent', () => {
    const first = resolveCraftAgentDir({});
    const second = resolveCraftAgentDir({});
    expect(second).toBe(first);
    expect(realpathSync(first).startsWith(realpathSync(tmpdir()))).toBe(true);
    expect(existsSync(first)).toBe(true);
  });
});
