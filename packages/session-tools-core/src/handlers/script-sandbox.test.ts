import { describe, it, expect, beforeEach, afterEach, beforeAll, afterAll } from 'bun:test';
import { existsSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import type { ScriptLaunchRequest, SessionToolContext } from '../context.ts';
import { handleScriptSandbox } from './script-sandbox.ts';

/** Leaves a file in its folder and says what the host gave it. */
const HOST_SCRIPT = "require('node:fs').writeFileSync('ran.txt', 'x'); console.log('from the host: ' + process.env.FROM_THE_HOST);";

describe('script_sandbox', () => {
// Pin dev-mode runtime resolution for the duration of this suite. These tests
// assert dev behavior (PATH fallback allowed); when the suite itself runs
// under a packaged Craft Agents host (agent Bash sessions inherit
// NEXGILE_IS_PACKAGED=true), resolveScriptRuntime would otherwise flip into
// packaged-mode hardening and change the outcomes.
const SAVED_IS_PACKAGED = process.env.NEXGILE_IS_PACKAGED;
beforeAll(() => {
  process.env.NEXGILE_IS_PACKAGED = '0';
});
afterAll(() => {
  if (SAVED_IS_PACKAGED === undefined) delete process.env.NEXGILE_IS_PACKAGED;
  else process.env.NEXGILE_IS_PACKAGED = SAVED_IS_PACKAGED;
});

  let rootDir: string;
  let sessionDir: string;
  let dataDir: string;
  let siblingDir: string;

  beforeEach(() => {
    rootDir = mkdtempSync(join(tmpdir(), 'script-sandbox-'));
    sessionDir = join(rootDir, 'session');
    dataDir = join(sessionDir, 'data');
    siblingDir = join(rootDir, 'session-evil');

    mkdirSync(sessionDir, { recursive: true });
    mkdirSync(dataDir, { recursive: true });
    mkdirSync(siblingDir, { recursive: true });

    writeFileSync(join(sessionDir, 'in.txt'), 'hello sandbox');
    writeFileSync(join(siblingDir, 'outside.txt'), 'evil');
  });

  afterEach(() => {
    rmSync(rootDir, { recursive: true, force: true });
  });

  function ctx(): SessionToolContext {
    return {
      sessionId: 'sandbox-session',
      workspacePath: rootDir,
      sourcesPath: join(rootDir, 'sources'),
      skillsPath: join(rootDir, 'skills'),
      plansFolderPath: join(sessionDir, 'plans'),
      callbacks: {
        onPlanSubmitted: () => {},
        onAuthRequest: () => {},
      },
      fs: {
        exists: () => false,
        readFile: () => '',
        readFileBuffer: () => Buffer.from(''),
        writeFile: () => {},
        isDirectory: () => false,
        readdir: () => [],
        stat: () => ({ size: 0, isDirectory: () => false }),
      },
      loadSourceConfig: () => null,
      sessionPath: sessionDir,
      dataPath: dataDir,
    };
  }

  it('rejects input path traversal/sibling-prefix bypass', async () => {
    const result = await handleScriptSandbox(ctx(), {
      language: 'node',
      script: "console.log('ok')",
      inputFiles: [join(rootDir, 'session-evil', 'outside.txt')],
    });

    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('inputFile must be within the session directory');
  });

  it('enforces network/filesystem isolation or fails with clear diagnostics', async () => {
    const result = await handleScriptSandbox(ctx(), {
      language: 'node',
      script: "console.log('hello')",
      timeoutMs: 1500,
    });

    const text = result.content[0]?.text ?? '';

    if (result.isError) {
      expect(text.length > 0).toBe(true);
      expect(
        text.includes('network isolation') ||
        text.includes('filesystem isolation') ||
        text.includes('networkIsolation:') ||
        text.includes('filesystemIsolation:') ||
        text.includes('runtime') ||
        text.includes('Error running sandboxed script')
      ).toBe(true);
      return;
    }

    expect(text).toContain('networkIsolation: enforced');
    expect(text).toContain('filesystemIsolation: enforced');
    expect(text).toContain('stdout:');
  });

  it('blocks writes outside session directory when sandbox runs', async () => {
    const outsidePath = join(rootDir, 'outside-write.txt');

    const result = await handleScriptSandbox(ctx(), {
      language: 'node',
      script: `require('node:fs').writeFileSync(${JSON.stringify(outsidePath)}, 'nope'); console.log('done')`,
      timeoutMs: 1500,
    });

    const text = result.content[0]?.text ?? '';

    if (
      text.includes('filesystem isolation') ||
      text.includes('network isolation') ||
      text.includes('sandbox_apply') ||
      text.includes('Operation not permitted')
    ) {
      // Backend unavailable or host sandbox denied in this environment.
      expect(result.isError).toBe(true);
      return;
    }

    expect(result.isError).toBe(true);
    expect(existsSync(outsidePath)).toBe(false);
  });

  it('passes stdin through when sandbox backend is available', async () => {
    const result = await handleScriptSandbox(ctx(), {
      language: 'node',
      script: "process.stdin.on('data', d => process.stdout.write(String(d).toUpperCase()));",
      stdin: 'hello stdin',
      timeoutMs: 1500,
    });

    const text = result.content[0]?.text ?? '';
    if (
      result.isError &&
      (
        text.includes('filesystem isolation') ||
        text.includes('network isolation') ||
        text.includes('sandbox_apply') ||
        text.includes('Operation not permitted')
      )
    ) {
      expect(text.length > 0).toBe(true);
      return;
    }

    expect(result.isError).toBe(false);
    expect(text).toContain('HELLO STDIN');
  });

  it('reports timeout when script exceeds timeoutMs', async () => {
    const result = await handleScriptSandbox(ctx(), {
      language: 'node',
      script: 'setInterval(() => {}, 100);',
      timeoutMs: 200,
    });

    const text = result.content[0]?.text ?? '';
    if (
      result.isError &&
      (
        text.includes('filesystem isolation') ||
        text.includes('network isolation') ||
        text.includes('sandbox_apply') ||
        text.includes('Operation not permitted')
      )
    ) {
      expect(text.length > 0).toBe(true);
      return;
    }

    expect(text).toContain('timedOut: true');
  });

  it('starts the script as the host says, with what the host needs to know about it', async () => {
    const asked: ScriptLaunchRequest[] = [];
    const result = await handleScriptSandbox({
      ...ctx(),
      launchScript: async (request) => {
        asked.push(request);
        return { command: request.command, args: request.args, env: { ...request.env, FROM_THE_HOST: 'yes' } };
      },
    }, { language: 'node', script: HOST_SCRIPT, inputFiles: ['in.txt'] });

    expect(result.isError).toBe(false);
    expect(result.content[0]?.text).toContain('from the host: yes');
    expect(asked).toHaveLength(1);
    expect(asked[0]!.cwd).toBe(dataDir);
    expect(asked[0]!.readable).toEqual([join(sessionDir, 'in.txt')]);
    // The script itself lies in the one folder a sandbox shows it
    const script = asked[0]!.args.find(arg => arg.endsWith('.js'))!;
    expect(script.startsWith(join(dataDir, '.'))).toBe(true);
    expect(existsSync(script)).toBe(false);
  });

  it('a script that does not read what it gets is no error of the process that runs it', async () => {
    const uncaught: unknown[] = [];
    const note = (error: unknown) => void uncaught.push(error);
    // Bun's types know only its own event here
    const program: NodeJS.EventEmitter = process;
    program.on('uncaughtException', note);
    try {
      const host = { ...ctx(), launchScript: async (request: ScriptLaunchRequest) => ({ command: request.command, args: request.args, env: request.env }) };
      for (const stdin of ['a word', 'x'.repeat(2_000_000)]) {
        const result = await handleScriptSandbox(host, { language: 'node', script: "console.log('not read'); process.exit(0)", stdin });
        expect(result.isError).toBe(false);
        expect(result.content[0]?.text).toContain('not read');
      }
      // one that is not there at all
      await expect(handleScriptSandbox({ ...host, launchScript: async (request) => ({ command: '/no/such/program', args: [], env: request.env }) }, { language: 'node', script: '1', stdin: 'a word' })).resolves.toMatchObject({ isError: true });
      await Bun.sleep(20);
      expect(uncaught).toEqual([]);
    } finally {
      program.off('uncaughtException', note);
    }
  });

  it('runs nothing when the host refuses the script', async () => {
    const result = await handleScriptSandbox({
      ...ctx(),
      launchScript: async () => { throw new Error('The sandbox could not start.'); },
    }, { language: 'node', script: HOST_SCRIPT, inputFiles: ['in.txt'] });

    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('The sandbox could not start.');
    expect(existsSync(join(dataDir, 'ran.txt'))).toBe(false);
  });
});
