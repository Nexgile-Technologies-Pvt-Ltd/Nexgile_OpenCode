/** A version is used from now on (CTL-14): a newer one after somebody read what is different in it, or an older one to go back to. */
import { useTranslation } from 'react-i18next'
import type { OrgPlugin, OrgPluginDetail, PluginChanges } from '@nexgile/platform-client'
import { platform } from '../../../shell/platform'
import { ConfirmDialog } from '../../components/ConfirmDialog'
import { isChangedMeanwhile, pluginProblem, versionWords } from './model'
import { Changes } from './parts'

export interface UseVersionDialogProps {
  orgId: string
  plugin: Pick<OrgPlugin, 'id' | 'name' | 'revision'>
  version: { number: number; version: string | null }
  /** What is different in it; without them it is one to go back to. */
  changes?: PluginChanges
  onUsed(detail: OrgPluginDetail): void
  onStale(): void
  onClose(): void
}

export function UseVersionDialog({ orgId, plugin, version, changes, onUsed, onStale, onClose }: UseVersionDialogProps) {
  const { t } = useTranslation()
  const words = versionWords(version, t)
  return (
    <ConfirmDialog
      name="plugin-use"
      wide
      scrollBody
      title={<span className="wrap-anywhere">{t(changes ? 'web.settings.plugins.use.newTitle' : 'web.settings.plugins.use.oldTitle', { name: plugin.name, version: words })}</span>}
      description={<p>{t(changes ? 'web.settings.plugins.use.newText' : 'web.settings.plugins.use.oldText')}</p>}
      confirmLabel={t(changes ? 'web.settings.plugins.takeOver' : 'web.settings.plugins.use.back')}
      busyLabel={t('web.settings.network.saving')}
      describe={(error) => {
        if (isChangedMeanwhile(error)) onStale()
        return pluginProblem(error)
      }}
      onClose={onClose}
      onConfirm={async () => onUsed(await platform.call('orgPlugins.update', { params: { orgId, pluginId: plugin.id }, body: { use: version.number, expectedVersion: plugin.revision } }))}
    >
      {changes && <Changes changes={changes} />}
    </ConfirmDialog>
  )
}
