/**
 * The end of a review (PRQ-5): what somebody says about all of it, what goes with it, and the decision. It is sent as one piece, in the name of the person at the
 * Git host. Without an account of theirs only comments go, written by our program with their name. What the host refuses is said here in its words.
 */
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { TriangleAlert } from 'lucide-react'
import { memberAllows, PULL_REQUEST_REVIEW_LIMITS, type PullRequestDecision, type PullRequestMergeWay, type PullRequestPageAnswer } from '@nexgile/platform-client'
import { focusSoon, isFocusLost } from '@nexgile/ui/focus-soon'
import { written } from '@nexgile/agent-spec/signs'
import { formatNumber, formatRelative } from '../../../format'
import { PrimaryButton, SecondaryButton } from '../../../pages/page-parts'
import { LoadingStatus } from '../../../shell/LoadingState'
import { useCurrentOrg } from '../../../shell/OrgRoute'
import { ShellLink } from '../../../shell/ShellLink'
import { FIELD, LABEL, LINK } from '../../looks'
import { useStep } from '../../use-step'
import type { PullRequestClient } from '../differences'
import type { Places } from '../Explanation'
import { NotRead } from '../parts'
import type { At } from '../use-pull-requests'
import { nameOf, numberWord } from '../words'
import { DraftCard, Other, rowsOf, shortPlace, Stored } from './DraftCard'
import { NotStored, REVIEW, type OwnReview, type OwnReviewStore, type Text } from './own-review'
import type { StartRepair } from './Repair'
import { ACCOUNT_KEYS, canLink, stoppedWord, WAY_KEYS, writingRefusal } from './words'
import { useDrawnEachMinute } from '../../../shell/use-now'

const DECIDED_KEYS: Readonly<Record<PullRequestDecision, string>> = { comment: 'web.pullRequests.decide.sent.comment', approve: 'web.pullRequests.decide.sent.approve', ask_for_changes: 'web.pullRequests.decide.sent.changes' }

export interface DecideProps {
  client: PullRequestClient
  at: At
  store: OwnReviewStore
  own: OwnReview
  page: PullRequestPageAnswer
  /** The commit that the page shows. */
  head: string
  host: string
  places: Places
  /** In which ways the repository lets it be merged; null: not known yet. */
  ways: readonly PullRequestMergeWay[] | null
  /** Comments that stand nowhere else on the page. */
  stray: readonly string[]
  /** How many mistakes that the automatic review says must be fixed are still open. */
  mustBeFixed: number
  name: string
  startRepair: StartRepair | null
  /** Something changed at the Git host. */
  onChanged(): void
  /** Somebody goes to one of their comments. */
  onGo(text: Text): void
  fieldId: string
  titleId: string
}

