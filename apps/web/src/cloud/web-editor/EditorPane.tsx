/**
 * SHW-6: the panel with the editor in the browser: what it needs before the start, the start, the editor itself in a frame, and below it what came along.
 *
 * The frame has the editor's own address (`previews` of the platform), so what runs in it reaches neither this page nor its sign-in. It is loaded when
 * somebody opens it, with its words (`COWORK_BOUNDARIES` of `build/locale-split.ts`).
 */
import { useEffect, useId, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft, ExternalLink, Maximize2, Minimize2, MoreHorizontal, X } from 'lucide-react'
import { isFocusLost } from '@nexgile/ui/focus-soon'
import { Spinner } from '@nexgile/ui/loading-indicator'
import { WEB_EDITOR_MEMORY_MB, type WebEditorStatus } from '@nexgile/platform-client'
import { Button, IconButton } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuTrigger, StyledDropdownMenuContent, StyledDropdownMenuItem } from '@/components/ui/styled-dropdown'
import { ConfirmDialog } from '../../settings/components/ConfirmDialog'
import { type EditorStore, useEditor } from './editor-store'
import { useThemeHere } from './page-theme'
import { PANE_LEAST, widest } from './pane-width'
import { comesAlong, factsOf, notHere, problemKey, storeName } from './editor-words'

/** What the page of the editor may do. It is code of its extensions too, and it is at an address of its own. */
const SANDBOX = 'allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-downloads allow-modals allow-pointer-lock'
const MAY = 'clipboard-read; clipboard-write; fullscreen'
const STEP = 32

export interface EditorPaneProps {
  store: EditorStore
  networkPath: string | null
  /** `beside` the app, `wide`: over it because the person wants so, `narrow`: over it because there is no room for both. */
  layout: 'beside' | 'wide' | 'narrow'
  room: number
  width: number
  onResize(to: number): void
  onWide(isWide: boolean): void
}

