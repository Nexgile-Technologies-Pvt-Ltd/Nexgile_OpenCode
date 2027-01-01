/**
 * BIG-2: one page of the agent, read whole before it is taken over: its flags, its text as wide as a page with what each place rests on, and
 * the other pages beside it. A person changes words in it or leaves a requirement out, and one press at the foot, always in reach, takes it
 * over and opens the next one that waits.
 *
 * What was changed stays with the tab (`kept-words.ts`) until the page is taken over, also when the agent's text becomes another one meanwhile.
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { Editor } from '@tiptap/react'
import { ArrowLeft, ChevronLeft, ChevronRight, CircleCheck } from 'lucide-react'
import type { PagesToTake, PageToTake, PageToTakeText } from '@nexgile/platform-client'
import { isSpecDocumentKind } from '@nexgile/spec-editor'
import { formatNumber } from '../../format'
import { Notice, PRIMARY_BUTTON_CLASS, PrimaryButton, SECONDARY_BUTTON_CLASS, SecondaryButton } from '../../pages/page-parts'
import { useKeptMost } from '../../shell/kept-place'
import { wayFromHere } from '../../shell/router'
import { copyText } from '../components/copy-text'
import { KIND_LOOK, KindChip } from '../components/KindChip'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { SPECS_LINK, SPECS_LINK_ACTION, SPECS_PANEL } from '../components/specs-styles'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { useUnsavedInTab } from '../hooks/useUnsaved'
import { goToPlace } from '../sources/useRequirementSources'
import { runReportPath, takeOverPath } from '../paths'
import { specsProblem, type SpecsProblem } from '../specs-errors'
import { changeWords, flagWords, isSamePage, isSentHere, madePath, mayReadPage, maySend, nextWaiting, pageKey, placeWords, textMark, typeWords, waits, type OwnWords, type PageRef, type PagesOf } from './model'
import { ChangeText } from './ChangeText'
import { keepWords, wordsOf } from './kept-words'
import { SaidLine, SentLine, SentWords, WhoMay, type PagePlace } from './parts'
import type { Pages } from './use-pages'
import type { SendPages } from './use-send'
import { WrittenPage } from './WrittenPage'

/** How long after the last letter the words are read and kept. */
const KEEP_MS = 300
/** Pages beside the one that is read, at once. */
const BESIDE = 100

type TextState = { status: 'loading' } | { status: 'error'; problem: SpecsProblem } | { status: 'ready'; text: PageToTakeText }

/** The text of a page, read again when the page stands differently than before. */
function usePageText(client: SpecsClient, orgId: string, projectId: string, of: PagesOf, page: PageToTake): { state: TextState; retry(): void } {
  const [state, setState] = useState<TextState>({ status: 'loading' })
  const [round, setRound] = useState(0)
  const { chatId, messageId, proposalId } = page
  // WHL-3: a page of a run that works for somebody else is read by the run, not by a chat that only they have
  const runId = page.mayRead && 'run' in of ? of.run : null
  const isSent = isSentHere(page)
  // what a run found out about a rule, what a second agent added, a source that is gone, somebody who was faster: the row in the list says so
  const stands = JSON.stringify([page.state, page.flags, page.flag, page.checking, page.isLookedAt, page.criteria, page.sources, page.code])
  useEffect(() => {
    const reading =
      isSent
        ? client.call('specs.sentPages.get', { params: { orgId, projectId, messageId, proposalId } })
        : runId !== null
        ? client.call('specs.pagesToTake.getOfRun', { params: { orgId, projectId, runId, messageId, proposalId } })
        : chatId !== null && client.call('specs.pagesToTake.get', { params: { orgId, chatId, messageId, proposalId } })
    if (!reading) return
    let isOver = false
    reading.then(
      (text) => !isOver && setState({ status: 'ready', text }),
      (error: unknown) => !isOver && setState((now) => (now.status === 'ready' ? now : { status: 'error', problem: specsProblem(error) })),
    )
    return () => {
      isOver = true
    }
  }, [client, orgId, projectId, isSent, runId, chatId, messageId, proposalId, stands, round])
  return {
    state,
    retry: () => {
      setState({ status: 'loading' })
      setRound((n) => n + 1)
    },
  }
}

