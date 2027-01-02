/**
 * "Repair in groups" (SCN-3, docs/cloud/other-scanners.md): what one start repairs with a few pull requests, and where those that were started stand.
 * It is about everything that is open, whatever the list above it is filtered by.
 */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CircleCheck, CircleDot, CircleHelp, CircleSlash, Clock, ExternalLink, GitPullRequestArrow, TriangleAlert, Wrench, type LucideIcon } from 'lucide-react'
import type { RepairBatch, RepairBatchPiece, RepairGroup } from '@nexgile/platform-client'
import { written } from '@nexgile/agent-spec/signs'
import { formatDateTime, formatNumber } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { LoadingRows } from '../../shell/LoadingState'
import { shortName } from '../repositories'
import { useStep } from '../use-step'
import { batchWords, closesWords, groupWords, LEFT_OUT_KEYS, PIECE_KEYS, progressWords, raiseWords } from './group-words'
import { CARD, LINK, NotRead, Refused } from './parts'
import { securityProblem } from './problems'
import { NoFix, StartGroup } from './StartGroup'
import type { SecurityClient } from './use-findings'
import type { ReadGroups } from './use-groups'

const PIECE: Readonly<Record<RepairBatchPiece['state'], { icon: LucideIcon; look: string }>> = {
  waiting: { icon: Clock, look: 'bg-sunken text-secondary' }, working: { icon: Wrench, look: 'bg-accent-tint text-accent' }, asks: { icon: CircleHelp, look: 'bg-info-tint text-info' }, no_workspace: { icon: TriangleAlert, look: 'bg-destructive-tint text-destructive' }, tests_fail: { icon: TriangleAlert, look: 'bg-destructive-tint text-destructive' },
  ready: { icon: GitPullRequestArrow, look: 'bg-info-tint text-info' }, merged: { icon: CircleCheck, look: 'bg-success-tint text-success' }, closed: { icon: CircleSlash, look: 'bg-sunken text-secondary' },
  no_change: { icon: CircleDot, look: 'bg-sunken text-secondary' }, left_out: { icon: CircleSlash, look: 'bg-sunken text-secondary' },
}
const PACKAGES_SHOWN = 6

function Piece({ piece }: { piece: RepairBatchPiece }) {
  const { t } = useTranslation()
  const id = useId()
  const { state, repository, packages, pullRequest, link, why, said, findings } = piece
  const { icon: Icon, look } = PIECE[state]
  const names = packages.slice(0, PACKAGES_SHOWN).map((one) => `${written(one.name)} ${raiseWords(one)}`)
  const left = packages.length - names.length
  return (
    <li className="flex min-w-0 flex-col gap-0.5 border-t border-border py-2 text-label-sm first:border-t-0" data-piece={piece.n} data-piece-state={state}>
      <span className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
        <span id={id} dir="auto" className="min-w-0 font-medium wrap-anywhere">{written(repository.fullName)}</span>
        <span className={`inline-flex max-w-full items-center gap-1 rounded-full px-2 py-0.5 font-medium ${look}`}><Icon aria-hidden="true" className="size-3.5 shrink-0" />{t(PIECE_KEYS[state])}</span>
        {pullRequest && (
          <a href={pullRequest.url} target="_blank" rel="noreferrer" className={`${LINK} inline-flex min-h-6 items-center gap-1`} data-piece-pull-request={pullRequest.number}>
            {t('web.security.repair.pullRequest', { number: pullRequest.number })}<ExternalLink aria-hidden="true" className="size-3 shrink-0" /><span className="sr-only">{t('web.security.detail.newTab')}</span>
          </a>
        )}
        {link && <a href={link} aria-describedby={id} className={`${LINK} inline-flex min-h-6 items-center`} data-piece-thread="">{t('web.security.repair.thread')}</a>}
      </span>
      <span dir="auto" className="text-secondary wrap-anywhere">
        {[left > 0 ? t('web.security.batch.packagesMore', { packages: names.join(', '), number: formatNumber(left) }) : names.join(', '), closesWords(t, piece.closes) || t('web.security.list.found', { count: findings, number: formatNumber(findings) })].filter(Boolean).join(' · ')}
      </span>
      {why && <span className="text-secondary" data-piece-why={why}>{t(LEFT_OUT_KEYS[why])}</span>}
      {said && <span dir="auto" className="line-clamp-4 text-secondary wrap-anywhere whitespace-pre-line" data-piece-said="">{written(said)}</span>}
    </li>
  )
}

function Batch({ batch, busy, onStop }: { batch: RepairBatch; busy: boolean; onStop: (() => void) | null }) {
  const { t } = useTranslation()
  const id = useId()
  const by = batch.askedBy?.displayName ? written(batch.askedBy.displayName) : t('web.security.somebody')
  return (
    <li aria-labelledby={id} className="flex min-w-0 flex-col gap-1 border-b border-border py-2.5 last:border-b-0" data-batch={batch.id} data-batch-ended={batch.endedAt ? '' : undefined}>
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="flex min-w-0 flex-1 basis-64 flex-col">
          <p id={id} dir="auto" className="text-label font-semibold wrap-anywhere">{batchWords(t, batch)}</p>
          <p className="text-label-sm text-secondary" data-batch-progress="">{progressWords(t, batch)}</p>
          <p dir="auto" className="text-label-sm text-secondary wrap-anywhere">{t('web.security.batch.startedBy', { name: by, time: formatDateTime(batch.askedAt) })}{batch.isStopped && ` ${t('web.security.batch.isStopped')}`}</p>
        </div>
        {onStop && <SecondaryButton onClick={onStop} disabled={busy} className="min-h-9" aria-describedby={id} data-batch-stop="">{t('web.security.batch.stop')}</SecondaryButton>}
      </div>
      <ul role="list" aria-label={t('web.security.batch.pullRequests')} className="flex min-w-0 flex-col">{batch.pieces.map((piece) => <Piece key={piece.n} piece={piece} />)}</ul>
    </li>
  )
}

