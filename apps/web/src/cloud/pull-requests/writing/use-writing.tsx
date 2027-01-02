/**
 * What somebody says about a pull request, on its page (PRQ-5; docs/cloud/review-pull-requests.md): the conversations at the Git host and their own comments under
 * the lines, and beside them the questions and the decision.
 */
import { useCallback, useEffect, useMemo, useRef, useSyncExternalStore, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { MessageSquare, MessageSquareText, Plus } from 'lucide-react'
import type { PullRequestConversation, PullRequestPageAnswer, PullRequestPlace, PullRequestTalkAnswer } from '@nexgile/platform-client'
import { focusSoon } from '@nexgile/ui/focus-soon'
import { SecondaryButton } from '../../../pages/page-parts'
import { usePeriodicRefresh } from '../../../settings/components/use-periodic-refresh'
import { sessionStore } from '../../../shell/session'
import { steadyStorage } from '../../../shell/steady-storage'
import { KEPT_TYPING_PREFIX } from '../../../security/clear-browser-data'
import { useAnswer, type Read } from '../../use-answer'
import type { Differences, PullRequestClient } from '../differences'
import type { Beside } from '../DifferenceView'
import type { At } from '../use-pull-requests'
import { ConversationCard, isShown } from './ConversationCard'
import { DraftCard } from './DraftCard'
import { wordsAt } from './marking'
import { createOwnReview, type OwnReview, type OwnReviewStore, type Text } from './own-review'
import { useStartRepair, type StartRepair } from './Repair'
import type { Marks } from './use-marking'
import { linesWord } from './words'

const TALK_MS = 20_000
const OWN_MS = 30_000

export interface Writing {
  store: OwnReviewStore
  own: OwnReview
  talk: Read<PullRequestTalkAnswer>
  name: string
  /** What stands under the lines, by the path of the file. */
  beside: ReadonlyMap<string, readonly Beside[]>
  /** What was said about all of it, and about files that this page does not have. */
  general: readonly PullRequestConversation[]
  /** The comments of this person that have no place on the page any more. */
  stray: readonly string[]
  startRepair: StartRepair | null
  answerTo(key: string): void
  /** Begins a comment beside the marked lines. */
  comment(marks: Marks): void
  mayComment: boolean
  mayAsk: boolean
}

/** Where the comments stand. It stays the same while somebody types, so that the lines around a field are not drawn with every letter. */
function usePlaces(comments: readonly Text[]): readonly Text[] {
  const last = useRef(comments)
  const isSame = last.current.length === comments.length && comments.every((one, n) => { const before = last.current[n]!; return before.id === one.id && before.known === one.known && before.at === one.at })
  if (!isSame) last.current = comments
  return last.current
}

const idOf = (conversation: PullRequestConversation): string => conversation.key ?? conversation.comments[0]!.id
export const cardOfComment = (id: string): HTMLElement | null => document.querySelector<HTMLElement>(`[data-draft="${CSS.escape(id)}"]`)

export function useWriting({ client, at, head, page, all, paths, host, hasFindings, onChanged, onLeave }: {
  client: PullRequestClient
  at: At
  /** The commit that the page shows. */
  head: string | null
  page: PullRequestPageAnswer | null
  all: Differences | null
  /** The changed files on the page. */
  paths: ReadonlySet<string>
  host: string
  /** The page shows what the automatic review found. */
  hasFindings: boolean
  /** The pull request is another one at its Git host now. */
  onChanged(): void
  /** Somebody stopped writing beside the lines. */
  onLeave(): void
}): Writing {
  const { orgId, repositoryId, number } = at
  const user = useSyncExternalStore(sessionStore.subscribe, () => sessionStore.snapshot().session?.user, () => undefined)
  const owner = user?.id ?? ''
  const store = useMemo(
    () => createOwnReview({ client, at: { orgId, repositoryId, number }, storage: steadyStorage('session'), key: `${KEPT_TYPING_PREFIX}${owner}.pull-request.${repositoryId}/${number}` }),
    [client, orgId, repositoryId, number, owner],
  )
  useEffect(() => () => store.stop(), [store])
  useEffect(() => { if (head !== null) store.read(head) }, [store, head])
  useEffect(() => {
    const onHide = () => { if (document.visibilityState === 'hidden') void store.store() }
    document.addEventListener('visibilitychange', onHide)
    return () => document.removeEventListener('visibilitychange', onHide)
  }, [store])
  const own = useSyncExternalStore(store.subscribe, store.now, store.now)
  const talk = useAnswer(head, (signal) => client.call('pullRequestReview.talk', { params: at, query: { head: head! } }, { signal }))
  const talkAgain = talk.again
  const isNews = page !== null && head !== null && page.head !== head
  usePeriodicRefresh(useCallback(() => { if (!isNews) talkAgain() }, [talkAgain, isNews]), TALK_MS)
  usePeriodicRefresh(useCallback(() => { if (!isNews) store.again() }, [store, isNews]), OWN_MS)

  // the review has arrived at the Git host, as a whole or in part: what stands there is another thing now
  const changed = useRef(onChanged)
  changed.current = onChanged
  const wasLocked = useRef(false)
  useEffect(() => {
    const isDone = wasLocked.current && !own.isLocked
    wasLocked.current = own.isLocked
    if (!isDone) return
    talkAgain()
    changed.current()
  }, [own.isLocked, talkAgain])

  const { answer } = own
  const mayComment = answer?.may.comment ?? false
  const onStarted = useCallback(() => { store.again(); talkAgain() }, [store, talkAgain])
  const start = useStartRepair(client, at, head, onStarted)
  const isOpen = page?.state === 'open' || page?.state === 'draft'
  const startRepair = answer?.may.repair && isOpen ? start : null
  const name = user?.displayName || user?.email || ''
  const answerTo = useCallback((key: string) => { if (head !== null) store.begin({ head, replyTo: key }) }, [store, head])
  const comment = useCallback(({ index, path, lines }: Marks) => {
    const found = all?.of(index)
    const words = found?.state === 'there' && found.hunks ? wordsAt(found.hunks, lines) : null
    if (!words || head === null) return
    const id = store.begin({ head, place: { path, ...lines }, ...words })
    focusSoon(() => cardOfComment(id)?.querySelector<HTMLElement>('textarea'))
  }, [all, head, store])

  const comments = usePlaces(own.comments)
  const isOfThis = answer?.head === head
  const leave = useRef(onLeave)
  leave.current = onLeave
  const conversations = talk.value?.head === head ? talk.value?.conversations : undefined
  const { beside, general, stray } = useMemo(() => {
    const beside = new Map<string, Beside[]>()
    const add = (path: string, one: Beside) => void beside.set(path, [...(beside.get(path) ?? []), one])
    const general: PullRequestConversation[] = []
    const answers = new Map<string, Text[]>()
    for (const text of comments) {
      const key = text.known ? text.known.replyTo : text.at && 'replyTo' in text.at ? text.at.replyTo : null
      if (key !== null) answers.set(key, [...(answers.get(key) ?? []), text])
    }
    const card = (text: Text, onDone?: () => void) => <DraftCard key={text.id} store={store} id={text.id} name={name} host={host} startRepair={startRepair} onLeave={onDone} />
    const answered = new Set<string>()
    for (const conversation of conversations ?? []) {
      if (!isShown(conversation, hasFindings)) continue
      const { path, place, key } = conversation
      if (path === null || !paths.has(path)) {
        general.push(conversation)
        if (key !== null) answered.add(key)
        continue
      }
      const mine = (key !== null && answers.get(key)) || []
      if (key !== null) answered.add(key)
      add(path, {
        at: place && { side: place.side, line: place.to }, key: idOf(conversation),
        node: <ConversationCard conversation={conversation} host={host} hasFindings={hasFindings} onAnswer={mayComment ? answerTo : undefined} startRepair={startRepair}>{mine.length > 0 ? mine.map((text) => card(text)) : undefined}</ConversationCard>,
      })
    }
    const stray: string[] = []
    for (const text of comments) {
      const { known, at: to } = text
      const key = known ? known.replyTo : to && 'replyTo' in to ? to.replyTo : null
      if (key !== null) {
        // while the conversations are on their way, nothing is said to be gone
        if (!answered.has(key) && conversations !== undefined) stray.push(text.id)
        continue
      }
      const place = known ? known.place : to && 'place' in to ? to.place : null
      const isHere = place !== null && (known ? isOfThis : to !== null && to.head === head)
      if (place && paths.has(place.path)) add(place.path, { at: isHere ? { side: place.side, line: place.to } : null, key: text.id, node: card(text, () => leave.current()) })
      else stray.push(text.id)
    }
    return { beside, general, stray }
  }, [conversations, comments, isOfThis, head, paths, host, hasFindings, mayComment, answerTo, startRepair, store, name])
  return { store, own, talk, name, beside, general, stray, startRepair, answerTo, comment, mayComment: mayComment && !own.isLocked, mayAsk: answer?.may.ask ?? false }
}

/** What somebody may do with the lines that they marked. It stands under the last one of them. */
export function LineTools({ marks, onComment, onAsk, onMore }: { marks: Marks; onComment: (() => void) | null; onAsk: (() => void) | null; onMore: (() => void) | null }): ReactNode {
  const { t } = useTranslation()
  if (!onComment && !onAsk) return null
  const button = 'min-h-8 gap-1.5 px-2.5 max-sm:min-h-11'
  return (
    <div role="group" aria-label={linesWord(t, marks.lines)} className="flex min-w-0 flex-wrap items-center gap-2 not-first:pt-2" data-line-tools="" data-at-once="">
      <span className="text-label-sm text-secondary">{linesWord(t, marks.lines)}</span>
      {onComment && <SecondaryButton className={button} onClick={onComment} aria-keyshortcuts="C" data-comment-here=""><MessageSquare aria-hidden="true" className="size-3.5" />{t('web.pullRequests.mark.comment')}</SecondaryButton>}
      {onAsk && <SecondaryButton className={button} onClick={onAsk} aria-keyshortcuts="A" data-ask-here=""><MessageSquareText aria-hidden="true" className="size-3.5" />{t('web.pullRequests.ask.open')}</SecondaryButton>}
      {onMore && <SecondaryButton className={button} onClick={onMore} data-one-more=""><Plus aria-hidden="true" className="size-3.5" />{t('web.pullRequests.mark.more')}</SecondaryButton>}
    </div>
  )
}

export const placeOfMarks = ({ path, lines }: Marks): PullRequestPlace => ({ path, ...lines })
