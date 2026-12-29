/**
 * RVW-6: the agent under a comment. **Ask agent** asks it whether the comment is right; while it looks, the thread says so to everybody who
 * reads it, and why there is no answer when it gives none. Its answer is a reply (`CommentCheck`) with what it found, the places that it
 * read, each as a link, and with "Cannot tell" the person who might know. `AllAsked` says how far "Look at all comments" is.
 */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, CircleDashed, LoaderCircle, Sparkles, X, type LucideIcon } from 'lucide-react'
import type { CommentCheck as Checked, CommentPlace, CommentVerdict, SpecCommentThread } from '@nexgile/platform-client'
import { SecondaryButton } from '../../pages/page-parts'
import { ShellLink } from '../components/parts'
import { JobTrouble } from '../agent/JobTrouble'
import { OrConnectAi } from '../agent/missing-ai'
import type { AgentProblem } from '../agent/model'
import { placeHref } from '../paths'
import { isLookedAt, lastCheck, noAnswerProblem } from './ask-agent'
import { COMMENT_BUTTON } from './buttons'
import type { MentionCandidate } from './model'
import { anchorWords, otherHref, type ReadablePlace } from './other-place'
import type { AskAgent } from './useAskAgent'

export const VERDICT_LOOK: Readonly<Record<CommentVerdict, { icon: LucideIcon; box: string; word: string; said: string }>> = {
  right: { icon: Check, box: 'bg-success-tint text-success', word: 'specs.comments.askAgent.verdict.right', said: 'specs.comments.askAgent.said.right' },
  not_right: { icon: X, box: 'bg-destructive-tint text-destructive', word: 'specs.comments.askAgent.verdict.notRight', said: 'specs.comments.askAgent.said.notRight' },
  cannot_tell: { icon: CircleDashed, box: 'bg-foreground/[0.06] text-secondary', word: 'specs.comments.askAgent.verdict.cannotTell', said: 'specs.comments.askAgent.said.cannotTell' },
}

/** "Right", or in a list, where nothing else says whose words these are, "Agent: right". */
export function VerdictChip({ verdict, isInList = false }: { verdict: CommentVerdict; isInList?: boolean }) {
  const { t } = useTranslation()
  const { icon: Icon, box, word, said } = VERDICT_LOOK[verdict]
  return (
    <span className={`inline-flex w-fit shrink-0 items-center gap-1 whitespace-nowrap rounded-md border border-transparent px-1.5 py-0.5 text-label-sm font-medium ${box}`} data-verdict={verdict}>
      <Icon aria-hidden="true" className="size-3.5 shrink-0" />
      {t(isInList ? said : word)}
    </span>
  )
}

const Problem = ({ problem }: { problem: AgentProblem }) => {
  const { t } = useTranslation()
  return (
    <OrConnectAi problem={problem}>
      <p role="alert" className="text-label-sm text-destructive wrap-anywhere" data-ask-problem={problem.key}>
        {t(problem.key, problem.values)}
      </p>
    </OrConnectAi>
  )
}

/** `name`: what the comment is, for who hears the buttons of several one after the other. */
export function AskAgentButton({ thread, ask, name, onAsk }: { thread: SpecCommentThread; ask: AskAgent; name?: string; onAsk?: () => void }) {
  const { t } = useTranslation()
  const isBusy = ask.isBusy(thread)
  const action = t('specs.comments.askAgent.action')
  return (
    <SecondaryButton
      className={`gap-1.5 ${COMMENT_BUTTON}`}
      disabled={isBusy}
      aria-busy={isBusy || undefined}
      title={t('specs.comments.askAgent.hint')}
      {...(name ? { 'aria-label': t('specs.comments.kinds.of', { action, name }) } : {})}
      onClick={onAsk ?? (() => ask.onAsk(thread.id))}
      data-ask-agent=""
    >
      <Sparkles aria-hidden="true" className="size-3.5 shrink-0" />
      {action}
    </SecondaryButton>
  )
}

/** In the open thread, above its buttons: that the agent looks, or why there is no answer. */
export function AskedHere({ thread, ask, userId }: { thread: SpecCommentThread; ask: AskAgent | undefined; userId: string }) {
  const { t } = useTranslation()
  const { asked } = thread
  const isWaiting = thread.status === 'open' && (ask?.isBusy(thread) || isLookedAt(thread))
  const refused = isWaiting ? null : (ask?.problemOf(thread) ?? null)
  const failed = !isWaiting && !refused && asked?.state === 'failed' && asked.problem ? noAnswerProblem(asked.problem) : null
  const forWhom = asked?.byName && asked.by !== userId ? asked.byName : null
  return (
    <>
      <p role="status" className="flex items-start gap-1.5 text-label-sm text-foreground/80 empty:sr-only" data-ask-waiting={isWaiting ? '' : undefined}>
        {isWaiting && (
          <>
            <LoaderCircle aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 motion-safe:animate-spin" />
            <span className="min-w-0 wrap-anywhere">{forWhom ? t('specs.comments.askAgent.lookingFor', { name: forWhom }) : t('specs.comments.askAgent.looking')}</span>
          </>
        )}
      </p>
      {refused && !refused.silent && <Problem problem={refused} />}
      {failed && (
        <p className="text-label-sm text-foreground/80 wrap-anywhere" data-ask-failed={asked!.problem!.code}>
          {t(failed.key, failed.values)}
        </p>
      )}
      {failed && ask && <JobTrouble projectId={ask.projectId} errorCode={asked!.problem!.code} at={asked!.at} />}
    </>
  )
}

