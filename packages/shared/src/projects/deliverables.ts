/**
 * ART-01: the rows a thread report's **Delivered** list shows, against the project's Library as
 * listed now. Browser-safe (subpath `@nexgile/shared/projects/deliverables`): types only from the
 * Library, no file access. How each row opens is the renderer's `classifyDeliverable` (ART-02).
 */

import type { ProjectLibraryEntry } from './library.ts';
import type { ThreadReport } from '../threads/types.ts';

/** The file's name, from a POSIX or Windows path. */
export function deliverableName(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).pop() ?? path;
}

/** One row of a report's Delivered list. */
export interface DeliveredRow {
  /** Stable key: the file as the report wrote it. */
  key: string;
  /** The file as the report wrote it (where the thread works). */
  file: string;
  /** The name shown (the Library copy's when there is one). */
  name: string;
  /** The Library copy that opens, when it is still there. */
  path?: string;
  sizeBytes?: number;
  libraryId?: string;
  /** ART-03: the Library version this report delivered (the current one when not recorded). */
  version?: number;
  /** ART-03: a later version replaced it in the Library; `path` still opens this one. */
  superseded?: boolean;
  /** The copy is gone (removed from the Library, or it was never copied). */
  missing: boolean;
}

/** `path` with `/` separators and no trailing one, for comparing a POSIX or Windows path. */
function slashed(path: string): string {
  return path.replace(/\\/g, '/').replace(/\/+$/, '');
}

/** Whether `source` (absolute) is the file a report wrote as `file` (absolute, or relative to where it works). */
function sameFile(source: string, file: string): boolean {
  const a = slashed(source);
  const b = slashed(file).replace(/^\.\//, '');
  if (!b) return false;
  return a === b || a.endsWith(`/${b}`) || a.toLowerCase() === b.toLowerCase();
}

/**
 * The rows for a thread report's delivered files, against the project's Library as listed now:
 * the copy the report recorded (`deliveredCopies`, and its version when the Library has newer
 * ones, ART-03), else (reports written before it) the newest copy the thread delivered from that
 * file. A file with no copy left (or whose version was pruned) is a "missing" row.
 */
export function deliveredRows(
  report: Pick<ThreadReport, 'delivered' | 'deliveredCopies'>,
  threadId: string,
  entries: readonly ProjectLibraryEntry[],
): DeliveredRow[] {
  const files = [...new Set(report.delivered ?? [])];
  const byId = new Map(entries.map((entry) => [entry.id, entry]));
  const copyOf = new Map((report.deliveredCopies ?? []).map((copy) => [copy.file, copy]));
  return files.map((file) => {
    const recorded = copyOf.get(file);
    const entry = recorded !== undefined
      ? byId.get(recorded.libraryId)
      : entries
        .filter((candidate) => candidate.kind === 'file' && candidate.origin === 'produced' && candidate.threadId === threadId
          && !!candidate.source && sameFile(candidate.source, file))
        .sort((a, b) => b.copiedAt - a.copiedAt)[0];
    if (!entry) {
      return { key: file, file, name: deliverableName(file), missing: true };
    }
    // ART-03: the version this report delivered, while the Library keeps it.
    const wanted = recorded?.version;
    const version = wanted !== undefined && wanted !== entry.version
      ? entry.versionList?.find((candidate) => candidate.n === wanted)
      : undefined;
    if (wanted !== undefined && wanted !== entry.version && !version) {
      return { key: file, file, name: entry.name, libraryId: entry.id, version: wanted, missing: true };
    }
    return {
      key: file,
      file,
      name: entry.name,
      path: version ? version.path : entry.absolutePath,
      sizeBytes: version ? version.size : entry.sizeBytes,
      libraryId: entry.id,
      version: version ? version.n : entry.version,
      ...(version ? { superseded: true } : {}),
      missing: false,
    };
  });
}

/** A size as the Library shows it: B, KB or MB. */
export function formatDeliverableSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
