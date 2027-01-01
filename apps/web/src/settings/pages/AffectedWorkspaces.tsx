/**
 * MCH-10: a change of a machine or a pool that keeps workspaces from starting is refused with their names. `useAffected` runs such a change, shows them, and runs
 * it again once somebody accepts it.
 */
import { useCallback, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { AffectedWorkspaces } from '@nexgile/platform-client'
import { nameProps } from '../../shell/display'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { useToldApartInOrg } from '../told-apart-in-org'
import { AFFECTED_KEYS, affectedBy, poolProblem } from './pools-model'

interface Asked {
  affected: AffectedWorkspaces
  again(): Promise<void>
  cancel(): void
}

/** Goes into the body of the change. */
type Accepted = { accepted?: true }

/**
 * `attempt` answers with what `run` did, or null when the person did not want it after all; any other refusal is thrown. `dialog` has to stand on the page,
 * beside the dialog from which the change comes.
 */
export function useAffected(): { attempt<T>(run: (accepted: Accepted) => Promise<T>): Promise<T | null>; dialog: ReactNode } {
  const [asked, setAsked] = useState<Asked | null>(null)
  const attempt = useCallback(async function attempt<T>(run: (accepted: Accepted) => Promise<T>): Promise<T | null> {
    try {
      return await run({})
    } catch (error) {
      const affected = affectedBy(error)
      if (!affected) throw error
      return new Promise<T | null>((resolve) => {
        const end = (answer: T | null) => {
          setAsked(null)
          resolve(answer)
        }
        setAsked({ affected, again: async () => end(await run({ accepted: true })), cancel: () => end(null) })
      })
    }
  }, [])
  return { attempt, dialog: asked && <AffectedDialog {...asked} /> }
}

function AffectedDialog({ affected, again, cancel }: Asked) {
  const { t } = useTranslation()
  const workspaces = useToldApartInOrg(useCurrentOrg().orgId, affected.workspaces)
  const more = affected.count - affected.workspaces.length
  return (
    <ConfirmDialog
      name="affected-workspaces"
      danger
      title={t('web.settings.machines.affected.title', { count: affected.count })}
      description={<p>{t('web.settings.machines.affected.text')}</p>}
      confirmLabel={t('web.settings.machines.affected.confirm')}
      busyLabel={t('web.settings.machines.affected.busy')}
      describe={poolProblem}
      onClose={cancel}
      onConfirm={again}
    >
      <ul className="flex max-h-72 min-w-0 flex-col divide-y divide-border overflow-y-auto rounded-md border border-border" tabIndex={0} aria-label={t('web.settings.machines.columnWorkspaces')} data-affected={affected.count}>
        {workspaces.map((ws) => (
          <li key={ws.id} className="flex min-w-0 flex-col gap-0.5 px-3 py-2 text-label-sm" data-affected-workspace={ws.what}>
            <span className="flex min-w-0 flex-wrap items-baseline gap-x-3">
              <span className="min-w-0 flex-1 basis-40 font-medium wrap-anywhere" {...nameProps(ws.name)} />
              {ws.owner.displayName && <span className="text-secondary wrap-anywhere" {...nameProps(ws.owner.displayName)} />}
            </span>
            <span className="text-secondary">{t(ws.what === 'cannot_start' && ws.isRunning ? 'web.settings.machines.affected.cannotStartRuns' : AFFECTED_KEYS[ws.what])}</span>
          </li>
        ))}
        {more > 0 && <li className="px-3 py-2 text-label-sm text-secondary">{t('web.settings.machines.affected.more', { count: more })}</li>}
      </ul>
    </ConfirmDialog>
  )
}
