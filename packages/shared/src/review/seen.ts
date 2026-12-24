/**
 * What a person had on the screen when they pressed Accept or Reject for a file or the whole turn.
 * Browser-safe: the screen sends it with the action, and the review compares it before it touches a file.
 */

export interface SeenReviewFile {
  filePath: string
  reviewable: boolean
  baselineExisted: boolean
  currentExists: boolean
  hunks: Array<{ id: string }>
}

/** File path → its pending changes, in a form that differs as soon as one of them does. */
export type SeenReview = Record<string, string>

export function seenReview(files: readonly SeenReviewFile[]): SeenReview {
  return Object.fromEntries(files
    .filter(file => file.reviewable)
    .map(file => [file.filePath, [file.baselineExisted ? 'was' : 'new', file.currentExists ? 'is' : 'gone', ...file.hunks.map(hunk => hunk.id)].join(' ')]))
}
