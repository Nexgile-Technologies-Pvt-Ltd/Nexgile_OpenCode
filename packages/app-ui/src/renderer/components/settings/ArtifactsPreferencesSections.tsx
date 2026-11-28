/**
 * Settings → Artifacts (ART-35, #268): how artifacts open and look, which types the agent may make,
 * and what is kept. Sits under ART-37's "Making artifacts" switches and above ART-32's design system.
 *
 * - Open new artifacts in the side panel, and Default theme for artifacts: this window's
 *   preferences (renderer atoms, kept across restarts).
 * - Types allowed: config.json `artifacts.typesOff`; `create_artifact` refuses a type turned off,
 *   naming this setting, and the Make something new tiles leave it out. A type the organisation
 *   does not allow shows off and locked.
 * - Keep versions (all, last 50, last 20) and Thumbnails: config.json, read at each write.
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { useAtom } from 'jotai'
import { toast } from 'sonner'
import { ARTIFACT_TYPES, type ArtifactType } from '@nexgile/core/types'
import { ARTIFACT_BETA_TYPES, type ArtifactsUserSettings } from '@nexgile/shared/artifacts/policy'
import { SettingsCard } from './SettingsCard'
import { SettingsMenuSelect } from './SettingsMenuSelect'
import { SettingsSection } from './SettingsSection'
import { SettingsToggle } from './SettingsToggle'
import { settingsUI } from './SettingsUIConstants'
import { artifactDefaultThemeAtom, openNewArtifactsInPanelAtom, type ArtifactDefaultTheme } from '@/atoms/artifact-panel'
import { setArtifactsSettings, useArtifactsPolicyView } from '@/hooks/useArtifactsPolicy'
import { cn } from '@/lib/utils'

function useSaveArtifactsSettings() {
  const { t } = useTranslation()
  return React.useCallback((patch: Partial<ArtifactsUserSettings>) => {
    setArtifactsSettings(patch).catch(error => {
      toast.error(t('settings.artifacts.policy.saveFailed'), { description: error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(error) })
    })
  }, [t])
}

/** A labelled menu row whose menu button is named by its label and its choice (the shared row leaves it unnamed). */
function SelectRow({ testId, label, description, value, options, disabled, onValueChange }: {
  testId: string
  label: string
  description?: string
  value: string
  options: Array<{ value: string; label: string }>
  disabled?: boolean
  onValueChange: (value: string) => void
}) {
  return (
    <div data-layout="settings-row" data-testid={testId} data-value={value} className={cn('flex items-center justify-between', settingsUI.row)}>
      <div className="min-w-0 flex-1">
        <div className={settingsUI.label}>{label}</div>
        {description && <p className={cn(settingsUI.description, settingsUI.labelDescriptionGap)}>{description}</p>}
      </div>
      <div data-layout="settings-control" className="shrink-0">
        {/* Named by the row's label and the choice it shows (axe: the visible text is part of the name) */}
        <SettingsMenuSelect aria-label={`${label}: ${options.find(o => o.value === value)?.label ?? value}`} value={value} options={options} disabled={disabled} onValueChange={onValueChange} />
      </div>
    </div>
  )
}

/** Open new artifacts in the side panel, Default theme for artifacts, Thumbnails. */
export function ArtifactsDisplaySection() {
  const { t } = useTranslation()
  const { policy } = useArtifactsPolicyView()
  const save = useSaveArtifactsSettings()
  const [openInPanel, setOpenInPanel] = useAtom(openNewArtifactsInPanelAtom)
  const [theme, setTheme] = useAtom(artifactDefaultThemeAtom)
  return (
    <SettingsSection title={t('settings.artifacts.display.title')} description={t('settings.artifacts.display.description')}>
      <SettingsCard>
        <div data-testid="artifacts-setting-openInPanel" data-checked={openInPanel ? 'true' : 'false'}>
          <SettingsToggle
            label={t('settings.artifacts.display.openInPanel')}
            description={t('settings.artifacts.display.openInPanelDescription')}
            checked={openInPanel}
            onCheckedChange={setOpenInPanel}
          />
        </div>
        <SelectRow
          testId="artifacts-setting-theme"
          label={t('settings.artifacts.display.theme')}
          description={t('settings.artifacts.display.themeDescription')}
          value={theme}
          options={[
            { value: 'system', label: t('settings.artifacts.display.themeSystem') },
            { value: 'light', label: t('settings.artifacts.display.themeLight') },
            { value: 'dark', label: t('settings.artifacts.display.themeDark') },
          ]}
          onValueChange={value => setTheme(value as ArtifactDefaultTheme)}
        />
        <div data-testid="artifacts-setting-thumbnails" data-checked={policy.thumbnails ? 'true' : 'false'}>
          <SettingsToggle
            label={t('settings.artifacts.display.thumbnails')}
            description={t('settings.artifacts.display.thumbnailsDescription')}
            checked={policy.thumbnails}
            onCheckedChange={checked => save({ thumbnails: checked })}
          />
        </div>
      </SettingsCard>
    </SettingsSection>
  )
}

