/** A chart, a table, a document or a page that an agent has made, beside the conversation, or over it where there is no room. The pane itself is that of `@nexgile/ui/sheets`. */
import type { SheetView } from '@nexgile/agent-spec/sheets'
import { type ChangeAnswer, type SheetChange, type SheetHost, SheetPane } from '@nexgile/ui/sheets'
import { type ReactNode, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { addressOf, type Answer, ApiError } from '../../api/client.ts'
import { keyNamed } from '../../i18n/index.ts'
import type { Times } from '../../runs/times.ts'
import { useAnswer, useConsole, useTexts } from '../../state/console.tsx'
import { ErrorNotice } from '../../ui/ErrorNotice.tsx'
import { openDialog } from '../../ui/open-dialog.ts'
import { visible } from '../../ui/outside.ts'
import { separatorFor } from '../../ui/spreadsheet.ts'
import { useIsWide } from '../../ui/use-is-wide.ts'
import type { Opened } from '../held.ts'
import { sheetWords } from '../sheet-words.ts'
import type { OpenSheet } from '../sheets.ts'
import type { Part } from '../talk.ts'

type Whole = Answer<'conversations.sheet'>
type CitedSource = Part<'source'>

export interface SheetPanelProps {
  area: string
  conversation: string
  open: OpenSheet
  /** The person looks at another version, or at other lines of it. */
  onOpen(open: OpenSheet): void
  onClose(): void
  /** Somebody writes in it, so nothing comes in its place. */
  onHold(isHeld: boolean): void
  /** The person has opened it, and goes on there. */
  isByPerson: boolean
  /** There is room for it beside the conversation. */
  isBeside: boolean
  /** The source with this number in the record, as the answer of this message names it. Undefined: it does not. */
  cited(turn: number, receipt: string): CitedSource | undefined
  /** Why the Runtime has not taken a change. Null: this page has no words for it. */
  refusal(error: ApiError): string | null
  onSource(source: Opened, button: HTMLElement): void
  times: Times
  /** Nobody writes in a conversation that has ended. */
  mayChange: boolean
  /** The next version was saved. */
  onChanged(): void
  /** What its versions are called. */
  onVersions(sheet: number, versions: Whole['versions']): void
}

/** On a narrow window the pane comes from below, with its buttons where a thumb is. */
const NARROW = 640

export function SheetPanel(props: SheetPanelProps) {
  const [isLarge, setLarge] = useState(false)
  const isNarrow = !useIsWide(NARROW)
  const id = useId()
  const heading = useRef<HTMLHeadingElement>(null)
  const isOver = isLarge || !props.isBeside
  const room = useRoom()
  useEffect(() => { if (props.isByPerson && !isOver) heading.current?.focus({ preventScroll: true }) }, [props.open.sheet, isOver])
  const pane = (close: () => void): ReactNode => <Pane {...props} key={props.open.sheet} onClose={close} isLarge={isLarge} onLarge={props.isBeside ? setLarge : null} isUnder={isNarrow} headingId={id} heading={heading} />
  if (!isOver)
    return (
      <aside
        ref={room}
        aria-labelledby={id}
        onKeyDown={(event) => { if (event.key === 'Escape' && !event.defaultPrevented) props.onClose() }}
        className="sticky top-16 flex max-h-[calc(100dvh-5rem)] min-w-0 flex-col self-start rounded-xl border border-subtle bg-paper"
      >
        {pane(props.onClose)}
      </aside>
    )
  // out of the large view the way back is the pane beside the conversation
  return <Over key={isLarge ? 'large' : 'over'} id={id} isNarrow={isNarrow} onClose={() => (isLarge && props.isBeside ? setLarge(false) : props.onClose())}>{pane}</Over>
}

/** As high as the window is below its upper edge: beside a short conversation nothing is there to scroll, and the title of the conversation stays in sight. */
function useRoom(): (pane: HTMLElement | null) => void {
  const stop = useRef<(() => void) | null>(null)
  return useCallback((pane) => {
    stop.current?.()
    stop.current = null
    if (pane === null) return
    const measure = (): void => pane.style.setProperty('max-height', `${Math.max(320, window.innerHeight - Math.max(pane.getBoundingClientRect().top, 64) - 24)}px`)
    measure()
    window.addEventListener('scroll', measure, { passive: true })
    window.addEventListener('resize', measure)
    stop.current = () => {
      window.removeEventListener('scroll', measure)
      window.removeEventListener('resize', measure)
    }
  }, [])
}

function Over({ id, isNarrow, onClose, children }: { id: string; isNarrow: boolean; onClose(): void; children(close: () => void): ReactNode }) {
  const { voice } = useConsole()
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => openDialog(dialog.current, voice), [])
  return (
    <dialog
      ref={dialog}
      aria-labelledby={id}
      data-sheet-over=""
      onClose={onClose}
      className={`overflow-hidden border border-subtle bg-paper p-0 text-foreground shadow-elev-3 print:static print:h-auto print:max-h-none print:border-0 print:shadow-none ${isNarrow ? 'mt-auto mb-0 h-[calc(100dvh-3rem)] w-full max-w-none rounded-t-xl' : 'm-auto h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-6xl rounded-xl'}`}
    >
      <div className="flex h-full min-h-0 flex-col print:h-auto">{children(() => dialog.current?.close())}</div>
    </dialog>
  )
}

