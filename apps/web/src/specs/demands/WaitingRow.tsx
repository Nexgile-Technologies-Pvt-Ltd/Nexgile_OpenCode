/** What a person decides (SCP-1): a demand that was found, other words or another number for a listed one, one that is gone. */
import { useTranslation } from 'react-i18next'
import type { Demand, DemandDecision, DemandList } from '@nexgile/platform-client'
import { SecondaryButton } from '../../pages/page-parts'
import { ClauseFacts } from './clause'
import { DemandSourceLine } from './DemandDialog'
import { PENDING_KEYS } from './model'
import { demandName, KindBadge, Quote } from './parts'

type Pending = NonNullable<Demand['pending']>
const ACCEPT_KEYS: Readonly<Record<Pending, string>> = {
  add: 'specs.demands.accept',
  change: 'specs.demands.waiting.takeWords',
  number: 'specs.demands.waiting.takeNumber',
  drop: 'specs.demands.waiting.drop',
}
const DECLINE_KEYS: Readonly<Record<Pending, string>> = {
  add: 'specs.demands.decline',
  change: 'specs.demands.waiting.keepWords',
  number: 'specs.demands.waiting.keepNumber',
  drop: 'specs.demands.waiting.keep',
}

export function WaitingRow({ demand: d, files, ticked, busy, onTick, onDecide }: { demand: Demand; files: DemandList['files']; ticked: boolean; busy: boolean; onTick: ((on: boolean) => void) | null; onDecide: ((decision: DemandDecision) => void) | null }) {
  const { t } = useTranslation()
  const name = demandName(d)
  const pending = d.pending
  return (
    <li className="flex min-w-0 gap-3 px-3 py-3 sm:px-4" data-demand={d.id} data-demand-number={d.number ?? ''} data-demand-pending={pending ?? d.status}>
      {onTick && <input type="checkbox" className="mt-0.5 size-4 shrink-0" checked={ticked} onChange={(event) => onTick(event.target.checked)} aria-label={t('specs.demands.bulk.tick', { name })} data-demand-tick="" />}
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          {pending && <span className="rounded border border-accent/40 px-1.5 py-0.5 text-label-sm text-accent">{t(PENDING_KEYS[pending])}</span>}
          <KindBadge kind={d.kind} />
          {d.number !== null && <span className="font-mono text-label-sm font-semibold wrap-anywhere" dir="auto">{pending === 'number' && d.replaces?.number != null ? t('specs.demands.waiting.numbers', { before: d.replaces.number, now: d.number }) : d.number}</span>}
        </div>
        {pending === 'change' && d.replaces ? (
          <div className="grid min-w-0 gap-3 sm:grid-cols-2">
            <div className="min-w-0"><p className="mb-1 text-label-sm text-foreground/70">{t('specs.demands.waiting.before')}{d.replaces.number !== d.number && d.replaces.number !== null ? ` (${d.replaces.number})` : ''}</p><Quote className="text-foreground/70">{d.replaces.text}</Quote></div>
            <div className="min-w-0"><p className="mb-1 text-label-sm text-foreground/70">{t('specs.demands.waiting.now')}</p><Quote>{d.text}</Quote></div>
          </div>
        ) : (
          <Quote>{d.text}</Quote>
        )}
        <ClauseFacts demand={d} isWaiting />
        <DemandSourceLine demand={d} files={files} />
        {onDecide && (
          <div className="flex flex-wrap gap-2">
            {pending ? (
              <>
                <SecondaryButton className="h-8 px-3 text-label-sm" disabled={busy} onClick={() => onDecide('accept')} aria-label={t('specs.demands.waiting.of', { action: t(ACCEPT_KEYS[pending]), name })} data-demand-accept="">{t(ACCEPT_KEYS[pending])}</SecondaryButton>
                <SecondaryButton className="h-8 px-3 text-label-sm" disabled={busy} onClick={() => onDecide('decline')} aria-label={t('specs.demands.waiting.of', { action: t(DECLINE_KEYS[pending]), name })} data-demand-decline="">{t(DECLINE_KEYS[pending])}</SecondaryButton>
              </>
            ) : (
              d.status === 'declined' && <SecondaryButton className="h-8 px-3 text-label-sm" disabled={busy} onClick={() => onDecide('restore')} aria-label={t('specs.demands.waiting.of', { action: t('specs.demands.restore'), name })} data-demand-restore="">{t('specs.demands.restore')}</SecondaryButton>
            )}
          </div>
        )}
      </div>
    </li>
  )
}
