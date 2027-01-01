/** MCH-10 (#2335): what a command gets of the workspace's graphics card, and which commands get nothing of it. */
import { afterAll, afterEach, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildSandboxPlan, detectSandboxBackend } from '../backends.ts';
import { CARD_FOLDER, cardCommandEnv, cardDevices, devicesOfCard, FIND_DEVICES, SANDBOX_CARD_ENV } from '../graphics.ts';
import { SessionSandbox, type SessionSandboxOptions } from '../session-sandbox.ts';
import { normalizeSandboxSettings } from '../settings.ts';

const dir = mkdtempSync(join(tmpdir(), 'card-'));
const before = process.env[SANDBOX_CARD_ENV];
afterEach(() => {
  if (before === undefined) delete process.env[SANDBOX_CARD_ENV];
  else process.env[SANDBOX_CARD_ENV] = before;
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

test('only devices are bound, and nothing that leads out of /dev', () => {
  expect(cardDevices('/dev/nvidia0:/dev/nvidia-caps/nvidia-cap1:/dev/dri/by-path/pci-0000,00:/dev/kfd')).toEqual(['/dev/nvidia0', '/dev/nvidia-caps/nvidia-cap1', '/dev/dri/by-path/pci-0000,00', '/dev/kfd']);
  expect(cardDevices('/etc/shadow:/dev/../etc/shadow:/dev:/dev/:dev/x:--bind:/dev/a b:')).toEqual([]);
  expect(cardDevices(undefined)).toEqual([]);
});

test('the devices come right after the sandbox made its own /dev', () => {
  const plan = (devices?: string[]) => buildSandboxPlan({ backend: 'bwrap', file: 'true', args: [], cwd: '/w', writable: [], readable: [], hidden: [], tmpDir: '/t', network: 'blocked', ...(devices ? { devices } : {}) }).args.join(' ');
  expect(plan(['/dev/nvidia0', '/dev/nvidiactl'])).toContain('--dev /dev --dev-bind-try /dev/nvidia0 /dev/nvidia0 --dev-bind-try /dev/nvidiactl /dev/nvidiactl --proc /proc');
  expect(plan()).not.toContain('--dev-bind');
});

test('programs look for the libraries of the driver, then for those that the machine has besides', () => {
  const own = [`${CARD_FOLDER}/workspace/lib`, `${CARD_FOLDER}/image/lib`];
  expect(cardCommandEnv('', join(dir, 'none'))).toEqual({ LD_LIBRARY_PATH: own.join(':') });
  const cuda = join(dir, 'cuda');
  for (const folder of ['bin', 'lib64']) mkdirSync(join(cuda, folder), { recursive: true });
  expect(cardCommandEnv('/mine', cuda)).toEqual({ LD_LIBRARY_PATH: ['/mine', ...own, `${cuda}/lib64`].join(':') });
  writeFileSync(join(cuda, 'bin', 'nvcc'), '');
  expect(cardCommandEnv('', cuda)).toMatchObject({ CUDA_HOME: cuda, CUDA_PATH: cuda });
});

describe.skipIf(process.platform !== 'linux')('on Linux', () => {
  test('what every container has is no card', () => {
    const found = devicesOfCard();
    for (const usual of ['/dev/null', '/dev/zero', '/dev/tty', '/dev/ptmx', '/dev/urandom']) expect(found).not.toContain(usual);
    expect(found.some((path) => path.startsWith('/dev/pts/'))).toBe(false);
    expect(devicesOfCard(join(dir, 'no-dev'))).toEqual([]);
  });

  test('the line for a container without our program finds the same', () => {
    const found = Bun.spawnSync(['sh', '-c', FIND_DEVICES], { stderr: 'ignore' }).stdout.toString().split('\n').filter(Boolean).sort();
    expect(found.filter((path) => !path.includes(':'))).toEqual(devicesOfCard());
  });
});

const backend = process.platform === 'linux' ? await detectSandboxBackend('linux') : { kind: null };

describe.if(backend.kind === 'bwrap')('in a real sandbox', () => {
  const run = async (options: Partial<SessionSandboxOptions>, command: string) => {
    const sandbox = new SessionSandbox({ sessionId: 'card', loadSettings: () => normalizeSandboxSettings({ enabled: true, network: 'blocked' }), homeDir: dir, configDir: join(dir, 'config'), gitOf: () => null, systems: null, ...options });
    try {
      const { file, args, env } = await sandbox.wrapSpawn('bash', ['-c', command], dir);
      return Bun.spawnSync([file, ...args], { env: { PATH: process.env.PATH ?? '', ...env }, stderr: 'pipe' }).stdout.toString().trim();
    } finally {
      await sandbox.dispose();
    }
  };
  // any device of this computer that a sandbox does not make itself stands for a card's
  const [device] = devicesOfCard();

  test.skipIf(!device)('a command has the device, a session that is kept apart has not', async () => {
    process.env[SANDBOX_CARD_ENV] = `${device}:/dev/is-gone`;
    const ask = `test -c ${device} && echo there || echo none; echo "$LD_LIBRARY_PATH"`;
    expect(await run({ workspaceRootPath: dir }, ask)).toBe(`there\n${cardCommandEnv().LD_LIBRARY_PATH}`);
    expect(await run({}, ask)).toBe('none');
    expect(await run({ workspaceRootPath: dir, card: () => [] }, ask)).toBe('none');
    delete process.env[SANDBOX_CARD_ENV];
    expect(await run({ workspaceRootPath: dir }, ask)).toBe('none');
  });
});
