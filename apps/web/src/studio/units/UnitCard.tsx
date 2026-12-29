/** One unit, or the whole organisation: how many people and things it has, and what its agents cost this month beside the budget (ORG-3). */
import { useId, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { written } from '@nexgile/agent-spec/signs'
import type { StudioUnitRules } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { ShellLink } from '../../shell/ShellLink'
import { LINK } from '../changes/parts'
import { CARD, SECTION_TITLE } from '../layout'
import { studioSearchPath, studioUnitsPath } from '../paths'
import type { OnePlace } from './store'
import { dollars } from './unit-words'
import { useHasWords } from './unit-dialogs'

function Tile({ name, label, value, more, children }: { name: string; label: string; value: string; more?: string; children?: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5 rounded-xl border border-border bg-sunken px-4 py-3" data-unit-tile={name}>
      <dt className="text-label-sm text-secondary">{label}</dt>
      <dd className="min-w-0 wrap-anywhere"><span className="text-label-lg font-semibold tabular-nums" data-tile-value="">{value}</span>{more && <span className="block text-label-sm text-secondary">{more}</span>}{children}</dd>
    </div>
  )
}

/** "3,034 of 4,000 USD". A budget from above is not only for this place, so it stands below what this place used. */
function Month({ rules: { unit, here: { budget }, costUsd, isCostPartly }, orgName }: { rules: StudioUnitRules; orgName: string }) {
  const { t } = useTranslation()
  const used = dollars(costUsd, { whole: true })
  const isOwn = budget !== null && (budget.of?.id ?? null) === (unit?.id ?? null)
  const isFull = isOwn && Number(costUsd) >= Number(budget.monthUsd)
  return (
    <Tile
      name="month" label={t('studio.unit.tile.month')} value={isOwn ? t('studio.unit.tile.usedOf', { used, budget: dollars(budget.monthUsd) }) : t('studio.unit.rule.budget.amount', { amount: used })}
      more={budget === null ? t('studio.unit.rule.budget.none') : isOwn ? undefined : t('studio.unit.tile.shared', { budget: dollars(budget.monthUsd), name: written(budget.of?.name ?? orgName) })}
    >
      {isFull && <span className="block text-label-sm font-medium text-destructive" data-unit-full="">{t('studio.unit.tile.full')}</span>}
      {isCostPartly && <span className="block text-label-sm text-secondary" data-unit-partly="">{t('studio.unit.tile.partly')}</span>}
    </Tile>
  )
}

export interface UnitCardProps {
  place: OnePlace
  orgName: string
  orgSlug: string
  /** Units that the person sees. */
  units: number
  /** Whether the person renames the unit. */
  mayRename: boolean
  /** Whether they move and close it. */
  mayMove: boolean
  onRename(): void
  onMove(): void
  onClose(): void
}

export function UnitCard({ place: { detail, rules }, orgName, orgSlug, units, mayRename, mayMove, onRename, onMove, onClose }: UnitCardProps) {
  const { t } = useTranslation()
  const id = useId()
  const hasWords = useHasWords()
  if (!detail) {
    return (
      <section aria-labelledby={`${id}-title`} className={CARD} data-unit-card="company">
        <h2 id={`${id}-title`} dir="auto" className={SECTION_TITLE}>{written(orgName)}</h2>
        <dl className="grid min-w-0 gap-3 sm:grid-cols-3">
          <Tile name="units" label={t('studio.unit.tile.units')} value={formatNumber(units)} />
          <Tile name="runtimes" label={t('studio.unit.tile.runtimes')} value={formatNumber(rules.runtimes.all)} />
          <Month rules={rules} orgName={orgName} />
        </dl>
      </section>
    )
  }
  const { unit, above, people, has } = detail
  const others = hasWords({ ...has, projects: 0, runtimes: 0 })
  return (
    <section aria-labelledby={`${id}-title`} className={CARD} data-unit-card={unit.id}>
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0 flex-1 basis-56">
          {above.length > 0 && (
            <nav aria-label={t('studio.unit.way')}>
              <ol className="flex min-w-0 flex-wrap items-center gap-x-1.5 text-label-sm text-secondary">
                {above.map((one) => <li key={one.id} className="min-w-0"><ShellLink href={studioUnitsPath(orgSlug, one.id)} dir="auto" className="wrap-anywhere hover:text-accent" data-unit-above={one.id}>{written(one.name)}</ShellLink> <span aria-hidden="true">/</span></li>)}
              </ol>
            </nav>
          )}
          <h2 id={`${id}-title`} tabIndex={-1} dir="auto" className={SECTION_TITLE} data-unit-title="">{written(unit.name)}</h2>
        </div>
        {(mayRename || mayMove) && (
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            {mayRename && <SecondaryButton onClick={onRename} className="max-md:h-11" data-unit-rename="">{t('studio.unit.rename.button')}</SecondaryButton>}
            {mayMove && <SecondaryButton onClick={onMove} className="max-md:h-11" data-unit-move="">{t('studio.unit.move.button')}</SecondaryButton>}
            {mayMove && <SecondaryButton onClick={onClose} className="max-md:h-11" data-unit-close="">{t('studio.unit.close.button')}</SecondaryButton>}
          </div>
        )}
      </div>
      <dl className="grid min-w-0 grid-cols-2 gap-3 max-[22rem]:grid-cols-1 xl:grid-cols-4">
        <Tile name="people" label={t('studio.unit.tile.people')} value={formatNumber(people)} />
        <Tile name="projects" label={t('studio.unit.tile.projects')} value={formatNumber(has.projects)}>
          {has.projects > 0 && <ShellLink href={studioSearchPath(orgSlug, '', unit.id)} className={`${LINK} block w-fit`} data-unit-projects="">{t('studio.unit.tile.toProjects')}</ShellLink>}
        </Tile>
        <Tile name="runtimes" label={t('studio.unit.tile.runtimes')} value={formatNumber(has.runtimes)} />
        <Month rules={rules} orgName={orgName} />
      </dl>
      {others && <p className="text-label-sm text-secondary wrap-anywhere" data-unit-others="">{t('studio.unit.also', { what: others })}</p>}
      {mayRename && !mayMove && <p className="text-label-sm text-secondary" data-unit-not-moving="">{t('studio.unit.move.byAbove', { above: written(above.at(-1)?.name ?? orgName) })}</p>}
    </section>
  )
}