interface ReaderProps {
  client: SpecsClient
  orgId: string
  projectId: string
  list: PagesToTake
  of: PagesOf
  at: PageRef
  place: PagePlace
  owner: string
  pages: Pages
  sending: SendPages
  /** Opens **Send to somebody** for these. */
  onAsk(pages: readonly PageToTake[]): void
}

export function PageReader(props: ReaderProps) {
  const { t } = useTranslation()
  const { list, of, at, place } = props
  const page = list.items.find((p) => isSamePage(p, at))
  const all = takeOverPath(place.orgSlug, place.projectKey, of)
  return (
    <div className="@container min-w-0 scroll-mt-4" data-take-over-reader="">
      <div className="grid min-w-0 grid-cols-1 gap-4 @4xl:grid-cols-[15rem_minmax(0,1fr)]">
        <PagesBeside list={list} of={of} at={at} place={place} owner={props.owner} />
        <div className="flex min-w-0 flex-col gap-4">
          <ShellLink href={all} className="inline-flex w-fit items-center gap-1.5 text-label-sm font-medium text-muted-foreground hover:text-accent pointer-coarse:min-h-11 @4xl:hidden" data-take-over-all="">
            <ArrowLeft aria-hidden="true" className="size-4 rtl:rotate-180" />
            {t('specs.takeOver.allPages', { count: list.items.length, n: formatNumber(list.items.length) })}
          </ShellLink>
          <SaidLine said={props.pages.said} place={place} />
          <SentLine said={props.sending.said} />
          {page ? <OnePage key={pageKey(page)} {...props} page={page} /> : <p className="text-label-sm" data-take-over-missing="">{'sent' in props.of ? t('specs.takeOver.send.notHere') : t('specs.takeOver.missing')}</p>}
        </div>
      </div>
    </div>
  )
}

/** All pages of the answer, beside the one that is read. */
function PagesBeside({ list, of, at, place, owner }: Pick<ReaderProps, 'list' | 'of' | 'at' | 'place' | 'owner'>) {
  const { t } = useTranslation()
  const box = useRef<HTMLUListElement>(null)
  const index = list.items.findIndex((p) => isSamePage(p, at))
  const [shown, setShown] = useKeptMost('pages-beside', BESIDE)
  const rows = Math.max(shown, Math.ceil((index + 1) / BESIDE) * BESIDE)
  useEffect(() => {
    const current = box.current?.querySelector<HTMLElement>('[aria-current]')
    if (current && box.current) box.current.scrollTop = current.offsetTop - box.current.clientHeight / 2
  }, [index])
  return (
    <nav aria-label={t('specs.takeOver.allPagesLabel')} className="sticky top-4 hidden max-h-[calc(100dvh-7rem)] min-w-0 flex-col gap-2 self-start @4xl:flex" data-take-over-beside={list.items.length}>
      <ShellLink href={takeOverPath(place.orgSlug, place.projectKey, of)} className="inline-flex w-fit items-center gap-1.5 text-label-sm font-medium text-muted-foreground hover:text-accent" data-take-over-all="">
        <ArrowLeft aria-hidden="true" className="size-4 rtl:rotate-180" />
        {t('specs.takeOver.allPages', { count: list.items.length, n: formatNumber(list.items.length) })}
      </ShellLink>
      <ul ref={box} className="relative flex min-h-0 flex-col gap-0.5 overflow-y-auto p-0.5">
        {list.items.slice(0, rows).map((p) => {
          const Icon = p.flag ? KIND_LOOK[p.flag.kind].icon : p.state === 'taken' ? CircleCheck : null
          const canRead = mayReadPage(p)
          const state = p.flag ? t(KIND_LOOK[p.flag.kind].word) : p.state === 'taken' ? t('specs.takeOver.inProject') : ''
          const isHere = isSamePage(p, at)
          return (
            <li key={pageKey(p)}>
              <ShellLink
                href={canRead ? takeOverPath(place.orgSlug, place.projectKey, of, p) : (madePath(place.orgSlug, place.projectKey, p) ?? takeOverPath(place.orgSlug, place.projectKey, of, p))}
                aria-current={isHere ? 'page' : undefined}
                className={`flex min-w-0 items-start gap-2 rounded-md px-2 py-1.5 text-label-sm ${isHere ? 'bg-accent-tint font-medium text-accent' : 'hover:bg-foreground/5'}`}
                data-page-beside={pageKey(p)}
              >
                <span aria-hidden="true" className="mt-0.5 size-4 shrink-0">{Icon && <Icon className="size-4" />}</span>
                <span className="min-w-0 flex-1 wrap-anywhere">
                  <span dir="auto">{p.title}</span>
                  {state && <span className="sr-only">, {state}</span>}
                  {wordsOf(owner, pageKey(p)) && <span className="block text-foreground/70">{t('specs.takeOver.changedShort')}</span>}
                </span>
              </ShellLink>
            </li>
          )
        })}
        {rows < list.items.length && <li><button type="button" className={`${SPECS_LINK_ACTION} px-2 py-1.5 text-label-sm`} onClick={() => setShown(rows + BESIDE)}>{t('specs.takeOver.more', { count: Math.min(BESIDE, list.items.length - rows), n: formatNumber(Math.min(BESIDE, list.items.length - rows)) })}</button></li>}
      </ul>
    </nav>
  )
}

