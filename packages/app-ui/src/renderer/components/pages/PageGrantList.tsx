import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { useRoleAllows } from '@/host'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { Spinner } from '@nexgile/ui'
import type { LoadedPage } from '@nexgile/shared/pages/types'
import { describeGrantAction, describeGrantStatus, grantKindIcon, useGrantRemoval } from './grant-visuals'

/**
 * Everything the page is allowed to do, with removal: in the "Approved actions" dialog of a page and in the
 * Permissions tab of a creation. Lists ALL persisted grants (including stale/expired ones: they still block
 * publishing when they are script grants, so they must be visible and removable). Removal is instant, pure
 * privilege reduction: the page can simply ask again. The list refreshes via pages:changed → atom → props.
 */
export function PageGrantList({ workspaceId, page, onBusyChange }: { workspaceId: string; page: LoadedPage; onBusyChange?: (busy: boolean) => void }) {
  const { t } = useTranslation()
  const { config } = page
  const grants = config.grants ?? []
  const { busyGrantId, removeGrant } = useGrantRemoval(workspaceId, config.slug)
  // In a shared workspace its owner decides
  const mayRemove = useRoleAllows(RPC_CHANNELS.pages.REVOKE_GRANT)
  React.useEffect(() => { onBusyChange?.(busyGrantId !== null) }, [busyGrantId, onBusyChange])

  if (grants.length === 0) return <p className="text-label text-tertiary">{t('pages.grants.none')}</p>
  return (
    <ul className="flex flex-col gap-2" aria-label={t('pages.grants.manage')}>
      {grants.map(grant => {
        const isScript = grant.action.kind === 'script'
        const Icon = grantKindIcon(grant.action.kind)
        const status = describeGrantStatus(grant, config.contentDigest, t)
        return (
          <li key={grant.id} className="flex items-start gap-2.5 rounded-lg border border-subtle px-3 py-2.5" data-testid="page-grant">
            <Icon className={isScript ? 'mt-0.5 size-4 shrink-0 text-destructive' : 'mt-0.5 size-4 shrink-0 text-tertiary'} />
            <div className="min-w-0 flex-1 text-label">
              <div className="break-words font-medium">{describeGrantAction(grant.action, t)}</div>
              {grant.description && (
                <div className="mt-0.5 break-words text-label-sm text-secondary">{grant.description}</div>
              )}
              <div className={status.usable ? 'mt-0.5 text-label-sm text-tertiary' : 'mt-0.5 text-label-sm text-info'}>
                {status.label}
              </div>
            </div>
            {mayRemove && (
              <Button
                variant="secondary"
                size="sm"
                className="shrink-0"
                disabled={busyGrantId !== null}
                onClick={() => void removeGrant(grant.id)}
              >
                {busyGrantId === grant.id && <Spinner className="text-label-sm" />}
                {t('pages.grants.remove')}
              </Button>
            )}
          </li>
        )
      })}
    </ul>
  )
}