export default function EditorPane({ store, networkPath, layout, room, width, onResize, onWide }: EditorPaneProps) {
  const { t } = useTranslation()
  const id = useId()
  const { isOpen, face, status, tookMs, frame, isOver, problem, focus, isAside } = useEditor(store)
  const view = useRef<HTMLIFrameElement>(null)
  const title = useRef<HTMLHeadingElement>(null)
  const [hasNoTab, setNoTab] = useState(false)
  const [forgets, setForgets] = useState<'asks' | 'done' | null>(null)

  useEffect(() => {
    const listen = (event: MessageEvent) => { store.heard(event) }
    window.addEventListener('message', listen)
    return () => { window.removeEventListener('message', listen) }
  }, [store])

  // The keyboard goes where the store says, once a menu that asked for it has closed and given the focus back
  useEffect(() => {
    if (isAside) return
    const timer = setTimeout(() => { (focus.to === 'frame' && view.current ? view.current : title.current)?.focus({ preventScroll: true }) }, 0)
    return () => { clearTimeout(timer) }
  }, [focus, isAside])

  const theme = useThemeHere()
  const isShown = face === 'shows'
  useEffect(() => {
    if (isShown && frame) view.current?.contentWindow?.postMessage({ nexgile: 'web-editor', theme }, frame.origin)
  }, [theme, isShown, frame])
  // A new page of an editor that had the keyboard: it gets it back, when nothing else has it
  const wantsKeys = focus.to === 'frame' && !isAside
  useEffect(() => {
    if (isShown && wantsKeys && isFocusLost()) view.current?.focus({ preventScroll: true })
  }, [isShown, frame, wantsKeys])
  // Its page writes at once what it would write within the next minute. It is closed then: the next one is a new page
  useEffect(() => {
    if (!isOpen && frame) view.current?.contentWindow?.postMessage({ nexgile: 'web-editor', state: 'closes' }, frame.origin)
  }, [isOpen, frame])

  const openTab = () => { void store.inOwnTab().then((isThere) => { setNoTab(!isThere) }) }
  const close = () => { void store.close() }
  const canHaveTab = face === 'shows' || face === 'waits'
  const facts = isOver ? '' : factsOf({ face, status, tookMs }, t)
  const said = isOver ? '' : face === 'shows' ? t('cloud.webEditor.isOpen') : face === 'waits' ? waitWords(status, t) : ''

  return (
    <section aria-labelledby={`${id}-title`} className="flex h-full min-w-0 flex-col font-sans text-foreground" data-web-editor="" data-face={face}
      onKeyDown={(event) => {
        // A menu or a dialog of this panel takes its own
        if (event.key !== 'Escape' || event.defaultPrevented || face === 'shows' || !event.currentTarget.contains(event.target as Node)) return
        event.preventDefault()
        close()
      }}
    >
      {layout === 'beside' && <Edge room={room} width={width} onResize={onResize} />}
      <header className="flex min-h-11 shrink-0 items-center gap-1 border-b border-subtle pl-4 pr-2">
        {layout === 'narrow' && (
          <IconButton size="lg" className="-ml-3" icon={<ArrowLeft aria-hidden className="rtl:rotate-180" />} aria-label={t('cloud.webEditor.back')} title={t('cloud.webEditor.back')} onClick={() => { store.setAside(true) }} />
        )}
        <h2 id={`${id}-title`} ref={title} tabIndex={-1} className="min-w-0 flex-1 truncate rounded-sm text-label font-semibold outline-none focus-visible:ring-2 focus-visible:ring-accent">{t('cloud.webEditor.title')}</h2>
        {facts && <span className="shrink-0 text-label-sm tabular-nums text-secondary" data-editor-facts="">{facts}</span>}
        {canHaveTab && layout !== 'narrow' && (
          <IconButton icon={<ExternalLink aria-hidden />} aria-label={t('cloud.webEditor.ownTab')} title={t('cloud.webEditor.ownTab')} onClick={openTab} />
        )}
        {layout !== 'narrow' && (
          <IconButton
            icon={layout === 'wide' ? <Minimize2 aria-hidden /> : <Maximize2 aria-hidden />}
            aria-label={t(layout === 'wide' ? 'cloud.webEditor.smaller' : 'cloud.webEditor.larger')}
            title={t(layout === 'wide' ? 'cloud.webEditor.smaller' : 'cloud.webEditor.larger')}
            onClick={() => { onWide(layout !== 'wide') }}
          />
        )}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <IconButton size={layout === 'narrow' ? 'lg' : 'md'} icon={<MoreHorizontal aria-hidden />} aria-label={t('cloud.webEditor.more')} title={t('cloud.webEditor.more')} />
          </DropdownMenuTrigger>
          <StyledDropdownMenuContent align="end">
            {canHaveTab && layout === 'narrow' && <StyledDropdownMenuItem onSelect={openTab}>{t('cloud.webEditor.ownTab')}</StyledDropdownMenuItem>}
            <StyledDropdownMenuItem onSelect={() => { setForgets('asks') }}>{t('cloud.webEditor.forget.menu')}</StyledDropdownMenuItem>
          </StyledDropdownMenuContent>
        </DropdownMenu>
        <IconButton size={layout === 'narrow' ? 'lg' : 'md'} icon={<X aria-hidden />} aria-label={t('cloud.webEditor.close')} title={t('cloud.webEditor.close')} onClick={close} />
      </header>
      <p role="status" className="sr-only">{said}</p>
      {hasNoTab && <p role="alert" className="border-b border-subtle px-4 py-2 text-label-sm text-destructive">{t('cloud.webEditor.noTab')}</p>}
      {forgets === 'done' && <p role="status" className="border-b border-subtle px-4 py-2 text-label-sm text-secondary">{t('cloud.webEditor.forget.done')}</p>}
      {forgets === 'asks' && (
        <ConfirmDialog
          danger
          title={t('cloud.webEditor.forget.title')}
          description={t('cloud.webEditor.forget.text')}
          confirmLabel={t('cloud.webEditor.forget.confirm')}
          busyLabel={t('cloud.webEditor.forget.busy')}
          onConfirm={async () => {
            await store.forget()
            setForgets('done')
          }}
          onClose={() => { setForgets(null) }}
        />
      )}
      {isOver && (
        <div role="alert" className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-subtle bg-info-tint px-4 py-2 text-label-sm" data-editor-over="">
          <p className="min-w-48 flex-1">{t('cloud.webEditor.over.text')}</p>
          <Button size="sm" className="max-sm:min-h-11" onClick={() => { void store.start() }}>{t('cloud.webEditor.over.again')}</Button>
        </div>
      )}
      <div className="relative min-h-0 flex-1 p-2">
        {frame && (
          <iframe
            key={frame.id}
            ref={view}
            src={frame.url}
            title={t('cloud.webEditor.frame')}
            aria-describedby={`${id}-keys`}
            allow={MAY}
            sandbox={SANDBOX}
            className={`h-full w-full rounded-lg border border-subtle ${face === 'shows' ? '' : 'invisible'}`}
          />
        )}
        <p id={`${id}-keys`} hidden>{t('cloud.webEditor.keys')}</p>
        {face !== 'shows' && (
          <div className="absolute inset-0 overflow-y-auto p-6">
            <div className="mx-auto flex min-h-full max-w-md flex-col items-start justify-center gap-3 text-label">
              {face === 'waits' && <Waits status={status} />}
              {face === 'asks' && status && (
                <>
                  <h3 className="text-label-lg font-semibold">{t('cloud.webEditor.needs.title', { mb: WEB_EDITOR_MEMORY_MB })}</h3>
                  <p className="text-secondary">{t('cloud.webEditor.needs.text', { gb: Math.round((status.workspaceMemoryMb ?? 0) / 102.4) / 10 })}</p>
                  {status.fetchMb !== null && <p className="text-secondary">{t('cloud.webEditor.needs.fetch', { mb: status.fetchMb })}</p>}
                  <Row>
                    <Button onClick={() => { void store.start() }}>{t('cloud.webEditor.start')}</Button>
                    <Button variant="secondary" onClick={close}>{t('cloud.webEditor.notNow')}</Button>
                  </Row>
                </>
              )}
              {face === 'apart' && (
                <>
                  <h3 className="text-label-lg font-semibold">{t('cloud.webEditor.apart.title')}</h3>
                  <p className="text-secondary">{t('cloud.webEditor.apart.text')}</p>
                  <Row><Button onClick={openTab}><ExternalLink aria-hidden />{t('cloud.webEditor.ownTab')}</Button></Row>
                </>
              )}
              {face === 'failed' && problem !== null && (
                <>
                  <div role="alert" className="flex flex-col gap-3" data-editor-problem={problem}>
                    <h3 className="text-label-lg font-semibold">{t('cloud.webEditor.failed')}</h3>
                    <p className="text-secondary">{t(problemKey(problem))}</p>
                  </div>
                  {status?.detail && <p className="wrap-anywhere rounded-md bg-foreground/[0.04] px-2 py-1 font-mono text-caption text-secondary">{status.detail}</p>}
                  <Row><Button onClick={() => { void store.start() }}>{t('cloud.common.tryAgain')}</Button></Row>
                </>
              )}
            </div>
          </div>
        )}
      </div>
      {face === 'shows' && !isOver && status && <Below status={status} networkPath={networkPath} />}
    </section>
  )
}

