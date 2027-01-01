/**
 * `/o/:orgSlug/agents/shared/:sharedChatId` (SHW-4, docs/cloud/share-a-chat.md): one shared chat, for whom it is shared with. They read what happens in it
 * while it happens, from the copy at the platform, and write in it when they may. Nothing else of the workspace is here.
 */
import { Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowDown, ArrowLeft, GitPullRequest, SquareArrowOutUpRight } from 'lucide-react'
import { lazyPart } from '@nexgile/ui/lazy-part'
import { PAGE_TITLE, PROJECT_BACK } from '../../pages/page-headings'
import { Notice, SecondaryButton } from '../../pages/page-parts'
import { SettingsLoading } from '../../settings/components/SettingsLoading'
import { shortName } from '../../shell/display'
import { keepAlso } from '../../shell/kept-typing'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { usePageHeadingFocus } from '../../shell/page-heading'
import { currentReturnTo } from '../../shell/return-to'
import { sessionStore } from '../../shell/session'
import { ShellLink } from '../../shell/ShellLink'
import { useShellTitle } from '../../shell/titles'
import { FOCUS, LINK } from '../looks'
import type { VisitClient } from '../published/visit'
import { ClosedReason } from '../repository-rights/ClosedForYou'
import { closedOf, useMyRights } from '../repository-rights/my-rights'
import { SharedChatFollow, type Followed } from './follow'
import { sharedChatsPath } from './paths'
import { SharedChatComposer, UnsentWords } from './SharedChatComposer'
import { SharedChatQuestion } from './SharedChatQuestion'
import { CAN_KEYS, chatInWorkspacePath, sharedProblem, untilWords } from './shared-model'

const SharedChatTranscript = lazyPart(() => import('./SharedChatTranscript'))

/** So near the end somebody reads along: what comes is brought into sight. */
const NEAR_END = 80

export function SharedChatPage({ client, sharedChatId }: { client: VisitClient; sharedChatId: string }) {
  const { t } = useTranslation()
  const { orgId, slug } = useCurrentOrg()
  const heading = usePageHeadingFocus()
  const { isLooking, look } = useMyRights(orgId)
  const [follow] = useState(() => {
    const userId = sessionStore.snapshot().session?.user.id
    const page = currentReturnTo()
    return new SharedChatFollow(client, { orgId, sharedChatId }, {
      onSignedOut: (text) => { if (userId) keepAlso(userId, page, { dialog: '', label: t('cloud.sharedChat.reader.message'), text }) },
    })
  })
  useEffect(() => follow.start(), [follow])
  const state = useSyncExternalStore(follow.subscribe, follow.snapshot)
  const [draft, setDraft] = useState('')
  const chat = state.status === 'open' ? state.chat : null
  const title = chat ? chat.share.title || t('cloud.sharedChat.untitled') : null
  useShellTitle(title === null ? 'web.titles.sharedChat' : 'cloud.sharedChat.reader.title', title === null ? undefined : { title: shortName(title, 80) })
  // CTL-5: its workspace works with a repository that the reader may not read at its Git host
  const closed = state.status === 'failed' ? closedOf(state.error) : null
  const itself = state.status === 'over' ? state.itself : undefined
  const problem = state.status === 'over' ? { key: itself ? 'cloud.sharedChat.problem.worksThere' : 'cloud.sharedChat.problem.over', values: undefined, silent: false } : state.status === 'failed' ? sharedProblem(state.error) : null
  return (
    <div className="mx-auto flex min-h-full w-full max-w-5xl min-w-0 flex-col gap-4 px-4 pt-4 font-sans text-foreground sm:px-8 sm:pt-6" data-shared-chat={sharedChatId} data-shared-state={state.status}>
      <ShellLink href={sharedChatsPath(slug)} className={`${PROJECT_BACK} self-start`}><ArrowLeft aria-hidden="true" className="size-4 rtl:rotate-180" />{t('web.titles.sharedChats')}</ShellLink>
      <h1 ref={heading} tabIndex={-1} dir="auto" className={`${PAGE_TITLE} wrap-anywhere`}>{title === null ? t('web.titles.sharedChat') : shortName(title, 200)}</h1>
      {state.status === 'loading' && <SettingsLoading />}
      {closed && (
        <div className="flex flex-col items-center gap-4 pb-8 text-center" data-closed-for-you="">
          <ClosedReason closed={closed} ownerHelps={false} isLooking={isLooking} onLook={() => void look().then(() => follow.again())} />
          <UnsentWords text={draft} />
        </div>
      )}
      {problem && !closed && !problem.silent && (
        <div className="flex flex-col items-start gap-3 pb-8">
          <Notice tone={itself ? 'info' : 'error'}>{t(problem.key, problem.values)}</Notice>
          {state.status === 'failed' && <SecondaryButton onClick={() => follow.again()}>{t('cloud.sharedChat.reader.again')}</SecondaryButton>}
          {itself && <ShellLink href={chatInWorkspacePath(slug, itself.workspaceId, itself.chatId)} className={`${LINK} inline-flex min-h-10 items-center text-label`} data-shared-itself="">{t('cloud.sharedChat.reader.inWorkspace')}</ShellLink>}
          <UnsentWords text={draft} />
        </div>
      )}
      {state.status === 'open' && <OpenChat follow={follow} state={state} slug={slug} draft={draft} setDraft={setDraft} />}
    </div>
  )
}

