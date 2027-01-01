/**
 * One clickable design, or slides, `…/knowledge/drawings/:drawingId` (KNW-5, docs/specs/clickable-designs.md): the drawing in the middle in
 * the size of a phone, a tablet or a computer, or one slide at a time; beside it the criteria that its parts carry, and the comments on
 * its places. A label says everywhere that it is a drawing and not the product.
 *
 * - The version, the size, the slide and the marked criterion stand in the address: a reload and a second tab show the same.
 * - What the agent makes is a draft that only the person who asked for it sees, until they keep it.
 * - Changing it, repairing it and taking it into the text are asked of the agent, in the drawer: the text gets suggestions, nothing else.
 */
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode, type Ref } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft, ArrowRight, CircleHelp, Download, FileDown, FileUp, History, Maximize2, MessageSquarePlus, Minimize2, Monitor, MousePointerClick, Pencil, Presentation, ScrollText, Smartphone, Sparkles, Tablet, Trash2, type LucideIcon } from 'lucide-react'
import { DRAWINGS_LIMITS, type DrawingDetail, type DrawingPlace } from '@nexgile/platform-client'
import { unlessGone } from '../specs-errors'
import { formatNumber } from '../../format'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { LoadingStatus } from '../../shell/LoadingState'
import { useWayFromHere, wayFromHere } from '../../shell/router'
import { AlertCard } from '../components/AlertCard'
import { EmptyWays } from '../components/EmptyWays'
import { PageBar, type PageBarAction, type PageBarGroup } from '../components/PageBar'
import { SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { InFrame, useDocumentFrame } from '../editor/DocumentFrame'
import { useSideTabMark } from '../editor/SideTabMarks'
import { documentPath } from '../agent/chat/answer-changes'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { useSendOf } from '../hooks/use-send'
import { useVersionTimes } from '../versions/parts'
import { someOf } from '../some-of'
import { askForDrawing, drawingRequest, useDrawingAgent, type DrawingWay } from './ask-agent'
import type { DrawingWish } from './bridge'
import { CommentsAreBeside, DrawingAbout, DrawingVersions } from './DrawingAbout'
import { DrawingComments } from './DrawingComments'
import { DrawingStage, PrintDrawing, type DrawingStageHandle, type DrawingTrouble } from './DrawingStage'
import { DeleteDrawingDialog, NewVersionDialog, RenameDrawingDialog } from './dialogs'
import { drawingProblem, drawnOf, firstSizeOf, numberedComments, pageToSave, pinsOf, shownVersion, type DrawingView } from './model'
import { DRAWING_SIZES, type DrawingSize } from './sizes'
import { useDrawing, useDrawingHtml } from './use-drawing'
import { useFullScreen } from './use-full-screen'
import { WhatItShows } from './WhatItShows'
import './drawings.css'

export interface DrawingPageProps {
  client: SpecsClient
  orgId: string
  orgSlug: string
  /** Null: somebody who sees the document of it only, and nothing else of the project. */
  project: { id: string; key: string } | null
  drawingId: string
  view: DrawingView
  onView(view: DrawingView): void
  headingRef?: Ref<HTMLHeadingElement>
  /** The other drawings. */
  back: { label: string; href: string }
  /** What stands around it was changed here: its name, or that it is there at all. */
  onChanged?(): void
}

export function DrawingPage(p: DrawingPageProps) {
  const { t } = useTranslation()
  const { state, reload } = useDrawing(p.client, p.orgId, p.project?.id ?? null, p.drawingId)
  if (state.status === 'ready') return <OpenDrawing {...p} drawing={state.value} reload={reload} />
  const problem = state.status === 'error' ? drawingProblem(state.error) : null
  return (
    <>
      <Bar hasFrame={p.project !== null}><PageBar title={t('specs.drawings.one')} headingRef={p.headingRef} /></Bar>
      {!problem && <SkeletonRows rows={6} label={t('specs.drawings.loading')} />}
      {problem?.gone && (
        <div data-drawing-gone="">
          <EmptyWays icon={CircleHelp} heading={t('specs.drawings.gone.title')} sentence={t('specs.drawings.gone.text')} main={{ label: p.back.label, href: p.back.href }} />
        </div>
      )}
      {problem && !problem.gone && <SpecsProblemNotice problem={problem} onRetry={() => void reload(false)} />}
    </>
  )
}

/** In the frame of the documents the bar has its place at the top; elsewhere it stands where it is written. */
const Bar = ({ hasFrame, children }: { hasFrame: boolean; children: ReactNode }) => (hasFrame ? <InFrame part="bar">{children}</InFrame> : <>{children}</>)

const SIZES: ReadonlyArray<{ id: DrawingSize; icon: LucideIcon; label: string }> = [
  { id: 'phone', icon: Smartphone, label: 'specs.drawings.size.phone' },
  { id: 'tablet', icon: Tablet, label: 'specs.drawings.size.tablet' },
  { id: 'computer', icon: Monitor, label: 'specs.drawings.size.computer' },
]
const SLIDE_KEYS: Readonly<Record<string, (now: number, of: number) => number>> = { ArrowRight: (n) => n + 1, PageDown: (n) => n + 1, ArrowLeft: (n) => n - 1, PageUp: (n) => n - 1, Home: () => 1, End: (_, of) => of }

type Window = 'rename' | 'delete' | 'version'

function OpenDrawing(p: DrawingPageProps & { drawing: DrawingDetail; reload(quiet: boolean): Promise<void> }) {
  const { t, i18n } = useTranslation()
  const leadOn = useWayFromHere()
  const locale = i18n.language || 'en'
  const { client, orgId, orgSlug, project, drawing, view, onView, reload } = p
  const params = { orgId, drawingId: drawing.id }
  const { dateTime } = useVersionTimes()
  const frame = useDocumentFrame()
  const version = shownVersion(drawing, view.version)
  const newest = drawing.versions[0]!
  const isNewest = version.number === newest.number
  const isSlides = drawing.kind === 'slides'
  const slides = version.slides ?? 1
  const slide = Math.min(view.slide, slides)
  const size = view.size ?? firstSizeOf(drawing, version)
  const page = useDrawingHtml(client, orgId, drawing.id, version.number)
  const agentOn = useDrawingAgent(orgId) && project !== null
  const { busy, problem, send } = useSendOf(drawingProblem, () => void reload(true))
  const [said, say] = useState('')
  /** The criterion whose part stands on a screen of the design that is not open. */
  const [away, setAway] = useState<string | null>(null)

  // ── what the drawing shows ──────────────────────────────────────────────────
  const stage = useRef<DrawingStageHandle>(null)
  const [round, setRound] = useState(0)
  const [trouble, setTrouble] = useState<DrawingTrouble | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  const shownNow = `${version.number}:${round}`
  useEffect(() => {
    setTrouble(null)
    setFailed(null)
  }, [shownNow])
  const comments = useMemo(() => numberedComments(drawing.comments), [drawing.comments])
  const openComments = comments.filter((c) => c.doneAt === null).length
  useSideTabMark('comments', { count: openComments, words: t('specs.frame.mark.comments', { count: openComments }) })
  const [chosen, choose] = useState<string | null>(null)
  /** A comment is being written, with the place that was pressed for it. */
  const [writing, setWriting] = useState<{ place: DrawingPlace | null } | null>(null)
  const isWriting = writing !== null
  // the place was one of the version that showed
  useEffect(() => setWriting((now) => now && { place: null }), [version.number])
  const pins = useMemo(() => pinsOf(comments, (c) => t('specs.drawings.comments.pin', { number: formatNumber(c.number, { locale }), person: c.author?.name ?? t('specs.drawings.nobody') }), chosen), [comments, chosen, t, locale])
  const wish = useMemo<DrawingWish>(() => ({ isCommenting: isWriting, pins, marked: view.criterion, slide, pin: chosen }), [isWriting, pins, view.criterion, slide, chosen])

  const showCriterion = (criterion: string) => {
    choose(null)
    setAway(null)
    if (view.criterion !== criterion) onView({ ...view, criterion })
    stage.current?.show({ criterion })
  }
  const showComment = (id: string) => {
    const comment = comments.find((c) => c.id === id)
    choose(id)
    if (comment?.place?.slide && isSlides) onView({ ...view, slide: comment.place.slide })
    if (comment?.place) stage.current?.show({ pin: id })
  }
  const toSlide = (to: number) => {
    const next = Math.min(Math.max(to, 1), slides)
    if (next !== slide) onView({ ...view, slide: next })
  }
  const full = useRef<HTMLDivElement>(null)
  const { isFull, enter, leave } = useFullScreen(full)

  // ── asking the agent ────────────────────────────────────────────────────────
  const ask = (way: DrawingWay, from: Element | null, ids?: readonly string[]) => {
    if (project === null) return
    const { document } = drawing
    void askForDrawing({ orgId, projectId: project.id, request: drawingRequest(t, way, drawing, version.number, ids), document, from })
  }
  const canAsk = agentOn && drawing.may.edit

  // ── the bar ─────────────────────────────────────────────────────────────────
  const [open, setOpen] = useState<Window | null>(null)
  const [isPrinting, setPrinting] = useState(false)
  const textHref = drawing.document && project ? documentPath({ documentId: drawing.document.id, kind: drawing.document.kind as never, name: drawing.document.name, specSlug: drawing.document.specSlug }, { orgSlug, projectKey: project.key }) : null
  const take: PageBarAction | false = canAsk && drawing.document !== null && !isSlides && { id: 'take', label: t('specs.drawings.take'), icon: ScrollText, primary: true, onSelect: (from) => ask('take', from), data: { 'data-drawing-take': '' } }
  const change: PageBarAction | false = canAsk && { id: 'change', label: t('specs.drawings.change'), icon: Sparkles, onSelect: (from) => ask('change', from), data: { 'data-drawing-change': '' } }
  const fullScreen: PageBarAction = { id: 'full', label: t('specs.drawings.full.enter'), icon: Maximize2, primary: isSlides, onSelect: enter, data: { 'data-drawing-full-screen': '' } }
  const html = page.state.status === 'ready' ? page.state.value : null
  const menu: PageBarGroup[] = [
    {
      id: 'see',
      entries: [
        !isSlides && fullScreen,
        frame !== null && { id: 'about', label: t('specs.drawings.about.open'), icon: CircleHelp, onSelect: () => frame.reveal('connections') },
        frame !== null && { id: 'versions', label: t('specs.drawings.versions.title'), icon: History, onSelect: () => frame.reveal('history'), data: { 'data-drawing-versions-open': '' } },
        textHref !== null && { id: 'text', label: t('specs.drawings.openText'), icon: ScrollText, href: textHref },
        { id: 'pdf', label: t('specs.drawings.pdf'), icon: FileDown, busy: isPrinting, ...(html === null ? { notNow: t('specs.drawings.loading') } : {}), onSelect: () => setPrinting(true), data: { 'data-drawing-pdf': '' } },
        { id: 'download', label: t('specs.drawings.download'), icon: Download, ...(html === null ? { notNow: t('specs.drawings.loading') } : {}), onSelect: () => html !== null && savePage(html, drawing.title) },
      ],
    },
    {
      id: 'change',
      entries: [
        canAsk && !isSlides && { id: 'slides', label: t('specs.drawings.makeSlides'), icon: Presentation, onSelect: (from) => ask('slides', from) },
        drawing.may.edit && { id: 'version', label: t('specs.drawings.upload.version'), icon: FileUp, onSelect: () => setOpen('version'), data: { 'data-drawing-new-version': '' } },
        drawing.may.edit && { id: 'rename', label: t('specs.drawings.rename.open'), icon: Pencil, onSelect: () => setOpen('rename') },
      ],
    },
    { id: 'remove', entries: [(drawing.may.edit || (drawing.isDraft && newest.number === 1)) && { id: 'delete', label: t('specs.drawings.delete.open'), icon: Trash2, danger: true, onSelect: () => setOpen('delete') }] },
  ]

  // ── a draft ─────────────────────────────────────────────────────────────────
  const isDraft = version.keptAt === null
  const { onChanged } = p
  const keep = () =>
    send(async () => {
      const kept = await unlessGone(client.call('specs.drawings.keep', { params: { ...params, number: version.number } }))
      await reload(true)
      // somebody else kept it or dropped it a moment before: the page shows which
      if (kept) say(t('specs.drawings.draft.kept'))
      onChanged?.()
    })
  const drop = () =>
    send(async () => {
      const leadOn = wayFromHere()
      const answer = await unlessGone(client.call('specs.drawings.drop', { params: { ...params, number: version.number } }))
      onChanged?.()
      if (answer?.drawing === null) return leadOn(p.back.href, { replace: true })
      if (view.version !== null) onView({ ...view, version: null })
      await reload(true)
      say(t('specs.drawings.draft.dropped'))
    })
  const bringBack = (number: number) =>
    send(async () => {
      await client.call('specs.drawings.addVersion', { params, body: { after: newest.number, from: number, note: t('specs.drawings.versions.backNote', { version: formatNumber(number, { locale }) }) } })
      if (view.version !== null) onView({ ...view, version: null })
      await reload(true)
      say(t('specs.drawings.versions.isBack', { version: formatNumber(number, { locale }) }))
    })

  const drawn = drawnOf(drawing)
  const tag = t('specs.drawings.tag')
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape' && isFull) {
      event.preventDefault()
      return leave()
    }
    const step = SLIDE_KEYS[event.key]
    if (!isSlides || !step || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    event.preventDefault()
    toSlide(step(slide, slides))
  }

  return (
    <>
      <Bar hasFrame={project !== null}>
        <PageBar
          title={drawing.title}
          headingRef={p.headingRef}
          fact={t('specs.drawings.version', { version: formatNumber(version.number, { locale }) })}
          actions={isSlides ? [fullScreen, change] : [change, take]}
          menu={menu}
        />
      </Bar>
      {project !== null && (
        <>
          <InFrame part="about"><DrawingAbout drawing={drawing} textHref={textHref} /></InFrame>
          <InFrame part="comments"><CommentsAreBeside open={openComments} /></InFrame>
          <InFrame part="history">
            <DrawingVersions drawing={drawing} version={version} busy={busy} onSee={(number) => onView({ ...view, version: number === newest.number ? null : number })} onBringBack={drawing.may.edit ? bringBack : null} />
          </InFrame>
        </>
      )}
      <div className="drawing-page" data-drawing-page={drawing.id} data-drawing-kind={drawing.kind} data-drawing-version={version.number} data-drawing-draft={isDraft ? '' : undefined}>
        <p role="status" className="sr-only" data-drawing-said="">{said}</p>
        <div className="drawing-notes">
          {isDraft && (
            <AlertCard
              kind="question"
              title={t('specs.drawings.draft.title', { version: formatNumber(version.number, { locale }) })}
              text={t('specs.drawings.draft.text', { when: dateTime(version.madeAt), days: DRAWINGS_LIMITS.draftDays })}
              main={{ label: t('specs.drawings.draft.keep'), onPress: keep }}
              quiet={{ label: t('specs.drawings.draft.drop'), onPress: drop }}
            />
          )}
          {!isNewest && (
            <AlertCard
              kind="info"
              title={t('specs.drawings.versions.older', { version: formatNumber(version.number, { locale }), newest: formatNumber(newest.number, { locale }) })}
              text={version.note || t('specs.drawings.versions.olderText')}
              main={{ label: t('specs.drawings.versions.toNewest'), onPress: () => onView({ ...view, version: null }) }}
              {...(drawing.may.edit && !isDraft ? { quiet: { label: t('specs.drawings.versions.bringBack'), onPress: () => bringBack(version.number) } } : {})}
            />
          )}
          {isNewest && version.note !== '' && <p className="text-label-sm wrap-anywhere" data-drawing-note=""><span className="font-medium">{t('specs.drawings.versions.changed')}</span> <bdi>{version.note}</bdi></p>}
          <SpecsProblemNotice problem={problem} />
          {(trouble !== null || failed !== null) && (
            <ItDidNotWork trouble={trouble} words={failed} onRepair={canAsk ? (from) => ask('repair', from) : null} onAgain={() => setRound((now) => now + 1)} />
          )}
          {version.reaches.length > 0 && <Notice tone="info">{t('specs.drawings.reaches', { count: version.reaches.length, hosts: someOf(version.reaches, t) })}</Notice>}
        </div>

        <div className="drawing-both">
          <div
            ref={full}
            className="drawing-body"
            data-drawing-full={isFull ? '' : undefined}
            {...(isFull ? { role: 'dialog', 'aria-modal': true, 'aria-label': `${drawing.title}, ${tag}` } : {})}
            onKeyDown={onKeyDown}
          >
            {isFull && <FocusStop into={full} at="last" />}
            <div className="drawing-tools" data-drawing-tools="">
              {isSlides ? (
                <div className="drawing-slides">
                  <ToolButton icon={ArrowLeft} label={t('specs.drawings.slide.back')} disabled={slide <= 1} onClick={() => toSlide(slide - 1)} />
                  <span role="status" className="text-label-sm tabular-nums" data-drawing-slide={slide}>{t('specs.drawings.slide.now', { slide: formatNumber(slide, { locale }), slides: formatNumber(slides, { locale }) })}</span>
                  <ToolButton icon={ArrowRight} label={t('specs.drawings.slide.next')} disabled={slide >= slides} onClick={() => toSlide(slide + 1)} />
                </div>
              ) : (
                <div role="group" aria-label={t('specs.drawings.size.label')} className="drawing-sizes" data-specs-segments="compact">
                  {SIZES.map(({ id, icon: Icon, label }) => (
                    <button key={id} type="button" aria-pressed={size === id} aria-label={t(label, { width: DRAWING_SIZES[id].width })} title={t(label, { width: DRAWING_SIZES[id].width })} className="drawing-size" onClick={() => onView({ ...view, size: id })} data-drawing-size={id}>
                      <Icon aria-hidden="true" className="size-4" />
                    </button>
                  ))}
                </div>
              )}
              {/* here and not in the bar, which cuts it where the window is narrow, and which full screen covers */}
              <span className="drawing-tag" data-drawing-tag="">{tag}</span>
              {isFull ? (
                <SecondaryButton className="drawing-leave gap-1.5" onClick={leave} data-drawing-leave-full=""><Minimize2 aria-hidden="true" className="size-4" /> {t('specs.drawings.full.leave')}</SecondaryButton>
              ) : drawing.may.comment && trouble === null && (
                <SecondaryButton className="drawing-comment gap-1.5" aria-pressed={isWriting} onClick={() => setWriting(isWriting ? null : { place: null })} title={t('specs.drawings.comments.write')} data-drawing-comment=""><MessageSquarePlus aria-hidden="true" className="size-4" /> <span className="drawing-comment-word">{t('specs.drawings.comments.write')}</span></SecondaryButton>
              )}
            </div>
            {page.state.status === 'loading' && <LoadingStatus data-drawing-loading="">{t('specs.drawings.loading')}</LoadingStatus>}
            {page.state.status === 'error' && <SpecsProblemNotice problem={drawingProblem(page.state.error)} onRetry={page.again} />}
            {page.state.status === 'ready' && trouble === null && (
              <DrawingStage
                ref={stage}
                key={shownNow}
                title={t('specs.drawings.frame', { title: drawing.title })}
                kind={drawing.kind}
                html={page.state.value}
                size={size}
                wish={wish}
                isFull={isFull}
                onTrouble={(what) => {
                  setTrouble(what)
                  setWriting(null)
                }}
                onSaid={(message) => {
                  switch (message.op) {
                    case 'ready':
                      if (view.criterion !== null) stage.current?.show({ criterion: view.criterion })
                      return
                    case 'pressed': {
                      const id = message.ids.find((one) => drawing.criteria.some((c) => c.id === one))
                      if (id !== undefined && id !== view.criterion) onView({ ...view, criterion: id })
                      return
                    }
                    case 'marked':
                      return setAway(message.found === 'hidden' ? message.id : null)
                    case 'place':
                      return setWriting((now) => now && { place: message.place })
                    case 'pin':
                      if (isFull) leave()
                      return choose(comments.some((c) => c.id === message.id) ? message.id : null)
                    case 'slide':
                      return toSlide(message.slide)
                    case 'failed':
                      return setFailed((before) => before || message.words)
                    case 'escape':
                      if (isFull) leave()
                      else setWriting(null)
                  }
                }}
              />
            )}
            {isFull && <FocusStop into={full} at="first" />}
          </div>
          <div className="drawing-side">
            {!isSlides && <WhatItShows drawing={drawing} version={version} drawn={drawn} marked={view.criterion} away={away} onShow={showCriterion} onAdd={canAsk ? (ids, from) => ask('add', from, ids) : null} />}
            <DrawingComments
              client={client}
              params={params}
              drawing={drawing}
              version={version.number}
              comments={comments}
              chosen={chosen}
              writing={writing}
              isSlides={isSlides}
              onWrite={() => setWriting({ place: null })}
              onStop={() => setWriting(null)}
              onAnyPlace={() => setWriting({ place: null })}
              onShow={showComment}
              reload={reload}
              onSay={say}
            />
          </div>
        </div>
      </div>
      {isPrinting && html !== null && <PrintDrawing title={t('specs.drawings.frame', { title: drawing.title })} kind={drawing.kind} html={html} onDone={() => setPrinting(false)} />}
      {open === 'rename' && <RenameDrawingDialog client={client} params={params} title={drawing.title} onClose={() => setOpen(null)} onDone={async () => { await reload(true); onChanged?.() }} />}
      {open === 'version' && <NewVersionDialog client={client} params={params} drawing={drawing} onClose={() => setOpen(null)} onDone={async () => { if (view.version !== null) onView({ ...view, version: null }); await reload(true); onChanged?.() }} />}
      {open === 'delete' && <DeleteDrawingDialog client={client} params={params} drawing={drawing} onClose={() => setOpen(null)} onDone={() => { onChanged?.(); leadOn(p.back.href, { isGone: true }) }} />}
    </>
  )
}

