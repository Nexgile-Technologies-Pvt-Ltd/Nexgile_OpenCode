/**
 * The project's terms in the reading view (DSI-4 step 4): while a person reads a live document (Viewing), the terms
 * agreed for its project are underlined thinly, each with its meaning on focus and on the pointer (`term-marks.ts`).
 * A person can turn it off, for every document, in this browser (`localStorage`, a convenience only).
 *
 * USE-5: while the company map is on, its words, things and numbers are underlined too, unless the project defines them itself. Their card has more in it (`MapWordCards.tsx`).
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import type { Editor } from '@tiptap/core'
import type { Term } from '@nexgile/spec-model/terms'
import { useSetFlag } from '../../shell/flags'
import { platform } from '../../shell/platform'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { NO_MAP_WORDS, projectMapWords, type ProjectMapWords, withMapWords, wordOfTerm } from './map-words'
import { projectTerms } from './project-terms'
import { type DrawnCards, type OpenCard, setTermMarks, termMarksKey } from './term-marks'

export const TERMS_READING_STORAGE_PREFIX = 'nexgile.specs.terms.reading.'

function safeStorage(): Storage | null {
  try {
    // eslint-disable-next-line craft-agent/no-localstorage -- the web app keeps per-browser choices here (WEB-02); it has no preferences file
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

/** Whether this person wants the terms underlined: yes, until they turn it off. */
export function termsShown(userId: string, storage: Pick<Storage, 'getItem'> | null = safeStorage()): boolean {
  try {
    return storage?.getItem(TERMS_READING_STORAGE_PREFIX + userId) !== 'off'
  } catch {
    return true
  }
}

export function rememberTermsShown(userId: string, on: boolean, storage: Pick<Storage, 'setItem'> | null = safeStorage()): void {
  try {
    storage?.setItem(TERMS_READING_STORAGE_PREFIX + userId, on ? 'on' : 'off')
  } catch {
    // a full or blocked storage only loses the convenience
  }
}

export interface TermMeaningsTarget {
  orgId: string
  projectId: string
  userId: string
  kind: string
  /** The person reads the live document: Viewing, and no version in its place. */
  reading: boolean
  /** A guest of the organisation, who has none of its switches. */
  guest?: boolean
}

export interface TermMeanings {
  /** The project has terms with a meaning to show, and the person is reading. */
  offered: boolean
  on: boolean
  setOn: (on: boolean) => void
  /** The card of a word of the company map that is open. */
  card: OpenCard | null
  map: ProjectMapWords
}

const NONE: readonly Term[] = []

export function useTermMeanings(editor: Editor | null, target: TermMeaningsTarget, api: SpecsClient = platform): TermMeanings {
  const { orgId, projectId, userId, kind, reading, guest = false } = target
  const [on, setOnState] = useState(() => termsShown(userId))
  const [own, setOwn] = useState<readonly Term[]>(NONE)
  const [map, setMap] = useState<ProjectMapWords>(NO_MAP_WORDS)
  const [card, setCard] = useState<OpenCard | null>(null)
  const mapOn = useSetFlag('cloud.company_map', guest ? null : orgId)
  // a skill is an instruction to an agent, not a text of the project
  const wanted = reading && editor !== null && kind !== 'skill'

  useEffect(() => {
    if (!wanted) return
    let stopped = false
    void projectTerms(api, orgId, projectId).then((list) => {
      if (!stopped) setOwn(list)
    })
    return () => {
      stopped = true
    }
  }, [api, orgId, projectId, wanted])
  useEffect(() => {
    if (!wanted || !mapOn) return setMap(NO_MAP_WORDS)
    let stopped = false
    void projectMapWords(api, orgId, projectId).then((list) => {
      if (!stopped) setMap(list)
    })
    return () => {
      stopped = true
    }
  }, [api, mapOn, orgId, projectId, wanted])

  // a word of the project's own list means nothing of the map, also when nobody has written yet what it means
  const terms = useMemo(() => withMapWords(own, map).filter((term) => term.meaning.trim() !== ''), [own, map])
  const drawn = useMemo((): DrawnCards | null => (map.items.length === 0 ? null : { has: (term) => wordOfTerm(term, map) !== null, show: setCard }), [map])

  useEffect(() => {
    if (!editor || editor.isDestroyed || !termMarksKey.getState(editor.state)) return
    editor.view.dispatch(setTermMarks(editor.state.tr, wanted && on ? terms : NONE, drawn))
  }, [drawn, editor, on, terms, wanted])

  const setOn = useCallback(
    (next: boolean) => {
      setOnState(next)
      rememberTermsShown(userId, next)
    },
    [userId],
  )
  return { offered: wanted && terms.length > 0, on, setOn, card, map }
}