const Row = ({ children }: { children: ReactNode }) => <div className="flex flex-wrap gap-2 pt-1 [&>button]:max-sm:min-h-11">{children}</div>

type Words = ReturnType<typeof useTranslation>['t']
const waitWords = (status: WebEditorStatus | null, t: Words): string => t(status?.phase === 'fetching' ? 'cloud.webEditor.fetches' : 'cloud.webEditor.starts')

function Waits({ status }: { status: WebEditorStatus | null }) {
  const { t } = useTranslation()
  const percent = status?.phase === 'fetching' ? (status.percent ?? 0) : null
  return (
    <>
      <p className="flex items-center gap-2 font-semibold"><Spinner className="text-label" />{waitWords(status, t)}</p>
      {percent !== null && (
        <>
          <div role="progressbar" aria-label={t('cloud.webEditor.fetches')} aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100} className="h-1.5 w-full overflow-hidden rounded-full bg-foreground/10">
            <div className="h-full rounded-full bg-accent-solid" style={{ width: `${percent}%` }} />
          </div>
          <p className="text-secondary">{t('cloud.webEditor.fetchesOnce', { percent })}</p>
        </>
      )}
      <p className="text-label-sm text-secondary">{t('cloud.webEditor.keys')}</p>
    </>
  )
}

