/**
 * The commit messages that are written and not committed yet, one for each folder. They outlive the Source Control pane:
 * who closes it to look something up, or shows another repository, finds their message again. Until the app is closed.
 */
export type CommitDrafts = Readonly<Record<string, string>>

let kept: CommitDrafts = {}

export const keptDrafts = (): CommitDrafts => kept
export const keepDrafts = (drafts: CommitDrafts): void => { kept = drafts }

/** `drafts` with the message of `folder` changed; an empty message is no draft. */
export function withDraft(drafts: CommitDrafts, folder: string, next: string | ((now: string) => string)): CommitDrafts {
  const now = drafts[folder] ?? ''
  const message = typeof next === 'function' ? next(now) : next
  if (message === now) return drafts
  const { [folder]: _, ...others } = drafts
  return message ? { ...others, [folder]: message } : others
}
