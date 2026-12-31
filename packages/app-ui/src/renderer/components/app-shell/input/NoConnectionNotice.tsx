import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { PlugZap } from 'lucide-react'
import { useProviderHost, useWorkspaceAccessOrOwner, useRightsAllow } from '@/host'
import { useOptionalAppShellContext } from '@/context/AppShellContext'
import { navigate, routes } from '@/lib/navigate'
import { useCloudProviderPolicy } from '../../apisetup/cloud-setup'
import { ComposerNotice } from './ComposerNotice'

/**
 * Just above the message box of a cloud workspace that has no AI connection yet (WEB-06 step 7: its first open can
 * go on without one): a chat needs a connection, which the workspace's owner adds in Settings > AI; others are asked
 * to ask the owner, and everybody to ask an organisation admin while only shared connections are allowed (WEB-17).
 * Nothing on the desktop, whose onboarding needs a connection to finish, nor while the connections
 * are still loading.
 */
export function NoConnectionNotice({ className }: { className?: string }) {
  const { t } = useTranslation()
  const providerHost = useProviderHost()
  const access = useWorkspaceAccessOrOwner()
  const mayAdd = useRightsAllow('settings:setupLlmConnection')
  const connections = useOptionalAppShellContext()?.llmConnections
  const none = providerHost === 'cloud' && !!connections && connections.length === 0
  // Every message box holds this notice: the runner is asked only for one that has something to say
  const { allowWorkspaceConnections } = useCloudProviderPolicy(none ? providerHost : 'desktop')
  // The app's list is empty until it loaded: ask the runner once before saying there is none
  const [confirmed, setConfirmed] = useState(false)
  useEffect(() => {
    if (!none) {
      setConfirmed(false)
      return
    }
    let live = true
    window.electronAPI.listLlmConnectionsWithStatus()
      .then((list) => { if (live) setConfirmed(list.length === 0) })
      .catch(() => {})
    return () => { live = false }
  }, [none])
  if (!none || !confirmed) return null
  return (
    <ComposerNotice
      icon={<PlugZap />}
      actionLabel={t('cloud.ai.noConnection.action')}
      onAction={() => navigate(routes.view.settings('ai'))}
      className={className}
      data-testid="no-connection-notice"
    >
      {t(!allowWorkspaceConnections ? 'cloud.ai.noConnection.sharedOnly' : access === 'owner' && mayAdd ? 'cloud.ai.noConnection.owner' : access === 'owner' ? 'cloud.ai.noConnection.rightMissing' : 'cloud.ai.noConnection.member')}
    </ComposerNotice>
  )
}
