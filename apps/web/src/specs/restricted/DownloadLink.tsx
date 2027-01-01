/**
 * TRC-9: a link to documents as a file (an archive, an earlier version). A press gets the file through the tab's client, which asks
 * first when what is in it rests on restricted sources, and then saves it; a refusal is said below the link instead of as a file. It
 * stays a link with its address: opened in another tab, or before the page's script has loaded, it is the plain download.
 */
import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react'
import { PlatformApiError, type PlatformClient } from '@nexgile/platform-client'
import { saveBlobAs } from '../../settings/audit-export'
import { platform } from '../../shell/platform'
import { plainClick } from '../agent/chat/answer-changes'
import { SpecsProblemNotice } from '../components/parts'
import { fileNameOf } from '../file-name'
import { sayIfHidden } from '../repo/hidden-folder'
import { specsProblem, type SpecsProblem } from '../specs-errors'

export type DownloadClient = Pick<PlatformClient, 'download'>

export interface DownloadLinkProps {
  href: string
  get(client: DownloadClient): Promise<Response>
  /** The file's name when the answer says none. */
  fallback: string
  className: string
  children: ReactNode
  client?: DownloadClient
  save?(blob: Blob, fileName: string): void
  [data: `data-${string}`]: string
}

/** Gets the file through the tab's client, and saves it when it is there whole: one that breaks off is a lost connection. */
export async function saveDownload(get: DownloadLinkProps['get'], fallback: string, client: DownloadClient = platform, save: (blob: Blob, fileName: string) => void = saveBlobAs): Promise<void> {
  const res = await get(client)
  const file = await res.blob().catch((error: unknown) => {
    throw new PlatformApiError({ status: 0, code: 'network', message: `the file broke off (${error instanceof Error ? error.message : 'network error'})` })
  })
  const name = fileNameOf(res.headers.get('content-disposition'), fallback)
  save(file, name)
  await sayIfHidden(file, name).catch(() => {})
}

export function DownloadLink({ href, get, fallback, className, children, client = platform, save = saveBlobAs, ...data }: DownloadLinkProps) {
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const running = useRef(false)
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  const press = async (event: MouseEvent) => {
    if (!plainClick(event)) return
    event.preventDefault()
    if (running.current) return
    running.current = true
    setBusy(true)
    setProblem(null)
    try {
      await saveDownload(get, fallback, client, save)
    } catch (error) {
      if (mounted.current) setProblem(specsProblem(error))
    } finally {
      running.current = false
      if (mounted.current) setBusy(false)
    }
  }

  return (
    <>
      <a href={href} download={fallback} className={className} aria-busy={busy} onClick={(event) => void press(event)} {...data}>{children}</a>
      {/* its words take the width there is and never ask for more: a row that grows with them squeezes what stands beside it */}
      {problem && <div className="basis-full contain-inline-size empty:hidden"><SpecsProblemNotice problem={problem} /></div>}
    </>
  )
}
