/**
 * ArtifactsSettingsPage (ART-32, #265)
 *
 * Settings → Artifacts → Design system: the design system artifacts use for a folder (the chat in
 * view's, or one the person picks), found in the lookup's order (the folder's .nexgile/design-system,
 * the tokens its code defines, the person's default, the machine's). Every colour, font and size is
 * listed with the file it came from; Save as my default and Edit act on it.
 *
 * Above it (ART-37, #270): the person's switches (artifacts on, made unasked, page capabilities),
 * each locked with "Set by your organisation" when a managed setting decides it, and the list of
 * what the organisation set. ART-35 (#268): how artifacts open and look, the types allowed and
 * what is kept (`components/settings/ArtifactsPreferencesSections.tsx`).
 */

import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useAtomValue } from 'jotai'
import { Button } from '@/components/ui/button'
import { HeaderMenu } from '@/components/ui/HeaderMenu'
import { openSettingsFile } from '@/lib/settings-file'
import { routes } from '@/lib/navigate'
import { useAppShellContext } from '@/context/AppShellContext'
import { usePlatform } from '@nexgile/ui'
import { activeSessionIdAtom, sessionMetaMapAtom } from '@/atoms/sessions'
import type { DetailsPageMeta } from '@/lib/navigation-registry'
import type { DesignSystemView, DesignSystemViewSystem, DesignSystemViewToken } from '@nexgile/shared/design-system/browser'
import { SettingsPage, SettingsSection, SettingsCard, SettingsRow, SettingsToggle, useSettingOff } from '@/components/settings'
import { useRoleAllows } from '@/host'
import { setArtifactsSettings, useArtifactsPolicyView } from '@/hooks/useArtifactsPolicy'
import type { ArtifactsUserSettings } from '@nexgile/shared/artifacts/policy'
import { toast } from 'sonner'
import { ArtifactsDisplaySection, ArtifactsTypesSection, ArtifactsVersionsSection } from '@/components/settings/ArtifactsPreferencesSections'

export const meta: DetailsPageMeta = {
  navigator: 'settings',
  slug: 'artifacts',
}

function Swatch({ colour, label }: { colour: string; label: string }) {
  return (
    <span
      role="img"
      aria-label={label}
      className="inline-block size-4 shrink-0 rounded-[4px] border border-border-subtle align-middle"
      style={{ background: colour }}
    />
  )
}

function SourceFile({ source }: { source: string }) {
  const { t } = useTranslation()
  return (
    <span className="text-label-sm text-tertiary truncate max-w-[45%] select-text" title={source} data-testid="design-system-source">
      {t('settings.artifacts.designSystem.from', { file: source })}
    </span>
  )
}

function TokenRow({ token, colour }: { token: DesignSystemViewToken; colour?: boolean }) {
  const { t } = useTranslation()
  return (
    <div className="flex items-center gap-3 px-4 py-2 text-label-sm" data-testid="design-system-token" data-token={token.name}>
      {colour && <Swatch colour={token.value} label={t('settings.artifacts.designSystem.swatchLight', { name: token.name, value: token.value })} />}
      {colour && token.dark && <Swatch colour={token.dark} label={t('settings.artifacts.designSystem.swatchDark', { name: token.name, value: token.dark })} />}
      <span className="font-medium text-foreground min-w-[8rem]">{token.name}</span>
      <code className="text-secondary truncate flex-1 select-text">
        {token.value}{token.dark && token.dark !== token.value ? ` · ${t('settings.artifacts.designSystem.darkValue', { value: token.dark })}` : ''}
      </code>
      <SourceFile source={token.source} />
    </div>
  )
}