/** In a list: that the agent looks at the comment, or what it said last. */
export function AskedMark({ thread }: { thread: SpecCommentThread }) {
  const { t } = useTranslation()
  if (thread.status === 'open' && isLookedAt(thread))
    return (
      <span className="inline-flex shrink-0 items-center gap-1 text-label-sm text-muted-foreground" data-ask-mark="looking">
        <LoaderCircle aria-hidden="true" className="size-3.5 shrink-0 motion-safe:animate-spin" />
        {t('specs.comments.askAgent.lookingShort')}
      </span>
    )
  const check = lastCheck(thread)
  return check && <VerdictChip verdict={check.verdict} isInList />
}

/** The places that an answer rests on, and who might know what it could not tell. `onAsk` puts the person into the reply. */
export function CheckedLine({ check, userId, onAsk }: { check: Checked; userId: string; onAsk: ((person: MentionCandidate) => void) | null }) {
  const { t } = useTranslation()
  const { read, mightKnow } = check
  const hidden = read.filter((place) => !place.readable).length
  return (
    <div className="flex min-w-0 flex-col items-start gap-1 text-label-sm" data-check="">
      {read.length > 0 && (
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
          <span className="text-muted-foreground">{t('specs.comments.askAgent.read')}</span>
          <ul className="contents">
            {read.map((place, i) => place.readable && <ReadPlace key={i} place={place} />)}
            {hidden > 0 && <li className="text-muted-foreground" data-check-hidden="">{t('specs.comments.askAgent.hidden', { count: hidden })}</li>}
          </ul>
        </div>
      )}
      {mightKnow && (
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1" data-check-might-know={mightKnow.userId}>
          <span className="min-w-0 wrap-anywhere">
            {mightKnow.userId === userId ? t('specs.comments.askAgent.mightKnowYou') : t('specs.comments.askAgent.mightKnow', { name: mightKnow.name ?? t('specs.members.unnamed') })}
          </span>
          {onAsk && mightKnow.name && mightKnow.userId !== userId && (
            <SecondaryButton className={COMMENT_BUTTON} onClick={() => onAsk({ userId: mightKnow.userId, name: mightKnow.name! })} data-check-ask-person="">
              {t('specs.comments.askAgent.askPerson', { name: mightKnow.name })}
            </SecondaryButton>
          )}
        </div>
      )}
    </div>
  )
}

/** "Saved basket, 2.1" or "src/basket.ts, line 14", with the words that were read there for who points at it. */
function ReadPlace({ place }: { place: Extract<CommentPlace, { readable: true }> }) {
  const { t } = useTranslation()
  const href = typeof window === 'undefined' ? null : otherHref(place, window.location.pathname)
  const name = placeWords(place, t)
  return (
    <li className="min-w-0 wrap-anywhere" data-check-read={place.type}>
      {href ? (
        <ShellLink
          href={place.type === 'document' && place.anchor ? placeHref(href, place.anchor) : href}
          title={place.quote ?? undefined}
          className="rounded-sm text-accent underline underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-accent pointer-coarse:py-1.5"
        >
          {name}
        </ShellLink>
      ) : (
        <span title={place.quote ?? undefined}>{name}</span>
      )}
    </li>
  )
}

export function placeWords({ code, name, anchor }: ReadablePlace, t: (key: string, values?: Record<string, unknown>) => string): string {
  if (!code) return anchor ? `${name}, ${anchorWords(anchor)}` : name
  const path = code.repository ? `${code.repository}: ${code.path}` : code.path
  return t(code.endLine > code.line ? 'specs.comments.kinds.codeLines' : 'specs.comments.kinds.codeLine', { path, line: code.line, end: code.endLine })
}

/** Under the heading of the list: how many comments the agent looks at now, how many wait for the next press, or that nothing is left to ask. */
export function AllAsked({ threads, ask }: { threads: readonly SpecCommentThread[]; ask: AskAgent }) {
  const { t } = useTranslation()
  const { isBusy, asked, problem } = ask.all
  const looking = threads.filter((thread) => thread.status === 'open' && isLookedAt(thread)).length
  const said: ReactNode[] = []
  if (isBusy) said.push(t('specs.comments.askAgent.all.sending'))
  // also after a reload, and for the others who read the page
  else if (looking > 0 && (asked || looking > 1)) said.push(t('specs.comments.askAgent.all.looking', { count: looking }))
  else if (asked?.threadIds.length === 0) said.push(t('specs.comments.askAgent.all.nothing'))
  else if (asked) said.push(t('specs.comments.askAgent.all.done', { count: asked.threadIds.length }))
  if (!isBusy && asked && asked.left > 0) said.push(' ', t('specs.comments.askAgent.all.left', { count: asked.left }))
  return (
    <>
      <p role="status" className="text-label-sm text-foreground/80 empty:sr-only" data-ask-all-said="">
        {said}
      </p>
      {problem && !problem.silent && !isBusy && <Problem problem={problem} />}
    </>
  )
}
