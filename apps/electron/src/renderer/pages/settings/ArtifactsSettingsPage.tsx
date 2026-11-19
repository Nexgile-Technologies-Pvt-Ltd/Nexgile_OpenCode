/**
 * ArtifactsSettingsPage (ART-32, #265)
 *
 * Settings → Artifacts → Design system: the design system artifacts use for a folder (the chat in
 * view's, or one the person picks), found in the lookup's order (the folder's .nexgile/design-system,
 * the tokens its code defines, the person's default, the machine's). Every colour, font and size is
 * listed with the file it came from; Save as my default and Edit act on it.
 */

import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useAtomValue } from 'jotai'
import { Button } from '@/components/ui/button'
import { HeaderMenu } from '@/components/ui/HeaderMenu'
import { routes } from '@/lib/navigate'
import { useAppShellContext } from '@/context/AppShellContext'
import { usePlatform } from '@nexgile/ui'
import { activeSessionIdAtom, sessionMetaMapAtom } from '@/atoms/sessions'
import type { DetailsPageMeta } from '@/lib/navigation-registry'
import type { DesignSystemView, DesignSystemViewSystem, DesignSystemViewToken } from '@nexgile/shared/design-system/browser'
import { SettingsPage, SettingsSection, SettingsCard, SettingsRow } from '@/components/settings'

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
          <span className="text-label-sm text-tertiary truncate max-w-[50%] select-text" title={system.dir}>{system.dir}</span>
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

export default function ArtifactsSettingsPage() {
  const { t } = useTranslation()
  const { activeSessionWorkingDirectory } = useAppShellContext()
  const { onOpenFileExternal, onOpenFile } = usePlatform()
  const openTokensFile = onOpenFileExternal ?? onOpenFile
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
            <Button
              variant="secondary"
              size="sm"
              disabled={!canEdit || busy !== null}
              onClick={() => void run('edit', async () => {
                const result = await window.electronAPI.editDesignSystem(folder)
                setView(result.view)
                openTokensFile?.(result.file)
              })}
            >
              {t('settings.artifacts.designSystem.edit')}
            </Button>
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
              <span className="text-label-sm text-tertiary truncate max-w-[50%] select-text" title={view.userDir}>{view.userDir}</span>
            </SettingsRow>
            <SettingsRow label={t('settings.artifacts.designSystem.machineDefault')} description={t('settings.artifacts.designSystem.machineDefaultDescription')}>
              <span className="text-label-sm text-tertiary truncate max-w-[50%] select-text" title={view.machineDir}>{view.machineDir}</span>
            </SettingsRow>
          </SettingsCard>
        </SettingsSection>
      )}
    </SettingsPage>
  )
}
