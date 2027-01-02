/**
 * One workflow, as a picture or as a list, with its search and with everything about the step that is open (STU-4). It only shows. Who uses
 * it keeps which step is open (`step`), so that an address, a finding or another view can open one.
 *
 * The list is the same content with the same functions. It shows by itself where a picture has no room (`PICTURE_WIDTH`), and on paper, which
 * would cut the picture off. What the person has open stays as it is meanwhile, with the words that they are writing in it.
 */
import { forwardRef, useCallback, useEffect, useId, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode, type Ref } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronDown, ChevronUp, List, Maximize, Search, StickyNote, Workflow, ZoomIn, ZoomOut } from 'lucide-react'
import { lookAt, type PackageFiles, type PackageModel } from '@nexgile/agent-spec/files'
import { PACKAGE_LIMITS } from '@nexgile/agent-spec/schema'
import { arrange, findSteps, fitZoom, nameOfStep, nextZoom, pictureOf, pixel, startZoom, ZOOMS, type Finding, type Picture, type PictureStep, type StepMarks } from '@nexgile/agent-picture'
import { formatPercent } from '../../format'
import { usePrinting } from '../../printing'
import { SaidHere } from '../changes/parts'
import { PANEL_BUTTON } from '../edit/panel'
import { useEnoughRoom } from '../enough-room'
import { notNow } from '../not-now'
import { placeNotes, type PlaceOnPicture } from '../notes/model'
import type { CanvasNotes } from '../notes/use-notes'
import { contextOf, factWords, searchText, type OtherTitles } from './facts'
import { Findings } from './Findings'
import { stepNamed } from './linked-place'
import { ListView } from './ListView'
import { PictureView, type InsertPlace } from './PictureView'
import type { Pulling } from './pull'
import { HeldCard, PullContext } from './PullMarks'
import { StepDetails } from './StepDetails'
import { usePull } from './use-pull'

export type CanvasForm = 'picture' | 'list'

/** The form that the person chose last in this browser. Null: by the room. */
const FORM_KEY = 'nexgile.studio.workflowForm'
function chosenForm(): CanvasForm | null {
  try {
    const kept = window.localStorage.getItem(FORM_KEY)
    return kept === 'picture' || kept === 'list' ? kept : null
  } catch {
    return null
  }
}
function keepForm(form: CanvasForm): void {
  try {
    window.localStorage.setItem(FORM_KEY, form)
  } catch {
    // A browser that keeps nothing: the choice holds until the page is left
  }
}

/** After this pause a search shows the step that it found. */
const STOPPED_TYPING_MS = 250

const TOOL = 'inline-flex h-8 items-center justify-center gap-1.5 rounded-md px-2 text-label-sm font-medium hover:bg-fill-hover aria-disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent'

/** A link in the bar, among its tools. */
export const BAR_LINK = `${TOOL} shrink-0 text-accent`

function Tool({ label, onClick, disabled = false, children, ...rest }: { label: string; onClick(): void; disabled?: boolean; children: ReactNode; [data: `data-${string}`]: string }) {
  return <button type="button" aria-label={label} title={label} {...notNow(disabled, onClick)} className={`${TOOL} min-w-8`} {...rest}>{children}</button>
}

/** While a step is pulled, nothing else on the canvas offers itself. A long press is for pulling, and selects no text. */
const PULLED = '[&[data-pulling]_*]:cursor-grabbing [&[data-pulling]_[data-insert]]:invisible [&_[data-step-key]]:select-none [&_[data-step-key]]:[-webkit-touch-callout:none]'

