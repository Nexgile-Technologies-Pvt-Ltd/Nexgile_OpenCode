/**
 * A chart, a table, a document or a page that an agent of a draft has made, beside the conversation, or over it where there is no room (TLK-1, docs/agents/sheets.md#in-studio).
 * The pane itself is that of `@nexgile/agent-picture/sheets`, as in the Console.
 */
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { type SheetContent, type SheetView, shownPage } from '@nexgile/agent-spec/sheets'
import { type SheetHost, SheetPane } from '@nexgile/agent-picture/sheets'
import type { TrySource, TryTool } from '@nexgile/agent-spec/studio-link'
import { isFocusLost } from '@nexgile/ui/focus-soon'
import { IsolatedFrame } from '@nexgile/ui/frames'
import { activeLanguage } from '../../../format'
import { ensureWebFrames } from '../../../host/frames'
import { webCrashReporter } from '../../../host/shell-host'
import { DIALOG_SURFACE, showDialog } from '../../../settings/components/DialogSections'
import { focusPlace } from '../../../settings/components/focus-place'
import { useMedia } from '../../../specs/hooks/use-media'
import { spreadsheetSeparator } from '../../../specs/spreadsheet'
import { LINK, Problem } from '../../changes/parts'
import { sheetWords } from './sheet-words'
import { TOO_LONG, type VersionHere } from './sheets'
import { type Loaded, type OpenSheet, paneId, type Sheets } from './use-sheets'

export interface SheetPanelProps {
  sheets: Sheets
  chatId: string
  open: OpenSheet
  /** There is room for it beside the conversation. */
  isBeside: boolean
  mayChange: boolean
  /** Its answer is being written, so nothing can be changed by hand. */
  isWriting: boolean
  /** The number of a source in the answers, and the read that found it. */
  cited(receipt: string): { source: TrySource | null; tool: TryTool | null }
  onSource(source: TrySource): void
  onSay(sentence: string): void
}

const NARROW = '(max-width: 40rem)'

export function SheetPanel(props: SheetPanelProps) {
  const { sheets, isBeside, open } = props
  const [isLarge, setLarge] = useState(false)
  const [isPrinted, setPrinted] = useState(false)
  const isUnder = useMedia(NARROW)
  const id = useId()
  const heading = useRef<HTMLHeadingElement>(null)
  const isOver = isLarge || !isBeside
  useEffect(() => { if (sheets.isByPerson && !isOver) heading.current?.focus({ preventScroll: true }) }, [open.model, open.sheet, isOver]) // eslint-disable-line react-hooks/exhaustive-deps -- once for each that is opened
  // what is printed is the window over the page, without the page behind it (index.css)
  useEffect(() => {
    if (!isPrinted) return
    const done = (): void => { setPrinted(false); setLarge(false) }
    window.addEventListener('afterprint', done)
    // the chart has the width of the window first
    const timer = setTimeout(() => window.print(), 300)
    return () => { clearTimeout(timer); window.removeEventListener('afterprint', done) }
  }, [isPrinted])
  const print = (): void => {
    if (isOver) return window.print()
    setLarge(true)
    setPrinted(true)
  }
  const pane = (onClose: () => void): ReactNode => (
    <Pane key={paneId(props.chatId, open)} {...props} isLarge={isLarge} onLarge={isBeside ? setLarge : null} isUnder={isUnder} print={print} onClose={onClose} headingId={id} heading={heading} />
  )
  if (!isOver) {
    return (
      <aside
        aria-labelledby={id} data-chat-sheet="beside" onKeyDown={(event) => { if (event.key === 'Escape' && !event.defaultPrevented) sheets.close() }}
        className="flex min-h-0 min-w-0 flex-col border-border min-[70rem]:w-[min(48%,46rem)] min-[70rem]:shrink-0 min-[70rem]:border-s"
      >
        {pane(sheets.close)}
      </aside>
    )
  }
  // out of the large view the way back is the pane beside the conversation
  const back = isLarge && isBeside ? () => setLarge(false) : sheets.close
  return <Over key={isLarge ? 'large' : 'over'} id={id} isUnder={isUnder} onClose={back}>{pane(back)}</Over>
}

function Over({ id, isUnder, onClose, children }: { id: string; isUnder: boolean; onClose(): void; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const shown = dialog.current
    const opener = focusPlace(isFocusLost() ? null : document.activeElement)
    showDialog(shown)
    return () => { shown?.close(); opener.restore() }
  }, [])
  return createPortal(
    <dialog
      ref={dialog} aria-labelledby={id} data-chat-sheet="over"
      onCancel={(event) => { if (event.target !== event.currentTarget) return; event.preventDefault(); event.stopPropagation(); onClose() }}
      className={`${DIALOG_SURFACE} overflow-hidden ${isUnder ? 'mt-auto mb-0 h-[calc(var(--seen,100dvh)-3rem)] w-full max-w-none rounded-b-none' : 'h-[calc(var(--seen,100dvh)-3rem)] max-w-6xl'}`}
    >
      <div className="flex h-full min-h-0 flex-col text-label print:h-auto">{children}</div>
    </dialog>,
    document.body,
  )
}

interface PaneProps extends SheetPanelProps {
  isLarge: boolean
  onLarge: ((isLarge: boolean) => void) | null
  isUnder: boolean
  print(): void
  onClose(): void
  headingId: string
  heading: RefObject<HTMLHeadingElement>
}

