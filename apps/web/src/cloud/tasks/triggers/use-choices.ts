/** What can be chosen for a trigger (AUT-2), as the platform has it for this person. A letter more asks anew after a moment; an older answer never comes over a newer one. */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { TaskTriggerChoice, TaskTriggerChoiceOf, TriggerSystem } from '@nexgile/platform-client'
import type { TaskPlace, TasksClient } from '../task-page'

const TYPING_MS = 250

export interface Chosen {
  /** Null until the first answer, and while there is no place to look in. */
  choices: readonly TaskTriggerChoice[] | null
  /** There are more than these: a search finds them. */
  more: boolean
  isLoading: boolean
  error: unknown
  again(): void
}

/** `at`: the project or the tracker in which to look; undefined: none is needed, null: none is chosen yet. `system`: only the repositories of this host. */
export function useChoices(client: TasksClient, place: TaskPlace, of: TaskTriggerChoiceOf, at: string | null | undefined, q: string, system?: TriggerSystem): Chosen {
  const [now, setNow] = useState<Omit<Chosen, 'again'>>({ choices: null, more: false, isLoading: at !== null, error: null })
  const asked = useRef(0)
  /** Where the choices on the screen come from: those of another project or host are none of this one. */
  const from = useRef([at, system].join())
  const { orgId, workspaceId, taskId } = place
  const search = q.trim()

  const ask = useCallback(async () => {
    const mine = ++asked.current
    if (at === null) return setNow({ choices: null, more: false, isLoading: false, error: null })
    const isSame = from.current === [at, system].join()
    from.current = [at, system].join()
    setNow((before) => ({ choices: isSame ? before.choices : null, more: isSame && before.more, isLoading: true, error: null }))
    try {
      const { choices, more } = await client.call('tasks.triggers.choices', { params: { orgId, workspaceId, taskId }, query: { of, ...(at ? { in: at } : {}), ...(search ? { q: search } : {}), ...(system ? { system } : {}) } })
      if (mine === asked.current) setNow({ choices, more, isLoading: false, error: null })
    } catch (error) {
      if (mine === asked.current) setNow((before) => ({ ...before, isLoading: false, error }))
    }
  }, [client, orgId, workspaceId, taskId, of, at, search, system])

  const isFirst = useRef(true)
  useEffect(() => {
    const timer = setTimeout(() => void ask(), isFirst.current ? 0 : TYPING_MS)
    isFirst.current = false
    const latest = asked
    return () => {
      clearTimeout(timer)
      latest.current++
    }
  }, [ask])

  return { ...now, again: () => void ask() }
}
