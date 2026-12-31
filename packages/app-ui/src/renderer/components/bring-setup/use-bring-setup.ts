/**
 * The state of the page **Bring your setup** (CLI-9): what a look found, what a person ticked, the keys that they typed for sources that are not here yet, and
 * the taking over. A look and a taking over name the same home folder; what changed in between is told by the server, item by item.
 */
import * as React from 'react'
import type { SetupHome, SetupItem, SetupKeys, SetupLook, SetupTakeResult } from '@nexgile/shared/setup-import/types'
import { isTicked } from './groups'

export interface TypedKey { place: string; name: string; value: string }
export const errorText = (error: unknown): string => (error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(error))

/** `isOlder`: a cloud workspace that was started before this page was made */
export interface SetupFailure { text: string; isOlder: boolean }
const failureOf = (error: unknown): SetupFailure => ({ text: errorText(error), isOlder: ['CHANNEL_NOT_FOUND', 'CHANNEL_NOT_ALLOWED', 'HANDLER_NOT_FOUND'].includes(String((error as { code?: unknown } | null)?.code)) })

export interface TakeOutcome extends Pick<SetupTakeResult, 'problems'> { taken: number; isOff: boolean; isRepository: boolean; items: ReadonlyMap<string, SetupItem> }

export function useBringSetup(workspaceId: string | undefined, workingDirectory: string | undefined, keys: SetupKeys | undefined) {
  const [look, setLook] = React.useState<SetupLook | null>(null)
  const [error, setError] = React.useState<SetupFailure | null>(null)
  const [isLooking, setLooking] = React.useState(false)
  const [isTaking, setTaking] = React.useState(false)
  const [home, setHome] = React.useState<SetupHome | null>(null)
  const [changed, setChanged] = React.useState<ReadonlyMap<string, boolean>>(new Map())
  const [typed, setTyped] = React.useState<ReadonlyMap<string, TypedKey[]>>(new Map())
  const [outcome, setOutcome] = React.useState<TakeOutcome | null>(null)
  const [keysError, setKeysError] = React.useState<string | null>(null)
  const turn = React.useRef(0)
  // The shortcuts are read when a look is made; a new object with the same keys is no reason for another one
  const keysNow = React.useRef(keys)
  keysNow.current = keys

  const lookAgain = React.useCallback(async (from: SetupHome | null = home) => {
    if (!workspaceId) return
    const mine = ++turn.current
    setLooking(true)
    try {
      const found = await window.electronAPI.lookAtSetup(workspaceId, workingDirectory, from ?? undefined, keysNow.current)
      if (mine !== turn.current) return
      setLook(found)
      setError(null)
    } catch (failure) {
      if (mine === turn.current) setError(failureOf(failure))
    } finally {
      if (mine === turn.current) setLooking(false)
    }
  }, [workspaceId, workingDirectory, home])

  // Another workspace or folder: what was ticked and typed belongs to the one before
  React.useEffect(() => {
    setLook(null)
    setHome(null)
    setChanged(new Map())
    setTyped(new Map())
    setOutcome(null)
    setKeysError(null)
    void lookAgain(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a home folder that is picked asks for its own look
  }, [workspaceId, workingDirectory])

  const useHome = async (next: SetupHome | null): Promise<void> => {
    setHome(next)
    setOutcome(null)
    await lookAgain(next)
  }

  const tick = (items: readonly SetupItem[], isOn: boolean): void => setChanged(before => {
    const next = new Map(before)
    for (const item of items) next.set(item.id, isOn)
    return next
  })

  const chosen = React.useMemo(() => (look?.items ?? []).filter(item => isTicked(item, changed)), [look, changed])

  const take = async (items: readonly SetupItem[]): Promise<void> => {
    if (!workspaceId || isTaking || !items.length) return
    setTaking(true)
    setOutcome(null)
    setKeysError(null)
    try {
      const result = await window.electronAPI.takeSetup(workspaceId, workingDirectory, items.map(({ id, print }) => ({ id, print })), home ?? undefined, keysNow.current)
      const taken = new Set(result.taken.map(({ id }) => id))
      // The keys that were typed before their source was here. One that cannot be saved is asked for again under "Waiting for you".
      for (const { id, source } of result.taken) {
        const values = typed.get(id)
        if (!source || !values?.length) continue
        try { result.look.waiting = await window.electronAPI.setSetupKeys(workspaceId, workingDirectory, source, values) } catch (failure) { setKeysError(errorText(failure)) }
      }
      setTyped(before => new Map([...before].filter(([id]) => !taken.has(id))))
      setLook(result.look)
      setError(null)
      setChanged(before => new Map([...before].filter(([id]) => !taken.has(id))))
      setOutcome({ taken: taken.size, problems: result.problems, isOff: items.some(item => taken.has(item.id) && item.isOff), isRepository: items.some(item => taken.has(item.id) && item.becomes?.startsWith('.nexgile/')), items: new Map(items.map(item => [item.id, item])) })
    } catch (failure) {
      setError(failureOf(failure))
    } finally {
      setTaking(false)
    }
  }

  return { look, setLook, error, isLooking, isTaking, home, useHome, lookAgain, changed, tick, chosen, take, outcome, keysError, typed, setTyped }
}
