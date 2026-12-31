/** KNW-4: what was found in the open file, read again while an agent reads, and when somebody else did something. */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type RefObject } from 'react'
import type { KnowledgeFile } from '@nexgile/platform-client'
import { usePeriodicRefresh } from '../../../settings/components/use-periodic-refresh'
import { useFlag } from '../../../shell/flags'
import { useProjectEventsOf } from '../../design-docs/links-store'
import type { PlayerHandle } from './MeetingPlayer'
import { mayBeMeeting, MEETING_POINTS_FLAG } from './model'
import { casesSoFar } from './needs'
import { createMeetingStore, type MeetingClient, type MeetingState, type MeetingStore } from './store'

/** While an agent reads, should its event get lost. */
export const READING_POLL_MS = 5_000
/** A tick of somebody else, which no event tells of. */
const REFRESH_MS = 30_000
const EVENTS = new Set(['agent_job.changed', 'suggestion.changed', 'comment.changed', 'document.changed'])

export interface OpenMeeting {
  store: MeetingStore
  state: MeetingState
  /** Somebody asked for it: in the menu of the file, or with a link. */
  isAsked: boolean
  ask(): void
  player: RefObject<PlayerHandle>
  /** The place in the text that a card asked for; `round` counts the presses. */
  shown: { second: number; round: number } | null
  /** Shows the words of this second, and plays them where the recording is kept. */
  show(second: number): void
  /** The card that a line of the text asked for, or the question that a link leads to. */
  card: { id: string; round: number } | null
  showCard(id: string): void
}

/** Null where there is none: while it is switched off, for a guest, and for whoever sees only a part of the project. */
export function useMeeting(client: MeetingClient, orgId: string, projectId: string, file: KnowledgeFile, isOpenedFor: boolean, mayRead: boolean): OpenMeeting | null {
  const isOn = useFlag(MEETING_POINTS_FLAG, mayRead ? orgId : null) && mayRead && file.status === 'ready'
  const store = useMemo(() => createMeetingStore(client, { orgId, projectId, fileId: file.id }), [client, orgId, projectId, file.id])
  const state = useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot)
  // the file it was asked for: the next one that opens here has its own
  const [askedFor, setAskedFor] = useState<string | null>(null)
  const isAsked = isOpenedFor || askedFor === file.id
  const isRead = isOn && (isAsked || mayBeMeeting(file))
  const { currentVersion } = file
  const area = file.private?.projectId ?? null
  // a new text of the file: its cards are of the one before. Kept private or published (KNW-3): they went, or it can be read now
  useEffect(() => {
    if (isRead) void store.load()
  }, [isRead, store, currentVersion, area])
  useProjectEventsOf(orgId, isRead ? projectId : null, (event) => EVENTS.has(event.type), () => void store.load())
  usePeriodicRefresh(() => {
    if (isRead) void store.load()
  }, REFRESH_MS)
  const isReading = isRead && (state.meeting?.reading?.state === 'reading' || casesSoFar(state.meeting?.points ?? []).looking > 0)
  useEffect(() => {
    if (!isReading) return
    const timer = setInterval(() => void store.load(), READING_POLL_MS)
    return () => clearInterval(timer)
  }, [isReading, store])

  const player = useRef<PlayerHandle>(null)
  const [shown, setShown] = useState<OpenMeeting['shown']>(null)
  const [card, setCard] = useState<OpenMeeting['card']>(null)
  useEffect(() => {
    setShown(null)
    setCard(null)
  }, [file.id])
  const show = useCallback((second: number) => {
    player.current?.playFrom(second)
    setShown((was) => ({ second, round: (was?.round ?? 0) + 1 }))
  }, [])
  const showCard = useCallback((id: string) => setCard((was) => ({ id, round: (was?.round ?? 0) + 1 })), [])
  const ask = useCallback(() => setAskedFor(file.id), [file.id])
  return useMemo(() => (isOn ? { store, state, isAsked, ask, player, shown, show, card, showCard } : null), [isOn, store, state, isAsked, ask, shown, show, card, showCard])
}
