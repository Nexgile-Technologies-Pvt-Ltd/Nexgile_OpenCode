/** What goes wrong most in the real work of the project's agents: the groups of the newest look, the largest first, and how a look goes that is under way. */
import type { ReactNode, RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { written } from '@nexgile/agent-spec/signs'
import type { StudioImprove } from '@nexgile/platform-client'
import { formatDateTime, formatNumber } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { ShellLink } from '../../shell/ShellLink'
import { FOCUS_INSIDE, LINK, SaidHere } from '../changes/parts'
import { CARD, SECTION_TITLE, SUMMARY } from '../layout'
import { studioRuntimesPath } from '../paths'
import { nameOr } from '../release/words'
import { dollars } from '../runtimes/runtime-words'
import type { TestsPlace } from '../tests/place'
import { cameOf, type GroupLine, isOpen } from './improve'
import { CameMark, NotAll } from './parts'
import { fromWords, groupWords, lookEnd } from './words'

interface GroupsProps {
  value: StudioImprove
  now: readonly GroupLine[]
  /** Groups that are not in the newest look, and for which a change was tried. */
  before: readonly GroupLine[]
  /** The one that is open. */
  open: string | null
  mayEdit: boolean
  busy: boolean
  orgSlug: string
  heading: RefObject<HTMLHeadingElement> | undefined
  hrefOf(to: Partial<TestsPlace>): string
  onMove(): void
  onLook(): void
  onStop(orderId: string): void
}

const ROW = `flex min-w-0 flex-col items-start gap-0.5 rounded-lg px-3 py-2.5 hover:bg-fill-hover aria-[current]:bg-accent-tint ${FOCUS_INSIDE}`

export function Groups({ value, now, before, open, mayEdit, busy, orgSlug, heading, hrefOf, onMove, onLook, onStop }: GroupsProps) {
  const { t } = useTranslation()
  const { look, now: working, places } = value
  const isLooking = working !== null && isOpen(working)
  const report = look?.report ?? null
  const canLook = mayEdit && places.length > 0 && value.package !== null
  const numbers = (count: number) => ({ count, number: formatNumber(count) })
  const rest: ReactNode[] = report === null ? [] : [
    (report.moreGroups ?? 0) > 0 && t('studio.improve.look.moreGroups', numbers(report.moreGroups!)),
    report.alone > 0 && t('studio.improve.look.alone', numbers(report.alone)),
    report.unreadable > 0 && t('studio.improve.look.unreadable', numbers(report.unreadable)),
  ].filter(Boolean)
  const from = report && fromWords(t, report.looked)
  const line = (group: GroupLine) => {
    const came = cameOf(group.change)
    return (
      <li key={group.id} className="min-w-0">
        <ShellLink href={hrefOf({ page: 'improve', group: group.id })} onClick={onMove} aria-current={group.id === open ? 'true' : undefined} className={ROW} data-group={group.id}>
          <span dir="auto" className="font-semibold text-foreground wrap-anywhere">{written(group.name)}</span>
          <span className="text-label-sm text-secondary wrap-anywhere">{groupWords(t, group, group.now)}</span>
          {came && <CameMark came={came} />}
        </ShellLink>
      </li>
    )
  }
  return (
    <section aria-labelledby="what-goes-wrong" className={CARD} data-improve-part="groups">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <h2 id="what-goes-wrong" ref={heading} tabIndex={heading && -1} className={SECTION_TITLE}>{t('studio.improve.title')}</h2>
        {canLook && look && !isLooking && <SecondaryButton onClick={onLook} disabled={busy} className="h-8 px-2.5" data-look-again="">{t('studio.improve.look.again')}</SecondaryButton>}
      </div>
      {look && report && (
        <p className="text-label-sm text-secondary" data-looked="">
          {from ? t('studio.improve.look.from', { count: look.days, days: formatNumber(look.days), what: from }) : t('studio.improve.look.nothing', { count: look.days, days: formatNumber(look.days) })} {from && t('studio.improve.look.replaced')}
        </p>
      )}
      <SaidHere>
        {isLooking && (
          <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-lg bg-info-tint px-3 py-2 text-label-sm text-info" data-looking={working.state}>
            <span>{working.state === 'waiting' ? t('studio.improve.look.waiting') : working.progress === null || working.progress.of === 0 ? t('studio.improve.look.reading') : t('studio.improve.look.progress', { ...numbers(working.progress.of), looked: formatNumber(working.progress.looked) })}</span>
            {mayEdit && <SecondaryButton onClick={() => onStop(working.id)} disabled={busy} className="h-8 px-2.5" data-stop-look="">{t('studio.rounds.last.stop')}</SecondaryButton>}
          </div>
        )}
        {working?.state === 'failed' && <p dir="auto" className="rounded-lg bg-destructive-tint px-3 py-2 text-label-sm text-destructive wrap-anywhere" data-look-failed="">{t('studio.improve.look.failed')} {working.message}</p>}
        {working?.state === 'stopped' && <p className="text-label-sm text-secondary" data-look-stopped="">{t('studio.improve.look.stopped')}</p>}
      </SaidHere>
      {!look && !isLooking && <Before value={value} canLook={canLook} mayEdit={mayEdit} busy={busy} orgSlug={orgSlug} onLook={onLook} />}
      {report && report.end !== 'all' && <NotAll name="look-end">{lookEnd(t, look!, dollars)}</NotAll>}
      {now.length > 0 && <ul role="list" className="-mx-1 flex min-w-0 flex-col gap-1 px-1">{now.map(line)}</ul>}
      {/* of cases at which nobody has looked, nobody knows it */}
      {report?.end === 'all' && now.length === 0 && from && <p data-no-groups="">{t('studio.improve.look.noGroups')}</p>}
      {rest.length > 0 && <p className="text-label-sm text-secondary" data-rest="">{rest.join(' ')}</p>}
      {before.length > 0 && (
        <details className="min-w-0" open={before.some(({ id }) => id === open) || undefined}>
          <summary className={SUMMARY} data-groups-before={before.length}>{t('studio.improve.before', numbers(before.length))}</summary>
          <ul role="list" className="-mx-1 mt-2 flex min-w-0 flex-col gap-1 px-1">{before.map(line)}</ul>
        </details>
      )}
      {look && (
        <p className="text-label-sm text-secondary" data-look-facts={look.id}>
          {t(look.isByItself ? 'studio.improve.look.factsByItself' : 'studio.improve.look.facts', { name: nameOr(t, look.startedBy), time: formatDateTime(look.startedAt), runtime: look.runtime.name, area: look.area, usd: dollars(look.costUsd) })}
        </p>
      )}
      {look && places.length === 0 && mayEdit && <NoPlace orgSlug={orgSlug} />}
    </section>
  )
}

const NoPlace = ({ orgSlug }: { orgSlug: string }) => {
  const { t } = useTranslation()
  return <p className="text-label-sm" data-no-places="">{t('studio.improve.noPlaces')} <ShellLink href={studioRuntimesPath(orgSlug)} className={LINK}>{t('studio.releases.run.toRuntimes')}</ShellLink></p>
}

/** Before the first look: what it is for, and what is missing for it. */
function Before({ value, canLook, mayEdit, busy, orgSlug, onLook }: Pick<GroupsProps, 'value' | 'mayEdit' | 'busy' | 'orgSlug' | 'onLook'> & { canLook: boolean }) {
  const { t } = useTranslation()
  return (
    <div className="flex min-w-0 flex-col items-start gap-3" data-never-looked="">
      <p className="text-secondary">{t('studio.improve.about')}</p>
      {value.package === null ? <p className="text-label-sm" data-no-package="">{t('studio.improve.refused.noPackage')}</p> : value.places.length === 0 && <NoPlace orgSlug={orgSlug} />}
      {canLook && <PrimaryButton onClick={onLook} disabled={busy} data-first-look="">{t('studio.improve.look.first')}</PrimaryButton>}
      {!mayEdit && <p className="text-label-sm text-secondary">{t('studio.improve.notYet')}</p>}
    </div>
  )
}
