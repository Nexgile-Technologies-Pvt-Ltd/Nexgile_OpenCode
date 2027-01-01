/** What is different between two versions of a plugin (CTL-14), from what each of them may do (brings.ts) and the sums of its files. Loads nothing else, so the platform can ask it for a page of plugins. */
import type { PluginBrings, PluginChanges } from '@nexgile/platform-client';

const NOTHING: PluginBrings = { hooks: [], commands: [], agents: [], skills: [], sources: [], addresses: [], programs: [], scripts: [], binaries: [], instructs: false, more: 0 };
const LISTS = ['hooks', 'commands', 'agents', 'skills', 'sources', 'addresses', 'programs', 'scripts', 'binaries'] as const;

/** What `now` has that `before` has not, and the other way round. `before` is null for a plugin of which no version is used yet. `files`: the hash of each file. */
export function changesBetween(before: { brings: PluginBrings; files: Readonly<Record<string, string>> } | null, now: { brings: PluginBrings; files: Readonly<Record<string, string>> }): PluginChanges {
  const old = before?.brings ?? NOTHING;
  const beside = (a: PluginBrings, b: PluginBrings): PluginBrings => {
    const out = { ...NOTHING, instructs: a.instructs && !b.instructs };
    for (const list of LISTS) {
      const others = new Set(b[list].map((one) => JSON.stringify(one)));
      Object.assign(out, { [list]: a[list].filter((one) => !others.has(JSON.stringify(one))) });
    }
    return out;
  };
  const files = before?.files ?? {};
  const names = Object.keys(now.files);
  return {
    added: beside(now.brings, old),
    gone: beside(old, now.brings),
    files: {
      added: names.filter((path) => files[path] === undefined).length,
      gone: Object.keys(files).filter((path) => now.files[path] === undefined).length,
      changed: names.filter((path) => files[path] !== undefined && files[path] !== now.files[path]).length,
    },
  };
}