function ToolButton({ icon: Icon, label, disabled, onClick }: { icon: LucideIcon; label: string; disabled: boolean; onClick(): void }) {
  // it keeps the focus at the last slide, so it is not taken away
  return (
    <button type="button" aria-label={label} title={label} aria-disabled={disabled || undefined} className="drawing-tool" onClick={() => !disabled && onClick()}>
      <Icon aria-hidden="true" className="size-4 rtl:-scale-x-100" />
    </button>
  )
}

/** Full screen the focus goes round in the drawing and its few buttons: what is behind cannot be seen. */
function FocusStop({ into, at }: { into: { current: HTMLElement | null }; at: 'first' | 'last' }) {
  const go = () => {
    const stops = [...(into.current?.querySelectorAll<HTMLElement>('button, iframe') ?? [])]
    ;(at === 'first' ? stops[0] : stops.at(-1))?.focus()
  }
  return <span tabIndex={0} onFocus={go} data-focus-stop={at} />
}

const TROUBLE_KEYS: Readonly<Record<DrawingTrouble, string>> = { stuck: 'specs.drawings.failed.stuck', left: 'specs.drawings.failed.left', noFrame: 'specs.drawings.failed.noFrame' }

/** The page of the drawing failed. The words are the page's own, so they are said to be. */
function ItDidNotWork({ trouble, words, onRepair, onAgain }: { trouble: DrawingTrouble | null; words: string | null; onRepair: ((from: Element) => void) | null; onAgain(): void }) {
  const { t } = useTranslation()
  return (
    <div role="alert" className="flex min-w-0 flex-col items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2.5 text-label-sm" data-drawing-failed={trouble ?? 'error'}>
      <p className="font-semibold">{t('specs.drawings.failed.title')}</p>
      <p className="wrap-anywhere">{trouble ? t(TROUBLE_KEYS[trouble]) : t('specs.drawings.failed.error')}{!trouble && words && <> <q><bdi>{words}</bdi></q></>}</p>
      <div className="flex min-w-0 flex-wrap gap-2">
        {onRepair && trouble !== 'noFrame' && <PrimaryButton className="gap-1.5" onClick={(event) => onRepair(event.currentTarget)} data-drawing-repair=""><Sparkles aria-hidden="true" className="size-4" /> {t('specs.drawings.failed.repair')}</PrimaryButton>}
        <SecondaryButton className="gap-1.5" onClick={onAgain} data-drawing-again=""><MousePointerClick aria-hidden="true" className="size-4" /> {t('specs.drawings.failed.again')}</SecondaryButton>
      </div>
    </div>
  )
}

/** The page as a file of its own. Opened from there it is a page like any other, with the network. */
function savePage(html: string, title: string): void {
  const url = URL.createObjectURL(new Blob([pageToSave(html)], { type: 'text/html;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = `${title.replace(/[^\p{L}\p{M}\p{N}._-]+/gu, ' ').trim().slice(0, 80) || 'drawing'}.html`
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}