function OnePage({ client, orgId, projectId, list, of, page, place, owner, pages, sending, onAsk }: ReaderProps & { page: PageToTake }) {
  const { t } = useTranslation()
  const id = useId()
  const key = pageKey(page)
  const canRead = mayReadPage(page)
  const isOpen = canRead && page.state !== 'taken' && page.state !== 'gone'
  const heading = useRef<HTMLHeadingElement>(null)
  // whoever goes from page to page begins at the title of each
  useEffect(() => {
    heading.current?.focus({ preventScroll: true })
    heading.current?.closest('[data-take-over-reader]')?.scrollIntoView({ block: 'start' })
  }, [])
  const at = list.items.findIndex((p) => isSamePage(p, page))
  const [before, after] = [list.items[at - 1], list.items[at + 1]]
  const facts = [
    page.under ? t('specs.takeOver.under', { type: typeWords(page, t), parent: page.under }) : typeWords(page, t),
    ...(page.change ? [changeWords(page, t)!] : []),
    ...(page.requirements > 0 ? [t('specs.takeOver.requirements', { count: page.requirements, n: formatNumber(page.requirements) })] : []),
    ...(page.criteria > 0 ? [t('specs.takeOver.criteria', { count: page.criteria, n: formatNumber(page.criteria) })] : []),
    ...(page.sources > 0 ? [t('specs.takeOver.sources', { count: page.sources, n: formatNumber(page.sources) })] : []),
    ...(page.code > 0 ? [t('specs.takeOver.code', { count: page.code, n: formatNumber(page.code) })] : []),
  ]
  const href = madePath(place.orgSlug, place.projectKey, page)
  return (
    <article aria-labelledby={id} className="flex min-w-0 flex-col gap-4" data-page-open={key} data-page-state={page.state}>
      <header className="flex min-w-0 flex-col gap-1">
        <h2 ref={heading} id={id} tabIndex={-1} className="scroll-mt-4 text-2xl font-semibold tracking-tight wrap-anywhere outline-none"><span dir="auto">{page.title}</span></h2>
        <p className="text-label-sm wrap-anywhere text-foreground/70" data-page-facts="">{facts.join(' · ')}</p>
      </header>
      <WhoMay pages={list} />
      <SentWords page={page} isBusy={sending.busy.has(key)} onTakeBack={list.mayTake && maySend(page) ? (p) => void sending.takeBack(p) : null} />
      {sending.problem?.key === key && <SpecsProblemNotice problem={sending.problem.problem} />}
      {page.state === 'taken' && <Standing words={t(page.change ? 'specs.takeOver.change.isThere' : 'specs.takeOver.isThere')} href={href} open={t('specs.takeOver.open')} name={t('specs.takeOver.openOf', { title: page.title })} state="taken" />}
      {page.state === 'gone' && <Standing words={t(page.change ? 'specs.takeOver.change.isGone' : 'specs.takeOver.isGone')} href={null} open="" name="" state="gone" />}
      {!canRead && page.state !== 'gone' && page.state !== 'taken' && <Standing words={page.of?.name ? t('specs.takeOver.notYours', { name: page.of.name }) : t('specs.takeOver.notYoursGone')} href={href} open={t('specs.takeOver.open')} name={t('specs.takeOver.openOf', { title: page.title })} state="not_yours" />}
      {!isOpen && <LeftWords owner={owner} page={page} />}
      {isOpen && <PageText {...{ client, orgId, projectId, list, of, page, place, owner, pages, sending, onAsk, before, after }} />}
      {!isOpen && <Foot {...{ of, place, before, after }} />}
    </article>
  )
}

