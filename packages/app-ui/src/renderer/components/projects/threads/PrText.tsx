/**
 * PRQ-11: what a pull request says, on its card. The Git host is asked when a person opens it, so the text is the one of now, and nothing
 * of it is kept. **Your template** stands beside a text that has the headings of the team's template. The words are other people's: no HTML
 * of theirs becomes an element, and no picture is loaded from an address that they name.
 */

import * as React from 'react'
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Loader2 } from 'lucide-react'
import { Markdown, MarkdownLinkScope } from '@nexgile/ui'
import { Info_Badge } from '@/components/info/Info_Badge'
import { Button } from '@/components/ui/button'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import type { ShownPrText } from '@nexgile/shared/threads/pr-template'
import { isMergeRequestUrl, requestHostName } from '@nexgile/shared/threads/pull-requests'
import type { ThreadPr } from '@nexgile/shared/threads/types'
import { cleanError } from './thread-pr-action'

const NO_PREVIEWS = new Set(['markdown-preview', 'html-preview', 'pdf-preview', 'image-preview'] as const)

const openAddress = (address: string): void => { if (/^https?:\/\//i.test(address)) void window.electronAPI.openUrl(address) }
/** The card is small: headings as large as its words, and close to what stands under them. */
const SMALL = '[&_:is(h1,h2,h3,h4)]:mt-2.5 [&_:is(h1,h2,h3,h4)]:mb-0 [&_:is(h1,h2,h3,h4)]:text-label [&_:is(p,ul,ol)]:my-1 [&>:first-child]:mt-0 [&>:last-child]:mb-0'

export function PrText({ pr, read }: { pr: Pick<ThreadPr, 'number' | 'url'>; read: () => Promise<ShownPrText> }) {
  const { t } = useTranslation()
  const [shown, setShown] = useState<ShownPrText | { error: string } | null>(null)
  const [isReading, setIsReading] = useState(false)
  const [isOpen, setIsOpen] = useState(false)
  const id = useId()
  // an engine from before PRQ-11 cannot read it
  if (!window.electronAPI.isChannelAvailable(RPC_CHANNELS.threads.GET_PR_TEXT)) return null
  const title = t(isMergeRequestUrl(pr.url) ? 'threads.pr.text.mrTitle' : 'threads.pr.text.title')
  const toggle = async () => {
    if (isOpen) return setIsOpen(false)
    setIsReading(true)
    try {
      setShown(await read())
    } catch (err) {
      setShown({ error: cleanError(err) })
    } finally {
      setIsReading(false)
      setIsOpen(true)
    }
  }
  return (
    <div className="space-y-1.5" data-testid="pr-text">
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        <span className="min-w-0 flex-1 font-medium">{title}</span>
        {isOpen && shown && 'text' in shown && shown.template && (
          <Info_Badge color="success" title={t('threads.pr.text.follows', { template: shown.template })} data-testid="pr-text-template">{t('threads.pr.text.template')}</Info_Badge>
        )}
        <Button size="sm" variant="ghost" disabled={isReading} aria-expanded={isOpen} aria-controls={id} onClick={() => { void toggle() }} data-testid="pr-text-toggle">
          {isReading && <Loader2 className="size-3 animate-spin" aria-hidden="true" />}
          {t(isOpen ? 'threads.pr.text.hide' : 'threads.pr.text.show')}
        </Button>
      </div>
      <div id={id} role="status">{isOpen && shown && <ShownText shown={shown} url={pr.url} title={title} />}</div>
    </div>
  )
}

export function ShownText({ shown, url, title }: { shown: ShownPrText | { error: string }; url: string; title: string }) {
  const { t } = useTranslation()
  if ('error' in shown) return <div className="text-label-sm text-destructive" data-testid="pr-text-error">{t('threads.pr.text.notRead', { reason: shown.error })}</div>
  if (!shown.text) return <div className="text-label-sm text-secondary" data-testid="pr-text-empty">{t('threads.pr.text.empty')}</div>
  return (
    <div className="space-y-1.5">
      <div role="region" tabIndex={0} aria-label={title} className="max-h-96 overflow-auto rounded-md px-2.5 py-2 text-label break-words inset-ring inset-ring-border focus:outline-none focus-visible:ring-1 focus-visible:ring-accent" data-testid="pr-text-body">
        <MarkdownLinkScope onUrlClick={openAddress} picturesAsLinks>
          <Markdown mode="minimal" rawHtml={false} disablePreviewBlocks={NO_PREVIEWS} className={SMALL} lineBreaks>{shown.text}</Markdown>
        </MarkdownLinkScope>
      </div>
      {shown.isCut && <div className="text-label-sm text-secondary">{t('threads.pr.text.cut', { host: requestHostName(url) })}</div>}
    </div>
  )
}
