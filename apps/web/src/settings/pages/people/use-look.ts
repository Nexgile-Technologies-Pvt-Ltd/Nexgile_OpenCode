/** What a change of several people would do to each of them, before anything is done (SEE-5): asked for again whenever somebody chooses otherwise. */
import { useEffect, useRef, useState } from 'react'
import type { PeopleChange, PeopleChanged, PersonLine } from '@nexgile/platform-client'
import { platform } from '../../../shell/platform'

export type Change = Omit<PeopleChange, 'look'>
/** Each with the role that is shown, so that nobody is changed who is something else by now. */
export const chosenOf = (chosen: readonly PersonLine[]): Change['people'] => chosen.map(({ id, member, invitation }) => ({ id, role: (member ?? invitation)!.role }))

export interface Look {
  /** Null: not read yet, or it could not be read (`error`). */
  answer: PeopleChanged | null
  error: unknown
  again(): void
}
/** Ticks come one after the other. */
const WAIT_MS = 400

/** `change` null: nothing is asked. `now`: without the wait, for something that was pressed once. */
export function useLook(orgId: string, change: Change | null, now = false): Look {
  const key = change && JSON.stringify(change)
  const [read, setRead] = useState<{ key: string; answer: PeopleChanged | null; error: unknown } | null>(null)
  const [round, setRound] = useState(0)
  const latest = useRef(change)
  latest.current = change
  useEffect(() => {
    if (key === null) return
    let live = true
    const timer = setTimeout(() => {
      platform.call('orgs.people.change', { params: { orgId }, body: { ...latest.current!, look: true } }).then(
        (answer) => live && setRead({ key, answer, error: null }),
        (error: unknown) => live && setRead({ key, answer: null, error }),
      )
    }, now ? 0 : WAIT_MS)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [orgId, key, now, round])
  const mine = read !== null && read.key === key ? read : null
  return {
    answer: mine?.answer ?? null, error: mine?.error ?? null,
    again: () => {
      setRead(null)
      setRound((one) => one + 1)
    },
  }
}
