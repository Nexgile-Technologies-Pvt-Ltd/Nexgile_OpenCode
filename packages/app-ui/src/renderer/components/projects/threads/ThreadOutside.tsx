/**
 * DOR-1 (#2306): on the card and in the pane of a thread that somebody started from outside the app: "Started from Slack, in #shop, by Mia
 * Member", the words that came, marked as what they are, and a link back. The words are shown as they were written: no formatting, no
 * links, nothing in them does anything here.
 */
import * as React from 'react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ExternalLink } from 'lucide-react'
import type { ThreadRecord } from '@nexgile/shared/threads/types'
import { Button } from '@/components/ui/button'
import { outsideAddress, threadFromOutside } from '@/lib/from-outside'

/** Longer words are cut to three lines, with Show more. */
const SHORT_CHARS = 200
const SHORT_LINES = 3

export function ThreadOutside({ thread }: { thread: Pick<ThreadRecord, 'outside'> }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const { outside } = thread
  if (!outside) return null
  const started = threadFromOutside(outside)
  const address = outsideAddress(outside.url)
  const text = outside.text.trim()
  const long = text.length > SHORT_CHARS || text.split('\n').length > SHORT_LINES
  return (
    <div className="flex min-w-0 flex-col gap-1.5" data-testid="thread-outside" data-door={outside.door}>
      <span className="break-words text-label-sm text-secondary" data-testid="thread-outside-started">{t(started.key, started.values)}</span>
      {text && (
        <div className="min-w-0 rounded-md px-2.5 py-2 text-label inset-ring inset-ring-border" role="group" aria-label={t('threads.outside.words')} data-testid="thread-outside-words">
          <div className="text-label-sm font-medium text-tertiary">{t('threads.outside.words')}</div>
          <div className={`mt-0.5 whitespace-pre-wrap wrap-anywhere ${long && !open ? 'line-clamp-3' : ''} ${open ? 'max-h-60 overflow-y-auto' : ''}`} dir="auto">{text}</div>
        </div>
      )}
      {(long || address) && (
        <div className="flex flex-wrap items-center gap-2">
          {long && (
            <Button type="button" size="sm" variant="ghost" aria-expanded={open} onClick={() => setOpen(now => !now)} data-testid="thread-outside-more">
              {t(open ? 'threads.pane.showLess' : 'threads.pane.showMore')}
            </Button>
          )}
          {address && (
            <Button type="button" size="sm" variant="link" className="ml-auto" title={address} onClick={() => { void window.electronAPI.openUrl(address) }} data-testid="thread-outside-link">
              {t('threads.outside.whereFrom')}
              <ExternalLink className="size-3" aria-hidden="true" />
            </Button>
          )}
        </div>
      )}
    </div>
  )
}