/** What a page that changes the workflow (STU-5) brings along. Without it the canvas only shows. */
export interface CanvasEditing {
  /** The picture of the page, so that both mean the same steps. */
  picture: Picture
  /** In the bar, and below it. */
  tools: ReactNode
  notes: ReactNode
  /** The side page of a step, with its form. The heading gets the focus when it opens. */
  renderStep(step: PictureStep, heading: Ref<HTMLHeadingElement>, onClose: () => void): ReactNode
  /** Another page at the side, instead of the one of a step. */
  aside: ReactNode | null
  /** The places for a new step, each with a "+". */
  places: readonly InsertPlace[]
  onInsert(key: string): void
  onStart(): void
  /** Null: nothing can be moved now. */
  pulling: Pulling | null
  /** Keys and the clipboard, with the step that the person is on. */
  onKeyDown(event: KeyboardEvent, step: PictureStep | null): void
  /** `focused`: where the keyboard is. */
  onCopy(event: ClipboardEvent, focused: Element, step: PictureStep | null): void
  onPaste(event: ClipboardEvent, focused: Element, step: PictureStep | null): void
}
export interface CanvasHandle {
  /** Brings a step into view, by the name that an address has, and with `focus` the keyboard onto it. */
  show(step: string, focus?: boolean): void
}

/** The page at the side: beside the picture, or above it where there is no room. */
export function Aside({ label, isAbove = false, children }: { label: string; isAbove?: boolean; children: ReactNode }) {
  return <aside aria-label={label} className={`min-w-0 border-t border-border bg-raised p-4 min-[50rem]:w-96 min-[80rem]:w-[26rem] min-[50rem]:shrink-0 min-[50rem]:overflow-y-auto min-[50rem]:has-[section[data-sticky-heading]]:scroll-pt-28 min-[50rem]:border-s min-[50rem]:border-t-0 ${isAbove ? 'max-[49.99rem]:order-first max-[49.99rem]:border-t-0 max-[49.99rem]:border-b' : ''}`} data-canvas-aside="">{children}</aside>
}

export interface WorkflowCanvasProps {
  files: PackageFiles
  model: PackageModel
  /** The file of the workflow, `workflows/<id>.yaml`. */
  path: string
  findings: readonly Finding[]
  /** The step that is open, by its id, or by its place when the id does not say which one. */
  step: string | null
  onStep(step: string | null): void
  marks?: StepMarks
  /** At the beginning of the bar, such as the choice of the workflow. */
  children?: ReactNode
  /** Before the choice of the form, for what leads away from the picture. */
  links?: ReactNode
  editing?: CanvasEditing
  /** What people wrote to each other on it (FLW-8), also for who only reads. */
  notes?: CanvasNotes
  /** What the cards say about the projects whose flows are started here. */
  others?: OtherTitles
}

