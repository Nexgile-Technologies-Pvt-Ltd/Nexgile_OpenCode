/**
 * One workflow, as a picture or as a list, with its search and with everything about the step that is open (STU-4). It only shows. Who uses
 * it keeps which step is open (`step`), so that an address, a finding or another view can open one.
 *
 * The list is the same content with the same functions. It shows by itself where a picture has no room (`PICTURE_WIDTH`).
 */
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronDown, ChevronUp, List, Maximize, Workflow, ZoomIn, ZoomOut } from 'lucide-react'
import { lookAt, type PackageFiles, type PackageModel } from '@nexgile/agent-spec/files'
import { PACKAGE_LIMITS } from '@nexgile/agent-spec/schema'
import { formatPercent, lowerCase } from '../../format'
import { arrange } from './arrange'
import { searchText, titlesOf, type Context } from './facts'
import { Findings } from './Findings'
import { ListView } from './ListView'
import { pictureOf, type Finding, type PictureStep, type StepMarks } from './picture'
import { PictureView } from './PictureView'
import { StepDetails } from './StepDetails'
import { findSteps, fitZoom, nextZoom, PICTURE_WIDTH, pixel, startZoom, ZOOMS } from './view-model'

export type CanvasForm = 'picture' | 'list'

const ENOUGH_ROOM = `(min-width: ${PICTURE_WIDTH})`
function useEnoughRoom(): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const query = window.matchMedia(ENOUGH_ROOM)
      query.addEventListener('change', onChange)
      return () => query.removeEventListener('change', onChange)
    },
    () => window.matchMedia(ENOUGH_ROOM).matches,
    () => false,
  )
}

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

const TOOL = 'inline-flex h-8 items-center justify-center gap-1.5 rounded-md px-2 text-label-sm font-medium text-foreground hover:bg-fill-hover disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent'

function Tool({ label, onClick, disabled, children, ...rest }: { label: string; onClick(): void; disabled?: boolean; children: ReactNode; [data: `data-${string}`]: string }) {
  return <button type="button" aria-label={label} title={label} onClick={onClick} disabled={disabled} className={`${TOOL} min-w-8`} {...rest}>{children}</button>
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
}

