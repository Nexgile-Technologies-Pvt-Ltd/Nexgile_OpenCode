/**
 * What a person must do before they can commit, as an i18n key for the line under the Commit button. The button is grey
 * then, and a grey button alone does not say why. Null when nothing is missing, or when there is nothing to commit
 * (the list below says "No changes").
 */
export function commitHintKey(input: { staged: number; unstaged: number; message: string }): string | null {
  if (input.staged === 0) return input.unstaged > 0 ? 'sourceControl.commitNeedsStaged' : null
  return input.message.trim() ? null : 'sourceControl.commitNeedsMessage'
}
