/**
 * The project Library's pick limits and their words (PRJ-05), with nothing from Node: `library.ts`
 * checks a pick with them on the desktop and on a runner, and the web app checks a browser pick
 * with them before the first byte is sent (WEB-14), so a person reads the same sentence wherever
 * the pick is refused.
 */

const MB = 1024 * 1024;

/** A pick of files (Add files…, and a session's output). */
export const LIBRARY_FILE_LIMITS = {
  files: 100,
  fileBytes: 1024 * MB,
  totalBytes: 2048 * MB,
} as const;

/** A folder (Add folder…), and a project's folders. */
export const LIBRARY_FOLDER_LIMITS = {
  files: 100,
  bytes: 200 * MB,
  fileBytes: 30 * MB,
  folders: 10,
  /** Entries a folder's walk looks at before it stops. */
  walk: 20_000,
} as const;

/** The Library's words for a pick with more files than one pick takes. */
export function libraryTooManyFilesMessage(): string {
  return `Pick at most ${LIBRARY_FILE_LIMITS.files} files at a time.`;
}

/** The Library's words for a file over the per-file limit (`file` is a path or a name). */
export function libraryFileTooBigMessage(file: string): string {
  return `${file} is larger than ${LIBRARY_FILE_LIMITS.fileBytes / MB / 1024} GB, the most one file can be.`;
}

/** The Library's words for a pick over the total limit. */
export function libraryPickTooBigMessage(): string {
  return `These files come to more than ${LIBRARY_FILE_LIMITS.totalBytes / MB / 1024} GB, the most one pick can be.`;
}

export type LibraryPickProblemCode = 'tooManyFiles' | 'fileTooBig' | 'pickTooBig';

export interface LibraryPickProblem {
  code: LibraryPickProblemCode;
  message: string;
}

/**
 * The first reason a pick of files breaks the Library's limits, in the order `library.ts` checks
 * them (how many, each file, all together), or null when the pick fits. The whole pick is refused.
 */
export function libraryPickProblem(files: readonly { name: string; size: number }[]): LibraryPickProblem | null {
  if (files.length > LIBRARY_FILE_LIMITS.files) return { code: 'tooManyFiles', message: libraryTooManyFilesMessage() };
  let total = 0;
  for (const file of files) {
    if (file.size > LIBRARY_FILE_LIMITS.fileBytes) return { code: 'fileTooBig', message: libraryFileTooBigMessage(file.name) };
    total += file.size;
  }
  if (total > LIBRARY_FILE_LIMITS.totalBytes) return { code: 'pickTooBig', message: libraryPickTooBigMessage() };
  return null;
}
