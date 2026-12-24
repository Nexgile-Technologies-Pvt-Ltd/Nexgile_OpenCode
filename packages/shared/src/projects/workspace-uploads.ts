/**
 * The files a person uploads from the browser (WEB-02): each lands in a folder of its own,
 * `<workspace root>/.nexgile/uploads/<uuid>/<name>`.
 *
 * A chat or the editor goes on using the upload by its path, so nothing sweeps the folder. What a
 * Library takes in is different: it copies the file, and nobody is shown the upload again. That
 * upload is given up once the copy stands, or every file added in the browser would take its size
 * twice on the workspace's disk, for good.
 */
import { lstatSync, rmdirSync, unlinkSync } from 'fs';
import { join, relative, resolve, sep } from 'path';

/** The uploads folder, relative to the workspace root. */
export const WORKSPACE_UPLOADS_DIR = join('.nexgile', 'uploads');

const UPLOAD_FOLDER = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** Whether `path` is a file uploaded from the browser: `<uploads>/<uuid>/<name>`, and nothing deeper or beside it. */
export function isWorkspaceUpload(workspaceRootPath: string, path: string): boolean {
  const parts = relative(join(resolve(workspaceRootPath), WORKSPACE_UPLOADS_DIR), resolve(path)).split(sep);
  return parts.length === 2 && UPLOAD_FOLDER.test(parts[0]!) && parts[1] !== '..';
}

/**
 * Deletes an upload whose contents are kept elsewhere now, and its folder. Anything that is not an
 * upload is left alone, as is one reached through a link. A failure changes nothing for the person:
 * the upload just stays.
 */
export function releaseWorkspaceUpload(workspaceRootPath: string, path: string): void {
  if (!isWorkspaceUpload(workspaceRootPath, path)) return;
  const file = resolve(path);
  const folder = join(file, '..');
  try {
    const real = [join(folder, '..', '..'), join(folder, '..'), folder].every((dir) => lstatSync(dir).isDirectory());
    if (!real || !lstatSync(file).isFile()) return;
    unlinkSync(file);
    rmdirSync(folder);
  } catch {
    // Gone already, in use, or something else lies beside it.
  }
}
