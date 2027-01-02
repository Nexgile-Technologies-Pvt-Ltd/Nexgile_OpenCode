/** The pull request as its Git server has it now (BLD-9): what is checked, who looked at it, what they said, and the merge with one's own account there. */
import { useCallback, useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, CircleDashed, ExternalLink, X } from 'lucide-react'
import { written } from '@nexgile/agent-spec/signs'
import type { StudioPromotion, StudioPromotionAtHost } from '@nexgile/platform-client'
import { formatDateTime, formatNumber } from '../../format'
import { RequestError } from '../../notifications/RequestError'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { ShellLink } from '../../shell/ShellLink'
import { LINK, Problem, Reading } from '../changes/parts'
import type { StudioClient } from '../home-store'
import { SUMMARY } from '../layout'
import { usePress, type ProblemOf } from '../meanwhile'
import { useOnce } from '../once'
import { useSeen } from '../seen'
import { useKeptFresh } from '../tests/use-kept'
import { SELECT } from './Bring'
import type { Params } from './use-look'
import { Row } from './What'
import { ACCOUNT_KEYS, canLink, promotionProblem, WAY_KEYS } from './words'

/** Whoever waits for the checks has the page open. */
const LOOK_MS = 20_000

const CHECK_LOOK = {
  passed: { icon: Check, look: 'text-success', word: 'studio.promotions.host.check.passed' }, failed: { icon: X, look: 'text-destructive', word: 'studio.promotions.host.check.failed' },
  pending: { icon: CircleDashed, look: 'text-secondary', word: 'studio.promotions.host.check.pending' }, skipped: { icon: CircleDashed, look: 'text-secondary', word: 'studio.promotions.host.check.skipped' },
} as const
const REVIEWER = { asked: 'studio.promotions.host.reviewer.asked', approved: 'studio.promotions.host.reviewer.approved', changes_requested: 'studio.promotions.host.reviewer.changes', commented: 'studio.promotions.host.reviewer.commented' } as const

function Checks({ checks }: Pick<StudioPromotionAtHost, 'checks'>) {
  const { t } = useTranslation()
  if (checks.length === 0) return <>{t('studio.promotions.host.checks.none')}</>
  const of = (state: StudioPromotionAtHost['checks'][number]['state']) => checks.filter((check) => check.state === state)
  const [failed, pending] = [of('failed'), of('pending')]
  const state = failed.length > 0 ? 'failed' : pending.length > 0 ? 'pending' : 'passed'
  const { icon: Icon, look } = CHECK_LOOK[state]
  return (
    <details className="min-w-0 flex-1" data-checks={state}>
      <summary className="flex min-h-7 w-fit cursor-pointer items-center gap-1.5 rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-accent">
        <Icon aria-hidden="true" className={`size-4 shrink-0 ${look}`} />
        {t(state === 'failed' ? 'studio.promotions.host.checksFailed' : state === 'pending' ? 'studio.promotions.host.checksPending' : 'studio.promotions.host.checksPassed', { count: (state === 'failed' ? failed : state === 'pending' ? pending : checks).length, number: formatNumber((state === 'failed' ? failed : state === 'pending' ? pending : checks).length), all: formatNumber(checks.length) })}
      </summary>
      <ul role="list" className="mt-1 flex min-w-0 flex-col gap-1.5">
        {checks.map(({ name, state: own, url }, at) => {
          const { icon: Mark, look: colour, word } = CHECK_LOOK[own]
          return (
            <li key={at} className="flex min-w-0 items-start gap-1.5" data-check={own}>
              <Mark aria-hidden="true" className={`mt-0.5 size-4 shrink-0 ${colour}`} />
              <span className="min-w-0 wrap-anywhere">{url ? <a href={url} target="_blank" rel="noreferrer" className={LINK}>{written(name)}</a> : written(name)}, {t(word)}</span>
            </li>
          )
        })}
      </ul>
    </details>
  )
}