/** What came along, and the store of the extensions. */
function Below({ status, networkPath }: { status: WebEditorStatus; networkPath: string | null }) {
  const { t } = useTranslation()
  const { store, storeHost, extensions } = status
  const missing = notHere(extensions)
  const names = extensions.filter((one) => !one.isMissing).map((one) => one.name).join(', ')
  return (
    <footer className="flex shrink-0 flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 px-3 pb-2 text-label-sm text-secondary" data-editor-below="">
      <p className="wrap-anywhere">
        {status.settings === 'too_large' ? t('cloud.webEditor.tooLarge') : comesAlong(extensions, t)}{' '}
        {store === 'not_allowed' ? t('cloud.webEditor.store.notAllowed', { host: storeHost }) : store === 'away' ? t('cloud.webEditor.store.away', { name: storeName(storeHost) }) : t('cloud.webEditor.store.is', { name: storeName(storeHost) })}
        {store === 'not_allowed' && networkPath && <>{' '}<a href={networkPath} className="font-medium text-accent underline-offset-4 hover:underline">{t('cloud.webEditor.store.allow')}</a></>}
        {missing !== '' && <>{' '}{t('cloud.webEditor.missing', { names: missing })}</>}
      </p>
      {names !== '' && <p className="min-w-0 max-w-full truncate" title={names} data-editor-extensions="">{names}</p>}
    </footer>
  )
}

/** The edge towards the app: drag it, or use the arrow keys. The pointer is held, because the frame would take it. */
function Edge({ room, width, onResize }: { room: number; width: number; onResize(to: number): void }) {
  const { t } = useTranslation()
  const from = useRef<{ x: number; width: number } | null>(null)
  const [isHeld, setHeld] = useState(false)
  const end = () => {
    from.current = null
    setHeld(false)
  }
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={t('cloud.webEditor.resize')}
      aria-valuenow={width}
      aria-valuemin={PANE_LEAST}
      aria-valuemax={widest(room)}
      tabIndex={0}
      className={`absolute inset-y-0 -left-1 z-20 w-2 cursor-col-resize touch-none outline-none hover:bg-accent/30 focus-visible:bg-accent ${isHeld ? 'bg-accent/30' : ''}`}
      onPointerDown={(event: PointerEvent<HTMLDivElement>) => {
        event.preventDefault()
        event.currentTarget.setPointerCapture(event.pointerId)
        from.current = { x: event.clientX, width }
        setHeld(true)
      }}
      onPointerMove={(event) => { if (from.current) onResize(from.current.width + from.current.x - event.clientX) }}
      onPointerUp={end}
      onPointerCancel={end}
      onKeyDown={(event: KeyboardEvent) => {
        const to = { ArrowLeft: width + STEP, ArrowRight: width - STEP, Home: PANE_LEAST, End: widest(room) }[event.key]
        if (to === undefined) return
        event.preventDefault()
        onResize(to)
      }}
    />
  )
}
