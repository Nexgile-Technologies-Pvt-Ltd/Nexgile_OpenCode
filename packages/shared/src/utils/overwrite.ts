/**
 * Writing over a file where it lies (#2305). `writeFileSync` empties a file before it writes: on a disk without room the file that somebody edits, or the settings of a
 * workspace, was empty or cut in the middle afterwards, and what it had held was gone. Here the part that is longer than before is written first, behind what is there.
 * When there is no room for it, it goes away again, and the file is as it was. What comes then takes no more room than the file had.
 *
 * The file stays the same one, with its rights, its links and its place in a sandbox. Whoever reads it meanwhile may see some of both: a file of the app that others
 * read at any time is replaced instead (`saveFileSync` of `files.ts`).
 */
import * as fs from 'node:fs';
import { open, type FileHandle } from 'node:fs/promises';

export type FileContent = string | NodeJS.ArrayBufferView;

const bytesOf = (data: FileContent, encoding?: BufferEncoding | null): Uint8Array =>
  typeof data === 'string' ? Buffer.from(data, encoding ?? 'utf8') : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);

/** Puts `data` in the place of what a file that is open for writing holds. */
export function overwriteSync(fd: number, data: FileContent, encoding?: BufferEncoding | null): void {
  const before = fs.fstatSync(fd);
  // A device or a pipe has no content that could be lost, and no places in it
  if (!before.isFile()) return fs.writeFileSync(fd, data, { encoding });
  const bytes = bytesOf(data, encoding);
  const shared = Math.min(before.size, bytes.length);
  const put = (from: number, to: number): void => {
    for (let at = from; at < to;) at += fs.writeSync(fd, bytes, at, to - at, at);
  };
  try {
    put(shared, bytes.length);
  } catch (error) {
    fs.ftruncateSync(fd, before.size);
    throw error;
  }
  put(0, shared);
  fs.ftruncateSync(fd, bytes.length);
}

/** As `writeFileSync(path, data, options)`. */
export function overwriteFileSync(path: fs.PathLike, data: FileContent, options?: fs.WriteFileOptions): void {
  const { encoding, mode } = typeof options === 'object' && options !== null ? options : { encoding: options as BufferEncoding | null | undefined, mode: undefined };
  const fd = fs.openSync(path, fs.constants.O_WRONLY | fs.constants.O_CREAT, mode);
  try {
    overwriteSync(fd, data, encoding as BufferEncoding | null | undefined);
  } finally {
    fs.closeSync(fd);
  }
}

/** As `overwriteSync`, without holding the app up. */
export async function overwrite(file: FileHandle, data: FileContent, encoding?: BufferEncoding | null): Promise<void> {
  const before = await file.stat();
  const bytes = bytesOf(data, encoding);
  if (!before.isFile()) return file.writeFile(bytes);
  const shared = Math.min(before.size, bytes.length);
  const put = async (from: number, to: number): Promise<void> => {
    for (let at = from; at < to;) at += (await file.write(bytes, at, to - at, at)).bytesWritten;
  };
  try {
    await put(shared, bytes.length);
  } catch (error) {
    await file.truncate(before.size);
    throw error;
  }
  await put(0, shared);
  await file.truncate(bytes.length);
}

/** As `writeFile(path, data, encoding)`. */
export async function overwriteFile(path: fs.PathLike, data: FileContent, encoding?: BufferEncoding | null): Promise<void> {
  const file = await open(path, fs.constants.O_WRONLY | fs.constants.O_CREAT);
  try {
    await overwrite(file, data, encoding);
  } finally {
    await file.close();
  }
}
