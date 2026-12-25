import type { SourceControlFileChange } from '@nexgile/shared/protocol'

/** What to say of a change whose text is the same before and after: there is nothing to compare. */
export function sameSidesKey(change: Pick<SourceControlFileChange, 'status' | 'origPath'>, text: string): string {
  if (change.origPath) return 'sourceControl.renamedOnly'
  return text === '' ? 'sourceControl.emptyFile' : 'sourceControl.sameContent'
}
