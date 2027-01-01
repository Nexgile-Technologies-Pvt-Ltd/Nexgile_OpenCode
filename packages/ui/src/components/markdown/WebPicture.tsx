/**
 * A picture from another server in Markdown. Its address alone can carry away what an agent has read, past the list of servers that a workspace may reach, and
 * fetching it tells that server who reads the text. So it is fetched only after a press, which then holds for every picture from there until the app is closed.
 */
import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { Image as ImageIcon } from 'lucide-react'

const shown = new Set<string>()
const listeners = new Set<() => void>()
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

/** The server that a picture's address leads to. Null: the page's own, or none (`data:`, a file). */
export function otherServerOf(src: string, page = globalThis.location?.href): string | null {
  try {
    const url = new URL(src, page && /^https?:/.test(page) ? page : 'https://page.invalid')
    return /^https?:$/.test(url.protocol) && url.host !== 'page.invalid' && url.origin !== (page && new URL(page).origin) ? url.host : null
  } catch {
    return null
  }
}

/** The server that has to be allowed before the picture is fetched, or null. */
export function useServerToAsk(src: string | undefined): string | null {
  const server = src ? otherServerOf(src) : null
  const isShown = React.useSyncExternalStore(subscribe, () => server === null || shown.has(server), () => server === null)
  return isShown ? null : server
}

export function AskedPicture({ server, alt }: { server: string; alt?: string }) {
  const { t } = useTranslation()
  return (
    <button
      type="button"
      data-web-picture={server}
      title={t('chat.webPictureWhy', { server })}
      className="inline-flex max-w-full cursor-pointer items-center gap-1.5 rounded-sm border border-border px-2 py-1 text-start text-label-sm text-secondary wrap-anywhere hover:bg-foreground/[0.04] hover:text-foreground"
      onClick={event => {
        // `[![Overview](https://…)](page.md)`: the picture, not the link around it
        event.preventDefault()
        event.stopPropagation()
        shown.add(server)
        for (const listener of [...listeners]) listener()
      }}
    >
      <ImageIcon aria-hidden="true" className="size-3.5 shrink-0" />
      <span className="min-w-0">{alt ? t('chat.webPictureNamed', { name: alt, server }) : t('chat.webPicture', { server })}</span>
    </button>
  )
}
