/**
 * The page of one pull request (PRQ-4): in what order to read on the left, what changes and why above the files, and each file with its lines.
 *
 * Everything on it belongs to one commit. A new one is told, and comes when somebody asks for it: nothing moves under the eyes of whoever reads.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { flushSync } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { ArrowLeft, ExternalLink } from 'lucide-react'
import type { PullRequestExplanation, PullRequestFile, PullRequestPlace } from '@nexgile/platform-client'
import { focusSoon } from '@nexgile/ui/focus-soon'
import { latinOf } from '@nexgile/ui/letter-key'
import { written } from '@nexgile/agent-spec/signs'
import { formatDateTime, formatNumber, formatRelative } from '../../format'
import { PAGE_TITLE, PROJECT_BACK } from '../../pages/page-headings'
import { Notice, PrimaryButton, SecondaryButton, SECONDARY_BUTTON_CLASS } from '../../pages/page-parts'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { useFlag } from '../../shell/flags'
import { hostNameKey } from '../../shell/git-host-name'
import { LoadingRows } from '../../shell/LoadingState'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { useLateHeadingFocus } from '../../shell/page-heading'
import { onLinkWithin } from '../../shell/router'
import { ShellLink } from '../../shell/ShellLink'
import { useShellTitle } from '../../shell/titles'
import { useTypedSearch } from '../../shell/use-typed-search'
import { useMedia } from '../../specs/hooks/use-media'
import { CARD, LINK } from '../looks'
import { shortName } from '../repositories'
import { useHash } from '../use-hash'
import { useStep } from '../use-step'
import { About } from './About'
import { listPath, pullRequestPath, spotOf, type Spot } from './address'
import type { Differences } from './differences'
import { bringTo, type Beside, type Lines } from './DifferenceView'
import { Explanation, isEmpty, isGone, type Places } from './Explanation'
import { FileCard } from './FileCard'
import { useFindings } from './findings'
import { ChecksPill, NotRead, ReviewPill, StatePill } from './parts'
import { HOST_PROBLEM_KEYS, pullRequestRefusal } from './problems'
import { isOpenAtFirst, isStepRead, namesOf, nextToRead, stepsOf } from './reading'
import { ReadingOrder } from './ReadingOrder'
import { useDifferences, useExplanation, useFiles, useHits, usePullRequest, useReadMarks, useWaiting, type At, type PullRequestClient } from './use-pull-requests'
import { authorWord, filesWord, nameOf, numberWord, stepWord } from './words'
import { Ask } from './writing/Ask'
import { Decide } from './writing/Decide'
import { Keys } from './writing/Keys'
import { moved, type Marked } from './writing/marking'
import type { Text } from './writing/own-review'
import { cardOf, useMarking, type Marks } from './writing/use-marking'
import { cardOfComment, LineTools, placeOfMarks, useWriting } from './writing/use-writing'
import { focusPart, PANEL, WritingPanel, type PanelPart } from './writing/WritingPanel'

const REFRESH_MS = 30_000
/** While the model writes, which takes a few seconds. */
const WRITING_MS = 1_500
const WITH_ORDER = '(min-width: 60rem)'
/** Two columns of code need room. */
const WITH_TWO = '(min-width: 48rem)'
const COLUMNS_KEY = 'nexgile.web.pull-request.columns'
/** A third column for the questions and the decision. */
const WITH_PANEL = '(min-width: 80rem)'
const NONE: readonly Beside[] = []
/** What takes the letters itself. */
const WRITES = 'textarea, select, input:not([type="checkbox"]), [contenteditable], [data-panel]'

const NO_FILES: readonly PullRequestFile[] = []
/** The marked lines and the one below them; null: it is another piece of the file, or its end. */
function moreOf(all: Differences | null, { index, lines: { side, from, to } }: Marks): Marked | null {
  const found = all?.of(index)
  return found?.state === 'there' && found.hunks ? moved(found.hunks, false, { side, anchor: from, active: to }, 1, true) : null
}

const keptColumns = (): 'two' | 'one' => { try { return window.localStorage.getItem(COLUMNS_KEY) === 'one' ? 'one' : 'two' } catch { return 'two' } }

export interface OnePullRequestProps {
  client: PullRequestClient
  repositoryId: string
  number: number
  onOff(error: unknown): void
}