export function WorkflowCanvas({ files, model, path, findings, step: wanted, onStep, marks, children }: WorkflowCanvasProps) {
  const { t } = useTranslation()
  const searchId = useId()
  const content = useMemo(() => lookAt(files, path)?.value, [files, path])
  const picture = useMemo(() => pictureOf(path, content, findings), [path, content, findings])
  const context = useMemo<Context>(() => ({ t, model, titles: titlesOf(picture) }), [t, model, picture])

  const [chosen, setChosen] = useState(chosenForm)
  const hasRoom = useEnoughRoom()
  // A choice for the picture is not one for a phone: there it is made again
  const [onPhone, setOnPhone] = useState<CanvasForm>('list')
  const form = hasRoom ? (chosen ?? 'picture') : onPhone
  const choose = (next: CanvasForm) => {
    if (!hasRoom) return setOnPhone(next)
    setChosen(next)
    keepForm(next)
  }
  const arrangement = useMemo(() => (form === 'picture' ? arrange(picture) : null), [form, picture])

  const open = useMemo(() => {
    if (wanted === null) return null
    const same = picture.steps.filter(({ id }) => id === wanted)
    return (same.length === 1 ? same[0] : picture.steps.find(({ key }) => key === wanted)) ?? null
  }, [picture, wanted])
  const nameOf = useCallback((step: PictureStep) => (step.id && picture.steps.filter(({ id }) => id === step.id).length === 1 ? step.id : step.key), [picture])

  const root = useRef<HTMLDivElement>(null)
  const [active, setActive] = useState<string | null>(null)
  const card = useCallback((key: string) => root.current?.querySelector<HTMLElement>(`[data-step-key="${CSS.escape(key)}"]`), [])
  const show = useCallback((key: string) => {
    setActive(key)
    card(key)?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [card])

  // --- One step open -----------------------------------------------------------------------------------------------------------------

  const heading = useRef<HTMLHeadingElement>(null)
  const pressed = useRef(false)
  const openKey = open?.key ?? null
  const onOpen = useCallback((key: string) => {
    const step = picture.steps.find((one) => one.key === key)
    if (!step) return
    setActive(key)
    pressed.current = true
    onStep(key === openKey ? null : nameOf(step))
  }, [picture, nameOf, onStep, openKey])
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
  }, [openKey, form, show])

  // --- Search ------------------------------------------------------------------------------------------------------------------------

  const words = useMemo(() => new Map(picture.steps.flatMap((step) => {
    const word = marks?.wordOf(step)
    return word ? [[step.key, word] as const] : []
  })), [picture, marks])
  const [query, setQuery] = useState('')
  const texts = useMemo(() => new Map(picture.steps.map((step) => [step.key, `${searchText(context, step)} ${lowerCase(words.get(step.key) ?? '')}`])), [picture, context, words])
  const found = useMemo(() => findSteps(texts, query), [texts, query])
  const foundSet = useMemo(() => new Set(found), [found])
  const at = active === null ? -1 : found.indexOf(active)
  const goTo = (by: 1 | -1) => {
    if (found.length === 0) return
    const next = at < 0 ? (by === 1 ? 0 : found.length - 1) : (at + by + found.length) % found.length
    show(found[next]!)
  }
  const onQuery = (value: string) => {
    setQuery(value)
    const first = findSteps(texts, value)[0]
    if (first) show(first)
  }
  const isSearching = query.trim() !== ''

  // --- Size --------------------------------------------------------------------------------------------------------------------------

  const stage = useRef<HTMLDivElement>(null)
  const [zoom, setZoom] = useState<number | null>(null)
  const [room, setRoom] = useState(0)
  useLayoutEffect(() => setRoom((stage.current?.clientWidth ?? 0) / pixel()), [form, path])
  const shownZoom = zoom ?? (arrangement ? startZoom(arrangement.width, room) : 1)
  useEffect(() => setZoom(null), [path])
  const fit = () => {
    const box = stage.current?.querySelector('[data-canvas-picture]')
    if (box && arrangement) setZoom(fitZoom(arrangement, { width: box.clientWidth / pixel(), height: box.clientHeight / pixel() }))
  }

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Escape' || event.defaultPrevented) return
    if (event.target instanceof HTMLInputElement && isSearching) return setQuery('')
    close()
  }
  const details = (step: PictureStep) => <StepDetails ref={heading} step={step} context={context} files={files} path={path} onClose={close} more={marks?.about(step)} />
  const views = { picture, context, words, open: openKey, found: foundSet, onActive: setActive, onOpen }

  return (
    <div ref={root} onKeyDown={onKeyDown} className="flex min-w-0 flex-1 flex-col min-[50rem]:min-h-0" data-workflow-canvas={picture.id} data-canvas-form={form}>
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 border-b border-border bg-background px-3 py-2 sm:px-4">
        {children}
        <div role="search" className="flex min-w-0 flex-1 basis-56 items-center gap-1">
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
            className="h-8 w-full max-w-72 min-w-0 rounded-md border border-[color:var(--border-control)] bg-background px-2 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent"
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
        <div role="group" aria-label={t('studio.canvas.form.label')} className="flex shrink-0 rounded-md border border-border p-0.5">
          {(['picture', 'list'] as const).map((one) => (
            <button key={one} type="button" aria-pressed={form === one} onClick={() => choose(one)} className={`${TOOL} h-7 ${form === one ? 'bg-fill-selected' : ''}`} data-choose-form={one}>
              {one === 'picture' ? <Workflow aria-hidden="true" className="size-4" /> : <List aria-hidden="true" className="size-4" />}
              {one === 'picture' ? t('studio.canvas.form.picture') : t('studio.canvas.form.list')}
            </button>
          ))}
        </div>
        {arrangement && (
          <div role="group" aria-label={t('studio.canvas.size.label')} className="flex shrink-0 items-center">
            <Tool label={t('studio.canvas.size.smaller')} disabled={shownZoom <= ZOOMS[0]} onClick={() => setZoom(nextZoom(shownZoom, -1))} data-zoom-out=""><ZoomOut aria-hidden="true" className="size-4" /></Tool>
            <button type="button" className={`${TOOL} min-w-12`} aria-label={t('studio.canvas.size.full', { size: formatPercent(Math.round(shownZoom * 100)) })} title={t('studio.canvas.size.fullShort')} onClick={() => setZoom(1)} data-zoom-full="">{formatPercent(Math.round(shownZoom * 100))}</button>
            <Tool label={t('studio.canvas.size.larger')} disabled={shownZoom >= ZOOMS.at(-1)!} onClick={() => setZoom(nextZoom(shownZoom, 1))} data-zoom-in=""><ZoomIn aria-hidden="true" className="size-4" /></Tool>
            <Tool label={t('studio.canvas.size.fit')} onClick={fit} data-zoom-fit=""><Maximize aria-hidden="true" className="size-4" /></Tool>
          </div>
        )}
      </div>
      {(picture.leftOut > 0 || content === undefined) && (
        <p role="status" className="border-b border-border bg-background px-3 py-2 text-label-sm sm:px-4" data-canvas-note="">
          {content === undefined ? t('studio.canvas.notReadable', { file: path }) : t('studio.canvas.leftOut', { count: picture.leftOut, max: PACKAGE_LIMITS.steps })}
        </p>
      )}
      <Findings findings={findings} picture={picture} onOpen={onFinding} />
      <div ref={stage} className="flex min-w-0 flex-1 flex-col min-[50rem]:min-h-0 min-[50rem]:flex-row">
        {arrangement ? (
          <>
            <div className="flex h-[70dvh] min-w-0 flex-col min-[50rem]:h-auto min-[50rem]:min-h-0 min-[50rem]:flex-1">
              <PictureView {...views} active={active} arrangement={arrangement} zoom={shownZoom} onZoom={setZoom} />
            </div>
            {open && (
              <aside aria-label={t('studio.canvas.details')} className="min-w-0 border-t border-border bg-raised p-4 min-[50rem]:w-96 min-[50rem]:shrink-0 min-[50rem]:overflow-y-auto min-[50rem]:border-s min-[50rem]:border-t-0" data-canvas-aside="">
                {details(open)}
              </aside>
            )}
          </>
        ) : (
          <ListView {...views} renderDetails={(step) => <div className="min-w-0 rounded-lg border border-[color:var(--border-control)] bg-raised p-3">{details(step)}</div>} />
        )}
      </div>
    </div>
  )
}