function SystemCard({ system }: { system: DesignSystemViewSystem }) {
  const { t } = useTranslation()
  const levelLabel = t(`settings.artifacts.designSystem.level.${system.level}`)
  return (
    <div className="flex flex-col gap-3" data-testid="design-system-found" data-level={system.level}>
      <SettingsCard>
        <SettingsRow label={system.name ?? levelLabel} description={levelLabel}>
          <span className="text-label-sm text-tertiary truncate max-w-40 sm:max-w-80 select-text" title={system.dir}>{system.dir}</span>
        </SettingsRow>
      </SettingsCard>
      {system.colours.length > 0 && (
        <SettingsSection title={t('settings.artifacts.designSystem.colours')}>
          <SettingsCard>
            <div role="list" aria-label={t('settings.artifacts.designSystem.colours')}>
              {system.colours.map((token) => <div role="listitem" key={`c-${token.name}`}><TokenRow token={token} colour /></div>)}
            </div>
          </SettingsCard>
        </SettingsSection>
      )}
      {system.fonts.length > 0 && (
        <SettingsSection title={t('settings.artifacts.designSystem.fonts')}>
          <SettingsCard>
            <div role="list" aria-label={t('settings.artifacts.designSystem.fonts')}>
              {system.fonts.map((font) => (
                <div role="listitem" key={`f-${font.name}`} className="flex items-center gap-3 px-4 py-2 text-label-sm" data-testid="design-system-token" data-token={font.name}>
                  <span className="font-medium text-foreground min-w-[8rem]">{font.name}</span>
                  <span className="text-secondary truncate flex-1 select-text">
                    {font.value}
                    <span className="text-tertiary">
                      {' · '}{font.inKit ? t('settings.artifacts.designSystem.inKit') : t('settings.artifacts.designSystem.kitFallback', { family: font.kitFamily })}
                    </span>
                  </span>
                  <SourceFile source={font.source} />
                </div>
              ))}
            </div>
          </SettingsCard>
        </SettingsSection>
      )}
      {system.groups.map((group) => (
        <SettingsSection key={group.group} title={t(`settings.artifacts.designSystem.group.${group.group}`)}>
          <SettingsCard>
            <div role="list" aria-label={t(`settings.artifacts.designSystem.group.${group.group}`)}>
              {group.tokens.map((token) => <div role="listitem" key={`${group.group}-${token.name}`}><TokenRow token={token} /></div>)}
            </div>
          </SettingsCard>
        </SettingsSection>
      ))}
    </div>
  )
}