export function OnePullRequest({ client, repositoryId, number, onOff }: OnePullRequestProps) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const { orgId, slug } = org
  const usesAi = useFlag('cloud.ai', orgId)
  const at: At = useMemo(() => ({ orgId, repositoryId, number }), [orgId, repositoryId, number])
  const read = usePullRequest(client, at)
  const page = read.value
  /** The commit that the page shows. */
  const [chosen, setChosen] = useState<string | null>(null)
  const head = chosen ?? page?.head ?? null
  useEffect(() => { if (chosen === null && page) setChosen(page.head) }, [chosen, page])

  const filesRead = useFiles(client, at, head)
  const { answer, mark, error: markError } = useReadMarks(client, at, filesRead)
  const shown = filesRead.isOther ? null : answer
  const pageAgain = read.again
  const all = useDifferences(client, at, head, pageAgain)
  const explanationRead = useExplanation(client, at, usesAi ? head : null)
  const [asked, setAsked] = useState('')
  const [words, setWords] = useTypedSearch(asked, setAsked, 250)
  const hits = useHits(client, at, head, asked)
  const waiting = useWaiting(client, orgId, shown !== null)
  const host = page ? t(hostNameKey(page.repository.provider)) : ''
  const isOpen = page?.state === 'open' || page?.state === 'draft'
  const found = useFindings({ client, orgId, who: org, url: page?.url ?? null, number, head, isOpen })
  const heading = useRef<HTMLHeadingElement | null>(null)
  const lateFocus = useLateHeadingFocus()
  const onHeading = useCallback((element: HTMLHeadingElement | null) => { heading.current = element; lateFocus(element) }, [lateFocus])
  const hash = useHash()
  const hasOrder = useMedia(WITH_ORDER)
  const hasTwo = useMedia(WITH_TWO)
  const [columns, setColumns] = useState(keptColumns)
  const isSideBySide = hasTwo && columns === 'two'
  const hasPanel = useMedia(WITH_PANEL)
  /** The sheet with the questions and the decision, in a window that has no column for them. */
  const [sheet, setSheet] = useState<PanelPart | null>(null)
  const [about, setAbout] = useState<PullRequestPlace | null>(null)

  // ── the explanation ──
  const step = useStep()
  /** What the platform answered and does not keep: there is no model, so nothing was asked. */
  const [notKept, setNotKept] = useState<{ head: string; explanation: PullRequestExplanation } | null>(null)
  const put = useRef(explanationRead.put)
  put.current = explanationRead.put
  const { run } = step
  const write = useCallback((isAgain: boolean) => run(async () => {
    if (head === null) return
    const { explanation } = await client.call('pullRequests.explain', { params: at, body: { head, isAgain } })
    setNotKept(explanation.problem === 'no_model' ? { head, explanation } : null)
    put.current(explanation)
  }), [run, client, at, head])
  const kept = explanationRead.isOther ? null : explanationRead.value
  const explanation = kept?.state === 'none' && isEmpty(kept) && notKept?.head === head ? notKept.explanation : kept
  const mayExplain = page?.may.explain ?? false
  // the first person who may have one written does so by opening the page, also when nothing is left of the one before; one that failed is asked for by a press alone
  const askedFor = useRef<string | null>(null)
  const isWanted = mayExplain && kept?.state === 'none' && (isEmpty(kept) || isGone(kept, head)) && page?.head === head
  useEffect(() => {
    if (!isWanted || askedFor.current === head) return
    askedFor.current = head
    write(false)
  }, [isWanted, head, write])

  // ── what comes again ──
  const [filesAgain, explanationAgain] = [filesRead.again, explanationRead.again]
  const hasNews = page !== null && head !== null && page.head !== head
  usePeriodicRefresh(useCallback(() => { pageAgain(); if (!hasNews) filesAgain() }, [pageAgain, filesAgain, hasNews]), REFRESH_MS)
  usePeriodicRefresh(explanationAgain, kept?.state === 'writing' ? WRITING_MS : REFRESH_MS)
  const [pageError, filesError, explanationError] = [read.error, filesRead.error, explanationRead.error]
  useEffect(() => { for (const error of [pageError, filesError, explanationError]) if (error !== null) onOff(error) }, [pageError, filesError, explanationError, onOff])
  // the commit went by before its files were read: nobody has seen anything of it, so the next one takes its place
  const next = filesError === null || shown ? undefined : pullRequestRefusal(filesError).newHead
  useEffect(() => {
    if (!next || next === head) return
    setChosen(next)
    pageAgain()
  }, [next, head, pageAgain])

  // ── the order ──
  const [order, setOrder] = useState<Pick<PullRequestExplanation, 'order'> | null>(null)
  const files = useRef<HTMLDivElement>(null)
  const told = explanation?.order
  const toldAs = useMemo(() => JSON.stringify(told ?? []), [told])
  const isSame = JSON.stringify(order?.order ?? []) === toldAs
  useLayoutEffect(() => {
    if (isSame) return
    const place = files.current
    // nothing jumps away from somebody who reads already
    const isUntouched = !place || (place.getBoundingClientRect().top >= 0 && !place.contains(document.activeElement))
    if (isUntouched) setOrder({ order: told ?? [] })
  }, [isSame, told])
  const steps = useMemo(() => (shown ? stepsOf(shown, order) : []), [shown, order])

  // ── the files ──
  const [opened, setOpened] = useState<ReadonlyMap<string, boolean>>(new Map())
  const names = useMemo(() => namesOf(shown?.files ?? []), [shown])
  const spot = useMemo(() => spotOf(hash), [hash])
  const [turn, setTurn] = useState(0)
  useEffect(() => onLinkWithin(() => { setTurn((last) => last + 1); setSheet(null) }), [])
  const spotIndex = useMemo(() => (spot && shown ? shown.files.findIndex(({ path }) => path === spot.path) : -1), [spot, shown])
  const isThere = shown !== null
  useEffect(() => {
    if (spotIndex < 0 || !spot) return
    setOpened((last) => new Map([...last, [spot.path, true]]))
    const card = document.getElementById(`file-${spotIndex}`)
    if (!card) return
    if (!spot.lines) card.querySelector<HTMLElement>('[data-toggle]')?.focus({ preventScroll: true })
    return bringTo(card, 'start')
    // read again, the files are the same ones: only another place, or the same link once more, moves the page
  }, [spotIndex, spot, turn, isThere])

  const reading = useMemo(() => steps.flatMap((one) => one.files), [steps])
  const isFileOpen = (index: number) => { const file = shown?.files[index]; return file !== undefined && (opened.get(file.path) ?? isOpenAtFirst(file)) }
  const marking = useMarking({ all, files: shown?.files ?? NO_FILES, order: reading, isOpen: isFileOpen, spot, spotIndex, turn, place: files })
  const { picked } = marking
  // nobody sees what is marked in a file that is folded
  const marks = marking.marks && isFileOpen(marking.marks.index) ? marking.marks : null

  // ── what somebody says about it ──
  const paths = useMemo(() => new Set(shown?.files.map((file) => file.path)), [shown])
  const writing = useWriting({ client, at, head: page ? head : null, page, all, paths, host, hasFindings: found.answer !== null, onChanged: pageAgain, onLeave: marking.back })
  const beside = useMemo(() => {
    const both = new Map(found.beside)
    for (const [path, more] of writing.beside) both.set(path, [...(both.get(path) ?? []), ...more])
    return both
  }, [found.beside, writing.beside])
  const openPart = (part: PanelPart) => {
    if (hasPanel) focusPart(part)
    else setSheet(part)
  }
  const askAbout = () => {
    if (!marks) return openPart('ask')
    setAbout(placeOfMarks(marks))
    openPart('ask')
  }
  const comment = () => { if (marks) writing.comment(marks) }
  /** With a finger there is no Shift: one more line with each press. */
  const oneMore = () => {
    const next = marks && moreOf(all, marks)
    if (!next) return
    marking.pick(marks.index, { ...next, by: 'quiet' })
    focusSoon(() => cardOf(marks.index)?.querySelector<HTMLElement>('[data-one-more]') ?? cardOf(marks.index)?.querySelector<HTMLElement>('[data-comment-here]'))
  }
  const goOnAt = useRef<number | null>(null)
  const act = useRef({ comment, askAbout, oneMore })
  act.current = { comment, askAbout, oneMore }
  const { mayComment, mayAsk } = writing
  // the same thing while the page is refreshed: the lines around it are not drawn again
  const tools = useMemo(() => marks && <LineTools marks={marks} onComment={mayComment ? () => act.current.comment() : null} onAsk={mayAsk ? () => act.current.askAbout() : null} onMore={moreOf(all, marks) ? () => act.current.oneMore() : null} />, [marks, mayComment, mayAsk, all])
  /** One of their comments, from the list of the decision. */
  const goToComment = (text: Text) => {
    // closed first, so that it has given the focus back before the comment takes it
    flushSync(() => setSheet(null))
    const place = text.known?.place ?? (text.at && 'place' in text.at ? text.at.place : null)
    const index = place && shown ? shown.files.findIndex((file) => file.path === place.path) : -1
    if (place && index >= 0) {
      setOpened((last) => new Map([...last, [place.path, true]]))
      marking.pick(index, { side: place.side, anchor: place.from, active: place.to, by: 'quiet' })
    }
    focusSoon(() => {
      const card = cardOfComment(text.id)
      card?.scrollIntoView({ block: 'center' })
      return card?.querySelector<HTMLElement>('textarea, [data-change]')
    })
  }

  const now = useRef({ shown, mark, opened })
  now.current = { shown, mark, opened }
  const onToggle = useCallback((index: number, isNowOpen: boolean) => {
    const file = now.current.shown?.files[index]
    if (file) setOpened((last) => new Map([...last, [file.path, isNowOpen]]))
  }, [])
  const markAll = useCallback((places: readonly number[], isRead: boolean) => {
    const some = places.flatMap((n) => { const file = now.current.shown?.files[n]; return file && file.isRead !== isRead ? [file] : [] })
    if (some.length === 0) return
    const before = now.current.opened
    setOpened((last) => new Map([...last, ...some.map((file) => [file.path, !isRead && file.quiet === null] as const)]))
    // a mark that was not kept folds nothing
    void now.current.mark(some, isRead).then((isKept) => {
      if (!isKept) setOpened((last) => new Map([...[...last].filter(([path]) => !some.some((file) => file.path === path)), ...some.flatMap((file) => { const was = before.get(file.path); return was === undefined ? [] : [[file.path, was] as const] })]))
    })
  }, [])
  const onRead = useCallback((index: number, isRead: boolean) => {
    markAll([index], isRead)
    // the lines of a long file go away above the eye: its name stays where it was
    requestAnimationFrame(() => {
      const card = document.getElementById(`file-${index}`)
      if (card && card.getBoundingClientRect().top < 0) card.scrollIntoView({ block: 'start' })
    })
  }, [markAll])
  const pictureOf = useCallback((index: number, side: 'old' | 'new') => `/api/v1/orgs/${encodeURIComponent(orgId)}/repositories/${encodeURIComponent(repositoryId)}/pull-requests/${number}/picture?head=${head}&file=${index}&side=${side}`, [orgId, repositoryId, number, head])
  const onColumns = (next: 'two' | 'one') => {
    setColumns(next)
    try { window.localStorage.setItem(COLUMNS_KEY, next) } catch { /* it holds for this page */ }
  }
  /** The whole review with the keys, while the focus is on the page and in no field (`Keys`). */
  const onKey = (event: KeyboardEvent) => {
    const { target, key } = event
    if (event.metaKey || event.ctrlKey || event.altKey || event.defaultPrevented || event.nativeEvent.isComposing || !(target instanceof HTMLElement)) return
    if (key === 'Escape' && target.closest('[data-panel="beside"]')) {
      // out of the fields, to where they read
      if (marks) marking.back()
      else cardOf(goOnAt.current ?? reading[0] ?? -1)?.querySelector<HTMLElement>('[data-toggle]')?.focus()
      event.preventDefault()
      return
    }
    if (target.closest(WRITES)) return
    const card = target.closest<HTMLElement>('[data-file]')
    const letter = latinOf(event)
    switch (letter ?? key.toLowerCase()) {
      case 'j': case 'k': marking.goToFile(letter === 'j' ? 1 : -1); break
      case 'n': case 'p': marking.goToChange(letter === 'n' ? 1 : -1); break
      case 'r': {
        if (!card) return
        // its lines fold: the focus stays at its name
        card.querySelector<HTMLElement>('[data-toggle]')?.focus({ preventScroll: true })
        card.querySelector<HTMLInputElement>('[data-mark-read]')?.click()
        break
      }
      case 'c': {
        if (!writing.mayComment) return
        if (marks) comment()
        else marking.goToChange(1)
        break
      }
      case 'a': if (!writing.mayAsk) return; askAbout(); break
      case 'f': openPart('decide'); break
      case 'escape': {
        if (!marks) return
        marking.clear()
        if (target instanceof HTMLTableRowElement) card?.querySelector<HTMLElement>('[data-toggle]')?.focus({ preventScroll: true })
        break
      }
      default: return
    }
    event.preventDefault()
  }

  const places: Places = useMemo(() => ({ nameOf: (path) => names.get(path) ?? null, hrefOf: (to: Spot) => pullRequestPath(slug, repositoryId, number, to) }), [names, slug, repositoryId, number])
  const title = page ? written(page.title) || t('web.pullRequests.untitled') : ''
  useShellTitle(page ? 'web.pullRequests.page.title' : null, { title, number: page ? numberWord(page.repository.provider, number) : '' })

  const back = (
    <ShellLink href={listPath(slug, waiting > 0 ? { view: 'waits' } : {})} className={`${PROJECT_BACK} self-start`} data-all-pull-requests="">
      <ArrowLeft aria-hidden="true" className="size-4 text-accent rtl:rotate-180" />{waiting > 0 ? t('web.pullRequests.page.backWaiting', { count: waiting, number: formatNumber(waiting) }) : t('web.pullRequests.title')}
    </ShellLink>
  )
  if (!page || head === null || !all) {
    if (read.error === null) return <>{back}<LoadingRows label={t('web.pullRequests.page.reading')} /></>
    return (
      <>
        {back}
        {pullRequestRefusal(read.error).isGone
          ? <div className={`${CARD} flex flex-col items-start gap-2 p-5`} data-pull-request-gone=""><h1 ref={onHeading} tabIndex={-1} className="text-label-lg font-semibold outline-none">{t('web.pullRequests.gone.title')}</h1><p className="text-label text-secondary">{t('web.pullRequests.gone.about')}</p></div>
          : <NotRead error={read.error} reading={read.reading} onRetry={read.again} />}
      </>
    )
  }

  const goOn = shown ? nextToRead(steps, shown.files) : null
  goOnAt.current = goOn
  const atFile = spotIndex >= 0 ? spotIndex : goOn
  const current = atFile === null ? null : steps.find((one) => one.files.includes(atFile))?.id ?? null
  const offer = !isSame && (told?.length ?? 0) > 0 && <button type="button" className={`${LINK} min-h-8 self-start text-start max-sm:min-h-11`} onClick={() => setOrder({ order: told ?? [] })} data-take-order="">{t('web.pullRequests.order.take')}</button>
  const side = shown && (
    <ReadingOrder
      steps={steps} files={shown.files} step={current} file={atFile === null ? null : shown.files[atFile]?.path ?? null} words={words} onWords={setWords} asked={asked} hits={hits} explanation={usesAi ? explanation : null} found={found} places={places} offer={offer} keys={<Keys mayComment={writing.mayComment} mayAsk={writing.mayAsk} />}
    />
  )
  const { problem, at: knownAt } = page.known
  const comments = writing.own.comments.filter((text) => text.body.trim() !== '').length
  const isMoreThanFits = shown?.isMore
  const atHost = <a href={page.url} target="_blank" rel="noopener noreferrer" className={`${SECONDARY_BUTTON_CLASS} min-h-9 gap-1.5 max-sm:min-h-11`} data-at-host="">{t('web.pullRequests.atHost', { host })}<ExternalLink aria-hidden="true" className="size-3.5" /></a>
  const pick = (is: 'two' | 'one', says: string) => (
    <label className={`relative cursor-pointer px-3 py-1.5 text-label-sm font-medium has-focus-visible:ring-2 has-focus-visible:ring-accent has-focus-visible:ring-inset ${columns === is ? 'bg-accent-tint text-accent' : 'bg-raised text-foreground hover:bg-fill-hover'}`}>
      <input type="radio" name="pull-request-columns" className="absolute inset-0 cursor-pointer opacity-0" checked={columns === is} onChange={() => onColumns(is)} data-columns={is} />{says}
    </label>
  )
  return (
    <div onKeyDown={onKey} className="flex min-w-0 flex-col gap-3" data-one-pull-request={number} data-ready={shown ? '' : undefined} data-head={head}>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2">{back}
        <span className="flex min-w-0 flex-wrap items-center gap-2">
          {atHost}
          {writing.mayAsk && <SecondaryButton className="min-h-9 max-sm:min-h-11" onClick={() => openPart('ask')} data-open-ask="">{t('web.pullRequests.ask.open')}</SecondaryButton>}
          {writing.own.answer?.may.comment && (
            <PrimaryButton className="min-h-9 gap-2 max-sm:min-h-11" onClick={() => openPart('decide')} data-finish="">
              {t('web.pullRequests.decide.finish')}
              {comments > 0 && <span className="rounded-full bg-raised px-2.5 text-label-sm text-foreground" data-finish-with={comments}>{t('web.pullRequests.decide.comments', { count: comments, number: formatNumber(comments) })}</span>}
            </PrimaryButton>
          )}
        </span>
      </div>
      <header className="flex min-w-0 flex-wrap items-center justify-between gap-x-6 gap-y-2">
        <h1 ref={onHeading} tabIndex={-1} className={`${PAGE_TITLE} min-w-0 flex-1 basis-80 !text-2xl`}>
          <span dir="auto">{title}</span> <span className="font-normal text-secondary">{numberWord(page.repository.provider, number)} · <span title={written(page.repository.name)}>{shortName(page.repository.name)}</span> · {authorWord(t, page.author)}</span>
        </h1>
        <span className="flex flex-wrap items-center gap-1.5" data-pills="">{page.state !== 'open' && <StatePill state={page.state} />}<ChecksPill checks={page.checksAre} />{isOpen && <ReviewPill review={page.review} missing={page.approvalsMissing} />}</span>
      </header>
      {problem && <Notice tone="info"><span data-known-before="">{t(HOST_PROBLEM_KEYS[problem], { host })} <span title={formatDateTime(knownAt)}>{t('web.pullRequests.page.knownAt', { when: formatRelative(knownAt) })}</span></span></Notice>}
      {spot && shown && spotIndex < 0 && <Notice tone="info"><span data-no-spot="">{t('web.pullRequests.page.noSpot', { path: nameOf(spot.path) })}</span></Notice>}
      <div className={`grid min-w-0 items-start gap-3 ${hasPanel ? 'grid-cols-[16rem_minmax(0,1fr)_19rem]' : hasOrder ? 'grid-cols-[17.5rem_minmax(0,1fr)]' : ''}`}>
        {side && (hasOrder ? <div className="sticky top-3 flex max-h-[calc(100dvh-5.5rem)] min-w-0 flex-col">{side}</div> : (
          <details className="min-w-0" open={asked !== '' || undefined}>
            <summary className={`${LINK} inline-flex min-h-8 cursor-pointer items-center max-sm:min-h-11`} data-show-order="">{t('web.pullRequests.order.open')}</summary>
            <div className="pt-2">{side}</div>
          </details>
        ))}
        {!side && <div className={hasOrder ? '' : 'hidden'} />}
        <div className="flex min-w-0 flex-col gap-3">
          {usesAi && <Explanation read={{ ...explanationRead, value: explanation }} head={head} mayExplain={mayExplain && page.head === head} busy={step.busy} refused={step.error} places={places} onWrite={write} />}
          <About client={client} at={at} page={page} head={head} host={host} writing={writing} />
          {filesRead.error !== null && !next && <NotRead error={filesRead.error} reading={filesRead.reading} onRetry={filesRead.again} />}
          {!shown && (filesRead.error === null || next) && <LoadingRows label={t('web.pullRequests.page.readingFiles')} rows={5} />}
          {shown && (
            <>
              <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2">
                <h2 className="text-label-lg font-semibold" data-files={shown.files.length}>{filesWord(t, shown.files.length)}</h2>
                {hasTwo && <div role="radiogroup" aria-label={t('web.pullRequests.columns.label')} className="inline-flex divide-x divide-border overflow-clip rounded-lg border border-border">{pick('two', t('web.pullRequests.columns.two'))}{pick('one', t('web.pullRequests.columns.one'))}</div>}
              </div>
              {markError !== null && !pullRequestRefusal(markError).silent && <Notice><span data-mark-refused="">{t('web.pullRequests.file.notMarked')} {t(pullRequestRefusal(markError).key, pullRequestRefusal(markError).values)}</span></Notice>}
              {shown.files.length === 0 && <p className={`${CARD} px-4 py-6 text-label text-secondary`} data-no-files="">{t('web.pullRequests.page.noFiles')}</p>}
              {writing.talk.error !== null && writing.talk.value === null && !pullRequestRefusal(writing.talk.error).isOff && <Notice><span className="flex flex-wrap items-center justify-between gap-2" data-talk-not-read=""><span className="min-w-0 wrap-anywhere">{t('web.pullRequests.talk.notRead')} {t(pullRequestRefusal(writing.talk.error).key, pullRequestRefusal(writing.talk.error).values)}</span><SecondaryButton onClick={writing.talk.again} disabled={writing.talk.reading} className="min-h-9">{t('cloud.common.tryAgain')}</SecondaryButton></span></Notice>}
              <div ref={files} className="flex min-w-0 flex-col gap-3">
                {steps.map((one) => {
                  const isRead = isStepRead(one, shown.files)
                  const says = stepWord(t, one)
                  return (
                    <section key={one.id} aria-label={says} className="flex min-w-0 flex-col gap-2" data-group={one.id}>
                      <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 px-1 pt-1">
                        <p dir="auto" className="min-w-0 text-label-sm wrap-anywhere text-secondary"><strong id={`group-${one.id}`} className="text-label font-semibold text-foreground">{says}</strong>{one.why && <> · {written(one.why)}</>}</p>
                        {one.files.length > 1 && <button type="button" className={`${LINK} min-h-6 max-sm:min-h-11`} aria-describedby={`group-${one.id}`} onClick={() => markAll(one.files, !isRead)} data-mark-group="">{t(isRead ? 'web.pullRequests.file.groupUnread' : 'web.pullRequests.file.groupRead')}</button>}
                      </div>
                      {one.files.map((index) => {
                        const file = shown.files[index]!
                        const isSpot = index === spotIndex
                        return (
                          <FileCard
                            key={file.path} index={index} file={file} all={all} isSideBySide={isSideBySide} isOpen={opened.get(file.path) ?? isOpenAtFirst(file)} spot={isSpot && !marking.isOver ? (spot!.lines as Lines | null) : null} turn={isSpot ? turn : 0}
                            picked={picked?.index === index ? picked.picked : null} tools={marks?.index === index ? tools : null} onPick={writing.mayComment || writing.mayAsk ? marking.pick : undefined}
                            beside={beside.get(file.path) ?? NONE} url={page.url} host={host} pictureOf={pictureOf} onToggle={onToggle} onRead={onRead}
                          />
                        )
                      })}
                    </section>
                  )
                })}
              </div>
              {isMoreThanFits && <p className={`${CARD} px-4 py-3 text-label-sm text-secondary`} data-more-files="">{t('web.pullRequests.page.moreFiles', { count: shown.files.length, number: formatNumber(shown.files.length), host })}</p>}
            </>
          )}
          <div role="status" className="sticky bottom-3 z-[3] empty:hidden">
            {hasNews && (
              <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-xl border border-accent bg-raised px-4 py-2.5 text-label shadow-elev-2" data-news="">
                <span className="min-w-0 wrap-anywhere">{t('web.pullRequests.page.news', { commit: head.slice(0, 7) })}</span>
                <PrimaryButton onClick={() => { setChosen(page.head); heading.current?.focus({ preventScroll: true }) }} data-show-news="">{t('web.pullRequests.page.showNews')}</PrimaryButton>
              </div>
            )}
          </div>
        </div>
        <WritingPanel isBeside={hasPanel} open={sheet} onClose={() => setSheet(null)}>
          {writing.mayAsk && <Ask client={client} at={at} head={head} places={places} host={host} about={about} onAbout={setAbout} fieldId={PANEL.ask} titleId={PANEL.askTitle} />}
          <Decide
            client={client} at={at} store={writing.store} own={writing.own} page={page} head={head} host={host} places={places} ways={writing.talk.isOther ? null : writing.talk.value?.ways ?? null} stray={writing.stray} mustBeFixed={found.open.filter((finding) => finding.severity === 'must').length} name={writing.name} startRepair={writing.startRepair}
            onChanged={pageAgain} onGo={goToComment} fieldId={PANEL.decide} titleId={PANEL.decideTitle}
          />
        </WritingPanel>
      </div>
    </div>
  )
}
