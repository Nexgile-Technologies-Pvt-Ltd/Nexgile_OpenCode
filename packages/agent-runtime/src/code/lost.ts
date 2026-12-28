/** A file that a program needs is not there any more. */
export class FolderFileLost extends Error {
  override readonly name = 'FolderFileLost'
}
