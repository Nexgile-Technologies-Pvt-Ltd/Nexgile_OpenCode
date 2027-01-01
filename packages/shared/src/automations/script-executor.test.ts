/**
 * Tests for the script action executor.
 *
 * Successor to the pre-rename command-executor tests (recovered from
 * 9f013b3f^): the security model changed from shell + allowlist to
 * argv spawn + workspace containment + NEXGILE_*-only env, so the cases
 * here assert the new invariants.
 */

import { describe, it, expect, beforeEach, afterEach } from 'bun:test';
import { existsSync, mkdtempSync, mkdirSync, writeFileSync, rmSync, symlinkSync } from 'node:fs';
import { join, relative } from 'node:path';
import { tmpdir } from 'node:os';
import { executeScriptAction, clampScriptTimeout, createScriptHistoryEntry, DEFAULT_SCRIPT_TIMEOUT_MS, MAX_SCRIPT_TIMEOUT_MS } from './script-executor.ts';
import { buildBaseScriptEnv, buildScriptEnv } from './utils.ts';
import { getPageDataPath, loadPageConfig, savePageConfig } from '../pages/storage.ts';
import { setCommandLauncher, type CommandLauncher, type LaunchRequest } from '../sandbox/command-launcher.ts';
import type { ScriptAction } from './types.ts';

const IS_WINDOWS = process.platform === 'win32';

