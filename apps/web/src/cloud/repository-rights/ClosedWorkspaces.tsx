/** CTL-5: below the workspaces of the person, those that are closed for them: why, and what helps. */
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { SECONDARY_BUTTON_CLASS, SecondaryButton } from '../../pages/page-parts'
import { nameProps } from '../../shell/display'
import { WHY_KEYS } from './ClosedForYou'
import { GIT_ACCOUNTS_PATH, helpsToLink, outcomeOf, useMyRights } from './my-rights'

export function ClosedWorkspaces({ orgId, onOpened }: { orgId: string; onOpened(): void }) {
  const { t } = useTranslation()
  const { rights, isLooking, look } = useMyRights(orgId)
  const [said, setSaid] = useState<ReturnType<typeof outcomeOf> | null>(null)
  if (!rights || rights.workspaces.length === 0) return null
  const again = async () => {
    setSaid(null)
    const before = rights.workspaces.length
    const reading = await look()
    const hasOpened = !!reading?.rights && reading.rights.workspaces.length < before
    if (hasOpened) onOpened()
    else setSaid(outcomeOf(reading, 'cloud.rights.allStillClosed'))
  }
  return (
    <section className="flex min-w-0 flex-col gap-3" aria-labelledby="group-closed" data-group="closed">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <h2 id="group-closed" className="text-label-lg font-semibold">{t('cloud.rights.group')}</h2>
        <SecondaryButton className="min-h-9 pointer-coarse:min-h-11" onClick={() => void again()} disabled={isLooking} aria-busy={isLooking} data-rights-look="">{t(isLooking ? 'cloud.rights.looking' : 'cloud.rights.lookAgain')}</SecondaryButton>
      </div>
      <p role="status" data-press-result="" className="text-label-sm text-secondary empty:hidden">{said && t(said.key, said.values)}</p>
      <ul role="list" className="flex min-w-0 flex-col divide-y divide-border rounded-xl border border-border bg-raised">
        {rights.workspaces.map(({ id, name, closed: { why, host } }) => (
          <li key={id} className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3" data-closed-workspace={id} data-closed-why={why}>
            <div className="flex min-w-0 flex-1 basis-72 flex-col gap-0.5 text-label-sm wrap-anywhere">
              <h3 className="text-label font-semibold" {...nameProps(name)} />
              <p className="text-secondary">{t(WHY_KEYS[why], { host })}</p>
            </div>
            {helpsToLink(why) && <a href={GIT_ACCOUNTS_PATH} className={`${SECONDARY_BUTTON_CLASS} min-h-9 pointer-coarse:min-h-11`} aria-label={t('cloud.rights.linkFor', { name })} data-rights-link="">{t('cloud.rights.link')}</a>}
          </li>
        ))}
      </ul>
    </section>
  )
}