export function RepairInGroups({ client, orgId, read, className = '', onSaid, onChanged }: {
  client: SecurityClient
  orgId: string
  read: ReadGroups
  className?: string
  onSaid(words: string): void
  /** Something was started or stopped: what the page shows is old. */
  onChanged(): void
}) {
  const { t } = useTranslation()
  const id = useId()
  const [starting, setStarting] = useState<RepairGroup | null>(null)
  const step = useStep()
  const [offer, batches] = [read.offer.value, read.batches.value]
  const error = read.offer.error ?? read.batches.error
  const [open, ended] = [batches?.items.filter(({ endedAt }) => endedAt === null) ?? [], batches?.items.filter(({ endedAt }) => endedAt !== null) ?? []]
  const stop = (batch: RepairBatch) => step.run(async () => {
    try {
      const next = await client.call('security.batches.stop', { params: { orgId, batchId: batch.id } })
      if (batches) read.batches.put({ items: batches.items.map((one) => (one.id === next.id ? next : one)) })
      onSaid(t('web.security.batch.stopped'))
      onChanged()
    } catch (error) {
      if (securityProblem(error).isOld) onChanged()
      throw error
    }
  })
  return (
    <section aria-labelledby={id} className={`${CARD} flex flex-col p-4 ${className}`} data-repair-groups={offer?.items.length ?? ''}>
      <div className="mb-1 flex min-w-0 flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 id={id} className="text-label-lg font-semibold">{t('web.security.batch.title')}</h2>
        {offer && <p className="text-label-sm text-secondary" data-at-once={offer.atOnce}>{offer.openNow > 0 ? t('web.security.batch.openNow', { count: offer.atOnce, number: formatNumber(offer.atOnce), open: formatNumber(offer.openNow) }) : t('web.security.batch.atOnce', { count: offer.atOnce, number: formatNumber(offer.atOnce) })}</p>}
      </div>
      {error !== null && <NotRead error={error} reading={read.offer.reading || read.batches.reading} onRetry={read.again} />}
      {(!offer || !batches) && error === null && <LoadingRows label={t('web.security.batch.reading')} />}
      {offer && offer.items.length === 0 && <p className="py-1.5 text-label-sm text-secondary" data-no-groups="">{t(open.length > 0 ? 'web.security.batch.noneMore' : 'web.security.batch.none')}</p>}
      {offer && offer.items.length > 0 && (
        <ul role="list" className="flex min-w-0 flex-col">
          {offer.items.map((group) => {
            const words = groupWords(t, group)
            return (
              <li key={group.key} className="flex min-w-0 items-center justify-between gap-x-4 gap-y-2 border-b border-border py-2 max-[16rem]:flex-wrap" data-group={group.key}>
                <span className="flex min-w-0 flex-1 flex-col max-[16rem]:basis-full">
                  <span dir="auto" className="text-label font-medium wrap-anywhere">{words}</span>
                  <span dir="auto" className="text-label-sm text-secondary wrap-anywhere">{closesWords(t, group.closes)}</span>
                </span>
                {offer.mayStart && <PrimaryButton onClick={() => { step.clear(); setStarting(group) }} className="min-h-9 shrink-0" aria-haspopup="dialog" aria-label={t('web.security.batch.startOf', { group: words })} data-group-start="">{t('web.security.repair.start')}</PrimaryButton>}
              </li>
            )
          })}
        </ul>
      )}
      {offer && <div className="mt-2 empty:hidden"><NoFix packages={offer.noFix} /></div>}
      {open.length > 0 && (
        <div className="mt-3 flex min-w-0 flex-col" data-batches-open={open.length}>
          <h3 className="text-label font-semibold">{t('web.security.batch.started')}</h3>
          <ul role="list" className="flex min-w-0 flex-col">{open.map((batch) => <Batch key={batch.id} batch={batch} busy={step.busy} onStop={batch.mayStop && !batch.isStopped && batch.pieces.some(({ state }) => state === 'waiting') ? () => stop(batch) : null} />)}</ul>
        </div>
      )}
      {ended.length > 0 && (
        <details className="mt-2 min-w-0" data-batches-ended={ended.length}>
          <summary className={`${LINK} inline-flex min-h-8 cursor-pointer items-center`}>{t('web.security.batch.ended', { count: ended.length, number: formatNumber(ended.length) })}</summary>
          <ul role="list" className="flex min-w-0 flex-col">{ended.map((batch) => <Batch key={batch.id} batch={batch} busy={step.busy} onStop={null} />)}</ul>
        </details>
      )}
      <Refused error={step.error} />
      {starting && offer && (
        <StartGroup
          client={client} orgId={orgId} group={starting} offer={offer} onClose={() => setStarting(null)} onOld={onChanged}
          onStarted={(batch) => {
            setStarting(null)
            if (batches) read.batches.put({ items: [batch, ...batches.items.filter(({ id }) => id !== batch.id)] })
            onSaid(t('web.security.batch.begun', { count: batch.pieces.length, number: formatNumber(batch.pieces.length) }))
            onChanged()
          }}
        />
      )}
    </section>
  )
}
