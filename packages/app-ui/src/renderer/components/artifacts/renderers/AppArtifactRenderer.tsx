/**
 * An `app` artifact (ART-68, #310): its built page, drawn as an html page is.
 *
 * An app's content is one TSX module; the server builds it into a self-contained page on save
 * (ART-67) and keeps it beside the version. This renderer reads that page (`artifacts:getPage`)
 * and hands it to `HtmlArtifactRenderer`'s static frame, so the sandbox, the no-network policy,
 * the theme signal, the capability bridge and the form state kept across versions are the same
 * code as for html. The page on screen stays while the next version's page is read, so a new
 * version swaps in place and what the person typed is carried over.
 *
 * Runtime error state: the page's error boundary and its error listeners post
 * `nexgile-app-error/v1` to the frame's parent. A message from this renderer's own frame shows the
 * designed error state above the frame, with the message, **Ask to fix** (the ART-49 Ask to change
 * path, with the error as the selection) and **Run again**. Never on a card.
 *
 * A version with no page (not built, and not buildable again) shows the invalid state with the
 * reason and the source, never a blank frame. The Code view (the TSX) is the viewer's switch.
 */
import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { AlertTriangle, RotateCcw, Sparkles, X } from 'lucide-react'
import { ArtifactState } from '@nexgile/ui/artifacts'
import type { ArtifactRendererProps } from '@nexgile/ui/artifacts/registry'
import { appPageErrorOf, type ArtifactPageResult } from '@nexgile/shared/artifacts/page-types'
import { Button, IconButton } from '@/components/ui/button'
import { useArtifactViewActions } from '../artifact-view-context'
import { useSendAskToChange } from '../ArtifactAskToChange'
import { HtmlArtifactRenderer } from './HtmlArtifactRenderer'

type ShownPage = { key: string; n: number; html: string }
type PageFailure = { key: string; error: string }

/** The page of version `n`, read again when the version changes. The last page read stays until the next arrives. */
function useAppPage(workspaceId: string, artifactId: string, n: number, digest: string): { page: ShownPage | null; failure: PageFailure | null; key: string } {
  const key = `${artifactId}:${n}:${digest}`
  const [page, setPage] = React.useState<ShownPage | null>(null)
  const [failure, setFailure] = React.useState<PageFailure | null>(null)
  React.useEffect(() => {
    if (!workspaceId) return
    let stale = false
    window.electronAPI
      .getArtifactPage(workspaceId, artifactId, n)
      .then((result: ArtifactPageResult) => {
        if (stale) return
        if (result.ok) {
          setPage({ key, n: result.n, html: result.html })
          setFailure(null)
        } else {
          setFailure({ key, error: result.error })
        }
      })
      .catch((error: unknown) => {
        if (!stale) setFailure({ key, error: error instanceof Error ? error.message : String(error) })
      })
    return () => { stale = true }
  }, [workspaceId, artifactId, n, key])
  // Another artifact's page never shows here
  const ownPage = page && page.key.startsWith(`${artifactId}:`) ? page : null
  return { page: ownPage, failure: failure?.key === key ? failure : null, key }
}

