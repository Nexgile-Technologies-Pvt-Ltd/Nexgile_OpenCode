/**
 * Settings → AI → Terminal commands → Default terminal profile (#32, KR-43): the shell of new
 * integrated terminals and of the commands the agent runs in new chats. On Windows the choices are
 * PowerShell, Command Prompt, Git Bash and WSL (when installed); "Automatic" keeps the built-in
 * choice. See packages/shared/src/terminal/profiles.ts.
 */

import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { SettingsMenuSelectRow } from '@/components/settings'
import type { TerminalProfilesInfo } from '../../../shared/types'

const AUTOMATIC = 'automatic'

export function TerminalProfileRow() {
  const { t } = useTranslation()
  const [info, setInfo] = useState<TerminalProfilesInfo | null>(null)

  useEffect(() => {
    let cancelled = false
    window.electronAPI?.getTerminalProfiles().then((result) => {
      if (!cancelled) setInfo(result)
    }).catch((err) => {
      console.error('Failed to load terminal profiles:', err)
    })
    return () => { cancelled = true }
  }, [])

  const handleSelect = useCallback(async (value: string) => {
    if (!info) return
    const previous = info.selected
    const selected = value === AUTOMATIC ? null : value
    setInfo({ ...info, selected })
    try {
      await window.electronAPI?.setDefaultTerminalProfile(selected)
    } catch (err) {
      console.error('Failed to set the default terminal profile:', err)
      setInfo((current) => current ? { ...current, selected: previous } : current)
    }
  }, [info])

  if (!info) return null

  return (
    <SettingsMenuSelectRow
      label={t('settings.ai.terminalProfile')}
      description={t('settings.ai.terminalProfileDesc')}
      value={info.selected && info.profiles.some(p => p.id === info.selected) ? info.selected : AUTOMATIC}
      onValueChange={(value) => { void handleSelect(value) }}
      options={[
        { value: AUTOMATIC, label: t('settings.ai.terminalProfileAutomatic'), description: t('settings.ai.terminalProfileAutomaticDesc') },
        ...info.profiles.map(profile => ({ value: profile.id, label: profile.label, description: profile.path })),
      ]}
      menuWidth={360}
    />
  )
}
