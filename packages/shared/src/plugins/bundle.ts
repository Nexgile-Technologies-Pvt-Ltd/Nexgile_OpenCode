/**
 * A plugin as one file (CTL-14): what an administrator hands over (a zip or a tar file), what the platform keeps of each version (the canonical tar of its
 * folder, as `skills/library-bundle.ts` makes one of a skill), and what a workspace and a computer unpack. Nothing in here follows a link.
 */
import { unzipSync } from 'fflate';
import { fileIsExecutable, LibraryBundleError, packLibraryBundle, readBundleFiles, unpackLibraryBundle, type BundleLimits, type LibraryBundleFile } from '../skills/library-bundle.ts';
import { safeArchivePath } from './archive.ts';
import { SKIPPED_PLUGIN_ENTRIES } from './content.ts';
import { isValidPluginName, PLUGIN_MANIFEST_FILES } from './paths.ts';

export type PluginFile = LibraryBundleFile;
const MB = 1024 * 1024;
/** As `ORG_PLUGIN_LIMITS` of `@nexgile/platform-client` says, whose test checks this copy. */
export const PLUGIN_BUNDLE_LIMITS = { files: 2_000, bytes: 50 * MB } as const;
const LIMITS: BundleLimits = { files: PLUGIN_BUNDLE_LIMITS.files, bytes: PLUGIN_BUNDLE_LIMITS.bytes, entries: PLUGIN_BUNDLE_LIMITS.files * 3, what: 'plugin' };

/** Why files are no plugin that can be kept, as a sentence for the person who hands them over. */
export class PluginBundleError extends Error {
  override readonly name = 'PluginBundleError';
  constructor(readonly reason: 'not_an_archive' | 'too_large' | 'too_many_files' | 'link' | 'path' | 'no_plugin' | 'several' | 'name', message: string, readonly file?: string) {
    super(message);
  }
}
const tooLarge = (bytes: number) => new PluginBundleError('too_large', `This plugin has ${Math.ceil(bytes / MB)} MB of files. At most ${PLUGIN_BUNDLE_LIMITS.bytes / MB} MB are possible. Leave out what it does not need, or let it load large files when it runs.`);
const tooMany = () => new PluginBundleError('too_many_files', `This plugin has more than ${PLUGIN_BUNDLE_LIMITS.files} files. Leave out what it does not need, such as its tests.`);

const REASONS = { tar: 'not_an_archive', symlink: 'link', file_type: 'link', path: 'path', too_many_files: 'too_many_files', too_large: 'too_large' } as const;
function inOurWords<T>(read: () => T): T {
  try {
    return read();
  } catch (error) {
    if (!(error instanceof LibraryBundleError)) throw error;
    const reason = error.rule in REASONS ? REASONS[error.rule as keyof typeof REASONS] : 'not_an_archive';
    if (reason === 'too_many_files') throw tooMany();
    if (reason === 'too_large') throw new PluginBundleError('too_large', `This plugin has more than ${PLUGIN_BUNDLE_LIMITS.bytes / MB} MB of files. Leave out what it does not need, or let it load large files when it runs.`);
    throw new PluginBundleError(reason, reason === 'not_an_archive' ? 'This is no zip or tar file, or it is damaged.' : error.message, error.file);
  }
}

const isLeftOut = (path: string): boolean => path.split('/').some((part) => SKIPPED_PLUGIN_ENTRIES.has(part) || part === '__MACOSX');

/** Every file of a zip or a tar file (also with gzip), by its path in it. */
export function filesOfArchive(bytes: Uint8Array): PluginFile[] {
  if (!(bytes[0] === 0x50 && bytes[1] === 0x4b)) return inOurWords(() => readBundleFiles(bytes, { ...LIMITS, isLoose: true })).files.filter(({ path }) => !isLeftOut(path));
  let all = 0;
  let count = 0;
  let unzipped: Record<string, Uint8Array>;
  try {
    unzipped = unzipSync(bytes, {
      filter: ({ name, originalSize }) => {
        if (name.endsWith('/') || isLeftOut(name)) return false;
        all += originalSize;
        if (++count > PLUGIN_BUNDLE_LIMITS.files) throw tooMany();
        if (all > PLUGIN_BUNDLE_LIMITS.bytes) throw tooLarge(all);
        return true;
      },
    });
  } catch (error) {
    throw error instanceof PluginBundleError ? error : new PluginBundleError('not_an_archive', 'This is no zip or tar file, or it is damaged.');
  }
  return Object.entries(unzipped).map(([name, content]) => {
    const path = safeArchivePath(name);
    if (!path || name.startsWith('/') || /\p{Cc}/u.test(name)) throw new PluginBundleError('path', `The file "${name.slice(0, 200)}" has no path that can be used.`, name.slice(0, 200));
    // A zip file made on Windows says nothing of what can be run
    return { path, bytes: content, executable: fileIsExecutable(0, content, 'win32') };
  });
}

