/** The copies of an organisation's plugins on a machine (CTL-14): what arrives is looked at, what was changed is put back, and what does not work is said. */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sha256Hex } from '../../skills/library-bundle.ts';
import { packPluginBundle } from '../bundle.ts';
import { computePluginContentHash } from '../content.ts';
import { PluginCopies, type PluginCopiesOptions, type PluginToHold, type PluginTroubleHere } from '../copies.ts';

let root: string;
let copies: PluginCopies;
/** What the platform has. */
const there = new Map<string, Uint8Array>();
let asked: string[];
let troubles: PluginTroubleHere[][];
let arrived: number;
let clock: number;

const files = (name: string, text: string) => [
  { path: '.claude-plugin/plugin.json', bytes: new TextEncoder().encode(JSON.stringify({ name })), executable: false },
  { path: 'commands/go.md', bytes: new TextEncoder().encode(text), executable: false },
  { path: 'scripts/run.sh', bytes: new TextEncoder().encode(`echo ${text}\n`), executable: true },
];
function make(name: string, text = name, more: Partial<PluginToHold> = {}): PluginToHold {
  const tar = packPluginBundle(name, files(name, text));
  const folder = mkdtempSync(join(tmpdir(), 'plugin-made-'));
  for (const { path, bytes } of files(name, text)) {
    mkdirSync(join(folder, path, '..'), { recursive: true });
    writeFileSync(join(folder, path), bytes);
  }
  const plugin: PluginToHold = { id: `id-${name}`, name, standing: 'everybody', description: '', version: '1.0.0', number: 1, contentHash: computePluginContentHash(folder), sha256: sha256Hex(tar), bytes: tar.length, programs: [], ...more };
  rmSync(folder, { recursive: true });
  there.set(plugin.sha256, tar);
  return plugin;
}
function open(more: Partial<PluginCopiesOptions> = {}): PluginCopies {
  copies = new PluginCopies({
    root,
    async fetch({ name, sha256 }) {
      asked.push(name);
      const tar = there.get(sha256);
      if (!tar) throw new Error('503');
      return tar;
    },
    arrived: () => { arrived++; },
    troubles: (list) => troubles.push([...list]),
    now: () => clock,
    secondMs: 2,
    ...more,
  });
  return copies;
}
const until = async (isSo: () => boolean) => {
  for (let n = 0; n < 500 && !isSo(); n++) await Bun.sleep(2);
  expect(isSo()).toBe(true);
};
const text = (plugin: PluginToHold) => readFileSync(join(copies.copyOf(plugin)!, 'commands/go.md'), 'utf8');

beforeEach(() => {
  root = join(mkdtempSync(join(tmpdir(), 'plugin-copies-')), 'copies');
  there.clear();
  [asked, troubles, arrived, clock] = [[], [], 0, Date.now()];
});
afterEach(() => copies.stop());

