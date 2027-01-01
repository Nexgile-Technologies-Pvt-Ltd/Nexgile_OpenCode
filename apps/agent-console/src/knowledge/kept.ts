/**
 * What somebody does with a knowledge base or a document can take away the page on which they do it. Its dialog has to be there until the end all the same: only it knows what was
 * sent, says how it went, and leads on. So the page keeps what it showed for as long as the dialog is open, also when the answer got lost and the Runtime says that nothing is there any more.
 */
import { serverNow } from '@nexgile/ui/server-clock'
import { useRef, useState } from 'react'
import { ApiError } from '../api/client.ts'
import type { Shown } from '../state/console.tsx'

/** For the dialogs, which call it when they open and when they are closed. */
export type Keep = (isOpen: boolean) => void

export interface Kept<T> {
  data: T | undefined
  /** For the page around it. */
  shown: Pick<Shown<T>, 'data' | 'error' | 'at' | 'refresh'>
  /** The Runtime says that it is not there. */
  isGone: boolean
  /** When it said last what holds. */
  at: number | null
  isKept: boolean
  keep: Keep
}

export function useKept<T>({ data, error, at, refresh }: Shown<T>): Kept<T> {
  const [isKept, setKept] = useState(false)
  const last = useRef(data)
  if (data !== undefined) last.current = data
  const isGone = error instanceof ApiError && error.code === 'not_found'
  const goneAt = useRef<number | null>(null)
  goneAt.current = isGone ? (goneAt.current ?? serverNow()) : null
  const shown = { data: data ?? (isKept && isGone ? last.current : undefined), error: isKept && isGone ? null : error, at: at ?? goneAt.current, refresh }
  return { data: shown.data, shown, isGone, at: shown.at, isKept, keep: setKept }
}