function Conversations({ conversations, more, url, host }: { conversations: NonNullable<StudioPromotionAtHost['conversations']>; more: boolean; url: string; host: string }) {
  const { t } = useTranslation()
  if (conversations.length === 0) return <>{t('studio.promotions.host.talk.none')}</>
  return (
    <details className="min-w-0 flex-1" data-conversations={conversations.length}>
      <summary className="flex min-h-7 w-fit cursor-pointer items-center rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-accent">{t('studio.promotions.host.talks', { count: conversations.length, number: formatNumber(conversations.length) })}</summary>
      <ul role="list" className="mt-2 flex min-w-0 flex-col gap-3">
        {conversations.map(({ path, isSolved, comments, left }, at) => (
          <li key={at} className="flex min-w-0 flex-col gap-1.5 rounded-lg border border-border px-3 py-2" data-solved={isSolved || undefined}>
            {(path || isSolved) && <p className="text-secondary wrap-anywhere">{[path, isSolved && t('studio.promotions.host.solved')].filter(Boolean).join(', ')}</p>}
            {comments.map(({ by, isProgram, text, isCut, at: when, url: own }, index) => (
              <div key={index} className="min-w-0">
                <p className="wrap-anywhere"><bdi className="font-medium">{by === null ? t('studio.promotions.host.talk.nobody') : written(by)}</bdi>{isProgram && `, ${t('studio.promotions.host.talk.program')}`}{when && <span className="text-secondary">, {formatDateTime(when)}</span>}</p>
                <p dir="auto" className="whitespace-pre-line wrap-anywhere">{written(text)}{isCut && '…'}</p>
                {index === 0 && left > 0 && <p className="text-secondary">{t('studio.promotions.host.left', { count: left, number: formatNumber(left) })} {own && <a href={own} target="_blank" rel="noreferrer" className={LINK}>{t('studio.promotions.host.open', { host })}</a>}</p>}
              </div>
            ))}
          </li>
        ))}
      </ul>
      {more && <p className="mt-2"><a href={url} target="_blank" rel="noreferrer" className={LINK}>{t('studio.promotions.host.talk.more', { host })}</a></p>}
    </details>
  )
}