interface OpenChatProps {
  follow: SharedChatFollow
  state: Extract<ReturnType<SharedChatFollow['snapshot']>, { status: 'open' }>
  slug: string
  draft: string
  setDraft(text: string): void
}

function OpenChat({ follow, state: { chat, outgoing, isLate, isReadingOlder }, slug, draft, setDraft }: OpenChatProps) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const { share, now, entries, first } = chat
  const isWorking = chat.isAwake && now?.isWorking === true
  const { box, isAtEnd, toEnd, onDrawn } = useEnd(first)
  const mayWrite = share.can === 'write'
  return (
    <>
      <div className="flex min-w-0 flex-col gap-2 border-b border-border pb-4">
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 text-label-sm">
          <span className={`rounded-full px-2.5 py-0.5 text-caption font-medium ${mayWrite ? 'bg-success-tint text-success' : 'bg-foreground/[0.07]'}`} data-shared-can={share.can}>{t(CAN_KEYS[share.can])}</span>
          <span className="text-tertiary">{untilWords(share.until, locale, t)}</span>
          {share.chat && <ShellLink href={chatInWorkspacePath(slug, share.chat.workspaceId, share.chat.chatId)} className={`inline-flex min-h-6 items-center gap-1 rounded-sm font-medium text-accent hover:text-foreground ${FOCUS}`}><SquareArrowOutUpRight aria-hidden="true" className="size-3.5" />{t('cloud.sharedChat.reader.inWorkspace')}</ShellLink>}
        </div>
        <p className="text-label-sm text-secondary wrap-anywhere">
          {t('cloud.sharedChat.reader.sharedBy', { name: shortName(share.sharedBy.name || t('cloud.sharedChat.unnamed'), 60) })}{' '}{t('cloud.sharedChat.reader.only')}{' '}{t('cloud.sharedChat.reader.seen')}
        </p>
        <StateLine chat={chat} />
        {isLate && <Notice tone="info">{t('cloud.sharedChat.reader.late')}</Notice>}
      </div>
      <div ref={box} className="flex min-w-0 flex-1 flex-col gap-4">
        {first > 0
          ? <SecondaryButton className="self-center" disabled={isReadingOlder} onClick={() => void follow.older().catch(() => undefined)} data-shared-older="">{isReadingOlder ? t('cloud.sharedChat.reader.readingOlder') : t('cloud.sharedChat.reader.older')}</SecondaryButton>
          : now?.isCutAtStart && <p className="text-center text-label-sm text-tertiary">{t('cloud.sharedChat.reader.cutAtStart')}</p>}
        {entries.length === 0
          ? <p className="py-6 text-center text-label text-tertiary" data-shared-empty="">{t(now === null ? 'cloud.sharedChat.reader.notYet' : 'cloud.sharedChat.reader.empty')}</p>
          : (
            <Suspense fallback={<SettingsLoading />}>
              <SharedChatTranscript follow={follow} entries={entries} isWorking={isWorking} onDrawn={onDrawn} />
            </Suspense>
          )}
        {now?.ask && <SharedChatQuestion key={now.ask.kind === 'question' ? now.ask.id : 'member'} ask={now.ask} mayAnswer={mayWrite} follow={follow} />}
      </div>
      <div className="sticky bottom-0 z-10 flex min-w-0 flex-col gap-2 bg-background pt-2 pb-4">
        {!isAtEnd && (
          <button type="button" onClick={toEnd} className={`absolute -top-11 left-1/2 inline-flex min-h-9 -translate-x-1/2 items-center gap-1.5 rounded-full border border-border bg-background px-3 text-label-sm font-medium shadow-minimal hover:bg-sunken ${FOCUS}`} data-shared-newest="">
            <ArrowDown aria-hidden="true" className="size-4" />{t('cloud.sharedChat.reader.newest')}
          </button>
        )}
        {mayWrite
          ? <SharedChatComposer follow={follow} chat={chat} outgoing={outgoing} draft={draft} setDraft={setDraft} onSent={toEnd} />
          : <UnsentWords text={draft} />}
      </div>
    </>
  )
}

