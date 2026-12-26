/**
 * Cross-Platform Path Utilities
 *
 * Functions for consistent path handling across Windows, macOS, and Linux.
 * Always normalize paths to forward slashes before comparison operations.
 */

/**
 * Normalize a path to use forward slashes for consistent cross-platform comparison.
 * Use this before comparing paths or using regex patterns on paths.
 *
 * @example
 * normalizePath('C:\\Users\\foo\\bar') // 'C:/Users/foo/bar'
 * normalizePath('/Users/foo/bar')      // '/Users/foo/bar' (unchanged)
 */
export function normalizePath(path: string): string {
  return path.replace(/\\/g, '/');
}

/**
 * Check if a file path starts with a directory path (cross-platform).
 * Handles both Windows backslashes and Unix forward slashes.
 *
 * @example
 * pathStartsWith('C:\\Users\\foo\\file.txt', 'C:\\Users\\foo') // true
 * pathStartsWith('/home/user/file.txt', '/home/user')          // true
 * pathStartsWith('/home/user2/file.txt', '/home/user')         // false
 */
export function pathStartsWith(filePath: string, dirPath: string): boolean {
  const normalizedFile = normalizePath(filePath);
  const normalizedDir = normalizePath(dirPath);
  return normalizedFile.startsWith(normalizedDir + '/') || normalizedFile === normalizedDir;
}

/**
 * Strip a directory prefix from a path (cross-platform).
 * Returns the relative path portion after the prefix.
 *
 * @example
 * stripPathPrefix('/home/user/docs/file.txt', '/home/user') // 'docs/file.txt'
 * stripPathPrefix('C:\\foo\\bar\\baz.txt', 'C:\\foo')       // 'bar/baz.txt'
 */
export function stripPathPrefix(filePath: string, prefix: string): string {
  const normalizedFile = normalizePath(filePath);
  const normalizedPrefix = normalizePath(prefix);
  if (normalizedFile.startsWith(normalizedPrefix + '/')) {
    return normalizedFile.slice(normalizedPrefix.length + 1);
  }
  return filePath;
}

/** How a file sent with a message is stored: `…/attachments/<uuid>_<its name>` */
const STORED_ATTACHMENT = /(?:^|\/)attachments\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}_([^/]+)$/i;

/**
 * A file's name as the person knows it. A file sent with a message is stored with an id in front of
 * its name; the id is left out. Any other file keeps its name as it is.
 *
 * @example
 * personFileName('/s/attachments/0b0e…-…_Stock.xlsx') // 'Stock.xlsx'
 * personFileName('C:\\work\\Stock.xlsx')             // 'Stock.xlsx'
 */
export function personFileName(path: string): string {
  const normalized = normalizePath(path);
  return STORED_ATTACHMENT.exec(normalized)?.[1] ?? normalized.slice(normalized.lastIndexOf('/') + 1);
}

/** Whether the path is one of a file sent with a message, as the app stores it. */
export function isStoredAttachment(path: string): boolean {
  return STORED_ATTACHMENT.test(normalizePath(path));
}