/** Types allowed: a switch per type, Whiteboard marked Beta; a type the organisation does not allow is off and locked. */
export function ArtifactsTypesSection() {
  const { t } = useTranslation()
  const { policy, settings } = useArtifactsPolicyView()
  const save = useSaveArtifactsSettings()
  const managedTypes = policy.managed.includes('allowedTypes')
  const typesOff = settings.typesOff ?? []
  const toggle = (type: ArtifactType, on: boolean) => {
    const next = on ? typesOff.filter(t => t !== type) : [...new Set([...typesOff, type])]
    save({ typesOff: next })
  }
  return (
    <SettingsSection title={t('settings.artifacts.types.title')} description={t('settings.artifacts.types.description')}>
      <SettingsCard>
        <div role="group" aria-label={t('settings.artifacts.types.title')} data-testid="artifacts-types-allowed">
          {ARTIFACT_TYPES.map(type => {
            // Not allowed by the organisation: off and locked, whatever the person chose
            const orgBlocks = managedTypes && !policy.allowedTypes.includes(type) && !policy.typesOff.includes(type)
            const checked = !orgBlocks && !typesOff.includes(type)
            const beta = ARTIFACT_BETA_TYPES.includes(type)
            return (
              <div key={type} data-testid={`artifacts-type-${type}`} data-checked={checked ? 'true' : 'false'} data-managed={orgBlocks ? 'true' : 'false'}>
                <SettingsToggle
                  label={(
                    <span className="inline-flex items-center gap-1.5">
                      {t(`artifacts.type.${type}`)}
                      {beta && <span className="rounded-sm bg-foreground/5 px-1 py-px text-[10px] font-medium uppercase tracking-wide text-secondary">{t('settings.artifacts.types.beta')}</span>}
                    </span>
                  )}
                  description={t(`settings.artifacts.types.${type}`)}
                  note={orgBlocks ? t('settings.artifacts.policy.setByOrganisation') : undefined}
                  checked={checked}
                  disabled={!policy.enabled || orgBlocks}
                  onCheckedChange={on => toggle(type, on)}
                />
              </div>
            )
          })}
        </div>
      </SettingsCard>
    </SettingsSection>
  )
}

/** Keep versions: all the store keeps, the last 50 or the last 20 per artifact. */
export function ArtifactsVersionsSection() {
  const { t } = useTranslation()
  const { policy } = useArtifactsPolicyView()
  const save = useSaveArtifactsSettings()
  const value = policy.keepVersions === null ? 'all' : String(policy.keepVersions)
  return (
    <SettingsSection title={t('settings.artifacts.versions.title')}>
      <SettingsCard>
        <SelectRow
          testId="artifacts-setting-keepVersions"
          label={t('settings.artifacts.versions.keep')}
          description={t('settings.artifacts.versions.keepDescription')}
          value={value}
          options={[
            { value: 'all', label: t('settings.artifacts.versions.all') },
            { value: '50', label: t('settings.artifacts.versions.last', { n: 50 }) },
            { value: '20', label: t('settings.artifacts.versions.last', { n: 20 }) },
          ]}
          onValueChange={next => save({ keepVersions: next === 'all' ? null : Number(next) })}
        />
      </SettingsCard>
    </SettingsSection>
  )
}