/** GitHub and Bitbucket Data Center take no decision at all from whoever opened a pull request. The others take "ask for changes". */
const hostRefusesOwnChanges = ({ repository: { provider }, url }: Pick<PullRequestPageAnswer, 'repository' | 'url'>): boolean =>
  provider === 'github' || (provider === 'bitbucket' && !/^https:\/\/bitbucket\.org\//.test(url))

export function Decide({ client, at, store, own, page, head, host, places, ways, stray, mustBeFixed, name, startRepair, onChanged, onGo, fieldId, titleId }: DecideProps) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const id = useId()
  const { busy, error, run } = useStep()
  const [asked, setAsked] = useState<PullRequestDecision | null>(null)
  const [isMerging, setMerging] = useState(false)
  const [says, setSays] = useState<string | null>(null)
  const section = useRef<HTMLElement>(null)
  const { answer, review, comments, isLocked } = own
  const title = <h2 id={titleId} tabIndex={-1} className="text-label-lg font-semibold outline-none">{t('web.pullRequests.decide.title')}</h2>
  const isOpen = page.state === 'open' || page.state === 'draft'
  if (!answer) {
    return (
      <section aria-labelledby={titleId} className="flex min-w-0 flex-col gap-2" data-decide="reading">
        {title}
        {own.error === null ? <LoadingStatus>{t('web.pullRequests.decide.reading')}</LoadingStatus> : <NotRead error={own.error} reading={own.isReading} onRetry={store.again} />}
      </section>
    )
  }
  const { me, may, sending } = answer
  const isLinked = me.account === 'linked'
  const isOld = page.head !== head
  const ready = comments.filter((text) => text.body.trim() !== '' || text.stored !== null)
  const refusesOwn = me.own !== null && !me.mayApproveOwn
  const refusesChanges = me.own === 'author' && hostRefusesOwnChanges(page)
  const decide = (decision: PullRequestDecision) => {
    setSays(null)
    if (decision !== 'approve' && ready.length === 0 && review.body.trim() === '') {
      setSays(t(decision === 'comment' ? 'web.pullRequests.refused.nothing' : 'web.pullRequests.decide.sayWhat'))
      document.getElementById(fieldId)?.focus()
      return
    }
    setAsked(decision)
    run(async () => {
      try {
        await store.send(head, decision, isLinked)
        focusSoon(() => section.current?.querySelector<HTMLElement>('[data-sending]'))
      } catch (failed) {
        if (failed instanceof NotStored && failed.id !== REVIEW) { const text = store.text(failed.id); if (text) onGo(text) }
        onChanged()
        throw failed
      }
    })
  }
  const refusal = error === null ? null : writingRefusal(error, host)
  const button = 'min-h-9 px-3 max-sm:min-h-11'
  const press = (decision: PullRequestDecision, words: string, isAllowed: boolean) => (
    <SecondaryButton className={button} disabled={busy || !isAllowed} aria-busy={(busy && asked === decision) || undefined} aria-describedby={`${id}-note`} onClick={() => decide(decision)} data-decision={decision}>{words}</SecondaryButton>
  )
  return (
    <section ref={section} aria-labelledby={titleId} className="flex min-w-0 flex-col gap-3" data-decide={sending?.state ?? 'none'}>
      {title}
      {sending && <Sending sending={sending} host={host} />}
      {may.comment && !isLocked && (
        <div className="flex min-w-0 flex-col gap-1">
          <label htmlFor={fieldId} className={LABEL}>{t('web.pullRequests.decide.text')}</label>
          <textarea
            id={fieldId} dir="auto" rows={rowsOf(review.body, 2)} maxLength={PULL_REQUEST_REVIEW_LIMITS.bodyChars} value={review.body} onChange={({ target }) => store.type(REVIEW, target.value)} onBlur={() => store.close(REVIEW)}
            className={`${FIELD} w-full py-1.5`} data-keeps-itself="" data-review-text=""
          />
          {(review.body !== '' || review.error !== null) && <Stored text={review} host={host} whenStored={t('web.pullRequests.write.stored')} />}
          <Other store={store} text={review} />
        </div>
      )}
      {ready.length > 0 && !isLocked && (
        <div className="flex min-w-0 flex-col gap-1 text-label-sm" data-goes-with={ready.length}>
          <p className="text-secondary">{t('web.pullRequests.decide.with', { count: ready.length, number: formatNumber(ready.length) })}</p>
          <ul role="list" className="flex max-h-48 min-w-0 flex-col gap-0.5 overflow-y-auto">
            {ready.filter((text) => !stray.includes(text.id)).map((text) => {
              const place = text.known?.place ?? (text.at && 'place' in text.at ? text.at.place : null)
              const words = nameOf(text.body.trim().split('\n')[0]!.slice(0, 120))
              return (
                <li key={text.id} className="flex min-w-0">
                  <button type="button" onClick={() => onGo(text)} className={`${LINK} min-h-6 min-w-0 truncate text-start max-sm:min-h-11`} data-go-to-comment={text.id}><span dir="ltr">{place ? shortPlace(place.path, place.from) : t('web.pullRequests.write.answer')}</span> <span className="font-normal text-secondary">{words}</span></button>
                </li>
              )
            })}
          </ul>
        </div>
      )}
      {stray.length > 0 && <ul role="list" className="flex min-w-0 flex-col gap-2" data-stray={stray.length}>{stray.map((one) => <DraftCard key={one} store={store} id={one} name={name} host={host} startRepair={startRepair} />)}</ul>}
      {!isOpen && <p className="text-label-sm text-secondary" data-not-open="">{t(page.state === 'merged' ? 'web.pullRequests.merge.done' : 'web.pullRequests.decide.closed')}</p>}
      {may.comment && !isLocked && (
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          {isOpen && press('approve', t('web.pullRequests.decide.approve'), isLinked && may.approve && !refusesOwn && !isOld)}
          {isOpen && press('ask_for_changes', t('web.pullRequests.decide.changes'), isLinked && !refusesChanges && !isOld)}
          {isOpen && may.merge && <SecondaryButton className={button} disabled={busy || !isLinked || isOld || !ways?.length} aria-expanded={isMerging} aria-describedby={`${id}-note`} onClick={() => setMerging(!isMerging)} data-merge="">{t('web.pullRequests.decide.merge')}</SecondaryButton>}
          {(ready.length > 0 || review.body.trim() !== '') && press('comment', t('web.pullRequests.decide.onlyComments'), !isOld)}
        </div>
      )}
      {isMerging && isOpen && !isLocked && ways && ways.length > 0 && <Merge client={client} at={at} head={head} host={host} page={page} ways={ways} unsent={ready.length} mustBeFixed={mustBeFixed} onChanged={onChanged} onDone={() => { setMerging(false); focusSoon(() => section.current?.querySelector<HTMLElement>('h2')) }} onCancel={() => { setMerging(false); focusSoon(() => section.current?.querySelector<HTMLElement>('[data-merge]')) }} />}
      {says && <p role="alert" className="text-label-sm text-destructive" data-says="">{says}</p>}
      {refusal && !refusal.silent && <p role="alert" className="text-label-sm wrap-anywhere text-destructive" data-send-refused={refusal.reason ?? ''}>{t(refusal.key, refusal.values)}</p>}
      <div id={`${id}-note`} className="flex min-w-0 flex-col gap-1 text-label-sm wrap-anywhere text-secondary" data-decide-note="">
        {!may.comment && <p>{t('web.pullRequests.decide.onlyRead')}</p>}
        {may.comment && isLinked && <p data-as="">{t('web.pullRequests.decide.as', { login: nameOf(me.login ?? ''), host })}{isOpen && refusesOwn && <> {t(me.own === 'agent' ? 'web.pullRequests.decide.ownAgent' : 'web.pullRequests.decide.ownAuthor')}</>}{isOpen && !refusesOwn && !may.approve && <> {t('web.pullRequests.decide.noApprove')}</>}{isOpen && refusesChanges && <> {t('web.pullRequests.decide.ownChanges', { host })}</>}</p>}
        {may.comment && !isLinked && me.account !== 'linked' && (
          <p data-account={me.account}>
            {t(ACCOUNT_KEYS[me.account], { host })} {t('web.pullRequests.decide.byProgram')}
            {me.account === 'turned_off' && memberAllows(org, 'org.update') && <> <ShellLink href={`/o/${encodeURIComponent(org.slug)}/settings/git`} className={LINK} data-git-settings="">{t('web.pullRequests.decide.account.settings')}</ShellLink></>}
            {canLink(me.account) && <> <ShellLink href="/account/git-accounts" className={LINK} data-link-account="">{t('web.pullRequests.account.link')}</ShellLink></>}
          </p>
        )}
        {may.comment && isOpen && isOld && <p data-newer="">{t('web.pullRequests.decide.newer')}</p>}
        {may.merge && isOpen && isLinked && !isOld && ways?.length === 0 && <p>{t('web.pullRequests.merge.noWays', { host })}</p>}
      </div>
    </section>
  )
}

