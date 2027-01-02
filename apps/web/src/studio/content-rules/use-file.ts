/** The text of a file (SAF-2). Nobody keeps the file: Studio reads it, and answers with its text. */
import { endOf } from '@nexgile/agent-spec/cut'
import { useRef, useState } from 'react'
import { STUDIO_RULE_TRY_LIMITS as L } from '@nexgile/platform-client'
import type { StudioClient } from '../home-store'

export interface TakenFile { name: string; text: string; /** Where each page begins. None: it has no pages, or nobody asked for them. */ starts: readonly number[] }

export function useFile(client: StudioClient, orgId: string, onText: (taken: TakenFile) => void, { withPages = false }: { withPages?: boolean } = {}) {
  const [reading, setReading] = useState<string | null>(null)
  const [error, setError] = useState<unknown>(null)
  const isRunning = useRef(false)
  /** What the page shows when the file was read, and not when it was chosen: somebody can write on meanwhile. */
  const latest = useRef(onText)
  latest.current = onText
  const take = async (file: File) => {
    if (isRunning.current) return
    isRunning.current = true
    setReading(file.name)
    setError(null)
    try {
      if (file.size > L.fileBytes) throw Object.assign(new Error('too large'), { code: 'payload_too_large' })
      const bytes = new Uint8Array(await file.arrayBuffer())
      const { name, text, starts = [] } = await client.call('studio.contentRules.tryFile', { params: { orgId }, query: { name: endOf(file.name, 300), ...(withPages && { pages: 'true' as const }) } }, { rawBody: { contentType: 'application/octet-stream', bytes } })
      latest.current({ name, text, starts })
    } catch (caught) {
      setError(caught)
    }
    isRunning.current = false
    setReading(null)
  }
  return { reading, error, take }
}
