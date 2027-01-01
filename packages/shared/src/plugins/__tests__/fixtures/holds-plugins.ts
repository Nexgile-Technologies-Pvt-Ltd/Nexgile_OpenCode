/** A program of its own that holds plugins, for `plugin-copies-killed.test.ts`: `bun holds-plugins.ts <root> <folder with what the platform has>`. */
import { appendFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PluginCopies, type PluginToHold } from '../../copies.ts';

const [root, platform] = process.argv.slice(2) as [string, string];
const plugins = JSON.parse(readFileSync(join(platform, 'list.json'), 'utf8')) as PluginToHold[];
const copies = new PluginCopies({
  root,
  async fetch({ sha256 }) {
    await Bun.sleep(1 + Math.random() * 4);
    return readFileSync(join(platform, `${sha256}.tar`));
  },
  arrived: () => undefined,
  troubles: (list) => appendFileSync(join(platform, 'troubles.txt'), `${JSON.stringify(list)}\n`),
  secondMs: 5,
});
console.log('started');
await copies.hold(plugins);
console.log('holds');
// somebody changes files all the time, so that the copies are put back again and again
for (;;) {
  for (const plugin of plugins) copies.changed(plugin);
  await Bun.sleep(1);
}
