import * as React from 'react'
import type { ArtifactRendererProps } from '../renderer-registry'
import { ArtifactEditKeeper } from './artifact-edits'

export interface ArtifactEdits<T> {
  /** The content to draw: the person's, or the version's while they changed nothing. */
  shown: T | null
  onChange: (next: T) => void
  /** Saves what is shown as the next version. */
  onSave: () => void
}

/** The person's edits of the latest version, kept while others write theirs (`ArtifactEditKeeper`). */
export function useArtifactEdits<T>(stored: T | null, merge: (base: T, mine: T, theirs: T) => T, onEdit: ArtifactRendererProps['onEdit']): ArtifactEdits<T> {
  const [draft, setDraft] = React.useState<T | null>(null)
  const write = React.useRef(onEdit)
  write.current = onEdit
  const [keeper] = React.useState(() => new ArtifactEditKeeper<T>({
    stored,
    merge,
    write: content => write.current?.(JSON.stringify(content, null, 2)),
    onDraft: setDraft,
  }))
  React.useEffect(() => keeper.follow(stored), [keeper, stored])
  const onChange = React.useCallback((next: T) => keeper.change(next), [keeper])
  const onSave = React.useCallback(() => void keeper.save(), [keeper])
  return { shown: draft ?? stored, onChange, onSave }
}