function Sending({ sending, host }: { sending: NonNullable<NonNullable<OwnReview['answer']>['sending']>; host: string }) {
  useDrawnEachMinute()
  const { t } = useTranslation()
  const { state, decision, total, there, at, asMe } = sending
  const values = { host, there: formatNumber(there), total: formatNumber(total), count: total, when: formatRelative(at) }
  return (
    <div role="status" tabIndex={-1} className={`flex min-w-0 flex-col gap-1 text-label-sm outline-none ${state === 'stopped' ? 'rounded-md bg-destructive-tint px-3 py-2 text-destructive' : 'text-secondary'}`} data-sending={state} data-problem={sending.problem ?? undefined}>
      {state === 'sending' && <LoadingStatus>{total > 0 ? t('web.pullRequests.decide.sending', values) : t('web.pullRequests.decide.sendingAll', values)}</LoadingStatus>}
      {state === 'sent' && <p>{t(DECIDED_KEYS[decision], values)}{!asMe && <> {t('web.pullRequests.decide.sent.byProgram')}</>}</p>}
      {state === 'stopped' && (
        <>
          <p className="wrap-anywhere">{stoppedWord(t, sending, host)}</p>
          <p>{there > 0 ? t('web.pullRequests.decide.stopped.some', values) : t('web.pullRequests.decide.stopped.nothing')}</p>
        </>
      )}
    </div>
  )
}