describe('script-executor', () => {
  let workspaceDir: string;

  beforeEach(() => {
    workspaceDir = mkdtempSync(join(tmpdir(), 'script-executor-test-'));
  });

  afterEach(() => {
    rmSync(workspaceDir, { recursive: true, force: true });
  });

  function action(overrides: Partial<ScriptAction> & Pick<ScriptAction, 'script'>): ScriptAction {
    return { type: 'script', runtime: 'bun', ...overrides };
  }

  function ctx(env: Record<string, string> = {}) {
    return { workspaceRootPath: workspaceDir, env };
  }

  describe('in a cloud workspace', () => {
    const FORCED = 'NEXGILE_SANDBOX_REQUIRED';
    const before = process.env[FORCED];
    beforeEach(() => { process.env[FORCED] = '1'; });
    afterEach(() => {
      setCommandLauncher(null);
      if (before === undefined) delete process.env[FORCED]; else process.env[FORCED] = before;
    });

    it('does not start at all where there is no sandbox', async () => {
      writeFileSync(join(workspaceDir, 'mark.ts'), `await Bun.write(${JSON.stringify(join(workspaceDir, 'ran'))}, 'x')`);
      const result = await executeScriptAction(action({ script: 'mark.ts' }), ctx());
      expect(result).toMatchObject({ blocked: true, success: false });
      expect(result.stderr).toContain('sandbox');
      expect(existsSync(join(workspaceDir, 'ran'))).toBe(false);
    });

    it('starts what the sandbox makes of it, which lets it write to its own folder and the data of its page alone', async () => {
      const asked: LaunchRequest[] = [];
      const released: unknown[] = [];
      const launcher: CommandLauncher = async (request) => {
        asked.push(request);
        return { file: request.command, args: request.args!, env: { ...request.env, FROM: 'the sandbox' } };
      };
      launcher.release = (of) => { released.push(of); };
      setCommandLauncher(launcher);
      writeFileSync(join(workspaceDir, 'say.ts'), 'console.log(process.env.FROM, process.env.NEXGILE_SCRIPT_DATA_DIR)');
      const env = buildBaseScriptEnv({ workspaceRootPath: workspaceDir, page: 'numbers' });
      const result = await executeScriptAction(action({ script: 'say.ts', args: ['a'] }), ctx(env));
      const own = join(workspaceDir, 'script-data');
      expect(result).toMatchObject({ success: true, stdout: `the sandbox ${own}` });
      expect(asked).toHaveLength(1);
      expect(asked[0]).toMatchObject({ purpose: 'script', cwd: workspaceDir, cwdReadOnly: true, readable: [workspaceDir], writable: [own, getPageDataPath(workspaceDir, 'numbers')] });
      expect(asked[0]!.args!.slice(-2)).toEqual([join(workspaceDir, 'say.ts'), 'a']);
      expect(released).toEqual([{ purpose: 'script', sessionId: asked[0]!.sessionId }]);
      await executeScriptAction(action({ script: 'say.ts' }), ctx());
      expect(asked[1]!.writable).toEqual([own]);
      expect(asked[1]!.sessionId).not.toBe(asked[0]!.sessionId);
    });
  });

  describe('path containment', () => {
    it('blocks absolute script paths', async () => {
      const abs = IS_WINDOWS ? 'C:\\evil.ts' : '/tmp/evil.ts';
      const result = await executeScriptAction(action({ script: abs }), ctx());
      expect(result.blocked).toBe(true);
      expect(result.success).toBe(false);
      expect(result.stderr).toContain('relative');
    });

    it('blocks paths escaping the workspace via ..', async () => {
      const outsideDir = mkdtempSync(join(tmpdir(), 'script-executor-escape-'));
      try {
        writeFileSync(join(outsideDir, 'outside.ts'), 'console.log("outside")');
        const escapePath = join('..', relative(tmpdir(), outsideDir), 'outside.ts');
        const result = await executeScriptAction(action({ script: escapePath }), ctx());
        expect(result.blocked).toBe(true);
        expect(result.stderr).toContain('escapes the workspace');
      } finally {
        rmSync(outsideDir, { recursive: true, force: true });
      }
    });

    it.skipIf(IS_WINDOWS)('blocks symlinks pointing outside the workspace', async () => {
      const outsideDir = mkdtempSync(join(tmpdir(), 'script-executor-outside-'));
      try {
        writeFileSync(join(outsideDir, 'target.ts'), 'console.log("outside")');
        symlinkSync(join(outsideDir, 'target.ts'), join(workspaceDir, 'link.ts'));
        const result = await executeScriptAction(action({ script: 'link.ts' }), ctx());
        expect(result.blocked).toBe(true);
        expect(result.stderr).toContain('escapes the workspace');
      } finally {
        rmSync(outsideDir, { recursive: true, force: true });
      }
    });

    it('blocks missing scripts', async () => {
      const result = await executeScriptAction(action({ script: 'nope.ts' }), ctx());
      expect(result.blocked).toBe(true);
      expect(result.stderr).toContain('not found');
    });
  });

  describe('execution', () => {
    it('runs a script and captures stdout/exit code', async () => {
      writeFileSync(join(workspaceDir, 'ok.ts'), 'console.log("hello from script")');
      const result = await executeScriptAction(action({ script: 'ok.ts' }), ctx());
      expect(result.blocked).toBeUndefined();
      expect(result.success).toBe(true);
      expect(result.exitCode).toBe(0);
      expect(result.stdout).toContain('hello from script');
    });

    it('keeps a letter whose bytes come in two pieces', async () => {
      const halves = `const say = async (to: 1 | 2, text: string) => { for (const byte of Buffer.from(text)) { require('node:fs').writeSync(to, Buffer.from([byte])); await Bun.sleep(25) } }`;
      writeFileSync(join(workspaceDir, 'slow.ts'), `${halves}\nawait say(1, 'Grüße 👍'); await say(2, 'für 京')`);
      expect(await executeScriptAction(action({ script: 'slow.ts' }), ctx())).toMatchObject({ success: true, stdout: 'Grüße 👍', stderr: 'für 京' });
    });

    it('reports non-zero exits as failure with stderr', async () => {
      writeFileSync(join(workspaceDir, 'fail.ts'), 'console.error("boom"); process.exit(3)');
      const result = await executeScriptAction(action({ script: 'fail.ts' }), ctx());
      expect(result.success).toBe(false);
      expect(result.exitCode).toBe(3);
      expect(result.stderr).toContain('boom');
    });

    it('passes argv and the provided env (and nothing else CRAFT-relevant)', async () => {
      writeFileSync(
        join(workspaceDir, 'env.ts'),
        'console.log(JSON.stringify({ argv: process.argv.slice(2), craft: process.env.NEXGILE_EVENT, leak: process.env.SCRIPT_EXECUTOR_LEAK_PROBE ?? null }))',
      );
      process.env.SCRIPT_EXECUTOR_LEAK_PROBE = 'should-not-leak';
      try {
        const result = await executeScriptAction(
          action({ script: 'env.ts', args: ['--flag', 'value'] }),
          ctx({ NEXGILE_EVENT: 'SchedulerTick' }),
        );
        expect(result.success).toBe(true);
        const parsed = JSON.parse(result.stdout) as { argv: string[]; craft: string; leak: string | null };
        expect(parsed.argv).toEqual(['--flag', 'value']);
        expect(parsed.craft).toBe('SchedulerTick');
        expect(parsed.leak).toBeNull();
      } finally {
        delete process.env.SCRIPT_EXECUTOR_LEAK_PROBE;
      }
    });

    it('kills scripts that exceed their timeout', async () => {
      writeFileSync(join(workspaceDir, 'hang.ts'), 'await new Promise(() => {})');
      const result = await executeScriptAction(
        action({ script: 'hang.ts', timeoutMs: 1_000 }),
        ctx(),
      );
      expect(result.success).toBe(false);
      expect(result.timedOut).toBe(true);
      expect(result.exitCode).toBeNull();
      expect(result.stderr).toContain('Timed out');
    }, 15_000);

    it('kills a running script when the abort signal fires', async () => {
      writeFileSync(join(workspaceDir, 'hang.ts'), 'await new Promise(() => {})');
      const controller = new AbortController();
      setTimeout(() => controller.abort(), 200);
      const result = await executeScriptAction(
        // Long timeout so the abort — not the timeout — is what ends the run.
        action({ script: 'hang.ts', timeoutMs: 30_000 }),
        { workspaceRootPath: workspaceDir, env: {}, signal: controller.signal },
      );
      expect(result.success).toBe(false);
      expect(result.exitCode).toBeNull();
      expect(result.timedOut).toBeUndefined();
      expect(result.stderr).toContain('Aborted');
    }, 15_000);

    // A wrapper script waits for a program of its own, which holds the output open: ending the script alone leaves both running
    const WAITS_FOR_ANOTHER = `await Bun.spawn([process.execPath, '-e', 'await Bun.sleep(12_000)'], { stdout: 'inherit', stderr: 'inherit' }).exited`;

    it('ends what the script started when the abort signal fires', async () => {
      writeFileSync(join(workspaceDir, 'wrapper.ts'), WAITS_FOR_ANOTHER);
      const controller = new AbortController();
      setTimeout(() => controller.abort(), 700);
      const result = await executeScriptAction(
        action({ script: 'wrapper.ts', timeoutMs: 30_000 }),
        { workspaceRootPath: workspaceDir, env: {}, signal: controller.signal },
      );
      expect(result.stderr).toContain('Aborted');
      expect(result.durationMs).toBeLessThan(8_000);
    }, 15_000);

    it('ends what the script started when its time is over', async () => {
      writeFileSync(join(workspaceDir, 'wrapper.ts'), WAITS_FOR_ANOTHER);
      const result = await executeScriptAction(action({ script: 'wrapper.ts', timeoutMs: 1_000 }), ctx());
      expect(result.timedOut).toBe(true);
      expect(result.durationMs).toBeLessThan(8_000);
    }, 15_000);

    it('aborts immediately when handed an already-aborted signal', async () => {
      writeFileSync(join(workspaceDir, 'hang.ts'), 'await new Promise(() => {})');
      const result = await executeScriptAction(
        action({ script: 'hang.ts', timeoutMs: 30_000 }),
        { workspaceRootPath: workspaceDir, env: {}, signal: AbortSignal.abort() },
      );
      expect(result.success).toBe(false);
      expect(result.stderr).toContain('Aborted');
    }, 15_000);
  });

  describe('page refresh recording', () => {
    it('records the outcome on page.json after the run', async () => {
      const pageDir = join(workspaceDir, 'artifacts', 'dash');
      mkdirSync(pageDir, { recursive: true });
      savePageConfig(workspaceDir, {
        schemaVersion: 1,
        id: 'page_test0001',
        slug: 'dash',
        name: 'Dash',
        kind: 'interactive',
        createdAt: Date.now(),
        updatedAt: Date.now(),
      });
      writeFileSync(join(workspaceDir, 'refresh.ts'), 'console.log("refreshed")');

      const result = await executeScriptAction(
        action({ script: 'refresh.ts', page: 'dash' }),
        ctx(),
      );
      expect(result.success).toBe(true);

      const config = loadPageConfig(workspaceDir, 'dash');
      expect(config?.lastRefresh?.ok).toBe(true);
      expect(config?.lastRefresh?.durationMs).toBeGreaterThanOrEqual(0);
      expect(config?.lastRefresh?.error).toBeUndefined();
    });

    it('records failures with the captured stderr', async () => {
      mkdirSync(join(workspaceDir, 'artifacts', 'dash'), { recursive: true });
      savePageConfig(workspaceDir, {
        schemaVersion: 1,
        id: 'page_test0002',
        slug: 'dash',
        name: 'Dash',
        kind: 'interactive',
        createdAt: Date.now(),
        updatedAt: Date.now(),
      });
      writeFileSync(join(workspaceDir, 'bad.ts'), 'console.error("kaput"); process.exit(1)');

      const result = await executeScriptAction(
        action({ script: 'bad.ts', page: 'dash' }),
        ctx(),
      );
      expect(result.success).toBe(false);

      const config = loadPageConfig(workspaceDir, 'dash');
      expect(config?.lastRefresh?.ok).toBe(false);
      expect(config?.lastRefresh?.error).toContain('kaput');
    });
  });

  describe('clampScriptTimeout', () => {
    it('defaults and clamps', () => {
      expect(clampScriptTimeout(undefined)).toBe(DEFAULT_SCRIPT_TIMEOUT_MS);
      expect(clampScriptTimeout(1)).toBe(1_000);
      expect(clampScriptTimeout(999_999_999)).toBe(MAX_SCRIPT_TIMEOUT_MS);
      expect(clampScriptTimeout(5_000)).toBe(5_000);
    });
  });

  describe('createScriptHistoryEntry', () => {
    it('builds the automations-history shape with error capping', () => {
      const entry = createScriptHistoryEntry({
        matcherId: 'abc123',
        result: {
          type: 'script',
          script: 'x.ts',
          success: false,
          exitCode: 1,
          stdout: '',
          stderr: 'e'.repeat(5000),
          durationMs: 42,
          page: 'dash',
        },
      });
      expect(entry.id).toBe('abc123');
      expect(entry.ok).toBe(false);
      const script = entry.script as Record<string, unknown>;
      expect(script.script).toBe('x.ts');
      expect(script.page).toBe('dash');
      expect((script.error as string).length).toBeLessThanOrEqual(2000);
    });
  });

  describe('buildScriptEnv', () => {
    it('is NEXGILE_*-only plus documented platform essentials', () => {
      process.env.NEXGILE_TEST_PASSTHROUGH = 'yes';
      process.env.NOT_CRAFT_SECRET = 'no';
      try {
        const env = buildScriptEnv(
          'SchedulerTick',
          { workspaceId: 'ws', timestamp: 123, localTime: '10:00', utcTime: 't' } as never,
          { workspaceRootPath: workspaceDir, page: 'dash' },
        );
        expect(env.NEXGILE_TEST_PASSTHROUGH).toBe('yes');
        expect(env.NOT_CRAFT_SECRET).toBeUndefined();
        expect(env.NEXGILE_EVENT).toBe('SchedulerTick');
        expect(env.NEXGILE_WORKSPACE_PATH).toBe(workspaceDir);
        expect(env.NEXGILE_PAGE_SLUG).toBe('dash');
        expect(env.NEXGILE_PAGE_DIR).toBe(join(workspaceDir, 'artifacts', 'dash'));
        expect(env.NEXGILE_PAGE_DATA_DIR).toBe(join(workspaceDir, 'artifacts', 'dash', 'data'));
        expect(env.PATH).toBeUndefined();
        // Every key is NEXGILE_* or a documented essential
        const essentials = new Set([
          ...(IS_WINDOWS
            ? ['USERPROFILE', 'SYSTEMROOT', 'WINDIR', 'SYSTEMDRIVE', 'COMSPEC', 'PATHEXT', 'TEMP', 'TMP']
            : ['HOME']),
          'UV_PYTHON_INSTALL_DIR',
          'UV_CACHE_DIR',
        ]);
        for (const key of Object.keys(env)) {
          expect(key.startsWith('NEXGILE_') || essentials.has(key)).toBe(true);
        }
      } finally {
        delete process.env.NEXGILE_TEST_PASSTHROUGH;
        delete process.env.NOT_CRAFT_SECRET;
      }
    });

    it('says where uv has its Python, which a cloud workspace has in its image', () => {
      const before = { python: process.env.UV_PYTHON_INSTALL_DIR, cache: process.env.UV_CACHE_DIR };
      process.env.UV_PYTHON_INSTALL_DIR = '/opt/uv/python';
      process.env.UV_CACHE_DIR = '/data/home/.cache/uv';
      try {
        const env = buildBaseScriptEnv({ workspaceRootPath: workspaceDir, page: 'dash' });
        expect(env.UV_PYTHON_INSTALL_DIR).toBe('/opt/uv/python');
        expect(env.UV_CACHE_DIR).toBe('/data/home/.cache/uv');
      } finally {
        if (before.python === undefined) delete process.env.UV_PYTHON_INSTALL_DIR;
        else process.env.UV_PYTHON_INSTALL_DIR = before.python;
        if (before.cache === undefined) delete process.env.UV_CACHE_DIR;
        else process.env.UV_CACHE_DIR = before.cache;
      }
    });
  });
});