function MergeDialog({ client, params, promotion, at, host, onClose, onDone }: { client: StudioClient; params: Params; promotion: StudioPromotion; at: StudioPromotionAtHost; host: string; onClose(): void; onDone(state: 'merged' | 'asked' | 'queue'): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [way, setWay] = useState(at.ways[0]!)
  const isQueue = way === 'queue'
  // another commit may come while the question stands there, and nobody has looked at that one
  const [head, orTold] = useSeen(at.head, (one) => one)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState<unknown>(null)
  const once = useOnce()
  const problemOf = useCallback<ProblemOf>((_, caught) => promotionProblem(t, caught, host), [t, host])
  const press = usePress(problemOf)
  const submit = async () => {
    if (busy) return
    const now = press()
    setBusy(true)
    setFailed(null)
    try {
      const body = { head: head!, way }
      const { state } = await orTold(once(body, (idempotencyKey) => client.call('studio.promotions.merge', { params: { ...params, promotionId: promotion.id }, body }, { idempotencyKey })))
      onDone(state === 'asked' && isQueue ? 'queue' : state)
    } catch (caught) {
      setFailed(caught)
      setBusy(false)
      now.failed(caught)
    }
  }
  const problem = failed === null ? null : promotionProblem(t, failed, host)
  return (
    <SettingsDialog
      name="merge-promotion" title={t(isQueue ? 'studio.promotions.host.merge.queue.sure' : 'studio.promotions.host.merge.sure', { number: `#${at.number}`, branch: promotion.target.name })} busy={busy} onClose={onClose} onSubmit={() => void submit()}
      description={<p>{t('studio.promotions.host.mergeAbout', { target: promotion.target.name })}{at.me?.login && ` ${t('studio.promotions.host.decide.as', { login: at.me.login, host })}`}</p>}
      actions={<><SecondaryButton onClick={onClose} disabled={busy}>{t('studio.promotions.host.merge.cancel')}</SecondaryButton><PrimaryButton type="submit" disabled={busy} data-merge-now="">{t(busy ? 'studio.promotions.host.merge.works' : isQueue ? 'studio.promotions.host.merge.queue.now' : 'studio.promotions.host.merge.now')}</PrimaryButton></>}
    >
      {isQueue ? <p className="text-label-sm text-secondary" data-merge-queue="">{t(WAY_KEYS[way])}</p> : <div className="flex min-w-0 flex-col gap-1.5">
        <label htmlFor={`${id}-way`} className="text-label-sm font-medium">{t('studio.promotions.host.merge.how')}</label>
        <select id={`${id}-way`} value={way} disabled={busy} onChange={(event) => setWay(event.target.value as typeof way)} className={SELECT} data-merge-way="">{at.ways.map((one) => <option key={one} value={one}>{t(WAY_KEYS[one])}</option>)}</select>
      </div>}
      {problem && !problem.silent && <div data-merge-refused={problem.key}><RequestError problem={problem} /></div>}
    </SettingsDialog>
  )
}

export function AtHost({ client, params, promotion, host, mayMerge, onMerged }: { client: StudioClient; params: Params; promotion: StudioPromotion; host: string; mayMerge: boolean; onMerged(said: string): void }) {
  const { t } = useTranslation()
  const { id, request } = promotion
  // something newer in it, or a yes that somebody said, is another state over there
  const news = `${promotion.source.version} ${request?.changedThere}`
  const read = useCallback((signal: AbortSignal) => client.call('studio.promotions.request', { params: { ...params, promotionId: id } }, { signal }), [client, params, id, news]) // eslint-disable-line react-hooks/exhaustive-deps
  const { value: at, error, again, reading } = useKeptFresh(read)
  useEffect(() => {
    if (reading) return
    const timer = setTimeout(() => { if (document.visibilityState === 'visible') again() }, LOOK_MS)
    return () => clearTimeout(timer)
  }, [reading, again, at])
  const [isMerging, setMerging] = useState(false)
  if (!at) return error !== null ? <Problem error={error} onRetry={again} reading={reading} /> : <Reading text={t('studio.promotions.host.reading', { host })} />
  const { checks, reviewers, approvalsMissing, conversations, more, ways, me, url } = at
  const isLinked = me?.account === 'linked'
  return (
    <details open className="min-w-0" data-at-host={at.state}>
      <summary className={SUMMARY}>{t('studio.promotions.host.title', { number: at.number, host })}</summary>
      {error !== null && <div className="mt-2"><Problem error={error} onRetry={again} reading={reading} /></div>}
      <dl className="m-0 min-w-0">
        <Row name="checks" label={t('studio.promotions.host.checks.title')}><Checks checks={checks} /></Row>
        <Row name="reviewers" label={t('studio.promotions.host.reviewer.title')}>
          <span className="flex min-w-0 flex-col gap-0.5">
            {reviewers.length === 0 && <span>{t('studio.promotions.host.reviewer.none')}</span>}
            {reviewers.map(({ name, state, isTeam }, index) => <span key={index} className="wrap-anywhere" data-reviewer={state}><bdi>{isTeam ? t('studio.promotions.host.reviewer.team', { name: written(name) }) : written(name)}</bdi> {t(REVIEWER[state])}</span>)}
            {approvalsMissing !== null && approvalsMissing > 0 && <span data-approvals-missing={approvalsMissing}>{t('studio.promotions.host.approvals', { count: approvalsMissing, number: formatNumber(approvalsMissing), host })}</span>}
          </span>
        </Row>
        <Row name="talks" label={t('studio.promotions.host.talk.title')}>{conversations === null ? t('studio.promotions.host.talk.notRead') : <Conversations conversations={conversations} more={more} url={url} host={host} />}</Row>
      </dl>
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
        {mayMerge && at.state === 'open' && isLinked && at.head && ways.length > 0 && <PrimaryButton type="button" onClick={() => setMerging(true)} className="min-h-9" data-open-merge="">{t('studio.promotions.host.decide.merge')}</PrimaryButton>}
        <a href={url} target="_blank" rel="noreferrer" className={`${LINK} inline-flex min-h-8 items-center gap-1`} data-open-at-host="">{t('studio.promotions.host.open', { host })}<ExternalLink aria-hidden="true" className="size-3.5" /></a>
        {mayMerge && at.state === 'open' && me && !isLinked && <p className="text-label-sm text-secondary" data-account={me.account}>{t(ACCOUNT_KEYS[me.account as Exclude<typeof me.account, 'linked'>], { host })} {canLink(me.account) && <ShellLink href="/account/git-accounts" className={LINK}>{t('studio.promotions.host.account.link')}</ShellLink>}</p>}
        {mayMerge && at.state === 'open' && isLinked && ways.length === 0 && <p className="text-label-sm text-secondary">{t('studio.promotions.host.merge.noWays', { host })}</p>}
      </div>
      {isMerging && <MergeDialog client={client} params={params} promotion={promotion} at={at} host={host} onClose={() => { setMerging(false); again() }} onDone={(state) => { setMerging(false); again(); onMerged(state === 'merged' ? t('studio.promotions.done.merged', { target: promotion.target.name }) : t(state === 'queue' ? 'studio.promotions.host.merge.queue.in' : 'studio.promotions.host.merge.asked', { host })) }} />}
    </details>
  )
}
