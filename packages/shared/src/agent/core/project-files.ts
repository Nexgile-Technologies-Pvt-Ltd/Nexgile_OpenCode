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
import { closeSync, constants, copyFileSync, fstatSync, lstatSync, openSync, readFileSync, readlinkSync, realpathSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { isSandboxForced } from '../../sandbox/settings.ts';
import { CLOUD_PATH_REFUSAL, isClosedInCloud } from './cloud-path-guard.ts';

const FLAGS = constants.O_RDONLY | (constants.O_NONBLOCK ?? 0);

/** Throws what a file that nobody may read would, so that each caller goes on as it does then. */
function mustBeOpen(path: string, fd: number, isFile: boolean): void {
  const place = process.platform === 'linux' ? readlinkSync(`/proc/self/fd/${fd}`) : realpathSync.native(path);
  if (!isFile || isClosedInCloud(place)) throw Object.assign(new Error(CLOUD_PATH_REFUSAL), { code: 'EACCES' });
}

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

/** As `readFile(path)` of `node:fs/promises`, for what can be large. */
export async function readProjectFile(path: string): Promise<Buffer> {
  const file = await open(path, isSandboxForced() ? FLAGS : constants.O_RDONLY);
  try {
    if (isSandboxForced()) mustBeOpen(path, file.fd, (await file.stat()).isFile());
    return await file.readFile();
  } finally {
    await file.close();
  }
}

/** A new or changed file as Git has it: of a link, where it leads, and never what is there. */
export function readAsInGit(path: string): { mode: '100644' | '120000'; bytes: Buffer } {
  return lstatSync(path).isSymbolicLink() ? { mode: '120000', bytes: Buffer.from(readlinkSync(path)) } : { mode: '100644', bytes: readProjectBytes(path) };
}

/** As `copyFileSync(from, to)`, of a file of the project. */
export function copyProjectFile(from: string, to: string): void {
  if (!isSandboxForced()) return copyFileSync(from, to);
  const fd = openSync(from, FLAGS);
  try {
    mustBeOpen(from, fd, fstatSync(fd).isFile());
    copyFileSync(process.platform === 'linux' ? `/proc/self/fd/${fd}` : from, to);
  } finally {
    closeSync(fd);
  }
}

/** Before something is written to `path`: throws when it would go to what is closed in the cloud. */
export function mustNotLeadOut(path: string): void {
  if (isClosedInCloud(path)) throw Object.assign(new Error(CLOUD_PATH_REFUSAL), { code: 'EACCES' });
}