/** What makes a folder a plugin without a manifest. */
const PARTS = ['skills/', 'commands/', 'agents/', 'hooks/', 'sources/', '.mcp.json', 'mcp.json', 'POWER.md'];

/** The one folder among these files that is a plugin: where its manifest is, at most two folders down, or else one that has a part of a plugin. */
export function pluginFolderIn(paths: readonly string[]): string {
  const folders = (isIt: (folder: string) => boolean): string[] => {
    const found = new Set<string>();
    for (const path of paths) {
      const parts = path.split('/');
      for (let depth = 0; depth <= Math.min(2, parts.length - 1); depth++) found.add(parts.slice(0, depth).map((part) => `${part}/`).join(''));
    }
    return [...found].filter(isIt).sort((a, b) => a.split('/').length - b.split('/').length);
  };
  const all = new Set(paths);
  const named = folders((folder) => PLUGIN_MANIFEST_FILES.some((file) => all.has(`${folder}${file}`)));
  const [first] = named;
  if (first !== undefined) {
    const same = named.filter((folder) => folder.split('/').length === first.split('/').length);
    if (same.length > 1) throw new PluginBundleError('several', `There are ${same.length} plugins in here (${same.slice(0, 5).map((folder) => folder.slice(0, -1)).join(', ')}). Name the folder of one, or add it as a marketplace.`);
    return first;
  }
  const [other] = folders((folder) => PARTS.some((part) => paths.some((path) => path === `${folder}${part}` || (part.endsWith('/') && path.startsWith(`${folder}${part}`)))));
  if (other === undefined) throw new PluginBundleError('no_plugin', 'There is no plugin in here: no .claude-plugin/plugin.json, and none of the folders skills, commands, agents and hooks.');
  return other;
}

/** The name that a manifest gives a plugin, and else its folder. */
export function pluginNameOf(files: readonly PluginFile[], folderName: string): string {
  const text = (path: string) => files.find((file) => file.path === path)?.bytes;
  for (const file of PLUGIN_MANIFEST_FILES) {
    const bytes = text(file);
    if (!bytes) continue;
    let said: unknown;
    try {
      said = (JSON.parse(new TextDecoder().decode(bytes)) as { name?: unknown }).name;
    } catch {
      throw new PluginBundleError('no_plugin', `The file ${file} of this plugin is no valid JSON.`, file);
    }
    if (typeof said === 'string' && said.trim()) return valid(said.trim());
    break;
  }
  return valid(folderName.toLowerCase().replace(/\.(?:zip|plugin|tar|tgz|gz)$/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64));
}
function valid(name: string): string {
  if (!isValidPluginName(name)) throw new PluginBundleError('name', `"${name.slice(0, 80)}" is no name for a plugin: it has to be lowercase letters, digits and hyphens.`);
  return name;
}

/** The files of the one plugin in there, and its name. `fallback`: what it is called when nothing in it says so. */
export function pluginIn(files: readonly PluginFile[], fallback: string): { name: string; files: PluginFile[] } {
  const folder = pluginFolderIn(files.map(({ path }) => path));
  const own = files.filter(({ path }) => path.startsWith(folder)).map((file) => ({ ...file, path: file.path.slice(folder.length) }));
  return { name: pluginNameOf(own, folder.split('/').at(-2) ?? fallback), files: own };
}

export const packPluginBundle = (name: string, files: readonly PluginFile[]): Uint8Array => packLibraryBundle(name, files);
export function readPluginBundle(tar: Uint8Array): { name: string; files: PluginFile[]; unpackedBytes: number } {
  const { root, files, unpackedBytes } = inOurWords(() => readBundleFiles(tar, LIMITS));
  if (root === null) throw new PluginBundleError('no_plugin', 'This plugin is empty.');
  return { name: valid(root), files, unpackedBytes };
}
/** Writes its files under `dir`, the folder of the plugin itself, which must not be there yet. */
export const unpackPluginBundle = (files: readonly PluginFile[], dir: string): void => inOurWords(() => unpackLibraryBundle({ files: [...files] }, dir, LIMITS));
