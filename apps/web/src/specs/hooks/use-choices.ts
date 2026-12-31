/**
 * What a page offers to choose from (the people, the phases, the features) is read when it opens, and a page may stay open for a whole
 * day. The round that this answers goes up when `concerns` keeps an event of the project, and after the event stream was away: whoever
 * reads the choices by it offers what there is by now.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { ProjectEvent } from '@nexgile/spec-editor/collab/events'
import { useProjectEventsOf } from '../design-docs/links-store'
import { atMostEvery } from '../menu/use-menu-counts'

type Concerns = (event: Pick<ProjectEvent, 'objectType' | 'verb'>) => boolean

/** An import makes many documents one after the other: the choices are not read more often than this. */
export const CHOICES_EVERY_MS = 5_000

/** Somebody came to the project or left it, or has another role on it or on a part. */
export const changesPeople: Concerns = ({ objectType }) => objectType === 'member'
/** Also when work from before was taken over or taken back (PAS-2): it brings phases of its own. */
export const changesPhases: Concerns = ({ objectType }) => objectType === 'phase' || objectType === 'past_work'
/** A spec came, went or has another name; not each change of its texts. */
export const changesSpecs: Concerns = ({ objectType }) => objectType === 'spec'
/** A document came, went or has another name or place; not each change of its text (`specs.document.changed`). */
export const changesDocuments: Concerns = ({ verb }) => verb.startsWith('specs.project_document.') || verb.startsWith('specs.feature_retirement.')

export function useChoicesRound(orgId: string, projectId: string | null, concerns: Concerns): number {
  const [round, setRound] = useState(0)
  const counter = useRef<{ ask(): void } | null>(null)
  useEffect(() => {
    const mine = atMostEvery(async () => setRound((n) => n + 1), CHOICES_EVERY_MS)
    counter.current = mine
    return () => {
      mine.stop()
      counter.current = null
    }
  }, [])
  useProjectEventsOf(orgId, projectId, concerns, useCallback(() => counter.current?.ask(), []))
  return round
}