function Pane({ sheets, chatId, open, mayChange, isWriting, cited, onSource, onSay, isBeside: _, ...rest }: PaneProps) {
  const { t } = useTranslation()
  const language = activeLanguage()
  const words = useMemo(() => sheetWords(t, language), [t, language])
  // before the first frame is drawn, which reads where pages are shown
  useState(() => ensureWebFrames({ crash: webCrashReporter }))
  const { versions } = sheets
  const here = versions.find(({ version }) => version === open.version)
  const { loaded, error, again } = useLoaded(sheets, open.model, here)
  const contents = useRef(new Map<number, string>())
  const isPicture = loaded !== undefined && loaded !== null && loaded !== TOO_LONG && loaded.content.kind === 'picture'
  if (isPicture) contents.current.set(open.version, loaded.picture ? `data:${loaded.content.kind === 'picture' ? loaded.content.media : ''};base64,${loaded.picture}` : '')
  const byHand = here && 'byHand' in here.of ? here.of.byHand : null
  const isNewest = here !== undefined && here.version === versions.at(-1)?.version
  const isOnItsWay = versions.some(({ of }) => 'byHand' in of && of.byHand.sentWith !== null)
  const content: SheetContent | null | undefined = loaded === undefined ? undefined : loaded === null || loaded === TOO_LONG ? null : loaded.content
  const host: SheetHost = {
    words,
    say: onSay,
    page: (version, title) => (
      <IsolatedFrame
        key={version} html={content?.kind === 'page' ? shownPage(content.html) : ''} sandbox="" scripts={false} title={title} component="StudioSheet" className="size-full border-0" data-sheet-frame={version}
      />
    ),
    picture: (version) => contents.current.get(version) ?? '',
    sources: {
      number: (receipt) => cited(receipt).source?.number ?? null,
      open: ({ title, receipt }) => {
        const { source, tool } = cited(receipt!)
        onSource(source ?? { number: 0, title, tool: tool ? `${tool.kind}:${tool.id}` : '', key: tool?.key ?? null, document: null })
      },
    },
  }
  return (
    <SheetPane
      {...rest}
      id={paneId(chatId, open)}
      versions={versions}
      version={open.version}
      content={loaded === TOO_LONG ? undefined : content}
      isLost={error !== null || loaded === TOO_LONG}
      read={async (version) => {
        const one = versions.find((other) => other.version === version)
        const other = one ? await sheets.load(open.model, one) : null
        return other === null || other === TOO_LONG ? null : other.content
      }}
      onVersion={(version) => sheets.look({ ...open, version })}
      view={open.view}
      onView={(view: SheetView) => sheets.look({ ...open, view })}
      host={host}
      separator={spreadsheetSeparator()}
      file={(version) => (content?.kind === 'picture' ? (contents.current.get(version) ?? '') || null : null)}
      made={null}
      copy={async (text) => navigator.clipboard?.writeText(text).then(() => true, () => false) ?? false}
      change={mayChange && !isWriting && !isOnItsWay ? async (what) => ({ ok: true, version: sheets.change(what) }) : null}
      onHold={sheets.hold}
    >
      {byHand && (
        <p role="note" className="rounded-md bg-info-tint px-3 py-2 text-label-sm print:hidden" data-sheet-by-hand={byHand.sentWith === null ? 'waits' : 'sent'}>
          {t(byHand.sentWith === null ? 'studio.try.beside.waits' : 'studio.try.beside.sent')}{' '}
          {byHand.sentWith === null && isNewest && <button type="button" onClick={() => { sheets.takeBack(byHand); onSay(t('studio.try.beside.takenBack')) }} className={LINK} data-sheet-take-back="">{t('studio.try.beside.takeBack')}</button>}
        </p>
      )}
      {mayChange && isWriting && <p className="text-label-sm text-secondary print:hidden" data-sheet-not-now="">{t('studio.try.beside.notNow')}</p>}
      {loaded === TOO_LONG && <p role="note" className="rounded-md bg-sunken px-3 py-2" data-sheet-too-long="">{t('studio.try.beside.long')}</p>}
      {error !== null && <Problem error={error} onRetry={again} />}
    </SheetPane>
  )
}

/** Undefined: it is on its way. Null: nobody can read it any more. */
function useLoaded({ load }: Pick<Sheets, 'load'>, model: string | null, one: VersionHere | undefined): { loaded: Loaded | undefined; error: unknown; again(): void } {
  const [round, setRound] = useState(0)
  const key = one ? `${one.version} ${'byHand' in one.of ? one.of.byHand.at : one.of.tryId} ${round}` : null
  const [found, setFound] = useState<{ key: string | null; loaded?: Loaded; error: unknown }>({ key: null, error: null })
  useEffect(() => {
    if (!one) return
    let isGone = false
    load(model, one).then((loaded) => { if (!isGone) setFound({ key, loaded, error: null }) }, (error: unknown) => { if (!isGone) setFound({ key, error }) })
    return () => { isGone = true }
  }, [key]) // eslint-disable-line react-hooks/exhaustive-deps -- a version never changes
  const isHere = found.key === key && key !== null
  return { loaded: isHere ? found.loaded : undefined, error: isHere ? found.error : null, again: () => setRound((now) => now + 1) }
}