function Standing({ words, href, open, name, state }: { words: string; href: string | null; open: string; name: string; state: string }) {
  return (
    <div className={`${SPECS_PANEL} flex min-w-0 flex-wrap items-center gap-3 px-4 py-4 text-label-sm sm:px-5`} data-page-standing={state}>
      <p className="min-w-0 flex-1 wrap-anywhere">{words}</p>
      {href && <ShellLink href={href} className={PRIMARY_BUTTON_CLASS} aria-label={name}>{open}</ShellLink>}
    </div>
  )
}

/** The page was taken over somewhere else, without what was changed here: those words are still there to be copied. */
function LeftWords({ owner, page }: { owner: string; page: PageToTake }) {
  const { t } = useTranslation()
  const [own, setOwn] = useState(() => wordsOf(owner, pageKey(page)))
  const [copied, setCopied] = useState<boolean | null>(null)
  if (!own) return null
  return (
    <div className={`${SPECS_PANEL} flex min-w-0 flex-col gap-3 px-4 py-4 text-label-sm sm:px-5`} data-page-left-words="">
      <p className="wrap-anywhere">{t('specs.takeOver.withoutYours')}</p>
      <div className="flex flex-wrap items-center gap-2">
        <SecondaryButton onClick={() => void copyText(own.text).then(() => setCopied(true), () => setCopied(false))}>{t('specs.takeOver.copy')}</SecondaryButton>
        <SecondaryButton onClick={() => { keepWords(owner, pageKey(page), null); setOwn(null) }}>{t('specs.takeOver.forget')}</SecondaryButton>
        <span role="status">{copied === null ? '' : t(copied ? 'specs.takeOver.copied' : 'specs.takeOver.notCopied')}</span>
      </div>
    </div>
  )
}

interface FootProps {
  of: PagesOf
  place: PagePlace
  before: PageToTake | undefined
  after: PageToTake | undefined
  children?: ReactNode
  /** What there is to say about the page, beside its button. */
  words?: ReactNode
}

/** The buttons at the foot of the page, which stay in sight and in reach while the text scrolls above them. */
function Foot({ of, place, before, after, children, words }: FootProps) {
  const { t } = useTranslation()
  const step = (to: PageToTake | undefined, words: string, name: string, icon: ReactNode, which: string) =>
    to && (
      <ShellLink href={takeOverPath(place.orgSlug, place.projectKey, of, to)} className={`${SECONDARY_BUTTON_CLASS} gap-1.5 px-3 pointer-coarse:min-h-11`} aria-label={name} title={to.title} data-page-step={which}>
        {which === 'before' && icon}<span className="hidden @md:inline">{words}</span>{which === 'after' && icon}
      </ShellLink>
    )
  return (
    <div className="@container sticky bottom-0 z-10 -mx-1 flex min-w-0 flex-col gap-2 border-t border-border bg-background px-1 py-3" data-page-foot="">
      {words}
      <div className="flex min-w-0 items-end gap-2">
        {step(before, t('specs.takeOver.before'), t('specs.takeOver.beforeOf', { title: before?.title ?? '' }), <ChevronLeft aria-hidden="true" className="size-4 rtl:rotate-180" />, 'before')}
        {step(after, t('specs.takeOver.after'), t('specs.takeOver.afterOf', { title: after?.title ?? '' }), <ChevronRight aria-hidden="true" className="size-4 rtl:rotate-180" />, 'after')}
        <div className="ms-auto flex min-w-0 flex-wrap items-center justify-end gap-2">{children}</div>
      </div>
    </div>
  )
}