export const WorkflowCanvas = forwardRef<CanvasHandle, WorkflowCanvasProps>(function WorkflowCanvas({ files, model, path, findings, step: wanted, onStep, marks, children, links, editing, notes, others }, handle) {
  const { t } = useTranslation()
  const searchId = useId()
  const content = useMemo(() => lookAt(files, path)?.value, [files, path])
  const given = editing?.picture
  const picture = useMemo(() => given ?? pictureOf(path, content, findings), [given, path, content, findings])
  const context = useMemo(() => contextOf(t, model, picture, files, others), [t, model, picture, files, others])

  const [chosen, setChosen] = useState(chosenForm)
  const hasRoom = useEnoughRoom()
  const isPrinted = usePrinting()
  // A choice for the picture is not one for a phone: there it is made again
  const [onPhone, setOnPhone] = useState<CanvasForm>('list')
  const form = hasRoom ? (chosen ?? 'picture') : onPhone
  const choose = (next: CanvasForm) => {
    if (!hasRoom) return setOnPhone(next)
    setChosen(next)
    keepForm(next)
  }
  const arrangement = useMemo(() => (form === 'picture' ? arrange(picture) : null), [form, picture])
  const shownNotes = notes?.notes
  const withNotes = useMemo(() => (arrangement && shownNotes && shownNotes.length > 0 ? placeNotes(arrangement, picture, shownNotes) : null), [arrangement, picture, shownNotes])

  const open = useMemo(() => stepNamed(picture.steps, wanted), [picture, wanted])

  const root = useRef<HTMLDivElement>(null)
  // By its name: a key is a place, and somebody else can put another step there
  const [activeName, setActiveName] = useState<string | null>(null)
  const active = useMemo(() => picture.steps.find((step) => nameOfStep(picture, step) === activeName)?.key ?? null, [picture, activeName])
  const setActive = useCallback((key: string) => {
    const step = picture.steps.find((one) => one.key === key)
    if (step) setActiveName(nameOfStep(picture, step))
  }, [picture])
  const card = useCallback((key: string) => root.current?.querySelector<HTMLElement>(`[data-step-key="${CSS.escape(key)}"]`), [])
  /** What the search found, until the person stops typing (`onQuery`). */
  const foundSoon = useRef<string | null>(null)
  const show = useCallback((key: string) => {
    foundSoon.current = null
    setActive(key)
    card(key)?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [card, setActive])
  useImperativeHandle(handle, () => ({
    show(name, focus = false) {
      const step = picture.steps.find((one) => nameOfStep(picture, one) === name)
      if (!step) return
      if (focus) card(step.key)?.focus({ preventScroll: true })
      show(step.key)
    },
  }), [picture, card, show])

  // --- One step open -----------------------------------------------------------------------------------------------------------------

  const heading = useRef<HTMLHeadingElement>(null)
  const pressed = useRef(false)
  const openKey = open?.key ?? null
  const openName = open && nameOfStep(picture, open)
  const onPlace = notes?.onPlace ?? null
  const isNoteOpen = Boolean(notes?.aside)
  const onOpen = useCallback((key: string) => {
    const step = picture.steps.find((one) => one.key === key)
    if (!step) return
    setActive(key)
    // Somebody writes a note, and this is what it is about
    if (onPlace) return step.id ? onPlace({ step: step.id }) : undefined
    pressed.current = key !== openKey
    onStep(key === openKey && !isNoteOpen ? null : nameOfStep(picture, step))
  }, [picture, onStep, openKey, setActive, onPlace, isNoteOpen])
  const onFinding = (key: string) => {
    if (key !== openKey) onOpen(key)
    else show(key)
  }
  const close = useCallback(() => {
    if (!open) return
    onStep(null)
    // After the page beside it is gone, the step is where the person was
    card(open.key)?.focus({ preventScroll: true })
  }, [open, onStep, card])
  useLayoutEffect(() => {
    if (openKey === null) return
    show(openKey)
    // In the list it opens below its own button, which keeps the focus
    if (pressed.current && form === 'picture') heading.current?.focus({ preventScroll: true })
    pressed.current = false
    // Not when the step only stands somewhere else, because somebody put another one before it
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openName, form])

  // --- Search ------------------------------------------------------------------------------------------------------------------------

  const words = useMemo(() => new Map(picture.steps.flatMap((step) => {
    const word = marks?.wordOf(step)
    return word ? [[step.key, word] as const] : []
  })), [picture, marks])
  const came = useMemo(() => new Map(picture.steps.flatMap((step) => {
    const said = marks?.cameTo?.(step, factWords(context, step, 'what')) ?? null
    return said === null ? [] : [[step.key, said] as const]
  })), [picture, marks, context])
  const [query, setQuery] = useState('')
  const texts = useMemo(() => new Map(picture.steps.map((step) => [step.key, `${searchText(context, step)} ${words.get(step.key) ?? ''}`])), [picture, context, words])
  const found = useMemo(() => findSteps(texts, query), [texts, query])
  const foundSet = useMemo(() => new Set(found), [found])
  const at = active === null ? -1 : found.indexOf(active)
  const goTo = (by: 1 | -1) => {
    if (found.length === 0) return
    const next = at < 0 ? (by === 1 ? 0 : found.length - 1) : (at + by + found.length) % found.length
    if (foundSoon.current === null) return show(found[next]!)
    foundSoon.current = found[next]!
    setActive(found[next]!)
  }
  const onQuery = (value: string) => {
    setQuery(value)
    const first = findSteps(texts, value)[0]
    foundSoon.current = first ?? null
    if (first) setActive(first)
  }
  // On a small window the page itself scrolls, and the field with it. Safari brings the field back a moment after each letter, so a step
  // that is shown at once would be away again
  useEffect(() => {
    if (foundSoon.current === null) return
    const timer = setTimeout(() => {
      // whoever is on a step by now has gone on with the keyboard or a press, and would lose sight of it
      if (stage.current?.contains(document.activeElement)) foundSoon.current = null
      else if (foundSoon.current !== null) show(foundSoon.current)
    }, STOPPED_TYPING_MS)
    return () => clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query])
  const isSearching = query.trim() !== ''

  // --- Size --------------------------------------------------------------------------------------------------------------------------

  const stage = useRef<HTMLDivElement>(null)
  const [zoom, setZoom] = useState<number | null>(null)
  const [room, setRoom] = useState(0)
  useLayoutEffect(() => setRoom((stage.current?.clientWidth ?? 0) / pixel()), [form, path])
  const shownZoom = zoom ?? (arrangement ? startZoom(arrangement.width, room) : 1)
  useEffect(() => setZoom(null), [path])
  /** The new size after a press, for who does not see it. The wheel and two fingers go through many. */
  const [said, setSaid] = useState('')
  const resize = (to: number) => {
    setZoom(to)
    setSaid(formatPercent(Math.round(to * 100)))
  }
  const fit = () => {
    const box = stage.current?.querySelector('[data-canvas-picture]')
    if (box && arrangement) resize(fitZoom(withNotes ?? arrangement, { width: box.clientWidth / pixel(), height: box.clientHeight / pixel() }))
  }

  // --- Notes -------------------------------------------------------------------------------------------------------------------------

  /** For a new note: the step that is open, or a place that the person sees. */
  const placeInView = (): PlaceOnPicture => {
    if (open?.id) return { step: open.id }
    const box = stage.current?.querySelector('[data-canvas-picture]')
    const sheet = box?.querySelector('[data-canvas-sheet]')
    if (!box || !sheet) return { x: 0, y: 0 }
    const size = shownZoom * pixel()
    const [seen, all] = [box.getBoundingClientRect(), sheet.getBoundingClientRect()]
    return { x: Math.max(0, (seen.left - all.left) / size) + (box.clientWidth / size) * 0.6, y: Math.max(0, (seen.top - all.top) / size) + 40 }
  }

  // --- Pulling a step to another place -----------------------------------------------------------------------------------------------

  const heldCard = useRef<HTMLDivElement>(null)
  const { store: pull, hands } = usePull({ stage, card: heldCard, picture, pulling: editing?.pulling ?? null })

  const activeStep = picture.steps.find(({ key }) => key === active) ?? null
  /** A dialog that this page opened stands outside of it, and has keys of its own. */
  const isHere = (event: { currentTarget: Element; target: EventTarget }) => event.currentTarget.contains(event.target as Node)
  const onKeyDown = (event: KeyboardEvent) => {
    if (!isHere(event)) return
    editing?.onKeyDown(event, activeStep)
    if (event.key !== 'Escape' || event.defaultPrevented) return
    // Let the open picker handle Escape before dismissing the entire panel.
    if (CSS.supports('selector(select:open)') && event.currentTarget.querySelector('select:open')) return
    if (event.target instanceof HTMLInputElement && event.target.id === searchId && isSearching) return onQuery('')
    if (notes?.aside) return notes.onClose()
    close()
  }
  // Where nothing is selected, Firefox sends these two to the page as a whole, and not to the step that has the focus
  useEffect(() => {
    if (!editing) return
    const listen = (then: typeof editing.onCopy) => (event: ClipboardEvent) => {
      const focused = document.activeElement
      if (!event.defaultPrevented && focused && root.current?.contains(focused)) then(event, focused, activeStep)
    }
    const [copy, paste] = [listen(editing.onCopy), listen(editing.onPaste)]
    document.addEventListener('copy', copy)
    document.addEventListener('paste', paste)
    return () => {
      document.removeEventListener('copy', copy)
      document.removeEventListener('paste', paste)
    }
  })
  const details = (step: PictureStep) => editing?.renderStep(step, heading, close) ?? <StepDetails ref={heading} step={step} context={context} files={files} path={path} onClose={close} more={marks?.about(step)} />
  const views = { picture, context, words, came, open: openKey, found: foundSet, onActive: setActive, onOpen, places: editing?.places, onInsert: editing?.onInsert, onStart: editing?.onStart }
  const aside = notes?.aside ?? editing?.aside ?? null

  const bar = notes && (
    <div role="group" aria-label={t('studio.notes.bar')} className="flex shrink-0 flex-wrap items-center justify-center gap-2 bg-sunken px-3 py-2" data-canvas-bar="">
      {notes.files}
      {notes.onNew && <button type="button" onClick={() => notes.onNew!(placeInView())} className={PANEL_BUTTON} data-new-note-open=""><StickyNote aria-hidden="true" className="size-4" />{t('studio.notes.one')}</button>}
    </div>
  )

  return (
    <div
      ref={root} onKeyDown={onKeyDown}
      className="flex min-w-0 flex-1 flex-col min-[50rem]:min-h-0" data-workflow-canvas={picture.id} data-canvas-form={form}
    >
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-2 border-b border-border bg-raised px-3 py-2 sm:px-6">
        {children}
        {editing?.tools}
        {notes?.tool}
        <div role="search" className="relative flex min-w-0 flex-1 basis-44 items-center gap-1 max-sm:order-last max-sm:basis-full">
          <Search aria-hidden="true" className="pointer-events-none absolute start-2.5 size-4 text-secondary" />
          <label htmlFor={searchId} className="sr-only">{t('studio.canvas.search.label')}</label>
          <input
            id={searchId}
            type="search"
            value={query}
            placeholder={t('studio.canvas.search.label')}
            onChange={(event) => onQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
              event.preventDefault()
              goTo(event.shiftKey ? -1 : 1)
            }}
            className="h-9 w-full sm:max-w-80 min-w-0 rounded-lg border border-[color:var(--border-control)] bg-background ps-9 pe-2 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent"
          />
          <p role="status" className="shrink-0 text-label-sm text-secondary" data-search-count="">
            {!isSearching ? '' : found.length === 0 ? t('studio.canvas.search.none') : at < 0 ? t('studio.canvas.search.found', { count: found.length }) : t('studio.canvas.search.at', { at: at + 1, count: found.length })}
          </p>
          {isSearching && found.length > 0 && (
            <>
              <Tool label={t('studio.canvas.search.previous')} onClick={() => goTo(-1)} data-search-previous=""><ChevronUp aria-hidden="true" className="size-4" /></Tool>
              <Tool label={t('studio.canvas.search.next')} onClick={() => goTo(1)} data-search-next=""><ChevronDown aria-hidden="true" className="size-4" /></Tool>
              <Tool label={t('studio.canvas.search.open')} onClick={() => onOpen(found[Math.max(at, 0)]!)} data-search-open="">{t('studio.canvas.search.openShort')}</Tool>
            </>
          )}
        </div>
        {links}
        <div role="group" aria-label={t('studio.canvas.form.label')} className="flex shrink-0 gap-1 rounded-lg border border-border bg-sunken p-0.5">
          {(['picture', 'list'] as const).map((one) => (
            <button key={one} type="button" aria-pressed={form === one} onClick={() => choose(one)} className={`${TOOL} h-7 ${form === one ? 'bg-raised text-accent shadow-lift-1' : ''}`} data-choose-form={one}>
              {one === 'picture' ? <Workflow aria-hidden="true" className="size-4" /> : <List aria-hidden="true" className="size-4" />}
              {one === 'picture' ? t('studio.canvas.form.picture') : t('studio.canvas.form.list')}
            </button>
          ))}
        </div>
        {arrangement && (
          <div role="group" aria-label={t('studio.canvas.size.label')} className="flex shrink-0 items-center rounded-lg border border-border bg-raised p-0.5">
            <Tool label={t('studio.canvas.size.smaller')} disabled={shownZoom <= ZOOMS[0]} onClick={() => resize(nextZoom(shownZoom, -1))} data-zoom-out=""><ZoomOut aria-hidden="true" className="size-4" /></Tool>
            <button type="button" className={`${TOOL} min-w-12`} aria-label={t('studio.canvas.size.full', { size: formatPercent(Math.round(shownZoom * 100)) })} title={t('studio.canvas.size.fullShort')} onClick={() => resize(1)} data-zoom-full="">{formatPercent(Math.round(shownZoom * 100))}</button>
            <Tool label={t('studio.canvas.size.larger')} disabled={shownZoom >= ZOOMS.at(-1)!} onClick={() => resize(nextZoom(shownZoom, 1))} data-zoom-in=""><ZoomIn aria-hidden="true" className="size-4" /></Tool>
            <Tool label={t('studio.canvas.size.fit')} onClick={fit} data-zoom-fit=""><Maximize aria-hidden="true" className="size-4" /></Tool>
            <span role="status" className="sr-only" data-zoom-said="">{said}</span>
          </div>
        )}
      </div>
      {editing?.notes}
      <SaidHere>
        {(picture.leftOut > 0 || content === undefined) && (
          <p className="border-b border-border bg-background px-3 py-2 text-label-sm sm:px-4" data-canvas-note="">
            {content === undefined ? t('studio.canvas.notReadable', { file: path }) : t('studio.canvas.leftOut', { count: picture.leftOut, max: PACKAGE_LIMITS.steps })}
          </p>
        )}
      </SaidHere>
      <Findings findings={findings} picture={picture} onOpen={onFinding} />
      <PullContext.Provider value={pull}>
        <div ref={stage} {...hands} className={`flex min-w-0 flex-1 flex-col min-[50rem]:min-h-0 min-[50rem]:flex-row print:block ${hands ? PULLED : ''}`}>
          {arrangement ? (
            <>
              {isPrinted && <ListView {...views} places={undefined} onInsert={undefined} onStart={undefined} notes={shownNotes} onNote={notes?.onOpen} renderDetails={() => null} />}
              <div className="flex h-[70dvh] min-w-0 flex-col print:hidden min-[50rem]:h-auto min-[50rem]:min-h-0 min-[50rem]:flex-1">
                <PictureView {...views} active={active} arrangement={arrangement} zoom={shownZoom} onZoom={setZoom} notes={withNotes && notes ? { of: withNotes, on: notes } : null} onPlace={onPlace} />
                {bar}
              </div>
              {open && !aside && <Aside label={t('studio.canvas.details')}>{details(open)}</Aside>}
            </>
          ) : (
            <div className="flex min-w-0 flex-1 flex-col min-[50rem]:min-h-0">
              <ListView {...views} notes={shownNotes} onNote={notes?.onOpen} renderDetails={(step) => <div className="min-w-0 rounded-lg border border-[color:var(--border-control)] bg-raised p-3">{details(step)}</div>} />
              {bar}
            </div>
          )}
          {aside && <Aside label={t('studio.edit.aside')} isAbove>{aside}</Aside>}
        </div>
        <HeldCard ref={heldCard} />
      </PullContext.Provider>
    </div>
  )
})
