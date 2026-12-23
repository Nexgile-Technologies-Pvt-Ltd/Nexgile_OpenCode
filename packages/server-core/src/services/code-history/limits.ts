/** What one question about the history of lines may take (docs/cloud/code-history.md). */
export const CODE_HISTORY_LIMITS = {
  /** Lines of one question. */
  lines: 200,
  /** Commits of one answer: the newest half and the oldest half. */
  changes: 20,
  /** Commits that are named as passed over. */
  passedOver: 20,
  /** Reasons in comments. */
  notes: 10,
  milliseconds: 30_000,
  /** Versions of files that are looked at, how much text they may have in all, and one of them. */
  versions: 1_500,
  versionBytes: 200 * 1024 * 1024,
  fileBytes: 5 * 1024 * 1024,
  /** Versions that one call fetches and reads, and their text, which is about what is held in memory. */
  versionsAtOnce: 100,
  readAtOnce: 32 * 1024 * 1024,
  /** Files of one commit that are searched for lines that came from elsewhere. */
  otherFiles: 40,
  /** Characters of a commit's text, and lines shown before and after a change. */
  messageChars: 2_000,
  shownLines: 40,
} as const
