/** The copies of an organisation's plugins (CTL-14) in a program that is killed: nothing is lost, nothing is there twice, and nothing that is half there is used. */
import { expect, test } from 'bun:test';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sha256Hex } from '../../skills/library-bundle.ts';
import { packPluginBundle, unpackPluginBundle } from '../bundle.ts';
import { computePluginContentHash } from '../content.ts';
import { PluginCopies, type PluginToHold } from '../copies.ts';

test('killed thirty times, at any moment: what is there is whole, and in the end all of it is there once', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'plugins-killed-'));
  const [root, platform] = [join(folder, 'copies'), join(folder, 'platform')];
  const plugins = Array.from({ length: 8 }, (_, n): PluginToHold => {
    const name = `plugin-${n}`;
    const text = (path: string) => new TextEncoder().encode(`${path} of ${name}\n`.repeat(200));
    const files = [
      { path: '.claude-plugin/plugin.json', bytes: new TextEncoder().encode(JSON.stringify({ name })), executable: false },
      ...Array.from({ length: 40 }, (_, at) => ({ path: `commands/part-${at % 5}/go-${at}.md`, bytes: text(`go-${at}`), executable: at % 7 === 0 })),
    ];
    const tar = packPluginBundle(name, files);
    const made = join(folder, 'made', name);
    unpackPluginBundle(files, made);
    Bun.write(join(platform, `${sha256Hex(tar)}.tar`), tar);
    return { id: `id-${n}`, name, standing: 'everybody', description: '', version: '1.0.0', number: 1, contentHash: computePluginContentHash(made), sha256: sha256Hex(tar), bytes: tar.length, programs: [] };
  });
  await Bun.write(join(platform, 'list.json'), JSON.stringify(plugins));
  /** Of each plugin, whether it is there and whole. */
  const look = () => plugins.map(({ name, sha256, contentHash }): keyof typeof seen => {
    const at = join(root, sha256, name);
    if (!existsSync(at)) return 'not there';
    return computePluginContentHash(at) === contentHash ? 'whole' : 'half';
  });
  const seen = { 'not there': 0, whole: 0, half: 0 };
  let [died, heldBefore] = [0, 0];
  try {
    for (let run = 0; run < 30; run++) {
      // the first ones die while they fetch, the later ones while they put copies back
      if (run % 10 === 0) new PluginCopies({ root, fetch: async () => new Uint8Array(), arrived: () => undefined, troubles: () => undefined }).hold([]);
      const program = Bun.spawn([process.execPath, join(import.meta.dir, 'fixtures/holds-plugins.ts'), root, platform], { stdout: 'pipe', stderr: 'inherit' });
      const reader = program.stdout.getReader();
      const said = async (word: string) => { for (let text = ''; !text.includes(word);) text += new TextDecoder().decode((await reader.read()).value); };
      // the last ones die while they put copies back, also on a computer that takes its time
      await said(run % 10 < 7 ? 'started' : 'holds');
      // where nothing is there yet, at once: with any luck of the clock all was done before the first one died
      if (run % 10 > 0) await Bun.sleep(Math.random() * 60);
      program.kill('SIGKILL');
      await program.exited;
      died++;
      for (const state of look()) seen[state]++;
      if (look().every((state) => state === 'whole')) heldBefore++;
    }
    expect(died).toBe(30);
    // the kills did hit it in the middle of its work
    expect(seen['not there']).toBeGreaterThan(0);
    expect(seen.half).toBe(0);
    expect(heldBefore).toBeGreaterThan(0);

    const copies = new PluginCopies({
      root,
      fetch: async ({ sha256 }) => new Uint8Array(await Bun.file(join(platform, `${sha256}.tar`)).arrayBuffer()),
      arrived: () => undefined,
      troubles: () => undefined,
    });
    await copies.hold(plugins);
    copies.stop();
    expect(look()).toEqual(plugins.map(() => 'whole'));
    expect(readdirSync(root).sort()).toEqual(plugins.map(({ sha256 }) => sha256).sort());
    for (const { name, sha256 } of plugins) expect(readdirSync(join(root, sha256))).toEqual([name]);
    console.log(`after 30 kills: ${JSON.stringify(seen)}, all there ${heldBefore} times`);
  } finally {
    Bun.spawnSync(['chmod', '-R', 'u+w', folder]);
    rmSync(folder, { recursive: true, force: true });
  }
}, 60_000);