/** The person's switches, locked where the organisation decides (ART-37). */
function ArtifactsPolicySection() {
  const { t } = useTranslation()
  const { policy, settings, managedEntries } = useArtifactsPolicyView()
  const locked = (key: 'enabled' | 'autoCreate' | 'capabilities' | 'renderCheck') => policy.managed.includes(key)
  const change = (patch: Partial<ArtifactsUserSettings>) => {
    setArtifactsSettings(patch).catch(error => {
      toast.error(t('settings.artifacts.policy.saveFailed'), { description: error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(error) })
    })
  }
  const managedNote = t('settings.artifacts.policy.setByOrganisation')
  // What is in force: the organisation's value where it set one, else the person's
  // ART-76: the organisation's list of capabilities leaves `ai` out
  const aiOffByOrganisation = locked('capabilities') && !policy.capabilities.includes('ai') && settings.capabilities && settings.ai !== false
  const rows: Array<{ key: 'enabled' | 'autoCreate' | 'capabilities' | 'ai' | 'renderCheck'; checked: boolean; disabled: boolean; note?: string }> = [
    { key: 'enabled', checked: policy.enabled, disabled: locked('enabled'), note: locked('enabled') ? managedNote : undefined },
    {
      key: 'autoCreate',
      checked: policy.enabled && policy.autoCreate,
      disabled: locked('autoCreate') || !policy.enabled,
      note: locked('autoCreate') ? managedNote : undefined,
    },
    {
      key: 'capabilities',
      checked: policy.capabilities.length > 0,
      // The organisation's list narrows what pages may be granted; with none allowed the switch is moot
      disabled: !policy.enabled || (locked('capabilities') && policy.capabilities.length === 0 && settings.capabilities),
      note: locked('capabilities') ? t('settings.artifacts.policy.capabilitiesManaged', { list: policy.capabilities.join(', ') || t('settings.artifacts.policy.none') }) : undefined,
    },
    // ART-76: pages that ask the model, inside the page capabilities
    {
      key: 'ai',
      checked: policy.capabilities.includes('ai'),
      disabled: !policy.enabled || policy.capabilities.length === 0 || aiOffByOrganisation,
      note: aiOffByOrganisation ? managedNote : undefined,
    },
    // ART-20: the agent's one look at what it made
    {
      key: 'renderCheck',
      checked: policy.enabled && policy.renderCheck,
      disabled: locked('renderCheck') || !policy.enabled,
      note: locked('renderCheck') ? managedNote : undefined,
    },
  ]
  return (
    <SettingsSection title={t('settings.artifacts.policy.title')} description={t('settings.artifacts.policy.description')}>
      <SettingsCard>
        {rows.map(row => (
          <div key={row.key} data-testid={`artifacts-setting-${row.key}`} data-managed={(row.key === 'ai' ? aiOffByOrganisation : policy.managed.includes(row.key)) ? 'true' : 'false'} data-checked={row.checked ? 'true' : 'false'}>
            <SettingsToggle
              label={t(`settings.artifacts.policy.${row.key}`)}
              description={t(`settings.artifacts.policy.${row.key}Description`)}
              note={row.note}
              checked={row.checked}
              disabled={row.disabled}
              onCheckedChange={checked => change({ [row.key]: checked })}
            />
          </div>
        ))}
      </SettingsCard>
      {managedEntries.length > 0 && (
        <SettingsCard>
          <div role="list" aria-label={t('settings.artifacts.policy.managedTitle')} data-testid="artifacts-managed-values">
            <div className="px-4 pt-3 pb-1 text-label-sm font-medium text-foreground">{t('settings.artifacts.policy.managedTitle')}</div>
            {managedEntries.map(entry => (
              <div role="listitem" key={entry.key} className="flex items-center gap-3 px-4 py-2 text-label-sm" data-testid="artifacts-managed-value" data-key={entry.key}>
                <code className="min-w-[9rem] text-foreground">{entry.key}</code>
                <span className="flex-1 truncate text-secondary select-text" title={entry.value}>{entry.value}</span>
              </div>
            ))}
          </div>
        </SettingsCard>
      )}
    </SettingsSection>
  )
}