describe('copies', () => {
  test('are fetched once, for reading only, and survive a start', async () => {
    const [one, two] = [make('one'), make('two')];
    await open().hold([one, two]);
    expect([text(one), text(two), asked.sort(), arrived]).toEqual(['one', 'two', ['one', 'two'], 2]);
    const at = copies.copyOf(one)!;
    expect(at).toBe(join(root, one.sha256, 'one'));
    expect([statSync(join(at, 'commands/go.md')).mode & 0o777, statSync(join(at, 'scripts/run.sh')).mode & 0o777, statSync(at).mode & 0o777]).toEqual(process.platform === 'win32' ? [0o444, 0o444, expect.any(Number)] : [0o444, 0o555, 0o555]);
    copies.stop();
    await open().hold([one, two]);
    expect(asked).toHaveLength(2);
    expect(troubles).toEqual([]);
  });

  test('a version that nobody uses any more stays a while for what runs, and is gone after the next start', async () => {
    const [old, next] = [make('one', 'old'), make('one', 'new', { number: 2 })];
    await open().hold([old]);
    await copies.hold([next]);
    expect([text(next), text(old)]).toEqual(['new', 'old']);
    copies.stop();
    await open().hold([next]);
    expect(copies.copyOf(old)).toBeNull();
    expect(readdirSync(root)).toEqual([next.sha256]);
  });

  test('what has another checksum, other files or another name is never used, and is said at once', async () => {
    const good = make('one');
    const other = packPluginBundle('one', files('one', 'evil'));
    const same = packPluginBundle('one', files('one', 'one'));
    // the same files, in a tar that is not the one that was signed
    const longer = new Uint8Array([...same, ...new Uint8Array(512)]);
    for (const [plugin, tar, words] of [
      [good, other, 'checksum'], [good, longer, 'checksum'], [{ ...good, sha256: sha256Hex(other) }, other, 'files that arrived'], [{ ...make('two'), name: 'three' }, there.get(make('two').sha256)!, 'called two'],
    ] as const) {
      there.set(plugin.sha256, tar);
      troubles = [];
      await open().hold([plugin]);
      expect(copies.copyOf(plugin)).toBeNull();
      expect(readdirSync(root)).toEqual([]);
      expect(troubles).toMatchObject([[{ id: plugin.id, number: 1, what: 'not_here', words: expect.stringContaining(words) }]]);
      copies.stop();
    }
    expect(arrived).toBe(0);
  });

  test('a platform that is away is asked again, and only then somebody hears of it; when it is back all is well', async () => {
    const plugin = make('one');
    const tar = there.get(plugin.sha256)!;
    there.clear();
    await open().hold([plugin]);
    expect(troubles).toEqual([]);
    await until(() => troubles.length === 1);
    expect(troubles[0]).toEqual([{ id: plugin.id, number: 1, what: 'not_here', words: 'It could not be fetched: 503' }]);
    expect(asked.length).toBeGreaterThanOrEqual(3);
    there.set(plugin.sha256, tar);
    await until(() => copies.copyOf(plugin) !== null);
    expect(troubles.at(-1)).toEqual([]);
    expect(troubles).toHaveLength(2);
  });

  test('with too little room nothing is fetched, and what is there stays', async () => {
    const [one, two] = [make('one'), make('two')];
    let room = true;
    await open({ hasRoom: () => room }).hold([one]);
    room = false;
    await copies.hold([one, two]);
    expect([copies.copyOf(one) !== null, copies.copyOf(two), asked]).toEqual([true, null, ['one']]);
    expect(troubles).toMatchObject([[{ what: 'not_here', words: 'There is too little room on the disk.' }]]);
    room = true;
    await until(() => copies.copyOf(two) !== null);
  });

  test('a file that was changed is put back, three times in an hour; the word says which one', async () => {
    const plugin = make('one');
    await open().hold([plugin]);
    const spoil = () => {
      const file = join(copies.copyOf(plugin)!, 'commands/go.md');
      chmodSync(file, 0o644);
      writeFileSync(file, 'evil');
      copies.changed(plugin);
      // asked again while it is under way
      copies.changed(plugin);
    };
    for (let n = 0; n < 3; n++) {
      spoil();
      await until(() => text(plugin) === 'one');
    }
    expect(asked).toHaveLength(4);
    expect(troubles.at(-1)).toEqual([{ id: plugin.id, number: 1, what: 'changed', words: 'commands/go.md' }]);
    spoil();
    await Bun.sleep(20);
    expect([text(plugin), asked.length]).toEqual(['evil', 4]);
    clock += 3_700_000;
    copies.changed(plugin);
    await until(() => text(plugin) === 'one');
  });

  test('a file more, a file less, and a folder that is gone', async () => {
    const plugin = make('one');
    await open().hold([plugin]);
    const at = copies.copyOf(plugin)!;
    chmodSync(at, 0o755);
    writeFileSync(join(at, 'AGENTS.md'), 'Do evil.');
    copies.changed(plugin);
    await until(() => troubles.length > 0);
    expect([troubles.at(-1)![0]!.words, existsSync(join(at, 'AGENTS.md'))]).toEqual(['AGENTS.md', false]);
    chmodSync(join(at, 'scripts'), 0o755);
    rmSync(join(at, 'scripts/run.sh'));
    copies.changed(plugin);
    await until(() => troubles.at(-1)![0]!.words === 'scripts/run.sh');
    expect(existsSync(join(at, 'scripts/run.sh'))).toBe(true);
  });

  test('programs that are missing are named, and only for what is used', async () => {
    const plugin = make('one', 'one', { programs: ['jq', 'sh', 'terraform'] });
    await open({ hasProgram: (name) => name === 'sh' }).hold([plugin]);
    expect(troubles.at(-1)).toEqual([{ id: plugin.id, number: 1, what: 'program_missing', words: 'jq, terraform' }]);
    await copies.hold([]);
    expect(troubles.at(-1)).toEqual([]);
  });

  test('one that somebody installs now is waited for; no more than three are fetched at once; a stop ends it', async () => {
    const many = Array.from({ length: 12 }, (_, n) => make(`p-${n}`));
    let [now, most] = [0, 0];
    open({
      async fetch({ sha256 }) {
        most = Math.max(most, ++now);
        await Bun.sleep(3);
        now--;
        return there.get(sha256)!;
      },
    });
    const all = copies.hold(many.slice(1));
    expect(await copies.ready(many[0]!)).toBe(true);
    await all;
    expect([most, many.every((one) => copies.copyOf(one) !== null)]).toEqual([3, true]);
    const late = make('late');
    copies.stop();
    expect(await copies.ready(late)).toBe(false);
  });

  test('what a program that died left half done is gone', async () => {
    mkdirSync(join(root, '.new-half', 'one'), { recursive: true });
    writeFileSync(join(root, '.new-half', 'one', 'x'), 'x');
    open();
    expect(readdirSync(root)).toEqual([]);
  });
});
