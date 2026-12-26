import { describe, expect, it } from 'bun:test';
import { delimiter, join } from 'node:path';
import { offerRipgrep } from './ripgrep-path';

describe("the app's own ripgrep on PATH", () => {
  const folder = join('/', 'app', 'ripgrep', 'bin');

  it('comes after the folders of the machine, once', () => {
    const env = { PATH: ['/usr/local/bin', '/usr/bin'].join(delimiter) };
    offerRipgrep(join(folder, 'rg'), env);
    offerRipgrep(join(folder, 'rg'), env);
    expect(env.PATH).toBe(['/usr/local/bin', '/usr/bin', folder].join(delimiter));
  });

  it('changes nothing where the app has none', () => {
    const env = { PATH: '/usr/bin' };
    offerRipgrep(undefined, env);
    expect(env.PATH).toBe('/usr/bin');
  });
});
