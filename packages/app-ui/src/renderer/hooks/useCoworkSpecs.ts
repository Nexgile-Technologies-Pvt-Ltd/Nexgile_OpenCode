import * as React from 'react'
import { NO_COWORK_SPECS, type CoworkSpecs, type CoworkSpecsFound } from '@nexgile/shared/specs/cowork-specs'
import { hostOffersMethod } from '@/host'

export interface ChatSpecs {
  /** What the chat knows of Specs by itself, for this person; "none" until the answer is there. */
  specs: CoworkSpecs
  /** What "@" finds in them; undefined while the chat knows none. */
  find?: (words: string) => Promise<CoworkSpecsFound[]>
  /** The workspace's own switch. It rejects with the reason when it was not switched. */
  switchOn: (on: boolean) => Promise<void>
}

/**
 * What a chat knows of Specs by itself (CWK-1). It is asked for when the chat opens or gets another folder, when that one is trusted,
 * when the window comes back to the front (a repository may have been connected meanwhile) and when the server says that
 * something changed.
 */
export function useCoworkSpecs(workspaceId: string | null | undefined, sessionId: string | null | undefined, folder: string | null | undefined, isTrusted: boolean | null): ChatSpecs {
  const chat = JSON.stringify([workspaceId, sessionId, folder, isTrusted])
  const [known, setKnown] = React.useState<{ chat: string; specs: CoworkSpecs }>()
  const latest = React.useRef(0)
  const isOffered = !!workspaceId && !!window.electronAPI?.getCoworkSpecs && hostOffersMethod('getCoworkSpecs')

  const show = React.useCallback(async (answer: Promise<CoworkSpecs>) => {
    const asked = ++latest.current
    const specs = await answer
    if (asked === latest.current) setKnown({ chat, specs })
  }, [chat])

  React.useEffect(() => {
    if (!isOffered || !workspaceId) return
    // A read that fails (the connection is away) leaves what is shown: the next one tells
    const read = () => { show(window.electronAPI.getCoworkSpecs(workspaceId, sessionId ?? null)).catch(() => {}) }
    const whenBack = () => { if (document.visibilityState === 'visible') read() }
    read()
    const stop = window.electronAPI.onCoworkSpecsChanged(read)
    document.addEventListener('visibilitychange', whenBack)
    window.addEventListener('focus', whenBack)
    return () => {
      stop()
      document.removeEventListener('visibilitychange', whenBack)
      window.removeEventListener('focus', whenBack)
    }
  }, [isOffered, workspaceId, sessionId, show])

  const specs = isOffered && known?.chat === chat ? known.specs : NO_COWORK_SPECS
  const isOn = specs.state === 'on'
  const find = React.useCallback((words: string) => window.electronAPI.findCoworkSpecs(workspaceId ?? '', sessionId ?? null, words), [workspaceId, sessionId])
  const switchOn = React.useCallback(async (on: boolean) => {
    if (workspaceId) await show(window.electronAPI.setCoworkSpecs(workspaceId, on, sessionId ?? null))
  }, [workspaceId, sessionId, show])
  return { specs, find: isOn ? find : undefined, switchOn }
}
