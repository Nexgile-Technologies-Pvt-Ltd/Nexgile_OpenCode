/**
 * Files of a folder in which the commands of an agent write too, read by a program that may read more than they do (#2305): the runner of a cloud workspace has
 * its token, the keys of the models and what each person keeps for themselves, and every command runs without them. A command can put a link to one of those in
 * the place of the project's instructions, of a skill or of a spec, and whoever reads that for the agent or for a page hands the file behind it over. So in a
 * cloud workspace the open file says where it is, which no command can change any more, and what is closed there (`cloud-path-guard.ts`) is not read. The same for
 * what is no file at all: a pipe under such a name would hold the whole runner. On a person's own computer this is a plain read.
 *
 * To write is the same the other way round: a note that somebody saves, a file that is put back as it was, would take the place of the runner's own settings,
 * such as the addresses to which the keys of the models go.
 */
import { closeSync, constants, copyFileSync, fstatSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, readlinkSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { open, type FileHandle } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { resolveConfigDir } from '../../config/paths.ts';
import { isSandboxForced } from '../../sandbox/settings.ts';
import { realPlace } from '../../utils/file-place.ts';
import { atomicWriteFileSync } from '../../utils/files.ts';
import { overwriteFileSync, overwriteSync } from '../../utils/overwrite.ts';
import { classifyCloudPath, classifyCloudSearchRoot, CLOUD_PATH_REFUSAL, isClosedInCloud } from './cloud-path-guard.ts';

const FLAGS = constants.O_RDONLY | (constants.O_NONBLOCK ?? 0);

/** Whether what is at a place may not be read or written, by the place itself and not by a name that leads there. */
export type IsClosed = (place: string) => boolean;
/** For the file tools of an agent, which go by the list of their chat (`closedToFileTools`): a file, and a folder whose names are listed. */
export const isFileClosedToTools: IsClosed = place => classifyCloudPath(place) !== null;
export const isFolderClosedToTools: IsClosed = place => classifyCloudSearchRoot(place) !== null;

const FOLDER = constants.O_RDONLY | (constants.O_DIRECTORY ?? 0);

/** What a file that nobody may read would throw, so that each caller goes on as it does then. */
const refused = () => Object.assign(new Error(CLOUD_PATH_REFUSAL), { code: 'EACCES' });

/** Where an open file is. Linux adds a word to the name of one that was taken away since, as the runner does with its settings each time it saves them. */
const placeOf = (path: string, fd: number): string =>
  process.platform === 'linux' ? readlinkSync(`/proc/self/fd/${fd}`).replace(/ \(deleted\)$/, '') : realpathSync.native(path);

function mustBeOpen(path: string, fd: number, isFile: boolean, isClosed: IsClosed = isClosedInCloud): void {
  if (!isFile || isClosed(placeOf(path, fd))) throw refused();
}

/** A name that leads to what is open, whatever its own name leads to by now. */
const held = (path: string, fd: number): string => (process.platform === 'linux' ? `/proc/self/fd/${fd}` : path);

/** As `readFileSync(path)`. */
export function readProjectBytes(path: string): Buffer {
  if (!isSandboxForced()) return readFileSync(path);
  const fd = openSync(path, FLAGS);
  try {
    mustBeOpen(path, fd, fstatSync(fd).isFile());
    return readFileSync(fd);
  } finally {
    closeSync(fd);
  }
}

/** As `readFileSync(path, 'utf-8')`. */
export const readProjectText = (path: string): string => readProjectBytes(path).toString('utf-8');

/** The file held open, once it said where it is. */
async function opened(path: string, isClosed?: IsClosed): Promise<FileHandle> {
  const file = await open(path, isSandboxForced() ? FLAGS : constants.O_RDONLY);
  try {
    if (isSandboxForced()) mustBeOpen(path, file.fd, (await file.stat()).isFile(), isClosed);
    return file;
  } catch (error) {
    await file.close();
    throw error;
  }
}

/** `use` with a name for the file that is open then, for what wants a name. */
export async function withProjectFile<T>(path: string, use: (path: string) => Promise<T>, isClosed?: IsClosed): Promise<T> {
  if (!isSandboxForced()) return use(path);
  const file = await opened(path, isClosed);
  try {
    return await use(held(path, file.fd));
  } finally {
    await file.close();
  }
}

/** As `readFile(path)` of `node:fs/promises`, for what can be large. */
export async function readProjectFile(path: string, isClosed?: IsClosed): Promise<Buffer> {
  const file = await opened(path, isClosed);
  try {
    return await file.readFile();
  } finally {
    await file.close();
  }
}

/** The file piece by piece, as long as it was when it was opened: one that grows all the time has an end too. */
export async function* readProjectPieces(path: string, isClosed?: IsClosed): AsyncGenerator<Buffer> {
  const file = await opened(path, isClosed);
  try {
    const { size } = await file.stat();
    yield* file.createReadStream({ autoClose: false, ...(size > 0 ? { end: size - 1 } : {}) });
  } finally {
    await file.close();
  }
}

/** As `readdirSync(path)`, of a folder of the project. */
export function readProjectFolder(path: string, isClosed: IsClosed = isClosedInCloud): string[] {
  if (!isSandboxForced()) return readdirSync(path);
  const fd = openSync(path, FOLDER);
  try {
    if (isClosed(placeOf(path, fd))) throw refused();
    return readdirSync(held(path, fd));
  } finally {
    closeSync(fd);
  }
}

/** A new or changed file as Git has it: of a link, where it leads, and never what is there. */
export function readAsInGit(path: string): { mode: '100644' | '120000'; bytes: Buffer } {
  return lstatSync(path).isSymbolicLink() ? { mode: '120000', bytes: Buffer.from(readlinkSync(path)) } : { mode: '100644', bytes: readProjectBytes(path) };
}

/** As `copyFileSync(from, to)`, of a file of the project. `to` is asked about by whoever calls this. */
export function copyProjectFile(from: string, to: string, isClosed: IsClosed = isClosedInCloud): void {
  if (!isSandboxForced()) return copyFileSync(from, to);
  const fd = openSync(from, FLAGS);
  try {
    mustBeOpen(from, fd, fstatSync(fd).isFile(), isClosed);
    copyFileSync(held(from, fd), to);
  } finally {
    closeSync(fd);
  }
}

/** Before something is done at `path` that no function here does: throws when it would go to what is closed in the cloud. */
export function mustNotLeadOut(path: string): void {
  if (isClosedInCloud(path)) throw refused();
}

/** `use` with a name for `path` that leads into the folder as it is now, whatever a command puts in the place of that folder meanwhile. */
function inItsFolder(path: string, isClosed: IsClosed, use: (path: string) => void): void {
  const folder = openSync(dirname(path), FOLDER);
  try {
    if (isClosed(join(placeOf(dirname(path), folder), basename(path)))) throw refused();
    use(process.platform === 'linux' ? `${held(path, folder)}/${basename(path)}` : path);
  } finally {
    closeSync(folder);
  }
}

/** The file open for writing, and nothing in it changed before it said where it is. */
function openedToWrite(path: string, isClosed: IsClosed, tries = 0): number {
  let fd: number | undefined;
  try {
    fd = openSync(path, constants.O_WRONLY | (constants.O_NONBLOCK ?? 0));
    mustBeOpen(path, fd, fstatSync(fd).isFile(), isClosed);
    return fd;
  } catch (error) {
    if (fd !== undefined) closeSync(fd);
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT' || tries > 8) throw error;
  }
  try {
    inItsFolder(path, isClosed, place => { fd = openSync(place, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL, 0o666); });
    return fd!;
  } catch (error) {
    // A link to something that is not there makes it there, as with any other program; or the file came just now
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    return openedToWrite(realPlace(path), isClosed, tries + 1);
  }
}

/** As `writeFileSync(path, content)`, and what the file held stays in it when there is no room for the new. */
export function writeProjectFile(path: string, content: string | Uint8Array, isClosed: IsClosed = isClosedInCloud): void {
  if (!isSandboxForced()) return overwriteFileSync(path, content);
  const fd = openedToWrite(path, isClosed);
  try {
    overwriteSync(fd, content);
  } finally {
    closeSync(fd);
  }
}

/** As `writeFileSync(path, content, { flag: 'wx' })`: throws when there is something. */
export function createProjectFile(path: string, content: string | Uint8Array): void {
  if (!isSandboxForced()) return writeFileSync(path, content, { flag: 'wx' });
  inItsFolder(path, isClosedInCloud, place => writeFileSync(place, content, { flag: 'wx' }));
}

/** As `atomicWriteFileSync(path, content)`: whoever reads the file has the old or the new one. */
export function replaceProjectFile(path: string, content: string | Uint8Array): void {
  if (!isSandboxForced()) return atomicWriteFileSync(path, content);
  inItsFolder(path, isClosedInCloud, place => atomicWriteFileSync(place, content));
}

/** As `rmSync(path, { force: true })`, of one file. */
export function removeProjectFile(path: string): void {
  if (!isSandboxForced()) return rmSync(path, { force: true });
  try {
    inItsFolder(path, isClosedInCloud, place => rmSync(place, { force: true }));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
}

/** As `mkdirSync(path, { recursive: true })`. The app's own folder is made by its name, which no command can change; each file in it is asked about by itself. */
export function makeProjectFolder(path: string, isClosed: IsClosed = isClosedInCloud): void {
  if (!isSandboxForced() || resolve(path) === resolve(resolveConfigDir())) return void mkdirSync(path, { recursive: true });
  const make = () => inItsFolder(path, isClosed, place => mkdirSync(place));
  try {
    make();
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    if (code === 'EEXIST' && statSync(path).isDirectory()) return;
    if (code !== 'ENOENT' || dirname(path) === path) throw error;
    makeProjectFolder(dirname(path), isClosed);
    makeProjectFolder(path, isClosed);
  }
}
