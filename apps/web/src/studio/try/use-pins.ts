/** The pinned answers of a project, as a page has them (FLW-10): it reads them, pins another one and takes one out. Null where the part is off. */
import { createContext, useCallback, useContext, useMemo, useState } from 'react'
import type { StudioNewTryPin, StudioTryPin } from '@nexgile/platform-client'
import { codeOf } from '../../shell/errors'
import { useGap } from '../gaps'
import type { StudioClient } from '../home-store'
import { usePress } from '../meanwhile'
import { useKeptFresh } from '../tests/use-kept'
import { tryProblem } from './words'

export interface PinDesk {
  /** Null while they are read for the first time. */
  pins: readonly StudioTryPin[] | null
  /** Why they could not be read. */
  error: unknown
  again(): void
  mayEdit: boolean
  /** What is on its way: the key of what is pinned, or the id of a pin that is taken out. */
  busy: string | null
  /** Why the last press was refused, and at which place. */
  refused: { at: string; error: unknown } | null
  /** `at`: the place of the button. */
  pin(at: string, body: StudioNewTryPin): Promise<boolean>
  takeOut(at: string, pinId: string): Promise<boolean>
}

export const PinDeskContext = createContext<PinDesk | null>(null)
export const usePinDesk = (): PinDesk | null => useContext(PinDeskContext)

export function usePins(client: StudioClient, params: { orgId: string; projectId: string }, mayEdit: boolean): PinDesk | null {
  const isOn = useGap('flw', params.orgId)
  const read = useCallback((signal: AbortSignal) => client.call('studio.tryPins.list', { params }, { signal }), [client, params])
  const { value, error, again } = useKeptFresh(isOn ? read : null)
  const [busy, setBusy] = useState<string | null>(null)
  const [refused, setRefused] = useState<PinDesk['refused']>(null)
  const press = usePress(tryProblem)
  const send = useCallback(async (at: string, sent: () => Promise<unknown>): Promise<boolean> => {
    const now = press()
    setBusy(at)
    setRefused(null)
    try {
      await sent()
      return true
    } catch (caught) {
      setRefused({ at, error: caught })
      now.failed(caught)
      return false
    } finally {
      setBusy(null)
      again()
    }
  }, [again, press])
  const pin = useCallback<PinDesk['pin']>((at, body) => send(at, () => client.call('studio.tryPins.add', { params, body })), [client, params, send])
  const takeOut = useCallback<PinDesk['takeOut']>((at, pinId) => send(at, async () => {
    try {
      await client.call('studio.tryPins.delete', { params: { ...params, pinId } })
    } catch (caught) {
      // somebody else took it out: that is what the person wants
      if (codeOf(caught) !== 'not_found') throw caught
    }
  }), [client, params, send])
  const pins = value?.pins ?? null
  return useMemo(() => (isOn ? { pins, error, again, mayEdit, busy, refused, pin, takeOut } : null), [isOn, pins, error, again, mayEdit, busy, refused, pin, takeOut])
}
