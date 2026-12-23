/** RPO-12: whose code an area of a recovery run is, as the CODEOWNERS file had it when the run was planned, and who that is here. */
import { Fragment } from 'react'
import { useTranslation } from 'react-i18next'
import type { CodeOwner, RecoveryArea } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { nameProps } from '../../shell/display'
import { ownerKey, ownersOfArea } from './model'

/** Owners that a row names; the places below it have the others. */
const NAMED = 3

export function AreaOwners({ area, peopleOf }: { area: Pick<RecoveryArea, 'paths'>; /** Empty while it is not known who they are here. */ peopleOf: ReadonlyMap<string, CodeOwner['people']> }) {
  const { t } = useTranslation()
  const owners = ownersOfArea(area)
  if (owners.length === 0) return <p className="text-foreground/70" data-recovery-area-owners="0">{t('specs.codeOwners.area.none')}</p>
  const more = owners.length - NAMED
  return (
    <p className="text-foreground/80 wrap-anywhere" data-recovery-area-owners={owners.length}>
      {t('specs.codeOwners.area.owners')}{' '}
      {owners.slice(0, NAMED).map(({ name }, i) => {
        const people = peopleOf.get(ownerKey(name)) ?? []
        return (
          <Fragment key={ownerKey(name)}>
            {i > 0 && ', '}
            <span className="break-all font-mono" {...nameProps(name, 100)} />
            {people.length > 0 && <> ({people.map((p) => p.name ?? t('specs.members.unnamed')).join(', ')})</>}
          </Fragment>
        )
      })}
      {more > 0 && ` ${t('specs.codeOwners.area.more', { count: more, owners: formatNumber(more) })}`}
    </p>
  )
}
