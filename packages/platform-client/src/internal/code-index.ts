/**
 * What only a runner can see of a repository's files (CIX-5): the code index of a workspace reads them, platform-api
 * counts them from the Git host's list. After each job of its index the runner reports the files whose content says that
 * they are generated, no text, of another type than their name says (`.vm`), or the pointer of a large file (RPO-11), so
 * that the code coverage leaves out what the index leaves out; and those that are in the index as plain text only (CIX-8).
 *
 * POST /internal/v1/runner/code-index   runner.codeIndex.report   the session token (PLT-15)
 *
 * The workspace comes from the credential; a repository it does not check out answers 404. The newest report of a
 * workspace and repository replaces the one before. Paths are data of the organisation: kept beside the workspace's
 * repository, never logged.
 *
 * Browser-safe: zod only, no Node imports.
 */
import { z } from 'zod'

/** The internal route, under `/internal/v1/runner/`. */
export const CODE_INDEX_REPORT_ROUTE = 'code-index'

/** Rows of one report (a folder whose files all have one reason is one row), and the length of a path. */
export const CODE_INDEX_REPORT_LIMITS = { rows: 5_000, pathChars: 1_000, bytes: 700_000, changes: 2_000 } as const

/** A path from the repository's root; one that ends with `/` stands for every file of that folder. */
const ReportedPath = z.string().min(1).max(CODE_INDEX_REPORT_LIMITS.pathChars)
const ReportedPaths = z.array(ReportedPath).max(CODE_INDEX_REPORT_LIMITS.rows)

export const CodeIndexContentReport = z.strictObject({
  /** `WorkspaceInfo.repositories[].id`. */
  repositoryId: z.uuid(),
  /** The commit whose files were read. */
  commit: z.string().regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/),
  /** Their first lines say that a tool wrote them. */
  generated: ReportedPaths,
  /** A text file's name, and no text. */
  binary: ReportedPaths,
  /** Over the size limit once checked out (large file storage), while Git's own file is not. */
  tooLarge: ReportedPaths,
  /** The name of a template, and none (`.vm`, CIX-3); left out when there is none, as a platform-api of before asks for. */
  unknownType: ReportedPaths.optional(),
  /** Only the pointer of a file kept in Git LFS (RPO-11); left out when there is none, as above. */
  pointers: ReportedPaths.optional(),
  /** A process or decision table that is damaged or names other documents (CIX-8); left out when there is none, as above. */
  damaged: ReportedPaths.optional(),
  /**
   * CIX-6: mainframe code whose name does not say so (a member of a library has no extension), which is in the index; and
   * the same of assembler, of which only the names are read. Left out when there is none, as above.
   */
  members: ReportedPaths.optional(),
  namesOnly: ReportedPaths.optional(),
  /**
   * RPO-6: how often the files of each folder changed in the last year, the most first; empty for the root's own files.
   * Only of a repository with more files than its index has room for, once a day.
   */
  changes: z.array(z.object({ folder: z.string().max(CODE_INDEX_REPORT_LIMITS.pathChars), changes: z.int().min(1) })).max(CODE_INDEX_REPORT_LIMITS.changes).optional(),
  /** Not everything fitted: the rows for the most files are here. */
  cut: z.boolean(),
})
export type CodeIndexContentReport = z.infer<typeof CodeIndexContentReport>

export const CodeIndexContentReportResponse = z.object({ kept: z.boolean() })
export type CodeIndexContentReportResponse = z.infer<typeof CodeIndexContentReportResponse>
