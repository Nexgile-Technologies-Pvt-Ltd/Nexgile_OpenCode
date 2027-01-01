/** **Talk with the agent**, `/o/:orgSlug/agents/talk` (EVR-4, docs/cloud/talk-with-the-agent.md). */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import type { OrgTalk } from '@nexgile/platform-client'
import { cloudPathOf } from '@nexgile/shared/all-work/cloud'
import { TextWithSigns } from '@nexgile/ui/hidden-sign'
import { MessageRuleBeforeSend } from '@/components/app-shell/input/structured/MessageRuleRequest'
import { changeDictationSettings, useDictationSettings } from '@/dictation/settings'
import { budgetEndWords } from '../budgets/refusal'
import { chatBookFor } from '../cloud/agents/chat-books'
import { coworkPath } from '../cloud/agents/agents-model'
import { orgDictation } from '../dictation/host'
import { AnswerMarkdown } from '../specs/agent/chat/AnswerMarkdown'
import { PAGE_TITLE } from '../pages/page-headings'
import { PRIMARY_BUTTON_CLASS, SECONDARY_BUTTON_CLASS } from '../pages/page-parts'
import { ErrorScreen } from '../shell/ErrorScreen'
import { useSetFlag } from '../shell/flags'
import { LoadingScreen } from '../shell/LoadingScreen'
import { useCurrentOrg } from '../shell/OrgRoute'
import { usePageHeadingFocus } from '../shell/page-heading'
import { platform } from '../shell/platform'
import { useShellSearch } from '../shell/router'
import type { ShellPageProps } from '../shell/routes'
import { useKnownSession } from '../shell/session'
import { ShellLink } from '../shell/ShellLink'
import { Ball } from './Ball'
import { browserTalk, type BrowserTalk } from './browser'
import { findListener, type Listener } from './listener'
import { type AgentEntry, type DeedEntry, type Entry, phaseWords, type Problem, type Talk, type TalkEnd, textOf } from './talk'
import { aboutOf, wasAskedToTalk } from './way-in'
import './talk.css'

const WIDE_BUTTON = 'min-h-12 flex-1 rounded-xl px-4 text-body font-medium'
const END_BUTTON = 'inline-flex items-center justify-center bg-destructive-solid text-on-destructive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-destructive focus-visible:ring-offset-2 focus-visible:ring-offset-background'
const MB = 1_000_000

