import { describe, it, expect, beforeEach, afterEach, beforeAll, afterAll } from 'bun:test';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, existsSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import type { ScriptLaunchRequest, SessionToolContext } from '../context.ts';
import { handleTransformData } from './transform-data.ts';

/** Leaves a file in its folder and says what the host gave it. */
const HOST_SCRIPT = "require('node:fs').writeFileSync('ran.txt', 'x'); console.log('from the host: ' + process.env.FROM_THE_HOST);";

describe('transform_data path containment', () => {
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
  let skillsDir: string;

  beforeEach(() => {
    rootDir = mkdtempSync(join(tmpdir(), 'transform-data-boundary-'));
    sessionDir = join(rootDir, 'session');
    dataDir = join(sessionDir, 'data');
    siblingDir = join(rootDir, 'session-evil');
    skillsDir = join(rootDir, 'skills');

    mkdirSync(sessionDir, { recursive: true });
    mkdirSync(dataDir, { recursive: true });
    mkdirSync(siblingDir, { recursive: true });
    mkdirSync(join(skillsDir, 'branding', 'assets'), { recursive: true });

    writeFileSync(join(sessionDir, 'in.txt'), 'hello');
    writeFileSync(join(siblingDir, 'outside.txt'), 'evil');
    writeFileSync(join(skillsDir, 'branding', 'assets', 'template.pptx'), 'fake-pptx');
  });

  afterEach(() => {
    rmSync(rootDir, { recursive: true, force: true });
  });

  function ctx(): SessionToolContext {
    return {
      sessionId: 'test-session',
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

  it('rejects output path in sibling directory with shared prefix', async () => {
    const result = await handleTransformData(ctx(), {
      language: 'node',
      script: "require('node:fs').writeFileSync(process.argv.at(-1), 'ok')",
      inputFiles: ['in.txt'],
      outputFile: join(rootDir, 'session', 'data-evil', 'out.json'),
    });

    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('outputFile must be within the session data directory');
  });

  it('rejects input path in sibling directory with shared prefix', async () => {
    const result = await handleTransformData(ctx(), {
      language: 'node',
      script: "require('node:fs').writeFileSync(process.argv.at(-1), 'ok')",
      inputFiles: [join(rootDir, 'session-evil', 'outside.txt')],
      outputFile: 'out.json',
    });

    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('inputFile must be within the session or skills directory');
  });

  it('rejects output path that escapes via symlink', async () => {
    if (process.platform === 'win32') {
      return;
    }

    const outsideDir = join(rootDir, 'outside');
    mkdirSync(outsideDir, { recursive: true });
    symlinkSync(outsideDir, join(dataDir, 'escape-link'), 'dir');

    const result = await handleTransformData(ctx(), {
      language: 'node',
      script: "require('node:fs').writeFileSync(process.argv.at(-1), 'ok')",
      inputFiles: ['in.txt'],
      outputFile: 'escape-link/out.json',
    });

    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('outputFile must be within the session data directory');
  });

  it('allows valid descendant paths and writes output', async () => {
    const result = await handleTransformData(ctx(), {
      language: 'node',
      script: "const fs=require('node:fs');fs.writeFileSync(process.argv.at(-1), JSON.stringify({ok:true}));",
      inputFiles: ['in.txt'],
      outputFile: 'out.json',
    });

    expect(result.isError).toBe(false);
    expect(existsSync(join(dataDir, 'out.json'))).toBe(true);
  });

  it('allows input files from skills directory (absolute path)', async () => {
    const skillAsset = join(skillsDir, 'branding', 'assets', 'template.pptx');
    const result = await handleTransformData(ctx(), {
      language: 'node',
      script: "const fs=require('node:fs');const data=fs.readFileSync(process.argv.at(-2),'utf-8');fs.writeFileSync(process.argv.at(-1), JSON.stringify({content:data}));",
      inputFiles: [skillAsset],
      outputFile: 'out.json',
    });

    expect(result.isError).toBe(false);
    expect(existsSync(join(dataDir, 'out.json'))).toBe(true);
  });

  it('still rejects input files outside both session and skills directories', async () => {
    const result = await handleTransformData(ctx(), {
      language: 'node',
      script: "require('node:fs').writeFileSync(process.argv.at(-1), 'ok')",
      inputFiles: [join(siblingDir, 'outside.txt')],
      outputFile: 'out.json',
    });

    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('inputFile must be within the session or skills directory');
  });

  it('rejects input path in skills dir that escapes via symlink', async () => {
    if (process.platform === 'win32') {
      return; // symlink creation requires elevated privileges on Windows
    }

    const outsideDir = join(rootDir, 'outside-skills');
    mkdirSync(outsideDir, { recursive: true });
    writeFileSync(join(outsideDir, 'secret.txt'), 'sensitive');
    symlinkSync(outsideDir, join(skillsDir, 'escape-link'), 'dir');

    const result = await handleTransformData(ctx(), {
      language: 'node',
      script: "require('node:fs').writeFileSync(process.argv.at(-1), 'ok')",
      inputFiles: [join(skillsDir, 'escape-link', 'secret.txt')],
      outputFile: 'out.json',
    });

    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('inputFile must be within the session or skills directory');
  });

  it('rejects skills path when skillsPath is not available in context', async () => {
    // skillsPath is a required getter on SessionToolContext, but at runtime
    // it could theoretically be empty. Verify the handler falls back safely.
    const ctxNoSkills = { ...ctx(), skillsPath: undefined } as unknown as SessionToolContext;
    const result = await handleTransformData(ctxNoSkills, {
      language: 'node',
      script: "require('node:fs').writeFileSync(process.argv.at(-1), 'ok')",
      inputFiles: [join(skillsDir, 'branding', 'assets', 'template.pptx')],
      outputFile: 'out.json',
    });

    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('inputFile must be within the session or skills directory');
  });

  it('starts the script as the host says, with what the host needs to know about it', async () => {
    const asked: ScriptLaunchRequest[] = [];
    const result = await handleTransformData({
      ...ctx(),
      launchScript: async (request) => {
        asked.push(request);
        return { command: request.command, args: request.args, env: { ...request.env, FROM_THE_HOST: 'yes' } };
      },
    }, { language: 'node', script: HOST_SCRIPT, inputFiles: ['in.txt'], outputFile: 'ran.txt' });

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

  it('runs nothing when the host refuses the script', async () => {
    const result = await handleTransformData({
      ...ctx(),
      launchScript: async () => { throw new Error('The sandbox could not start.'); },
    }, { language: 'node', script: HOST_SCRIPT, inputFiles: ['in.txt'], outputFile: 'ran.txt' });

    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain('The sandbox could not start.');
    expect(existsSync(join(dataDir, 'ran.txt'))).toBe(false);
  });
});
