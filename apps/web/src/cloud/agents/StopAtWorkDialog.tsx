/**
 * Asks before a workspace stops in which an agent works now: one press in a list broke off answers and threads, also those of
 * other people. Without work the workspace stops at once, as before: its files and chats are kept, and the next start
 * brings it back. The platform says which of the two it is (`unlessAtWork`), so a list that is a minute old asks as well.
 */
import { useTranslation } from 'react-i18next'
import type { Workspace } from '@nexgile/platform-client'
import { ConfirmDialog } from '../../settings/components/ConfirmDialog'
import { detailString } from '../../shell/errors'

/** The platform did not stop it, because of the work that goes on there. */
export const isRefusedForWork = (error: unknown): boolean => detailString(error, 'reason') === 'workspace_at_work'

export function StopAtWorkDialog({ name, onStop, onClose }: {
  name: string
  /** Stops it whatever goes on there. */
  onStop(): Promise<Workspace>
  /** With the workspace as it is now when it was stopped. */
  onClose(stopped: Workspace | null): void
}) {
  const { t } = useTranslation()
  return (
    <ConfirmDialog
      name="stop-at-work"
      title={t('cloud.agents.stopAtWork.title', { name })}
      description={
        <>
          <p>{t('cloud.agents.stopAtWork.breaksOff')}</p>
          <p className="text-foreground/70">{t('cloud.agents.stopAtWork.keeps')}</p>
        </>
      }
      confirmLabel={t('cloud.agents.stopAtWork.confirm')}
      busyLabel={t('cloud.workspace.state.stopping')}
      danger
      onConfirm={async () => onClose(await onStop())}
      onClose={() => onClose(null)}
    />
  )
}
