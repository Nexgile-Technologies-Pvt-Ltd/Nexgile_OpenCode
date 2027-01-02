/**
 * The notice above an open workspace while an administrator is about to empty the machine on which it runs (MCH-11, docs/cloud/own-machines.md): until when
 * the people there can push. Only a workspace on a machine of its organisation asks, every minute, and at once when the message about it arrives; it goes
 * away by itself when the administrator calls it off.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Workspace } from '@nexgile/platform-client'
import { formatDateTime } from '../../format'
import { notificationCenter } from '../../notifications/runtime'
import type { CenterListener } from '../../notifications/stream'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { platform } from '../../shell/platform'
import type { AgentsClient } from './workspaces-store'

const LOOK_MS = 60_000
export const MACHINE_ENDING = 'workspace.machine_ending'

/** Whether the message is about this workspace. */
export const isAboutItsEnd = (event: Parameters<CenterListener>[0], workspaceId: string): boolean =>
  event.kind === 'notification' && event.item.type === MACHINE_ENDING && event.item.payload.workspaceId === workspaceId

interface Props {
  workspace: Pick<Workspace, 'id' | 'runsOn'>
  orgId: string
  client?: AgentsClient
  center?: { subscribe(listener: CenterListener): () => void }
}

export function MachineEndsNotice(props: Props) {
  return props.workspace.runsOn ? <Ends {...props} /> : null
}

function Ends({ workspace, orgId, client = platform, center = notificationCenter }: Props) {
  const { t, i18n } = useTranslation()
  const { id } = workspace
  const [endsAt, setEndsAt] = useState(workspace.runsOn?.endsAt ?? null)
  const asked = useRef(0)
  const look = useCallback(() => {
    const mine = ++asked.current
    client.call('workspaces.get', { params: { orgId, workspaceId: id } }).then(
      (answer) => {
        if (mine === asked.current) setEndsAt(answer.workspace.runsOn?.endsAt ?? null)
      },
      () => {
        // The page itself says when the workspace cannot be read; what was said last stays
      },
    )
  }, [client, orgId, id])
  useEffect(() => () => void (asked.current = -1), [])
  usePeriodicRefresh(look, LOOK_MS)
  useEffect(() => center.subscribe((event) => { if (isAboutItsEnd(event, id)) look() }), [center, id, look])
  return (
    <div role="status" data-machine-ends={endsAt ?? ''}>
      {endsAt && (
        <div className="flex shrink-0 flex-wrap items-baseline gap-x-2 gap-y-0.5 border-b border-border bg-background px-4 py-1.5 font-sans text-label-sm text-foreground">
          <p className="font-semibold">{t('cloud.workspace.machineEnds.title', { when: formatDateTime(endsAt, { locale: i18n.language || 'en' }) })}</p>
          <p className="text-foreground/75">{t('cloud.workspace.machineEnds.text')}</p>
        </div>
      )}
    </div>
  )
}
