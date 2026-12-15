import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createLocalBashOperations, getShellConfig } from '@earendil-works/pi-coding-agent';
import { forgetHookCommandEnvForTests } from '../../shared/src/hooks/env-file.ts';
import { withHookCommandEnv } from './hook-env-bash.ts';

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'pi-hook-env-'));
  forgetHookCommandEnvForTests();
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

async function run(command: string, getDir: () => string | undefined): Promise<string> {
  let out = '';
  const ops = withHookCommandEnv(createLocalBashOperations(), getDir);
  await ops.exec(command, dir, { onData: data => { out += data.toString(); } });
  return out;
}

/** Whether Pi has a bash to run commands in: on Windows, Git Bash (Pi looks for it as getShellConfig does). */
function piHasBash(): boolean {
  try {
    getShellConfig();
    return true;
  } catch {
    return false;
  }
}

// On Windows the files are read without running them (only plain assignments) and the command runs in Git Bash
describe.if(piHasBash())('Pi shell tool: variables hooks keep for the agent\'s commands (CLAUDE_ENV_FILE)', () => {
  it('a command gets what the session\'s hook files set; without files it runs as before', async () => {
    expect(await run('printf "[%s]" "$FROM_HOOK"', () => dir)).toBe('[]');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'session.sh'), 'export FROM_HOOK=yes\n');
    expect(await run('printf "[%s]" "$FROM_HOOK"', () => dir)).toBe('[yes]');
    expect(await run('printf "[%s]" "$FROM_HOOK"', () => undefined)).toBe('[]');
  });
});