/** What the chat does, for the eye and for a screen reader; and the pull request that came of it. */
function StateLine({ chat: { now, isAwake, share } }: { chat: Followed }) {
  const { t } = useTranslation()
  const [key, values] = !isAwake ? [share.can === 'write' ? 'cloud.sharedChat.reader.sleepsWrite' : 'cloud.sharedChat.reader.sleeps']
    : now?.ask ? ['cloud.sharedChat.asks']
      : now?.isWorking ? (now.doing ? ['cloud.sharedChat.reader.doing', { doing: now.doing }] : ['cloud.sharedChat.works'])
        : ['cloud.sharedChat.reader.live']
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 text-label-sm">
      <p role="status" className="flex min-w-0 items-center gap-2" data-shared-now={!isAwake ? 'sleeps' : now?.ask ? 'asks' : now?.isWorking ? 'works' : 'live'}>
        <span aria-hidden="true" className={`size-2 shrink-0 rounded-full ${isAwake ? now?.isWorking && !now.ask ? 'animate-pulse bg-accent' : 'bg-success' : 'bg-foreground/30'}`} />
        <span className="min-w-0 wrap-anywhere">{t(key!, values)}</span>
      </p>
      {now?.pullRequest && (
        <a href={now.pullRequest.url} target="_blank" rel="noopener noreferrer nofollow" className={`inline-flex min-h-6 items-center gap-1 rounded-sm font-medium text-accent hover:text-foreground ${FOCUS}`}>
          <GitPullRequest aria-hidden="true" className="size-3.5" />{t('cloud.sharedChat.reader.pullRequest', { number: String(now.pullRequest.number) })}
        </a>
      )}
      {now?.repository && <span className="min-w-0 text-tertiary wrap-anywhere"><bdi>{now.repository}</bdi>{now.branch ? <>{' · '}<bdi>{now.branch}</bdi></> : null}</span>}
    </div>
  )
}

/** The page stays at the end of the chat while its reader is there, and where they read when older messages come in front. */
function useEnd(first: number) {
  const box = useRef<HTMLDivElement>(null)
  const [isAtEnd, setIsAtEnd] = useState(true)
  const place = useRef({ isAtEnd: true, fromEnd: 0, first })
  const paneOf = () => box.current?.closest('main') ?? null
  const toEnd = useCallback(() => {
    const pane = paneOf()
    if (pane) pane.scrollTop = pane.scrollHeight
  }, [])
  const isDrawn = useRef(false)
  const onDrawn = useCallback(() => {
    isDrawn.current = true
    toEnd()
  }, [toEnd])
  useEffect(() => {
    const pane = paneOf()
    const inside = box.current
    if (!pane || !inside) return
    const look = () => {
      const fromEnd = pane.scrollHeight - pane.scrollTop
      place.current.fromEnd = fromEnd
      place.current.isAtEnd = fromEnd - pane.clientHeight < NEAR_END
      setIsAtEnd(place.current.isAtEnd)
    }
    // What is drawn gets higher long after it is there: code in colour, pictures
    const grown = new ResizeObserver(() => {
      if (isDrawn.current && place.current.isAtEnd) pane.scrollTop = pane.scrollHeight
      look()
    })
    grown.observe(inside)
    pane.addEventListener('scroll', look, { passive: true })
    return () => {
      grown.disconnect()
      pane.removeEventListener('scroll', look)
    }
  }, [])
  useLayoutEffect(() => {
    const pane = paneOf()
    if (pane && first < place.current.first) pane.scrollTop = pane.scrollHeight - place.current.fromEnd
    place.current.first = first
  }, [first])
  return { box, isAtEnd, toEnd, onDrawn }
}
