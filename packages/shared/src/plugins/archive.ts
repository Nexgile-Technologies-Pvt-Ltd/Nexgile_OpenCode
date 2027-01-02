/**
 * Uploaded plugin files (#63, CW-26): a `.zip` or `.plugin` file (a zip with
 * another extension) is unpacked into a temporary folder, the plugin folder is
 * found inside it and installed like a local folder.
 */

import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { dirname, join, normalize, sep } from 'path';
import { unzipSync } from 'fflate';
import { PLUGIN_MANIFEST_FILES } from './paths.ts';

/** File extensions accepted for plugin uploads */
export const PLUGIN_ARCHIVE_EXTENSIONS = ['.zip', '.plugin'] as const;

/** Largest accepted upload and unpacked size */
export const MAX_PLUGIN_ARCHIVE_BYTES = 50 * 1024 * 1024;
const MAX_UNPACKED_BYTES = 200 * 1024 * 1024;
const MAX_FILES = 5000;

export function isPluginArchiveName(fileName: string): boolean {
  const lower = fileName.toLowerCase();
  return PLUGIN_ARCHIVE_EXTENSIONS.some(ext => lower.endsWith(ext));
}

/** A safe relative path for a zip entry, or null for entries that would leave the folder */
export function safeArchivePath(entry: string): string | null {
  const parts = entry.split(/[\\/]+/).filter(p => p && p !== '.');
  if (parts.length === 0) return null;
  if (parts.some(p => p === '..' || p.includes(':') || p.includes('\0'))) return null;
  return parts.join('/');
}

export interface UnpackedArchive {
  dir: string;
  cleanup: () => void;
}

/** Unpack a zip into a new temporary folder. Rejects paths that leave the folder and oversized archives. */
export function unpackPluginArchive(bytes: Uint8Array): UnpackedArchive {
  if (bytes.byteLength > MAX_PLUGIN_ARCHIVE_BYTES) {
    throw new Error(`The file is larger than ${MAX_PLUGIN_ARCHIVE_BYTES / 1024 / 1024} MB`);
  }
  let files: Record<string, Uint8Array>;
  let count = 0;
  let total = 0;
  try {
    files = unzipSync(bytes, {
      filter: (file) => {
        count++;
        total += file.originalSize;
        if (count > MAX_FILES) throw new Error(`The archive has more than ${MAX_FILES} files`);
        if (total > MAX_UNPACKED_BYTES) throw new Error('The archive is too large when unpacked');
        return true;
      },
    });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    throw new Error(message.startsWith('The archive') ? message : 'The file is not a valid zip archive');
  }

  const parent = mkdtempSync(join(tmpdir(), 'nexgile-plugin-upload-'));
  const dir = join(parent, 'unpacked');
  mkdirSync(dir);
  const cleanup = () => rmSync(parent, { recursive: true, force: true });
  try {
    for (const [name, data] of Object.entries(files)) {
      const rel = safeArchivePath(name);
      if (!rel) throw new Error(`Unsafe path in archive: ${name}`);
      // macOS resource forks add noise and never belong to a plugin
      if (rel.startsWith('__MACOSX/') || rel.endsWith('/.DS_Store') || rel === '.DS_Store') continue;
      const target = join(dir, rel);
      if (!normalize(target).startsWith(normalize(dir) + sep)) throw new Error(`Unsafe path in archive: ${name}`);
      if (name.endsWith('/') || name.endsWith('\\')) {
        mkdirSync(target, { recursive: true });
        continue;
      }
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, data);
    }
  } catch (e) {
    cleanup();
    throw e;
  }
  return { dir, cleanup };
}

function hasManifest(dir: string): boolean {
  return PLUGIN_MANIFEST_FILES.some(file => existsSync(join(dir, file)));
}

/** Its own folders, and never a link to one: in a repository that can lead to any folder of this computer. */
function subdirectories(dir: string): string[] {
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter(entry => entry.isDirectory() && !entry.name.startsWith('.') && entry.name !== '__MACOSX')
      .map(entry => join(dir, entry.name))
      .sort();
  } catch {
    return [];
  }
}

/**
 * The plugin folder inside an unpacked archive or a repository: the folder
 * itself when it has a manifest, else a single top-level folder, else the
 * only folder two levels down with a manifest. Null when there is none or
 * more than one.
 */
export function findPluginRoot(dir: string): string | null {
  if (hasManifest(dir)) return dir;
  const children = subdirectories(dir);
  const withManifest = children.filter(hasManifest);
  if (withManifest.length === 1) return withManifest[0]!;
  if (withManifest.length > 1) return null;
  const nested = children.flatMap(subdirectories).filter(hasManifest);
  if (nested.length === 1) return nested[0]!;
  if (nested.length > 1) return null;
  // No manifest: a plugin whose name comes from its folder
  if (looksLikePlugin(dir)) return dir;
  if (children.length === 1 && looksLikePlugin(children[0]!)) return children[0]!;
  return null;
}

/** Files and folders that make a folder a plugin even without a manifest */
const PLUGIN_PARTS = ['skills', 'commands', 'agents', 'sources', '.mcp.json', 'mcp.json', 'POWER.md'];

function looksLikePlugin(dir: string): boolean {
  return PLUGIN_PARTS.some(part => existsSync(join(dir, part)));
}

/** Whether a folder has a plugin manifest */
export function hasPluginManifest(dir: string): boolean {
  return hasManifest(dir);
}

/**
 * Find a standalone skill (a folder with SKILL.md and no plugin manifest) in
 * an unpacked upload or a cloned repository: the folder itself, or its only
 * subfolder when that has a SKILL.md (#66).
 */
export function findSkillRoot(dir: string): string | null {
  const isSkill = (path: string) => existsSync(join(path, 'SKILL.md')) && !hasManifest(path);
  if (isSkill(dir)) return dir;
  if (hasManifest(dir)) return null;
  const children = subdirectories(dir);
  return children.length === 1 && isSkill(children[0]!) ? children[0]! : null;
}
