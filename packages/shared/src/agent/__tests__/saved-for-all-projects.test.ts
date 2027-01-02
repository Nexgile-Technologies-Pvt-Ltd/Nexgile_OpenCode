/**
 * In a cloud workspace the app is kept away from a file that a command of a project may have made a link to the settings (#2305). What Settings saves for all
 * projects lies beside those settings, and the same rule once kept the app out of its own files there: nobody could save a mode of their own. So all of it is
 * saved here as in a cloud workspace, by a program of its own, because some of these files have their place from the moment the app starts.
 */
import { expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const SAVED = {
  'a mode of one\'s own': 'You write.',
  'the same mode, changed': 'You read.',
  'a mode out of a file': 'You write.',
  'a mode taken away': null,
  'the text of a built-in mode': 'You are careful.',
  'that text, as it was': null,
  'what holds in all modes': 'Be brief.',
  'the rules of all modes': true,
  'the rules of one mode': true,
  'a steering file': 'Two.',
  'a command': true,
  'an agent': true,
  'a skill': true,
  'a skill switched off': 'off',
  'a hook': true,
  'a server of tools': true,
  'what the agent leaves out': '*.key\n',
  'who the person is': 'Mia',
  'a note of the account, taken away': '- Writes short sentences',
  'the file of a folder\'s modes, a link to the settings': '{}',
};

it.skipIf(process.platform === 'win32').each([
  ['there', true],
  ['not there yet', false],
])('saves in a cloud workspace what holds for all projects, with the folder of the settings %s', (_name, isThere) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'saved-for-all-')));
  const config = join(root, 'config');
  const project = join(root, 'project');
  try {
    mkdirSync(project);
    if (isThere) mkdirSync(config);
    const { stdout, stderr } = Bun.spawnSync([process.execPath, join(import.meta.dir, 'fixtures', 'saved-for-all-projects.ts'), project], {
      env: { ...process.env, HOME: join(root, 'home'), NEXGILE_CONFIG_DIR: config, NEXGILE_RUNNER_DATA_DIR: join(root, 'data'), NEXGILE_SANDBOX_REQUIRED: '1' },
    });
    const came = JSON.parse(stdout.toString().trim().split('\n').at(-1) || JSON.stringify(stderr.toString())) as Record<string, unknown>;
    const { 'the hooks of a folder, a link to the settings': refused, ...saved } = came;
    expect(saved).toEqual(SAVED);
    expect(refused).toContain('refused: This path is not available');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}, 60_000);
