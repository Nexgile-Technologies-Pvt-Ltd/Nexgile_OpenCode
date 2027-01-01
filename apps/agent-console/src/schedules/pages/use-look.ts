/** Asks the Runtime what would come of a schedule while somebody writes it, a moment after the last key. It changes nothing there. */
import { serverNow } from '@nexgile/ui/server-clock'
import { useEffect, useState } from 'react'
import { ApiError } from '../../api/client.ts'
import { useConsole } from '../../state/console.tsx'
import type { ScheduleValue } from '../form.ts'
import type { Look } from './NextFive.tsx'

const PAUSE_MS = 350
/** After no answer, or a mistake of the Runtime: until it is asked once more. */
const AGAIN_MS = 5000
const DAY_MS = 86_400_000

export interface Looked {
  /** The last answer. Null: there was none yet. */
  look: Look | null
  /** It is the answer to what stands in the form now. */
  isNow: boolean
}

/** `value`: undefined as long as there is nothing to ask for. Null: as the package says. */
export function useLook(area: string, name: string, value: ScheduleValue | null | undefined): Looked {
  const { client } = useConsole()
  const asked = value === undefined ? '' : JSON.stringify([name, value])
  const [last, setLast] = useState<{ asked: string; look: Look } | null>(null)
  useEffect(() => {
    if (asked === '') return
    const [name, value] = JSON.parse(asked) as [string, ScheduleValue | null]
    let isOver = false
    let timer: ReturnType<typeof setTimeout>
    const ask = async (): Promise<void> => {
      try {
        const look = await client('schedules.look', { params: { area }, body: { name, value } })
        if (isOver) return
        setLast({ asked, look })
        // once the first of them is over, there are five others: also on a page that stays open
        const first = look.next[0]
        if (first) timer = setTimeout(() => void ask(), Math.min(Math.max(Date.parse(first.at) - serverNow() + 1000, AGAIN_MS), DAY_MS))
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