export default function ArtifactsSettingsPage() {
  const { t } = useTranslation()
  const isOff = useSettingOff()
  const mayEdit = useRoleAllows('designSystem:edit')
  const { activeSessionWorkingDirectory } = useAppShellContext()
  const { onOpenFileExternal, onOpenFile } = usePlatform()
  const sessionId = useAtomValue(activeSessionIdAtom)
  const sessionMeta = useAtomValue(sessionMetaMapAtom)
  const session = sessionId ? sessionMeta.get(sessionId) : undefined
  // The folder of the chat in view, until the person picks another
  const chatFolder = activeSessionWorkingDirectory ?? session?.workingDirectory
  const [picked, setPicked] = useState<string | undefined>()
  const folder = picked ?? chatFolder
  const [view, setView] = useState<DesignSystemView | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | undefined>()
  const [notice, setNotice] = useState<string | undefined>()

  const refresh = useCallback(async () => {
    try {
      setView(await window.electronAPI.getDesignSystem(folder))
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }, [folder])

  useEffect(() => { void refresh() }, [refresh])

  const run = useCallback(async (key: string, action: () => Promise<void>) => {
    setBusy(key)
    setError(undefined)
    setNotice(undefined)
    try {
      await action()
    } catch (err) {
      setError(err instanceof Error ? err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(err))
    } finally {
      setBusy(null)
    }
  }, [])

  const found = view?.found
  const canSave = !!found && found.level !== 'user'
  const canEdit = !!found && found.level !== 'machine'

  return (
    <SettingsPage
      title={t('settings.artifacts.title')}
      description={t('settings.artifacts.description')}
      actions={<HeaderMenu route={routes.view.settings('artifacts')} />}
    >
      <ArtifactsPolicySection />
      {/* ART-35: how they open and look, the types allowed, what is kept */}
      <ArtifactsDisplaySection />
      <ArtifactsTypesSection />
      <ArtifactsVersionsSection />

      <SettingsSection title={t('settings.artifacts.designSystem.title')} description={t('settings.artifacts.designSystem.description')}>
        <SettingsCard>
          <SettingsRow label={t('settings.artifacts.designSystem.folder')} description={folder ?? t('settings.artifacts.designSystem.noFolder')}>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void run('pick', async () => {
                const next = await window.electronAPI.openFolderDialog()
                if (next) setPicked(next)
              })}
            >
              {t('settings.artifacts.designSystem.chooseFolder')}
            </Button>
          </SettingsRow>
          <SettingsRow label={t('settings.artifacts.designSystem.inForce')}>
            <span className="text-label-sm text-secondary" data-testid="design-system-in-force">
              {!view ? '' : found ? t(`settings.artifacts.designSystem.level.${found.level}`) : t('settings.artifacts.designSystem.none')}
            </span>
          </SettingsRow>
          <div className="flex flex-wrap items-center gap-2 px-4 py-3">
            {!isOff && (
              <Button
                variant="primary"
                size="sm"
                disabled={!canSave || busy !== null}
                onClick={() => void run('save', async () => {
                  setView(await window.electronAPI.saveDesignSystemAsDefault(folder))
                  setNotice(t('settings.artifacts.designSystem.saved'))
                })}
              >
                {t('settings.artifacts.designSystem.saveAsDefault')}
              </Button>
            )}
            {mayEdit && (
              <Button
                variant="secondary"
                size="sm"
                disabled={!canEdit || busy !== null}
                onClick={() => void run('edit', async () => {
                  const result = await window.electronAPI.editDesignSystem(folder)
                  setView(result.view)
                  openSettingsFile(result.file, onOpenFileExternal ?? onOpenFile)
                })}
              >
                {t('settings.artifacts.designSystem.edit')}
              </Button>
            )}
            <Button variant="ghost" size="sm" disabled={busy !== null} onClick={() => void run('refresh', refresh)}>
              {t('settings.artifacts.designSystem.refresh')}
            </Button>
          </div>
          {(notice || error) && (
            <div role="status" className={error ? 'px-4 pb-3 text-label-sm text-destructive' : 'px-4 pb-3 text-label-sm text-success'}>
              {error ?? notice}
            </div>
          )}
        </SettingsCard>
        {view?.problems.map((problem) => (
          <p key={problem} className="text-label-sm text-destructive px-1" role="note">{t('settings.artifacts.designSystem.problem', { problem })}</p>
        ))}
      </SettingsSection>

      {found && <SystemCard system={found} />}

      {view?.fallback && (
        <SettingsSection title={t('settings.artifacts.designSystem.otherArtifacts')} description={t('settings.artifacts.designSystem.otherArtifactsDescription')}>
          <SystemCard system={view.fallback} />
        </SettingsSection>
      )}

      {view && (
        <SettingsSection title={t('settings.artifacts.designSystem.whereTitle')}>
          <SettingsCard>
            <SettingsRow label={t('settings.artifacts.designSystem.userDefault')} description={view.hasUserDefault ? t('settings.artifacts.designSystem.set') : t('settings.artifacts.designSystem.notSet')}>
              <span className="text-label-sm text-tertiary truncate max-w-40 sm:max-w-80 select-text" title={view.userDir}>{view.userDir}</span>
            </SettingsRow>
            <SettingsRow label={t('settings.artifacts.designSystem.machineDefault')} description={t('settings.artifacts.designSystem.machineDefaultDescription')}>
              <span className="text-label-sm text-tertiary truncate max-w-40 sm:max-w-80 select-text" title={view.machineDir}>{view.machineDir}</span>
            </SettingsRow>
          </SettingsCard>
        </SettingsSection>
      )}
    </SettingsPage>
  )
}
