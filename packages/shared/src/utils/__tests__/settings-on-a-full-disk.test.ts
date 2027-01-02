/**
 * Nothing that somebody has set up is lost when the disk has no room for a change of it (#2305). `writeFileSync` empties a file before it writes: the settings of a
 * workspace whose disk was full were empty after one press, and the app began as on its first day. `ulimit -f 0` stands for the full disk. A new kind of setting
 * belongs into `fixtures/settings-saved-again.ts`.
 */
import { expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const PROGRAM = join(import.meta.dir, 'fixtures', 'settings-saved-again.ts');

it.skipIf(process.platform === 'win32').each(['0', '1'])('each setting stays as it was when there is no room for the new one (in a cloud workspace: %s)', (cloud) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'full-disk-')));
  const [config, project] = [join(root, 'config'), join(root, 'project')];
  try {
    for (const folder of [config, project, join(root, 'home')]) mkdirSync(folder);
    const run = (shell: string, word: string): Record<string, string> => {
      const { stdout, stderr } = Bun.spawnSync(['sh', '-c', `${shell} exec "$0" "$@"`, process.execPath, PROGRAM, project, word], {
        env: { ...process.env, HOME: join(root, 'home'), NEXGILE_CONFIG_DIR: config, NEXGILE_RUNNER_DATA_DIR: join(root, 'data'), NEXGILE_SANDBOX_REQUIRED: cloud, BUN_RUNTIME_TRANSPILER_CACHE_PATH: '0' },
      });
      return JSON.parse(stdout.toString().trim().split('\n').at(-1) || JSON.stringify(stderr.toString())) as Record<string, string>;
    };
    const files = () => Object.fromEntries(readdirSync(config, { recursive: true, encoding: 'utf8' }).filter(name => statSync(join(config, name)).isFile() && !name.endsWith('.log')).sort()
      .map(name => [name, readFileSync(join(config, name), 'utf8')]));

    const made = run('', 'first');
    expect(Object.entries(made).filter(([, what]) => what !== 'saved')).toEqual([]);
    const before = files();
    expect(Object.values(before).filter(text => text.includes('first')).length).toBeGreaterThan(Object.keys(made).length * 0.8);

    const again = run(`trap '' XFSZ; ulimit -f 0;`, 'second-and-longer');
    expect(files()).toEqual(before);
    // The scheduled tasks get their ids another time; whoever changed something else hears that it was not saved
    expect(Object.entries(again).filter(([, what]) => what !== 'EFBIG')).toEqual([['the scheduled tasks', 'saved']]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}, 60_000);