/** What a person should know before they merge (#2296): it says it, and holds nobody back. What may not be merged is for the host to say. */
export function Against({ page, mustBeFixed }: { page: Pick<PullRequestPageAnswer, 'checksAre' | 'review'>; mustBeFixed: number }) {
  const { t } = useTranslation()
  const lines = [
    mustBeFixed > 0 && t('web.pullRequests.merge.against.mustBeFixed', { count: mustBeFixed, number: formatNumber(mustBeFixed) }),
    page.checksAre === 'failing' && t('web.pullRequests.merge.against.checksRed'),
    page.checksAre === 'pending' && t('web.pullRequests.merge.against.checksRun'),
    page.review === 'changes_requested' && t('web.pullRequests.merge.against.changes'),
  ].filter((line) => line !== false)
  if (lines.length === 0) return null
  return (
    <ul role="list" className="flex min-w-0 flex-col gap-1 text-label-sm" data-merge-against={lines.length}>
      {lines.map((line) => <li key={line} className="flex min-w-0 items-start gap-1.5"><TriangleAlert aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-destructive" /><span className="min-w-0 wrap-anywhere">{line}</span></li>)}
    </ul>
  )
}

/** One press opens it, a second one merges: with the rules of the host, which says no in its own words. */
function Merge({ client, at, head, host, page, ways, unsent, mustBeFixed, onChanged, onDone, onCancel }: { client: PullRequestClient; at: At; head: string; host: string; page: PullRequestPageAnswer; ways: readonly PullRequestMergeWay[]; unsent: number; mustBeFixed: number; onChanged(): void; onDone(): void; onCancel(): void }) {
  const { t } = useTranslation()
  const [chosen, setWay] = useState<PullRequestMergeWay | null>(null)
  const way = chosen !== null && ways.includes(chosen) ? chosen : ways[0]!
  const { busy, error, run } = useStep()
  const [isAsked, setAsked] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    box.current?.querySelector<HTMLElement>('input:checked, [data-merge-now]')?.focus({ preventScroll: true })
    box.current?.scrollIntoView({ block: 'nearest' })
  }, [])
  useEffect(() => { if (error !== null && isFocusLost()) box.current?.querySelector<HTMLElement>('[data-merge-now]')?.focus() }, [error])
  const refusal = error === null ? null : writingRefusal(error, host)
  const merge = () => run(async () => {
    const { state } = await client.call('pullRequestReview.merge', { params: at, body: { head, way } })
    onChanged()
    if (state === 'asked') setAsked(true)
    else onDone()
  })
  const note: ReactNode = unsent > 0 && <p className="text-label-sm text-secondary">{t('web.pullRequests.merge.unsent', { count: unsent, number: formatNumber(unsent) })}</p>
  if (isAsked) return <p role="status" className="text-label-sm text-secondary" data-merge-asked="">{t(way === 'queue' ? 'web.pullRequests.merge.queue.in' : 'web.pullRequests.merge.asked', { host })}</p>
  return (
    <div ref={box} role="group" aria-label={t('web.pullRequests.decide.merge')} onKeyDown={(event) => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onCancel() } }} className="flex min-w-0 flex-col gap-2 rounded-md bg-fill-hover p-3" data-merge-box="">
      <p className="text-label wrap-anywhere">{t(way === 'queue' ? 'web.pullRequests.merge.queue.sure' : 'web.pullRequests.merge.sure', { number: numberWord(page.repository.provider, page.number), branch: written(page.baseRef) })}</p>
      <Against page={page} mustBeFixed={mustBeFixed} />
      {ways.length > 1 && (
        <fieldset className="flex min-w-0 flex-col gap-1">
          <legend className="sr-only">{t('web.pullRequests.merge.how')}</legend>
          {ways.map((one) => <label key={one} className="flex min-h-8 cursor-pointer items-center gap-2 text-label-sm max-sm:min-h-11"><input type="radio" name="merge-way" checked={one === way} disabled={busy} onChange={() => setWay(one)} className="size-4 shrink-0 accent-[var(--accent-solid)]" data-way={one} />{t(WAY_KEYS[one])}</label>)}
        </fieldset>
      )}
      {ways.length === 1 && <p className="text-label-sm text-secondary">{t(WAY_KEYS[way])}</p>}
      {note}
      {refusal && !refusal.silent && <p role="alert" className="text-label-sm wrap-anywhere text-destructive" data-merge-refused="">{t(refusal.key, refusal.values)}</p>}
      <div className="flex flex-wrap gap-2">
        <PrimaryButton className="min-h-9 max-sm:min-h-11" disabled={busy} aria-busy={busy || undefined} onClick={merge} data-merge-now="">{t(busy ? 'web.pullRequests.merge.works' : way === 'queue' ? 'web.pullRequests.merge.queue.now' : 'web.pullRequests.merge.now')}</PrimaryButton>
        <SecondaryButton className="min-h-9 max-sm:min-h-11" disabled={busy} onClick={onCancel} data-merge-cancel="">{t('web.pullRequests.merge.cancel')}</SecondaryButton>
      </div>
    </div>
  )
}
