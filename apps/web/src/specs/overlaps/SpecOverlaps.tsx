/**
 * The line on top of a spec that another open spec changes the same (IMP-6): "Also changed by <spec> (Dana, in
 * Design)", with whether their wordings contradict each other, differ or say the same, or that they only share a feature
 * or a file; what they share, on request; and **We have agreed**, with how, for people who may edit the spec. A pair that
 * was agreed on is quiet below the others until a wording changes. A spec of another project that the person may not see
 * is named as such. Nothing is shown when no other spec changes the same.
 *
 * In the frame of a document (PGE-2) it stands in the panel, and a card leads people there who may edit the
 * spec while there is a pair that nobody agreed on.
 */
import { useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { SpecOverlap } from '@nexgile/platform-client'
import { formatDate } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { nameProps } from '../../shell/display'
import { useKeptOpen } from '../../shell/kept-place'
import { nameOf } from '../approvals/model'
import { ShellLink } from '../components/parts'
import { useClosedAlert } from '../editor/closed-alerts'
import { useDocumentAlerts } from '../editor/DocumentAlerts'
import { useDocumentFrame } from '../editor/DocumentFrame'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { specPath } from '../paths'
import { AgreeDialog } from './AgreeDialog'
import { badgeKeyOf, isAgreed, phaseKeyOf } from './model'
import { SharedParts } from './SharedParts'
import { useOverlaps } from './useOverlaps'

/** Stands for the link in the sentence; no name holds it. */
const SPEC = '\u0000'

/** Pairs shown before **Show all**. */
const SHOWN = 3

export interface OverlapPlace {
  orgSlug: string
  projectKey: string
}

function OtherSpec({ overlap, place }: { overlap: SpecOverlap; place: OverlapPlace }) {
  const { t } = useTranslation()
  const { other } = overlap
  if (!other) return <>{t('specs.overlaps.byHidden')}</>
  const values = { person: nameOf(other.createdByName, t('specs.approvals.someone')), phase: t(phaseKeyOf(other.phase)), project: other.project?.name ?? '' }
  // the sentence around the link: names are people's words, so nothing in them is read as markup
  const [before, after] = t(other.project ? 'specs.overlaps.byOfProject' : 'specs.overlaps.by', { ...values, spec: SPEC }).split(SPEC)
  return (
    <>
      {before}
      <ShellLink href={specPath(place.orgSlug, other.project?.key ?? place.projectKey, other.slug)} className="font-medium underline underline-offset-2 wrap-anywhere" data-overlap-spec={other.slug}><span {...nameProps(other.title, 120)} /></ShellLink>
      {after}
    </>
  )
}

function Agreement({ overlap }: { overlap: SpecOverlap }) {
  const { t } = useTranslation()
  const { agreement } = overlap
  if (!agreement) return null
  const values = { person: nameOf(agreement.byName, t('specs.approvals.someone')), date: formatDate(agreement.at), how: agreement.how ?? '' }
  if (agreement.how === null) return <p data-overlap-agreement={agreement.current ? 'current' : 'old'}>{t(agreement.current ? 'specs.overlaps.agreedHidden' : 'specs.overlaps.agreedHiddenBefore', values)}</p>
  return <p className="whitespace-pre-wrap wrap-anywhere" data-overlap-agreement={agreement.current ? 'current' : 'old'}>{t(agreement.current ? 'specs.overlaps.agreed' : 'specs.overlaps.agreedBefore', values)}</p>
}

export function OverlapItem({ overlap, place, mayEdit, onAgree }: { overlap: SpecOverlap; place: OverlapPlace; mayEdit: boolean; onAgree(overlap: SpecOverlap): void }) {
  const { t } = useTranslation()
  const quiet = isAgreed(overlap)
  const name = overlap.other?.title ?? t('specs.overlaps.hiddenName')
  return (
    <li className="flex min-w-0 flex-col gap-1.5" data-overlap={overlap.level} data-overlap-id={overlap.id} data-overlap-agreed={quiet ? '' : undefined}>
      <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1">
        <span className={`rounded-sm border px-1.5 py-0.5 ${!quiet && overlap.rules[0]?.verdict === 'contradict' ? 'border-destructive/40 text-destructive' : 'border-border text-foreground/80'}`} data-overlap-badge="">{t(badgeKeyOf(overlap))}</span>
        <span className="min-w-0 wrap-anywhere"><OtherSpec overlap={overlap} place={place} /></span>
      </div>
      {!overlap.other && !quiet && <p className="text-foreground/70">{t('specs.overlaps.hiddenHint')}</p>}
      <Agreement overlap={overlap} />
      <div className="flex min-w-0 flex-wrap items-start gap-2">
        <details className="min-w-0 grow">
          <summary className="w-fit cursor-pointer rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-accent" aria-label={t('specs.overlaps.sharedLabel', { spec: name })}>{t('specs.overlaps.shared')}</summary>
          <SharedParts overlap={overlap} />
        </details>
        {mayEdit && overlap.other && (
          <SecondaryButton onClick={() => onAgree(overlap)} className="h-7 !px-2 text-label-sm" aria-label={t(quiet ? 'specs.overlaps.agree.changeLabel' : 'specs.overlaps.agree.actionLabel', { spec: name })} data-overlap-agree="">
            {t(quiet ? 'specs.overlaps.agree.change' : 'specs.overlaps.agree.action')}
          </SecondaryButton>
        )}
      </div>
    </li>
  )
}

export function OverlapsView({ items, total, place, mayEdit, onAgree }: { items: readonly SpecOverlap[]; total: number; place: OverlapPlace; mayEdit: boolean; onAgree(overlap: SpecOverlap): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [showsAll, setShowsAll] = useKeptOpen('overlaps')
  if (items.length === 0) return null
  const open = items.filter(o => !isAgreed(o))
  const agreed = items.filter(isAgreed)
  const shown = showsAll ? open : open.slice(0, SHOWN)
  const list = (of: readonly SpecOverlap[]) => <ul className="flex min-w-0 flex-col gap-3">{of.map(o => <OverlapItem key={o.id} overlap={o} place={place} mayEdit={mayEdit} onAgree={onAgree} />)}</ul>
  return (
    <section aria-labelledby={`${id}-title`} className="flex min-w-0 flex-col gap-2 rounded-md border border-border bg-foreground/[0.03] px-3 py-2 text-label-sm" data-spec-overlaps={total}>
      <h2 id={`${id}-title`} className="font-medium">{t(open.length > 0 ? 'specs.overlaps.title' : 'specs.overlaps.titleAgreed')}</h2>
      {shown.length > 0 && list(shown)}
      {open.length > SHOWN && (
        <button type="button" aria-expanded={showsAll} onClick={() => setShowsAll(!showsAll)} className="w-fit rounded-sm underline underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-accent" data-overlaps-all="">
          {showsAll ? t('specs.overlaps.showFewer') : t('specs.overlaps.showAll', { count: open.length })}
        </button>
      )}
      {showsAll && total > items.length && <p className="text-foreground/70">{t('specs.overlaps.listed', { shown: items.length, count: total })}</p>}
      {agreed.length > 0 && (
        <details data-overlaps-agreed={agreed.length}>
          <summary className="w-fit cursor-pointer rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-accent">{t('specs.overlaps.agreedCount', { count: agreed.length })}</summary>
          <div className="mt-2">{list(agreed)}</div>
        </details>
      )}
    </section>
  )
}

export function SpecOverlaps({ client, orgId, specId, place, mayEdit, refreshKey, onChanged }: { client: SpecsClient; orgId: string; specId: string; place: OverlapPlace; mayEdit: boolean; refreshKey: unknown; onChanged?(): void }) {
  const { list, isReading, reload } = useOverlaps(client, orgId, specId, refreshKey)
  const { t } = useTranslation()
  const [target, setTarget] = useState<SpecOverlap | null>(null)
  const box = useRef<HTMLDivElement>(null)
  const frame = useDocumentFrame()
  const open = mayEdit && list ? list.items.filter((o) => !isAgreed(o)) : []
  const [isClosed, close] = useClosedAlert(`overlaps ${specId} ${open.map((o) => o.id).sort().join(' ')}`)
  useDocumentAlerts('overlaps', [
    open.length > 0 && !isClosed && {
      id: 'overlaps',
      weight: open.some((o) => o.rules[0]?.verdict === 'contradict') ? 65 : 40,
      kind: 'warning',
      title: t('specs.overlaps.title'),
      text: t('specs.frame.alert.overlaps.text', { count: open.length }),
      main: {
        label: t('specs.frame.alert.overlaps.main'),
        onPress: () => {
          frame?.reveal('connections')
          requestAnimationFrame(() => box.current?.focus())
        },
      },
      quiet: { label: t('specs.frame.alert.notNow'), onPress: close },
    },
  ], isReading)
  if (isReading) return <div data-answer-waits="" />
  if (!list) return null
  // the pair as it was read last: a wording may change while the dialog is open
  const current = target && (list.items.find(o => o.id === target.id) ?? target)
  return (
    <>
      <div ref={box} tabIndex={-1} className="rounded-md outline-none empty:hidden focus-visible:ring-2 focus-visible:ring-accent">
        <OverlapsView items={list.items} total={list.total} place={place} mayEdit={mayEdit} onAgree={setTarget} />
      </div>
      {current && (
        <AgreeDialog
          key={current.id}
          client={client}
          orgId={orgId}
          specId={specId}
          overlap={current}
          onStale={reload}
          onClose={() => setTarget(null)}
          onDone={() => {
            setTarget(null)
            void reload()
            onChanged?.()
          }}
        />
      )}
    </>
  )
}
