/** Where somebody is in a run that they go through: at one of its events, still or while it plays, or at its end, which is how it stands now. */
import { useEffect, useMemo, useRef, useState } from 'react'
import type { RunEventView } from '../types.ts'
import { eventAt, nextStep, scheduleOf, type Speed } from './play.ts'

export interface Play {
  /** The place of the event in the list. Null: as it stands now. */
  at: number | null
  isPlaying: boolean
  speed: Speed
  /** To one event, where it stays. */
  go(at: number): void
  /** To the step before or after. */
  move(by: 1 | -1): void
  /** From here on, or from the start when it is at its end. */
  play(): void
  pause(): void
  setSpeed(speed: Speed): void
  /** Back to how it stands now. */
  end(): void
}

const EVERY_MS = 80

/** `starts`: counts how often somebody has pressed "Play from the start". */
export function usePlay(events: readonly RunEventView[], starts: number, first: number | null): Play {
  const [at, setAt] = useState<number | null>(first)
  const [isPlaying, setPlaying] = useState(false)
  const [speed, setSpeed] = useState<Speed>(1)
  const schedule = useMemo(() => scheduleOf(events), [events])
  const now = useRef(at)
  now.current = at
  const last = events.length - 1
  useEffect(() => {
    if (starts === 0) return
    setAt(0)
    setPlaying(true)
  }, [starts])
  useEffect(() => {
    if (!isPlaying) return
    const from = schedule[now.current ?? 0] ?? 0
    const began = performance.now()
    const timer = setInterval(() => {
      const next = eventAt(schedule, from + (performance.now() - began) * speed)
      setAt(next)
      if (next >= last) setPlaying(false)
    }, EVERY_MS)
    return () => clearInterval(timer)
  }, [isPlaying, speed, schedule, last])
  return {
    at: at === null ? null : Math.min(at, last), isPlaying, speed, setSpeed,
    go(next) {
      setPlaying(false)
      setAt(Math.max(0, Math.min(next, last)))
    },
    move(by) {
      setPlaying(false)
      setAt((from) => nextStep(events, from ?? last, by) ?? (by === 1 ? last : 0))
    },
    play() {
      if (at === null || at >= last) setAt(0)
      setPlaying(true)
    },
    pause: () => setPlaying(false),
    end() {
      setPlaying(false)
      setAt(null)
    },
  }
}