export function AppArtifactRenderer(props: ArtifactRendererProps) {
  const { workspaceId, artifact, version, content, theme, surface, isLatest } = props
  const { t } = useTranslation()
  const actions = useArtifactViewActions()
  const { page, failure, key } = useAppPage(workspaceId, artifact.id, version.n, version.digest)
  const boxRef = React.useRef<HTMLDivElement>(null)
  const [runtimeError, setRuntimeError] = React.useState<{ key: string; message: string } | null>(null)
  const [run, setRun] = React.useState(0)
  const [asked, setAsked] = React.useState<string | null>(null)
  const [asking, setAsking] = React.useState(false)
  const sendAsk = useSendAskToChange(workspaceId, artifact.id, actions?.besideSessionId)

  const pageKey = page?.key ?? null
  // A new page or a new run starts with no error
  React.useEffect(() => { setRuntimeError(null) }, [pageKey, run])

  // The page's own frame reports an error: only a message from a frame in this box counts
  const interactive = surface !== 'card'
  React.useEffect(() => {
    if (!interactive || !pageKey) return
    const onMessage = (event: MessageEvent) => {
      const frames = boxRef.current ? Array.from(boxRef.current.querySelectorAll('iframe')) : []
      if (!event.source || !frames.some(frame => frame.contentWindow === event.source)) return
      const message = appPageErrorOf(event.data)
      if (message === null) return
      // The first error is the one to fix: later ones usually follow from it
      setRuntimeError(shown => shown ?? { key: pageKey, message })
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [interactive, pageKey])

  const error = runtimeError && runtimeError.key === pageKey ? runtimeError.message : null
  const canAsk = Boolean(actions?.writable) && isLatest && page?.n === version.n
  const sent = error !== null && asked === `${pageKey}\n${error}`

  const askToFix = React.useCallback(async () => {
    if (!error || !page || asking) return
    setAsking(true)
    try {
      if (await sendAsk(page.n, { kind: 'error', message: error }, t('artifacts.app.askToFixInstruction'))) setAsked(`${page.key}\n${error}`)
    } finally {
      setAsking(false)
    }
  }, [error, page, asking, sendAsk, t])

  if (failure && (!page || page.n !== version.n)) {
    return (
      <ArtifactState
        kind="invalid"
        theme={theme}
        title={t('artifacts.app.noPageTitle')}
        description={t('artifacts.app.noPageDescription')}
        error={failure.error}
        source={content}
      />
    )
  }
  if (!page) return <ArtifactState kind="loading" theme={theme} />

  return (
    <div
      ref={boxRef}
      className="flex h-full min-h-[480px] w-full flex-col"
      data-artifact-app=""
      data-app-page-version={page.n}
      data-app-page-current={page.key === key ? 'true' : 'false'}
      data-app-error={error !== null ? 'true' : undefined}
    >
      {error !== null && interactive && (
        <AppErrorState
          message={error}
          canAsk={canAsk}
          asking={asking}
          sent={sent}
          onAsk={() => void askToFix()}
          onRunAgain={() => setRun(n => n + 1)}
          onDismiss={() => setRuntimeError(null)}
        />
      )}
      <div className="min-h-0 flex-1">
        <HtmlArtifactRenderer
          key={run}
          {...props}
          version={page.n === version.n ? version : { ...version, n: page.n }}
          content={page.html}
          pageRecord={false}
        />
      </div>
    </div>
  )
}

/** The designed runtime error state, above the frame: what the app stopped with, and what to do. */
function AppErrorState({
  message,
  canAsk,
  asking,
  sent,
  onAsk,
  onRunAgain,
  onDismiss,
}: {
  message: string
  canAsk: boolean
  asking: boolean
  sent: boolean
  onAsk: () => void
  onRunAgain: () => void
  onDismiss: () => void
}) {
  const { t } = useTranslation()
  const titleId = React.useId()
  const messageId = React.useId()
  return (
    <section
      role="alert"
      aria-labelledby={titleId}
      aria-describedby={messageId}
      className="m-2 flex shrink-0 items-start gap-2 rounded-md bg-[var(--art-danger-soft)] px-3 py-2 text-[var(--art-ink)]"
      data-testid="artifact-app-error"
    >
      <AlertTriangle className="mt-0.5 size-4 shrink-0 text-[var(--art-danger)]" aria-hidden />
      <div className="min-w-0 flex-1">
        <h2 id={titleId} className="m-0 text-label-sm font-semibold">{t('artifacts.app.errorTitle')}</h2>
        <p id={messageId} className="m-0 mt-0.5 max-h-24 overflow-auto whitespace-pre-wrap break-words font-mono text-[0.75rem] leading-snug" data-testid="artifact-app-error-message">
          {message}
        </p>
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          {canAsk && (
            <Button type="button" variant="secondary" className="h-7 px-2.5 text-label-sm" disabled={asking || sent} onClick={onAsk} data-testid="artifact-app-ask-to-fix">
              <Sparkles aria-hidden /> {sent ? t('artifacts.app.askToFixSent') : t('artifacts.app.askToFix')}
            </Button>
          )}
          <Button type="button" variant="ghost" className="h-7 px-2.5 text-label-sm text-[var(--art-ink)]" onClick={onRunAgain} data-testid="artifact-app-run-again">
            <RotateCcw aria-hidden /> {t('artifacts.app.runAgain')}
          </Button>
        </div>
      </div>
      <IconButton icon={<X />} className="shrink-0 text-[var(--art-ink)]" aria-label={t('artifacts.app.dismissError')} tooltip onClick={onDismiss} />
    </section>
  )
}
