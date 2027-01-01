/**
 * The page of a published creation in its closed frame (SHW-3): the frame of the separate origin, the policy that lets it reach no network, and `window.nexgile`
 * answered by `PageHost`. While somebody looks at it, the platform is asked every few seconds whether the page is still theirs to see, so that Unpublish ends it
 * for whoever has it open, and what others write into it appears.
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import type { PublishedPage } from '@nexgile/platform-client'
import { capabilityResultMessage, injectCapabilityShim, isArtifactCapability, type OfferedFile, parseCapabilityCall } from '@nexgile/shared/artifacts/capabilities'
import { withArtifactFramePolicy } from '@nexgile/shared/artifacts/frame-policy'
import { themedFrameKey } from '@nexgile/shared/artifacts/frame-theme'
import { IsolatedFrame } from '@nexgile/ui/frames'
import { formatBytes } from '../../format'
import { ensureWebFrames } from '../../host/frames'
import { webCrashReporter } from '../../host/shell-host'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { codeOf, statusOf } from '../../shell/errors'
import { shortName } from '../../shell/display'
import { PageHost, type Visit } from './visit'

/** Unpublish has to end a page that is open within 10 seconds. */
export const LOOK_AGAIN_MS = 7_000

function watchTheme(changed: () => void): () => void {
  const observer = new MutationObserver(changed)
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] })
  return () => observer.disconnect()
}
const themeNow = (): 'light' | 'dark' => (document.documentElement.classList.contains('dark') ? 'dark' : 'light')

/** Hands a file to the browser, which keeps it where the person's downloads go. */
function save(file: OfferedFile): void {
  const bytes = file.base64 === undefined ? file.text ?? '' : Uint8Array.from(atob(file.base64), (c) => c.charCodeAt(0))
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/octet-stream' }))
  const link = document.createElement('a')
  link.href = url
  link.download = file.name
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

export interface PublishedFrameProps {
  visit: Visit
  page: PublishedPage
  html: string
  /** The page is not published any more, or not for this person. */
  onGone(): void
  /** `open` was asked again: another version can be out by now. */
  onSeen(page: PublishedPage): void
  className?: string
}

export function PublishedFrame({ visit, page, html, onGone, onSeen, className = '' }: PublishedFrameProps) {
  const { t } = useTranslation()
  useState(() => ensureWebFrames({ crash: webCrashReporter }))
  const theme = useSyncExternalStore(watchTheme, themeNow, () => 'light' as const)
  const box = useRef<HTMLDivElement>(null)
  const [offered, setOffered] = useState<{ file: OfferedFile; answer(isWanted: boolean): void } | null>(null)
  const calls = useRef({ onGone, onSeen })
  calls.current = { onGone, onSeen }
  const frameOf = useCallback(() => box.current?.querySelector('iframe')?.contentWindow ?? null, [])
  // One for each page that is drawn; what `open` says later reaches it through `look`
  const host = useMemo(() => new PageHost(visit, page, html, {
    tell: (message) => frameOf()?.postMessage(message, '*'),
    offer: (file) => new Promise((resolve) => {
      setOffered({ file, answer: (isWanted) => { setOffered(null); if (isWanted) save(file); resolve(isWanted) } })
    }),
    onGone: () => calls.current.onGone(),
  }), [visit, html]) // eslint-disable-line react-hooks/exhaustive-deps -- `page` changes with each look
  const doc = useMemo(() => withArtifactFramePolicy(injectCapabilityShim(html, page.declares.filter(isArtifactCapability))), [html, page.declares.join(' ')]) // eslint-disable-line react-hooks/exhaustive-deps -- the same names make the same page

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const frame = frameOf()
      // The frame never has an origin of its own
      if (!frame || event.source !== frame || event.origin !== 'null') return
      const call = parseCapabilityCall(event.data)
      if (!call) return
      void host.answer(call.name, call.method, call.args).then((outcome) => { if (frameOf() === frame) frame.postMessage(capabilityResultMessage(call.call, outcome), '*') })
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [frameOf, host])

  useEffect(() => {
    let isOver = false
    let isAsking = false
    const look = async () => {
      if (isOver || isAsking || document.hidden) return
      isAsking = true
      try {
        const answer = await visit.open()
        if (isOver) return
        if (answer.state !== 'open') return calls.current.onGone()
        calls.current.onSeen(answer.page)
        await host.look(answer.page)
      } catch (error) {
        // No answer says nothing about the page; a refusal does
        const status = statusOf(error)
        if (!isOver && (codeOf(error) === 'not_found' || status === 401 || status === 403)) calls.current.onGone()
      } finally {
        isAsking = false
      }
    }
    const timer = setInterval(() => void look(), LOOK_AGAIN_MS)
    const onVisible = () => void look()
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      isOver = true
      clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [host, visit])

  return (
    <div className={`flex min-w-0 flex-col ${className}`} data-published-frame={page.version}>
      {offered && <Offer file={offered.file} onAnswer={offered.answer} />}
      <div ref={box} className="relative min-h-0 flex-1">
        <IsolatedFrame
          key={themedFrameKey(`v${page.version}`, html, theme)}
          title={page.title}
          sandbox="allow-scripts allow-forms"
          scripts
          component="PublishedCreation"
          stateTheme={theme}
          referrerPolicy="no-referrer"
          html={doc}
          className="absolute inset-0 block h-full w-full border-0"
          data-theme={theme}
          style={{ colorScheme: theme }}
        />
      </div>
      <span className="sr-only" role="status">{offered ? t('cloud.published.offer.said', { name: offered.file.name }) : ''}</span>
    </div>
  )
}

/** A page that offers a file: whether the person wants it. The focus goes to the button that saves nothing. */
function Offer({ file, onAnswer }: { file: OfferedFile; onAnswer(isWanted: boolean): void }) {
  const { t, i18n } = useTranslation()
  const id = useId()
  const no = useRef<HTMLButtonElement>(null)
  useEffect(() => { no.current?.focus() }, [])
  return (
    <div
      role="alertdialog" aria-labelledby={id} data-published-offer=""
      className="flex flex-wrap items-center gap-2 border-b border-border bg-background px-3 py-2"
      onKeyDown={(event) => { if (event.key === 'Escape') { event.preventDefault(); onAnswer(false) } }}
    >
      <span id={id} className="min-w-0 flex-1 basis-48 text-label-sm wrap-anywhere">{t('cloud.published.offer.ask', { name: shortName(file.name, 80), size: formatBytes(file.sizeBytes, { locale: i18n.language || 'en' }) })}</span>
      <SecondaryButton ref={no} onClick={() => onAnswer(false)}>{t('cloud.published.offer.no')}</SecondaryButton>
      <PrimaryButton onClick={() => onAnswer(true)} data-published-save="">{t('cloud.published.offer.yes')}</PrimaryButton>
    </div>
  )
}
