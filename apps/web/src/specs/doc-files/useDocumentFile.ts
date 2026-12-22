/** A file that is being made (SGN-3), read again until it is ready or failed: soon at first, then every five seconds. */
import { useEffect, useRef, useState } from 'react'
import type { PlatformClient, SpecDocumentFile } from '@nexgile/platform-client'
import { specsProblem, type SpecsProblem } from '../specs-errors'
import { isFinished } from './model'

export const FIRST_LOOK_MS = 700
export const SLOWEST_LOOK_MS = 5_000

/** How long until the next look, after `looks` of them. */
export const waitBefore = (looks: number): number => Math.min(SLOWEST_LOOK_MS, Math.round(FIRST_LOOK_MS * 1.4 ** looks))

export interface DocumentFileState {
  file: SpecDocumentFile | null
  /** Set when the file could not be read and reading stopped; `retry` starts again. */
  problem: SpecsProblem | null
}

export function useDocumentFile(client: Pick<PlatformClient, 'call'>, orgId: string, fileId: string | null, known: SpecDocumentFile | null = null): DocumentFileState & { retry(): void } {
  const [state, setState] = useState<DocumentFileState>({ file: known, problem: null })
  const [round, setRound] = useState(0)
  const start = useRef(known)
  start.current = known

  useEffect(() => {
    const first = start.current && start.current.id === fileId ? start.current : null
    setState({ file: first, problem: null })
    if (!fileId || (first && isFinished(first))) return
    let stopped = false
    let looks = 0
    let timer: ReturnType<typeof setTimeout> | undefined
    const look = async () => {
      try {
        const file = await client.call('specs.documentFiles.get', { params: { orgId, fileId } })
        if (stopped) return
        setState({ file, problem: null })
        if (isFinished(file)) return
      } catch (error) {
        if (stopped) return
        const problem = specsProblem(error)
        // a short interruption: the file is made meanwhile
        if (!problem.retryable || looks > 20) return setState((before) => ({ file: before.file, problem }))
      }
      timer = setTimeout(() => void look(), waitBefore(looks++))
    }
    if (first) timer = setTimeout(() => void look(), waitBefore(looks++))
    else void look()
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [client, orgId, fileId, round])

  return { ...state, retry: () => setRound((n) => n + 1) }
}