interface PaneProps extends Omit<SheetPanelProps, 'isByPerson' | 'isBeside'> {
  isLarge: boolean
  onLarge: ((isLarge: boolean) => void) | null
  isUnder: boolean
  headingId: string
  heading: React.RefObject<HTMLHeadingElement>
}

function Pane({ area, conversation, open, onOpen, onClose, onHold, cited, refusal, onSource, times, mayChange, onChanged, onVersions, ...rest }: PaneProps) {
  const texts = useTexts()
  const { t, language } = texts
  const { client, fetchFile, address, voice } = useConsole()
  const { sheet, version, view } = open
  const params = { area, conversation, sheet }
  const { data, error } = useAnswer('conversations.sheet', { params, query: { version } })
  /** The newest list of versions that any answer has had: the one before is not taken away while the next one is on its way. */
  const versions = useRef<Whole['versions']>([])
  if (data && (data.versions.at(-1)?.version ?? 0) >= (versions.current.at(-1)?.version ?? 0)) versions.current = data.versions
  useEffect(() => { if (data) onVersions(sheet, data.versions) }, [data])
  const words = useMemo(() => sheetWords(texts, times.moment), [texts, times])
  const shown = (at: number): string => address.base + addressOf('conversations.sheet_shown', { ...params, version: at })
  const turn = versions.current.find((one) => one.version === version)?.turn ?? 0
  const host: SheetHost = {
    words,
    say: (sentence) => voice.say(sentence, { from: 'sheet' }),
    // without `sandbox` words: no script, no form, no window, and an origin of its own. What it may load, the Runtime says with the page (docs/agents/sheets.md#pages)
    page: (at, title) => <iframe key={at} sandbox="" src={shown(at)} title={title} referrerPolicy="no-referrer" className="size-full border-0" />,
    picture: shown,
    sources: {
      number: (receipt) => cited(turn, receipt)?.number ?? null,
      open: ({ title, receipt }, button) => onSource(cited(turn, receipt!) ?? { kind: 'source', number: null, title, tool: '', receipt: receipt!, document: null }, button),
    },
  }
  /** The same change sent once more is the same request, also when nobody knows whether the first one came. */
  const sent = useRef<{ body: string; key: string } | null>(null)
  const change = async (what: SheetChange): Promise<ChangeAnswer> => {
    const body = JSON.stringify(what)
    if (sent.current?.body !== body) sent.current = { body, key: crypto.randomUUID() }
    try {
      const { version } = await client('conversations.change_sheet', { params, body: what }, { idempotencyKey: sent.current.key })
      sent.current = null
      onChanged()
      return { ok: true, version }
    } catch (failure) {
      if (!(failure instanceof ApiError)) throw failure
      // what is wrong with one cell says more than that something is
      const [wrong] = failure.reason === 'sheet_wrong' ? failure.fields : []
      const key = keyNamed(`sheet.why.${wrong?.code}`)
      return { ok: false, sentence: key ? t(key) : wrong ? visible(wrong.message) : (refusal(failure) ?? t('sheet.notSaved')) }
    }
  }
  const at = useCallback(async (other: number) => (await client('conversations.sheet', { params, query: { version: other } })).content, [client, area, conversation, sheet])
  const isGone = error instanceof ApiError && error.code === 'not_found'
  return (
    <SheetPane
      {...rest}
      id={`${conversation}/${sheet}`}
      versions={versions.current}
      version={version}
      content={isGone ? null : data?.content}
      read={at}
      onVersion={(next) => onOpen({ ...open, version: next })}
      view={view}
      onView={(next: SheetView) => onOpen({ ...open, view: next })}
      host={host}
      separator={separatorFor(language)}
      file={shown}
      made={async (one, as, lines) => {
        try {
          return { ok: true, blob: await fetchFile('conversations.sheet_file', { params: { ...params, version: one }, query: { as, language, ...(Object.keys(lines).length > 0 && { view: JSON.stringify(lines) }) } }) }
        } catch (failure) {
          return { ok: false, sentence: t(failure instanceof ApiError && failure.reason === 'no_printer' ? 'sheet.noPrinter' : 'sheet.notSaved') }
        }
      }}
      copy={async (text) => navigator.clipboard?.writeText(text).then(() => true, () => false) ?? false}
      change={mayChange ? change : null}
      onHold={onHold}
      onClose={onClose}
    >
      {error && !isGone && <ErrorNotice error={error} />}
    </SheetPane>
  )
}
