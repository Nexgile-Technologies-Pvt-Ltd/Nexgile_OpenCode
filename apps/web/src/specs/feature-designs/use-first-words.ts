/**
 * DGN-5: what the page of a design knows of its first words. While it is only a place, somebody can begin to write; from then on the place
 * stays over the page that is made meanwhile, until the words are in its editor. Words that this tab kept from before a reload open the field again.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Editor } from '@tiptap/core'
import type { DesignPlace } from '@nexgile/platform-client'
import { areFirstWordsAsked, askFirstWords, firstWordsOf } from './first-words'

export interface FirstWordsHere {
  /** What the place says, also a moment after its page was made; null when it was a page from the start. */
  place: DesignPlace | null
  isWriting: boolean
  /** The page is there, and what was typed is not in it yet: the place lies over it. */
  isCovered: boolean
  editor: Editor | null
  setEditor(editor: Editor | null): void
  write(): void
  done(): void
  setRefused(isRefused: boolean): void
}

/** `featureId`: whose design it is, null while nobody knows or for a design of something else. */
export function useFirstWords(owner: string | null, featureId: string | null, place: DesignPlace | null): FirstWordsHere {
  const last = useRef(place)
  if (place) last.current = place
  const [choice, setChoice] = useState<boolean | null>(null)
  const [editor, setEditor] = useState<Editor | null>(null)
  const [isRefused, setRefused] = useState(false)
  const begins = useMemo(
    () => featureId !== null && owner !== null && (firstWordsOf(owner, featureId) !== null || (place !== null && areFirstWordsAsked(featureId))),
    // only when the page learns whose design it is
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [owner, featureId],
  )
  useEffect(() => {
    if (featureId !== null) askFirstWords(null)
  }, [featureId])
  const isWriting = choice ?? begins
  const shown = place ?? (isWriting ? last.current : null)
  return {
    place: shown,
    isWriting,
    isCovered: place === null && shown !== null && !isRefused,
    editor,
    setEditor,
    write: useCallback(() => setChoice(true), []),
    done: useCallback(() => setChoice(false), []),
    setRefused,
  }
}
