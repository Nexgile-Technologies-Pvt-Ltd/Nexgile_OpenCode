/** Asks the Runtime what would come of an address while somebody writes it, and of a message with it, a moment after the last key. It changes nothing there. */
import { useEffect, useState } from 'react'
import { ApiError } from '../../api/client.ts'
import { useConsole } from '../../state/console.tsx'
import type { AddressValue, Look } from '../form.ts'

const PAUSE_MS = 350
/** After no answer, or a mistake of the Runtime: until it is asked once more. */
const AGAIN_MS = 5000

export interface Looked {
  /** The last answer. Null: there was none yet. */
  look: Look | null
  /** It is the answer to what stands in the form now. */
  isNow: boolean
}
/** What the address is tried with: a line of what arrived, a message that somebody has written, or nothing. */
export type With = { arrival: string } | { body: unknown } | null

/** `value`: undefined as long as there is nothing to ask for. */
export function useLook(area: string, name: string, value: AddressValue | undefined, message: With): Looked {
  const { client } = useConsole()
  const asked = value === undefined ? '' : JSON.stringify({ name, value, ...message })
  const [last, setLast] = useState<{ asked: string; look: Look } | null>(null)
  useEffect(() => {
    if (asked === '') return
    let isOver = false
    let timer: ReturnType<typeof setTimeout>
    const ask = async (): Promise<void> => {
      try {
        const look = await client('event_addresses.look', { params: { area }, body: JSON.parse(asked) as { name: string; value: unknown } })
        if (!isOver) setLast({ asked, look })
      } catch (error) {
        if (!isOver && !(error instanceof ApiError && error.status < 500)) timer = setTimeout(() => void ask(), AGAIN_MS)
      }
    }
    timer = setTimeout(() => void ask(), PAUSE_MS)
    return () => {
      isOver = true
      clearTimeout(timer)
    }
  }, [asked, area, client])
  return { look: asked === '' ? null : (last?.look ?? null), isNow: last !== null && last.asked === asked }
}
