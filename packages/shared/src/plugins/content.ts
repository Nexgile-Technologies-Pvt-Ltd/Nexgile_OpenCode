/**
 * What a plugin's files hold: one hash over all of them, and one for each. The rules of an organisation (CTL-14, rules.ts) ask for it before a part of a
 * plugin is used, so it is remembered for as long as no file of the folder has changed: another size, time or number of a file asks for reading it again.
 */
import { createHash } from 'crypto';
import { lstatSync, readFileSync, readdirSync, readlinkSync, type BigIntStats } from '../utils/guarded-fs.ts';
import { join, relative } from 'path';

/** Never copied from where a plugin comes from, and no part of what it is */
export const SKIPPED_PLUGIN_ENTRIES: ReadonlySet<string> = new Set(['.git', 'node_modules', '.DS_Store']);

export interface PluginContent {
  hash: string;
  /** SHA-256 of each file, by its path in the plugin. Of a link: of where it leads. */
  files: ReadonlyMap<string, string>;
}

interface Found {
  path: string;
  rel: string;
  stat: BigIntStats;
}

const MAX_DEPTH = 40;
/** A file that changed so short ago can change again without another time on it */
const SETTLED_MS = 2_000;
const MAX_KEPT = 500;
const kept = new Map<string, { sign: string; content: PluginContent }>();

/** A link is never followed: it is read before anybody looked at the plugin, and may lead to all files of the computer, or to one that never ends. */
function filesOf(root: string): Found[] {
  const found: Found[] = [];
  const walk = (dir: string, depth: number) => {
    let entries: string[];
    try {
      entries = readdirSync(dir).sort();
    } catch {
      return;
    }
    for (const entry of entries) {
      if (SKIPPED_PLUGIN_ENTRIES.has(entry)) continue;
      const path = join(dir, entry);
      const stat = lstatSync(path, { bigint: true });
      if (stat.isDirectory()) {
        if (depth >= MAX_DEPTH) throw new Error(`The folders of ${root} go too deep`);
        walk(path, depth + 1);
      } else if (stat.isFile() || stat.isSymbolicLink()) {
        found.push({ path, rel: relative(root, path).split('\\').join('/'), stat });
      }
    }
  };
  walk(root, 0);
  return found;
}

const signOf = (files: readonly Found[]): string =>
  files.map(({ rel, stat }) => `${rel}\0${stat.ino}\0${stat.size}\0${stat.mtimeNs}\0${stat.ctimeNs}`).join('\n');

/** The content of a plugin folder. Throws when a file of it cannot be read. */
export function readPluginContent(root: string, now: number = Date.now()): PluginContent {
  const files = filesOf(root);
  const sign = signOf(files);
  const known = kept.get(root);
  if (known?.sign === sign) return known.content;
  const all = createHash('sha256');
  const each = new Map<string, string>();
  for (const { path, rel, stat } of files) {
    const bytes = stat.isSymbolicLink() ? Buffer.from(`link to ${readlinkSync(path)}`) : readFileSync(path);
    all.update(rel);
    all.update('\0');
    all.update(bytes);
    all.update('\0');
    each.set(rel, createHash('sha256').update(bytes).digest('hex'));
  }
  const content = { hash: all.digest('hex'), files: each };
  const isSettled = files.every(({ stat }) => now - Number(stat.ctimeMs) > SETTLED_MS && now - Number(stat.mtimeMs) > SETTLED_MS);
  kept.delete(root);
  if (isSettled) {
    if (kept.size >= MAX_KEPT) kept.delete(kept.keys().next().value!);
    kept.set(root, { sign, content });
  }
  return content;
}

/** Stable hash of a plugin's files (paths and contents): to spot local edits before an update, and to hold a plugin to the version that somebody looked at */
export const computePluginContentHash = (pluginRoot: string): string => readPluginContent(pluginRoot).hash;