const NO_LEFT: readonly string[] = []

function PageText({ client, orgId, projectId, list, of, page, place, owner, pages, onAsk, before, after }: Omit<ReaderProps, 'at'> & { page: PageToTake; before: PageToTake | undefined; after: PageToTake | undefined }) {
  const { t } = useTranslation()
  const hint = useId()
  const key = pageKey(page)
  const { state, retry } = usePageText(client, orgId, projectId, of, page)
  const [own, setOwn] = useState<OwnWords | null>(() => wordsOf(owner, key))
  /** Another one for the same page: the editor begins again with another text. */
  const [round, setRound] = useState(0)
  /** What was thrown away a moment ago, for whoever did not mean it. */
  const [thrown, setThrown] = useState<OwnWords | null>(null)
  const [said, setSaid] = useState('')
  const editor = useRef<Editor | null>(null)
  const setEditor = useCallback((now: Editor | null) => void (editor.current = now), [])
  const text = state.status === 'ready' ? state.text : null
  const canWrite = list.mayTake && page.state === 'waits' && !page.change
  const agents = text?.markdown ?? ''
  /** The agent's text that the editor began with. */
  const begun = useRef<string | null>(null)
  if (begun.current === null && text) begun.current = agents

  // ── what somebody writes ──
  const typed = useRef<{ read: () => string; timer: ReturnType<typeof setTimeout> } | null>(null)
  const latest = useRef(own)
  const keep = useCallback(
    (next: OwnWords | null) => {
      latest.current = next
      setOwn(next)
      keepWords(owner, key, next)
    },
    [owner, key],
  )
  const change = (words: string, left: readonly string[]) => {
    const isSame = left.length === 0 && words.trimEnd() === (begun.current ?? agents).trimEnd()
    keep(isSame ? null : { text: words, left: [...left], kind: text!.kind, from: latest.current?.from ?? textMark(begun.current ?? agents) })
  }
  const flush = useRef(() => {})
  flush.current = () => {
    const now = typed.current
    if (!now) return
    clearTimeout(now.timer)
    typed.current = null
    change(now.read(), latest.current?.left ?? NO_LEFT)
  }
  const onChange = useCallback((read: () => string) => {
    if (typed.current) clearTimeout(typed.current.timer)
    typed.current = { read, timer: setTimeout(() => flush.current(), KEEP_MS) }
    setThrown(null)
  }, [])
  useEffect(() => {
    const now = () => flush.current()
    window.addEventListener('pagehide', now)
    return () => {
      window.removeEventListener('pagehide', now)
      now()
    }
  }, [])
  useUnsavedInTab(own !== null)

  const onLeave = (anchor: string, title: string, isLeft: boolean) => {
    flush.current()
    const left = latest.current?.left ?? NO_LEFT
    change(latest.current?.text ?? begun.current ?? agents, isLeft ? [...left, anchor] : left.filter((one) => one !== anchor))
    setSaid(t(isLeft ? 'specs.takeOver.saidLeft' : 'specs.takeOver.saidBack', { place: `${anchor} ${title}`.trim() }))
  }
  const beginAgain = () => {
    begun.current = agents
    setRound((n) => n + 1)
  }
  const throwAway = () => {
    flush.current()
    setThrown(latest.current)
    keep(null)
    beginAgain()
    setSaid('')
  }
  const bringBack = () => {
    keep(thrown)
    setThrown(null)
    beginAgain()
  }
  // the agent's text is another one since, and nobody wrote in the one that shows
  useEffect(() => {
    if (!text || begun.current === text.markdown || latest.current || typed.current) return
    begun.current = text.markdown
    setRound((n) => n + 1)
  }, [text])

  // ── taking it over ──
  const isBusy = pages.busy.has(key)
  const press = async () => {
    const leadOn = wayFromHere()
    flush.current()
    // the next page of the list as it was when this one was read
    const next = nextWaiting(list.items, page)
    const took = await pages.take(page)
    if (!took || (took.is === 'there' && took.ownWordsLeft)) return
    leadOn(next ? takeOverPath(place.orgSlug, place.projectKey, of, next) : takeOverPath(place.orgSlug, place.projectKey, of))
  }

  const flags = useMemo(() => text?.flags ?? [], [text])
  const called = useMemo(() => (text ? placeWords(text.markdown, text.kind, text.flags.flatMap((f) => f.anchor ?? [])) : null), [text])
  const sources = useMemo(() => text?.sources ?? [], [text])
  if (state.status === 'loading') return <SkeletonRows rows={8} label={t('specs.takeOver.loadingPage')} />
  if (state.status === 'error' || !text || !isSpecDocumentKind(text.kind)) return <SpecsProblemNotice problem={state.status === 'error' ? state.problem : { key: 'specs.takeOver.missing' }} onRetry={retry} />
  const isOther = own !== null && own.from !== textMark(agents)
  const left = own?.left ?? NO_LEFT
  const problem = pages.problems.get(key) ?? null
  return (
    <>
      {page.state === 'not_yours' && <Notice tone="info">{page.of?.name ? t('specs.takeOver.readOnly', { name: page.of.name }) : t('specs.takeOver.readOnlyGone')}</Notice>}
      {page.state === 'writing' && <Notice tone="info">{t('specs.takeOver.stillWriting')}</Notice>}
      {page.state === 'text_waits' && <Notice tone="info">{t(page.change ? 'specs.takeOver.change.textWaits' : 'specs.takeOver.textWaitsLong')}</Notice>}
      {flags.length > 0 && (
        <section aria-label={t('specs.takeOver.flagsLabel')} className={`${SPECS_PANEL} px-4 sm:px-5`} data-page-flags={flags.length}>
          <ul className="divide-y divide-border">
            {flags.map((flag, i) => (
              <li key={i} className="flex min-w-0 flex-wrap items-start gap-x-3 gap-y-1 py-2.5 text-label-sm" data-flag={flag.kind} data-flag-reason={flag.reason}>
                <KindChip kind={flag.kind} />
                <span className="min-w-0 flex-1 basis-48 wrap-anywhere" dir="auto">{flagWords(flag, t)}</span>
                {flag.anchor !== null && !page.change && (
                  <button type="button" className={`${SPECS_LINK_ACTION} text-accent pointer-coarse:min-h-11`} onClick={() => !goToPlace(editor.current, text.kind, flag.anchor!) && setSaid(t('specs.takeOver.placeGone'))} data-flag-place={flag.anchor}>
                    {t('specs.takeOver.showPlace', { place: called?.get(flag.anchor) })}
                  </button>
                )}
              </li>
            ))}
          </ul>
          {'run' in of && list.mayTake && waits(page) && !page.change && flags.some((f) => f.reason === 'said') && (
            <p className="border-t border-border py-2.5 text-label-sm" data-page-decide="">
              {t('specs.takeOver.decideFirst')} <ShellLink href={runReportPath(place.orgSlug, place.projectKey, of.run)} className={SPECS_LINK}>{t('specs.takeOver.toReport')}</ShellLink>
            </p>
          )}
        </section>
      )}
      {page.checking > 0 && <p className="text-label-sm text-foreground/70" data-page-checking={page.checking}>{t('specs.takeOver.checkingLong', { count: page.checking, n: formatNumber(page.checking) })}</p>}
      {page.isLookedAt && <p className="text-label-sm text-foreground/70" data-page-looked-at="">{t('specs.takeOver.lookedAtLong')}</p>}
      {text.leftOut.length > 0 && (
        <details className="text-label-sm" data-page-short={text.leftOut.length}>
          <summary className="cursor-pointer">{t('specs.takeOver.shortHere', { count: text.leftOut.length, n: formatNumber(text.leftOut.length) })}</summary>
          <pre tabIndex={0} className="mt-2 max-h-80 overflow-auto rounded-md border border-border p-3 whitespace-pre-wrap wrap-anywhere">{text.leftOut.join('\n\n')}</pre>
        </details>
      )}
      {isOther && (
        <div className={`${SPECS_PANEL} flex min-w-0 flex-wrap items-center gap-3 px-4 py-3 text-label-sm sm:px-5`} data-page-other="">
          <p className="min-w-0 flex-1 basis-60 wrap-anywhere">{t('specs.takeOver.otherText')}</p>
          <SecondaryButton onClick={throwAway}>{t('specs.takeOver.takeNewText')}</SecondaryButton>
        </div>
      )}
      {canWrite && <p id={hint} className="text-label-sm text-foreground/70">{t(page.requirements > 0 ? 'specs.takeOver.hintLeave' : 'specs.takeOver.hint')}</p>}
      {page.change ? <ChangeText changes={text.changes} href={madePath(place.orgSlug, place.projectKey, page)} title={page.title} /> : <div className={`${SPECS_PANEL} min-w-0`}>
        <WrittenPage
          key={round}
          orgId={orgId}
          projectId={projectId}
          kind={text.kind}
          markdown={own?.text ?? begun.current ?? agents}
          flags={flags}
          sources={sources}
          left={left}
          label={t('specs.takeOver.textOf', { title: page.title })}
          describedBy={canWrite ? hint : undefined}
          onChange={canWrite ? onChange : undefined}
          onLeave={canWrite ? onLeave : undefined}
          onSay={(sentence) => setSaid(t(sentence))}
          onEditor={setEditor}
        />
      </div>}
      <Foot
        of={of}
        place={place}
        before={before}
        after={after}
        words={
          <div className="flex min-w-0 flex-col gap-2 empty:hidden">
            {problem && <SpecsProblemNotice problem={problem} />}
            {own && (
              <p className="text-label-sm" data-page-own="">
                {left.length > 0 ? t('specs.takeOver.ownLeft', { count: left.length, n: formatNumber(left.length) }) : t('specs.takeOver.own')}{' '}
                <button type="button" className={`${SPECS_LINK_ACTION} text-accent`} onClick={throwAway} data-page-throw="">{t('specs.takeOver.throwAway')}</button>
              </p>
            )}
            {thrown && !own && (
              <p className="text-label-sm" data-page-thrown="">
                {t('specs.takeOver.thrown')} <button type="button" className={`${SPECS_LINK_ACTION} text-accent`} onClick={bringBack} data-page-bring-back="">{t('specs.takeOver.bringBack')}</button>
              </p>
            )}
            <p role="status" data-press-result="" className="text-label-sm empty:sr-only" data-page-said="">{said}</p>
          </div>
        }
      >
        {list.mayTake && maySend(page) && <SecondaryButton className="px-3 pointer-coarse:min-h-11" onClick={() => onAsk([page])} data-page-send="">{t('specs.takeOver.send.button')}</SecondaryButton>}
        {list.mayTake && waits(page) && (
          <PrimaryButton className="pointer-coarse:min-h-11" disabled={isBusy} onClick={() => void press()} data-page-accept="">
            {t(isBusy ? 'specs.takeOver.accepting' : page.flags > 0 ? 'specs.takeOver.acceptFlag' : page.change ? 'specs.takeOver.change.accept' : 'specs.takeOver.acceptPage', { count: page.flags })}
          </PrimaryButton>
        )}
      </Foot>
    </>
  )
}
