/** The home folder of this computer picked up for another one, and one that was sent put into a folder for the look (CLI-9) */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from '../utils/guarded-fs.ts';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { resolveConfigDir } from '../config/paths.ts';
import { Files, tooBig } from './files.ts';
import { homeFile, homeFileKind, namedFolderOf, withinLimits } from './home-files.ts';
import type { SetupContext } from './look.ts';
import { MEMORY_OF_FOLDERS, OTHER_PLACES, OUR_FOLDER, READ_IN_PLACE_AT_HOME, TOOL_FOLDERS, USER_SETTINGS, USER_SOURCES } from './sources.ts';
import { SETUP_FILE_BYTES, SETUP_HOME_BYTES, SETUP_HOME_FILES, type SetupHome, type SetupHomeFile, type SetupNote } from './types.ts';

export interface CollectOptions {
  homeDir?: string;
  /** This app's own folder and the folder with `permissions.json`: its own setup goes along */
  configDir?: string;
  workspaceRoot?: string;
  /** The repository on this computer, for what a tool keeps by folder */
  repositoryFolder?: string;
  /** Only its name is known: it lies somewhere on this computer */
  repository?: string;
}

/** Reads what is setup in the home folder and takes the keys out. Nothing is run, and nothing is sent: that does whoever asked. */
export function collectHome(options: CollectOptions = {}): SetupHome {
  const homeDir = options.homeDir ?? homedir();
  const files: SetupHomeFile[] = [];
  const there = { ...(options.repositoryFolder ? { folder: options.repositoryFolder } : {}), ...(options.repository ? { name: options.repository } : {}) };
  const seen = new Set<string>();
  const add = (source: Files, from: string, path: string): void => {
    if (seen.has(path) || files.length >= SETUP_HOME_FILES || !homeFileKind(path)) return;
    const kind = source.kind(from);
    if (kind !== 'file' && kind !== 'out') return;
    const folder = namedFolderOf(path);
    if (folder !== null && seen.has(folder)) return;
    seen.add(folder ?? path);
    if (kind === 'out') { files.push({ path, left: 'leadsOut' }); return; }
    const size = source.size(from);
    if (homeFileKind(path) === 'name' || size > SETUP_FILE_BYTES) { files.push({ ...homeFile(path, new Uint8Array(0)), size, ...(size > SETUP_FILE_BYTES && homeFileKind(path) === 'text' ? { text: undefined, left: 'tooBig' as const } : {}) }); return; }
    const bytes = source.bytes(from);
    if (bytes) files.push(homeFile(path, bytes, there));
  };
  const addFolder = (source: Files, from: string, path: string, isDeep = true): void => {
    const { files: inner, out } = source.walk(from, isDeep);
    for (const file of [...inner, ...out]) add(source, from === '.' ? file : `${from}/${file}`, `${path}/${file}`);
  };

  const home = new Files(homeDir);
  for (const path of [...USER_SOURCES.rules, ...USER_SOURCES.mcp, ...USER_SETTINGS, ...OTHER_PLACES].map(row => row.path)) add(home, path, path);
  // The folders of the tools themselves: what lies in them directly, and the folders of the table. Their chats and caches are not opened.
  for (const { path } of TOOL_FOLDERS) {
    for (const name of home.names(path)) {
      const inner = `${path}/${name}`;
      if (home.kind(inner) !== 'folder') add(home, inner, inner);
      else if (homeFileKind(`${inner}/x`) || homeFileKind(`${inner}/x.md`)) addFolder(home, inner, inner);
    }
  }
  for (const path of READ_IN_PLACE_AT_HOME.skills) addFolder(home, path, path);
  for (const folder of home.names(MEMORY_OF_FOLDERS.path)) addFolder(home, `${MEMORY_OF_FOLDERS.path}/${folder}/${MEMORY_OF_FOLDERS.memory}`, `${MEMORY_OF_FOLDERS.path}/${folder}/${MEMORY_OF_FOLDERS.memory}`);

  const own = new Files(options.configDir ?? resolveConfigDir());
  for (const folder of ['steering', 'commands', 'agents', 'skills']) addFolder(own, folder, `${OUR_FOLDER}/${folder}`);
  for (const name of ['AGENTS.md', 'mcp.json', 'hooks.json', 'keybindings.json', 'preferences.json']) add(own, name, `${OUR_FOLDER}/${name}`);
  if (options.workspaceRoot) add(new Files(options.workspaceRoot), 'permissions.json', `${OUR_FOLDER}/permissions.json`);

  const platform = process.platform === 'win32' || process.platform === 'darwin' ? process.platform : 'linux';
  return { files: withinLimits(files), platform, folder: homeDir, ...(options.repositoryFolder ? { repositoryFolder: options.repositoryFolder } : {}) };
}

/** A home folder that came over the line does not say more than it should: paths of the table only, inside the folder, within the limits */
export class HomeRefused extends Error {}

/**
 * Puts it into a folder of its own that only this program reads, for one look or one taking over. `remove` deletes it again; nothing of it stays but what was
 * taken over.
 */
export function unpackHome(home: SetupHome): { context: Pick<SetupContext, 'homeDir' | 'sent'>; remove: () => void } {
  if (!Array.isArray(home?.files) || home.files.length > SETUP_HOME_FILES) throw new HomeRefused(`A setup has at most ${SETUP_HOME_FILES} files.`);
  let size = 0;
  const left = new Map<string, SetupNote>();
  const folder = mkdtempSync(join(tmpdir(), 'nexgile-setup-'));
  const remove = (): void => rmSync(folder, { recursive: true, force: true });
  try {
    for (const file of home.files) {
      if (typeof file?.path !== 'string' || !homeFileKind(file.path)) throw new HomeRefused(`"${String(file?.path).slice(0, 200)}" is no file of a setup.`);
      const content = typeof file.data === 'string' ? Buffer.from(file.data, 'base64') : Buffer.from(typeof file.text === 'string' ? file.text : '', 'utf-8');
      size += content.length;
      if (content.length > SETUP_FILE_BYTES || size > SETUP_HOME_BYTES) throw new HomeRefused(`A setup has at most ${SETUP_HOME_BYTES / 1024 / 1024} MB, and a file of it 1 MB.`);
      if (file.left) left.set(file.path, noteOf(file));
      const target = join(folder, ...file.path.split('/'));
      mkdirSync(dirname(target), { recursive: true, mode: 0o700 });
      // A file and a folder of the same name, or the same file twice: the first one counts
      try { writeFileSync(target, content, { flag: 'wx', mode: 0o600 }); } catch { /* named once */ }
    }
  } catch (error) {
    remove();
    throw error;
  }
  return {
    context: { homeDir: folder, sent: { left, ...(typeof home.repositoryFolder === 'string' ? { repositoryFolder: home.repositoryFolder } : {}), ...(typeof home.folder === 'string' && home.folder.length > 3 ? { folder: home.folder } : {}) } },
    remove,
  };
}

function noteOf(file: SetupHomeFile): SetupNote {
  switch (file.left) {
    case 'tooBig': return tooBig(file.size ?? SETUP_FILE_BYTES + 1, SETUP_FILE_BYTES);
    case 'leadsOut': return { key: 'leadsOut' };
    case 'signIn': return { key: 'signIn' };
    case 'otherFolder': return { key: 'otherFolder' };
    case 'keyInside': return { key: 'keyInside' };
    case 'broken': return { key: 'broken', params: { reason: '' } };
    default: return { key: 'unknownFile' };
  }
}
