/**
 * A settings page the host hides, reached through its address (`?route=settings/office` in a
 * browser, WEB-02): Settings > App is shown instead, the address moves there, and a notice says
 * the page is only in the desktop app. On desktop every page is available, so this never shows.
 */
import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { navigate, routes } from '@/lib/navigate'
import type { SettingsSubpage } from '../../../shared/settings-registry'

/** The page to show for a requested one: itself when the host offers it, else Settings > App. */
export function shownSettingsPage(requested: SettingsSubpage, isSettingsPageAvailable: (id: SettingsSubpage) => boolean): SettingsSubpage {
  return isSettingsPageAvailable(requested) ? requested : 'app'
}

/** Says the requested page is not offered here and moves the address to Settings > App. */
export function UnavailableSettingsPageNotice({ requested, onShowApp }: { requested: SettingsSubpage; onShowApp?: () => void }) {
  const { t } = useTranslation()
  React.useEffect(() => {
    toast.info(t('web.host.pageUnavailable'), { id: 'settings-page-unavailable' })
    if (onShowApp) onShowApp()
    else navigate(routes.view.settings('app'))
  }, [requested, onShowApp, t])
  return null
}
