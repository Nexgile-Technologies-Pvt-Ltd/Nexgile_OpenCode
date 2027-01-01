/**
 * The list of the organisation on the page "Plugins" (CTL-14, docs/cloud/plugin-rules.md): what it allows in this workspace, and its plugins with a button to
 * install each. Nothing is shown where nobody says anything about plugins.
 */
import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Check } from 'lucide-react'
import { Spinner } from '@nexgile/ui'
import type { LoadedPlugin, OrganizationPlugins } from '@nexgile/shared/plugins/types'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { SettingsCard, SettingsSection, useSettingOff } from '@/components/settings'
import { settingsUI } from '@/components/settings/SettingsUIConstants'
import { cn } from '@/lib/utils'

/** Rows that are shown at once: a list may have a thousand. */
const SHOWN = 20

/** The list, read again whenever the plugins here change. `undefined`: it is not known yet, or this workspace's runner is older. */
export function useOrganizationPlugins(workspaceId: string | null, plugins: readonly LoadedPlugin[]): OrganizationPlugins | null | undefined {
  const [listed, setListed] = React.useState<OrganizationPlugins | null | undefined>(undefined)
  React.useEffect(() => {
    if (!workspaceId) return
    let isOld = false
    window.electronAPI.listOrganizationPlugins(workspaceId)
      .then((next) => { if (!isOld) setListed(next) })
      .catch(() => { if (!isOld) setListed(undefined) })
    return () => { isOld = true }
  }, [workspaceId, plugins])
  return listed
}

export function OrganizationPluginsSection({ workspaceId, listed, plugins }: { workspaceId: string; listed: OrganizationPlugins; plugins: readonly LoadedPlugin[] }) {
  const { t } = useTranslation()
  const isOff = useSettingOff()
  const [words, setWords] = React.useState('')
  const [installing, setInstalling] = React.useState<string | null>(null)
  const { organization, which } = listed
  const about = listed.unknown ? t('settings.plugins.organization.unknown')
    : which === 'none' ? t('settings.plugins.organization.none', { organization })
      : which === 'list' ? t('settings.plugins.organization.onlyThese', { organization }) : t('settings.plugins.organization.others', { organization })

  const sought = words.trim().toLowerCase()
  const order = ['everybody', 'recommended', 'allowed']
  const found = listed.plugins
    .filter(({ name, description }) => !sought || name.includes(sought) || description.toLowerCase().includes(sought))
    .sort((a, b) => order.indexOf(a.standing) - order.indexOf(b.standing) || (a.name < b.name ? -1 : 1))
  const more = found.length - SHOWN

  const install = async (name: string, overwrite: boolean) => {
    setInstalling(name)
    try {
      const result = await window.electronAPI.installOrganizationPlugin(workspaceId, name, { overwrite })
      if (result.success) toast.success(t('settings.plugins.installed', { name: result.plugin?.manifest.displayName ?? name }))
      else toast.error(t('settings.plugins.installFailed'), { description: result.error })
    } catch (error) {
      toast.error(t('settings.plugins.installFailed'), { description: error instanceof Error ? error.message : String(error) })
    } finally {
      setInstalling(null)
    }
  }

  return (
    <SettingsSection title={t('settings.plugins.organization.title', { organization })} description={about}>
      {listed.plugins.length > 0 && (
        <SettingsCard>
          {listed.plugins.length > SHOWN / 2 && (
            <div className={settingsUI.cardPadding}>
              <Input
                type="search"
                aria-label={t('settings.plugins.organization.search')}
                placeholder={t('settings.plugins.organization.search')}
                value={words}
                onChange={(event) => setWords(event.target.value)}
              />
            </div>
          )}
          <ul aria-label={t('settings.plugins.organization.title', { organization })} className="divide-y divide-separator">
            {found.slice(0, SHOWN).map(({ name, description, version, standing, isInstalled }) => {
              // Something else of the same name lies here, which the one of the organisation takes the place of
              const isOther = !isInstalled && plugins.some((one) => one.name === name && !one.listed)
              return (
                <li key={name} className={cn(settingsUI.cardPadding, 'flex flex-wrap items-center gap-x-3 gap-y-2')}>
                  <div className="min-w-0 flex-1 basis-56">
                    <div className={cn(settingsUI.label, 'break-words')}>
                      {name}
                      {version ? <span className="ms-2 text-label-sm text-secondary">{version}</span> : null}
                    </div>
                    {description ? <p className={cn(settingsUI.description, settingsUI.labelDescriptionGap, 'line-clamp-2')}>{description}</p> : null}
                    {isOther ? <p className={cn(settingsUI.descriptionSmall, settingsUI.labelDescriptionGap)}>{t('settings.plugins.organization.other')}</p> : null}
                  </div>
                  {standing === 'recommended' && !isInstalled ? <span className="text-label-sm text-secondary">{t('settings.plugins.organization.recommended')}</span> : null}
                  {isInstalled ? (
                    <span className="flex items-center gap-1 text-label-sm text-secondary">
                      <Check className="size-4" aria-hidden />
                      {standing === 'everybody' ? t('settings.plugins.organization.everybody') : t('settings.plugins.organization.installed')}
                    </span>
                  ) : isOff ? null : (
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={installing !== null}
                      aria-label={isOther ? t('settings.plugins.organization.replaceNamed', { name }) : t('settings.plugins.organization.installNamed', { name })}
                      onClick={() => void install(name, isOther)}
                    >
                      {installing === name ? <Spinner className="text-sm" /> : null}
                      {isOther ? t('settings.plugins.organization.replace') : t('settings.plugins.install')}
                    </Button>
                  )}
                </li>
              )
            })}
          </ul>
          <p role="status" className={cn(found.length === 0 || more > 0 ? cn(settingsUI.cardPadding, settingsUI.description) : 'sr-only')}>
            {found.length === 0 ? t('settings.plugins.organization.nothingFound') : more > 0 ? t('settings.plugins.organization.more', { count: more }) : ''}
          </p>
        </SettingsCard>
      )}
    </SettingsSection>
  )
}