export const clockOf = (seconds: number): string => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`

interface Ready {
  settings: OrgTalk
  listener: Listener
}
/** Without a listener where nobody can talk: this person only reads, or speech is not turned into text here. */
type Known = Ready | { settings: OrgTalk; listener: null }

export default function TalkPage(_props: ShellPageProps) {
  const { t } = useTranslation()
  const { orgId } = useCurrentOrg()
  const isHearingOn = useSetFlag('cloud.dictation_languages', orgId)
  const dictation = useDictationSettings()
  const [ready, setReady] = useState<Known | 'failed' | null>(null)
  const [asked, setAsked] = useState(0)
  useEffect(() => {
    let isHere = true
    platform.call('talk.get', { params: { orgId } }).then(async (settings): Promise<Known> => ({
      settings, listener: settings.mayTalk && isHearingOn ? await findListener({ host: orgDictation(orgId), settings: dictation, change: changeDictationSettings }) : null,
    } as Known)).then((known) => { if (isHere) setReady(known) }, () => { if (isHere) setReady('failed') })
    return () => { isHere = false }
  }, [orgId, isHearingOn, dictation, asked])
  if (ready === null) return <LoadingScreen />
  if (ready === 'failed') return <ErrorScreen onRetry={() => { setReady(null); setAsked((before) => before + 1) }} />
  return (
    <div className="mx-auto flex h-full w-full max-w-xl min-w-0 flex-col font-sans text-foreground" data-talk-page="">
      {ready.listener ? <TalkHere {...ready} /> : <Closed text={t(ready.settings.mayTalk ? 'talk.page.needsDictation' : 'talk.page.readsOnly')} />}
    </div>
  )
}

function Closed({ text }: { text: string }) {
  const { t } = useTranslation()
  const { slug } = useCurrentOrg()
  const heading = usePageHeadingFocus()
  return (
    <div className="flex flex-col items-start gap-3 px-4 py-8">
      <h1 ref={heading} tabIndex={-1} className={`outline-none ${PAGE_TITLE}`}>{t('talk.page.title')}</h1>
      <p className="text-body text-secondary">{text}</p>
      <ShellLink href={coworkPath(slug)} className={`${SECONDARY_BUTTON_CLASS} min-h-11`}>{t('talk.page.toCowork')}</ShellLink>
    </div>
  )
}

function TalkHere({ settings, listener }: Ready) {
  const { t, i18n } = useTranslation()
  const { orgId } = useCurrentOrg()
  const userId = useKnownSession().session?.user.id ?? ''
  const dictation = useDictationSettings()
  const about = aboutOf(useShellSearch())
  const [running, setRunning] = useState<BrowserTalk | null>(null)
  const begin = useCallback(() => {
    if (listener.kind === 'fetch') return
    const made = browserTalk({
      client: platform, orgId, settings, engine: listener.engine, dictation, i18n, ...(about && { about }),
      keep: (turns, id) => void chatBookFor(userId, orgId).keepTalk(id, turns),
    })
    setRunning((before) => {
      before?.close()
      return made
    })
    void made.talk.start()
  }, [listener, orgId, settings, dictation, i18n, about, userId])
  const runningRef = useRef<BrowserTalk | null>(null)
  runningRef.current = running
  useEffect(() => () => runningRef.current?.close(), [])
  // Somebody pressed Talk elsewhere: no second press
  const [isAsked] = useState(wasAskedToTalk)
  const hasBegun = useRef(false)
  useEffect(() => {
    if (!isAsked || hasBegun.current) return
    hasBegun.current = true
    begin()
  }, [isAsked, begin])
  if (!running) return <Beginning settings={settings} listener={listener} onBegin={begin} isOnItsWay={isAsked && listener.kind !== 'fetch'} title={t('talk.page.title')} />
  return <Running key={running.talk.id} running={running} onAgain={begin} />
}

/** What it is, who hears it, and how much of the day is left. */
function Beginning({ settings, listener, onBegin, isOnItsWay, title }: Ready & { onBegin: () => void; isOnItsWay: boolean; title: string }) {
  const { t } = useTranslation()
  const heading = usePageHeadingFocus()
  const [share, setShare] = useState<number | null>(null)
  const [hasFailed, setHasFailed] = useState(false)
  const { minutesPerDay, usedSeconds } = settings
  const minutesLeft = minutesPerDay === null ? null : Math.max(0, Math.floor((minutesPerDay * 60 - usedSeconds) / 60))
  const isUsed = minutesPerDay !== null && usedSeconds >= minutesPerDay * 60
  const fetchModel = () => {
    if (listener.kind !== 'fetch') return
    setHasFailed(false)
    setShare(0)
    listener.load(setShare).then(() => setShare(1), () => {
      setShare(null)
      setHasFailed(true)
    })
  }
  if (isOnItsWay) return <LoadingScreen label={t('talk.phase.starting')} />
  const size = listener.kind === 'fetch' ? Math.round(listener.bytes / MB) : 0
  return (
    <div className="flex min-h-full flex-col gap-5 px-4 pt-6 pb-4">
      <Ball look="calm" />
      <div className="flex flex-col gap-2 text-center">
        <h1 ref={heading} tabIndex={-1} className={`outline-none ${PAGE_TITLE}`}>{title}</h1>
        <p className="text-body text-secondary">{t('talk.page.about')}</p>
      </div>
      <ul className="flex flex-col gap-2 text-body">
        {['waiting', 'state', 'tell'].map((one) => <li key={one} className="self-end rounded-2xl bg-foreground/5 px-4 py-2">{t(`talk.example.${one}`)}</li>)}
      </ul>
      <div className="mt-auto flex flex-col gap-3 pt-4">
        {listener.kind === 'fetch' ? (
          <>
            <p className="text-label text-secondary">{t(`dictation.model.why${listener.why === 'browser' ? 'Browser' : listener.why === 'gone' ? 'Gone' : listener.why === 'reads' ? 'Reads' : 'None'}`)} {t('dictation.model.text')}</p>
            {hasFailed && <p role="alert" className="text-label text-destructive">{t('talk.page.notFetched')}</p>}
            {share === null
              ? <button type="button" className={`${PRIMARY_BUTTON_CLASS} ${WIDE_BUTTON}`} onClick={fetchModel} data-talk-fetch="">{t('dictation.model.fetch', { size })}</button>
              : <p role="status" className="text-center text-label">{t('talk.page.fetching', { percent: Math.round(share * 100) })}</p>}
          </>
        ) : (
          <button type="button" className={`${PRIMARY_BUTTON_CLASS} ${WIDE_BUTTON}`} onClick={onBegin} disabled={isUsed} data-talk-begin="">{t('talk.page.begin')}</button>
        )}
        <p className="text-center text-label-sm text-secondary">
          {isUsed ? t('talk.end.limit') : (
            <>
              {listener.kind === 'connection' ? t('talk.page.heardAt', { name: listener.name }) : t('talk.page.heardHere')}
              {minutesLeft !== null && <> {t('talk.page.minutesLeft', { count: minutesLeft })}</>}
            </>
          )}
        </p>
      </div>
    </div>
  )
}

const END_KEY: Record<Exclude<TalkEnd['why'], 'microphone'>, string> = { bye: 'bye', quiet: 'quiet', limit: 'limit', elsewhere: 'elsewhere', access: 'access', failed: 'failed' }
const ANSWER_PROBLEM: Record<string, string> = {
  no_model: 'cloud.cowork.direct.noModel', model: 'cloud.cowork.direct.modelGone', too_long: 'cloud.cowork.direct.tooLong', filtered: 'cloud.cowork.direct.filtered', credentials: 'cloud.cowork.direct.credentials',
  balance: 'cloud.cowork.direct.balance', limited: 'cloud.cowork.direct.limited', timeout: 'cloud.cowork.direct.timeout', provider: 'cloud.cowork.direct.provider', rules: 'cloud.cowork.direct.uncheckedAll', steps: 'talk.problem.steps',
  signIn: 'allWork.refused.signIn', line: 'talk.problem.line',
}

function Running({ running: { talk, loudness }, onAgain }: { running: BrowserTalk; onAgain: () => void }) {
  const { t } = useTranslation()
  const { slug } = useCurrentOrg()
  const heading = usePageHeadingFocus()
  const state = useSyncExternalStore(talk.subscribe, talk.snapshot, talk.snapshot)
  const { phase, isSilenced, isLoud, isMute, entries, problem, asks, seconds, secondsLeft, end } = state
  const again = useRef<HTMLButtonElement>(null)
  const isOver = phase === 'ended'
  useEffect(() => { if (isOver) again.current?.focus() }, [isOver])
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat || event.ctrlKey || event.metaKey || event.altKey || event.key.toLowerCase() !== 'm') return
      if ((event.target as HTMLElement).closest?.('input, textarea, [contenteditable=true]')) return
      event.preventDefault()
      talk.silence(!talk.snapshot().isSilenced)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [talk])
  const list = useRef<HTMLDivElement>(null)
  useEffect(() => { list.current?.scrollTo({ top: list.current.scrollHeight }) }, [entries, asks, problem])
  const status = phaseWords(state)
  return (
    <>
      <div className="flex shrink-0 flex-col items-center gap-3 px-4 pt-6 pb-3">
        <Ball look={isOver || phase === 'held' || (isSilenced && phase !== 'speaking') ? 'off' : phase === 'speaking' ? 'speaks' : status === 'talk.phase.starting' || phase === 'thinking' ? 'thinks' : 'listens'} loudness={loudness} />
        <h1 ref={heading} tabIndex={-1} className="sr-only">{t('talk.page.title')}</h1>
        <p role="status" className="text-center text-body font-semibold" data-talk-phase={phase}>{t(status)}</p>
        {isOver && end && <p className="text-center text-label text-secondary" data-talk-end={end.why}>{t(end.why === 'microphone' ? end.problem === 'gone' ? 'talk.end.gone' : `dictation.problem.${end.problem}` : `talk.end.${END_KEY[end.why]}`)}</p>}
        {phase === 'speaking' && <button type="button" className={`${SECONDARY_BUTTON_CLASS} min-h-11`} onClick={() => talk.interrupt()} data-talk-interrupt="">{t('talk.interrupt')}</button>}
        {isLoud && phase === 'listening' && (
          <div className="flex flex-wrap items-center justify-center gap-2" data-talk-loud="">
            <span className="text-label text-secondary">{t('talk.loud')}</span>
            <button type="button" className={`${SECONDARY_BUTTON_CLASS} min-h-11`} onClick={() => talk.sendNow()}>{t('talk.sendNow')}</button>
          </div>
        )}
      </div>
      <div ref={list} role="log" aria-live="off" aria-label={t('talk.text')} tabIndex={0} className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4 py-2 text-body outline-none focus-visible:ring-2 focus-visible:ring-accent" data-talk-text="">
        {entries.map((entry) => <EntryView key={entry.id} entry={entry} talk={talk} slug={slug} />)}
        {asks && <MessageRuleBeforeSend asked={{ of: asks.of, names: asks.rules }} onAnswer={({ goesOn }) => talk.answerRule(goesOn)} onCancel={() => talk.letRuleGo()} />}
        {problem && <ProblemView problem={problem} onAgain={() => talk.tryAgain()} />}
        {isMute && <p className="text-label text-secondary" data-talk-mute="">{t('talk.mute')}</p>}
      </div>
      <div className="sticky bottom-0 flex shrink-0 gap-3 border-t border-border bg-background px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))]">
        {isOver ? (
          <>
            <ShellLink href={coworkPath(slug)} className={`${SECONDARY_BUTTON_CLASS} ${WIDE_BUTTON}`}>{t('talk.page.toCowork')}</ShellLink>
            {end?.why !== 'limit' && end?.why !== 'access' && <button ref={again} type="button" className={`${PRIMARY_BUTTON_CLASS} ${WIDE_BUTTON}`} onClick={onAgain} data-talk-again="">{t('talk.again')}</button>}
          </>
        ) : (
          <>
            <button type="button" aria-pressed={isSilenced} aria-keyshortcuts="M" className={`${SECONDARY_BUTTON_CLASS} ${WIDE_BUTTON} ${isSilenced ? 'bg-foreground/10' : ''}`} onClick={() => talk.silence(!isSilenced)} data-talk-silence="">{t('talk.silence')}</button>
            <button type="button" className={`${END_BUTTON} ${WIDE_BUTTON}`} onClick={() => talk.finish()} data-talk-finish="">
              {t('talk.finish', { time: clockOf(seconds) })}
            </button>
          </>
        )}
      </div>
      {!isOver && secondsLeft !== null && secondsLeft <= 300 && <p className="px-4 pb-2 text-center text-label-sm text-secondary">{t('talk.page.minutesLeft', { count: Math.ceil(secondsLeft / 60) })}</p>}
    </>
  )
}

function EntryView({ entry, talk, slug }: { entry: Entry; talk: Talk; slug: string }) {
  const { t } = useTranslation()
  switch (entry.kind) {
    case 'you':
      return <p className={`max-w-[92%] self-end rounded-2xl bg-foreground/5 px-4 py-2 wrap-anywhere ${entry.isOpen ? 'text-secondary' : ''}`} dir="auto" aria-busy={entry.isOpen} data-talk-you=""><span className="sr-only">{t('talk.you')} </span><TextWithSigns text={entry.text} /></p>
    case 'note':
      return <p className={entry.isAnswer ? undefined : 'text-label text-secondary'} {...(entry.isAnswer ? { 'data-talk-outcome': '' } : { 'data-talk-note': '' })}>{entry.text}</p>
    case 'agent':
      return <Answer entry={entry} slug={slug} />
    case 'deed':
      return <Deed entry={entry} talk={talk} />
  }
}

function Answer({ entry: { text, shown, isOpen, wasCut }, slug }: { entry: AgentEntry; slug: string }) {
  const { t } = useTranslation()
  const whole = textOf(text)
  if (!whole && shown.length === 0) return null
  return (
    <div className="flex min-w-0 flex-col gap-2 wrap-anywhere" data-talk-answer="" aria-busy={isOpen}>
      <div dir="auto"><AnswerMarkdown text={whole} citations={[]} place={null} /></div>
      {wasCut && <p className="text-label-sm text-secondary">{t('talk.wasCut')}</p>}
      {shown.length > 0 && (
        <ul className="flex flex-col items-start gap-1">
          {shown.map(({ workspaceId, kind, id, title, projectId }) => (
            <li key={id}>
              <ShellLink
                href={cloudPathOf({ kind, id, project: projectId === null ? null : { id: projectId, name: '' }, at: { side: 'cloud', orgId: '', orgSlug: slug, orgName: '', workspaceId, workspaceName: '', isAwake: false } as never })!}
                className="inline-flex min-h-11 items-center text-accent underline underline-offset-2"
              ><TextWithSigns text={title} /></ShellLink>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

const TAP = 'min-h-11 rounded-lg px-4 text-label font-medium'

function Deed({ entry: { id, words, needsTap, state, outcome, thread }, talk }: { entry: DeedEntry; talk: Talk }) {
  const { t } = useTranslation()
  const isAsked = state === 'open' || state === 'waits'
  return (
    <div className="flex min-w-0 flex-col gap-2 wrap-anywhere" data-talk-deed={state} data-needs-tap={needsTap}>
      <p dir="auto" className="whitespace-pre-wrap"><TextWithSigns text={words} /> {isAsked && <strong>{t(needsTap ? 'talk.ask.tap' : 'talk.say.shall')}</strong>}</p>
      {(isAsked || state === 'failed') && (
        <div className="flex flex-wrap gap-2">
          <button type="button" className={`${SECONDARY_BUTTON_CLASS} ${TAP}`} onClick={() => talk.tap(id, false)} data-talk-no="">{t('talk.ask.no')}</button>
          <button type="button" className={`${needsTap ? PRIMARY_BUTTON_CLASS : SECONDARY_BUTTON_CLASS} ${TAP}`} onClick={() => talk.tap(id, true)} data-talk-yes="">{t(state === 'failed' ? 'allWork.tryAgain' : 'talk.ask.yes')}</button>
        </div>
      )}
      {state === 'doing' ? <p className="text-label text-secondary">{t('talk.phase.doing')}</p>
        : outcome && <p className={`text-label ${state === 'failed' ? 'text-destructive' : 'text-secondary'}`} data-talk-outcome="">{outcome}</p>}
      {thread?.link && <ShellLink href={new URL(thread.link, location.origin).pathname + new URL(thread.link, location.origin).search} className="inline-flex min-h-11 items-center self-start text-accent underline underline-offset-2"><TextWithSigns text={thread.title} /></ShellLink>}
    </div>
  )
}

function ProblemView({ problem, onAgain }: { problem: Problem; onAgain: () => void }) {
  const { t } = useTranslation()
  const words = useMemo(() => {
    if (problem.kind === 'refused') {
      if (problem.rules.length === 0) return t('cloud.cowork.direct.uncheckedAll')
      const values = { count: problem.rules.length, names: problem.rules.map((name) => `“${name}”`).join(', ') }
      return t(problem.isUnchecked ? 'cloud.cowork.direct.unchecked' : 'cloud.cowork.direct.refused', values)
    }
    const budget = problem.end && budgetEndWords(problem.end)
    if (budget) return t(budget.key, budget.values)
    return t(problem.kind === 'heard' ? (problem.code === 'not_allowed' ? 'talk.problem.mayNotSend' : 'talk.problem.notHeard') : ANSWER_PROBLEM[problem.code] ?? ANSWER_PROBLEM.provider!)
  }, [problem, t])
  const isFinal = problem.kind === 'refused' && !problem.isUnchecked
  return (
    <div role="alert" className="flex flex-col items-start gap-2" data-talk-problem={problem.kind}>
      <p className="text-label text-destructive">{words}{problem.kind === 'refused' && problem.contact && <> {t('talk.problem.contact', { contact: problem.contact })}</>}</p>
      {!isFinal && <button type="button" className={`${SECONDARY_BUTTON_CLASS} min-h-11`} onClick={onAgain} data-talk-retry="">{t('allWork.tryAgain')}</button>}
    </div>
  )
}
