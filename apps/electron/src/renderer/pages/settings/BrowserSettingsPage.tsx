/**
 * BrowserSettingsPage
 *
 * Settings for the built-in browser the agent uses.
 * - Import cookies from Chrome, Edge or Firefox (issue #74, CW-52)
 */

import { useCallback, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { HeaderMenu } from '@/components/ui/HeaderMenu'
import { routes } from '@/lib/navigate'
import { Spinner } from '@nexgile/ui'
import type { DetailsPageMeta } from '@/lib/navigation-registry'
import type { CookieImportResult, CookieImportSource } from '../../../shared/types'
import {
  SettingsPage,
  SettingsSection,
  SettingsCard,
  SettingsCardFooter,
  SettingsRow,
  SettingsInput,
  SettingsMenuSelect,
} from '@/components/settings'

export const meta: DetailsPageMeta = {
  navigator: 'settings',
  slug: 'browser',
}

function parseSites(input: string): string[] {
  return input.split(/[\s,]+/).map(s => s.trim()).filter(Boolean)
}

function CookieImportSection() {
  const { t } = useTranslation()
  const [sources, setSources] = useState<CookieImportSource[] | null>(null)
  const [sourceId, setSourceId] = useState('')
  const [sites, setSites] = useState('')
  const [importing, setImporting] = useState(false)
  const [result, setResult] = useState<CookieImportResult | null>(null)

  const loadSources = useCallback(async () => {
    try {
      const list = await window.electronAPI.browserCookies.listSources()
      setSources(list)
      setSourceId(prev => (prev && list.some(s => s.id === prev) ? prev : list[0]?.id ?? ''))
    } catch (error) {
      console.error('[BrowserSettings] Failed to list browser profiles:', error)
      setSources([])
    }
  }, [])

  useEffect(() => { void loadSources() }, [loadSources])

  const options = useMemo(() => (sources ?? []).map(s => ({
    value: s.id,
    label: t('settings.browser.cookieSourceLabel', { browser: s.browserName, profile: s.profileName }),
    description: s.profilePath,
  })), [sources, t])

  const handleImport = useCallback(async () => {
    if (!sourceId) return
    setImporting(true)
    setResult(null)
    try {
      setResult(await window.electronAPI.browserCookies.import({ sourceId, sites: parseSites(sites) }))
    } catch (error) {
      setResult({ imported: 0, failed: 0, skipped: {}, sites: 0, error: 'read-failed', errorDetail: error instanceof Error ? error.message : String(error) })
    } finally {
      setImporting(false)
    }
  }, [sourceId, sites])

  const resultText = (() => {
    if (!result) return null
    if (result.error && result.imported === 0) {
      switch (result.error) {
        case 'locked': return t('settings.browser.cookieErrorLocked')
        case 'no-key': return t('settings.browser.cookieErrorNoKey')
        case 'app-bound': return t('settings.browser.cookieErrorAppBound')
        case 'not-found': return t('settings.browser.cookieErrorNotFound')
        default: return t('settings.browser.cookieErrorRead')
      }
    }
    const parts = [t('settings.browser.cookieImported', { count: result.imported, sites: result.sites })]
    const locked = (result.skipped['app-bound'] ?? 0) + (result.skipped['no-key'] ?? 0)
    if (locked > 0) parts.push(t('settings.browser.cookieSkippedLocked', { count: locked }))
    if (result.failed > 0) parts.push(t('settings.browser.cookieFailed', { count: result.failed }))
    return parts.join(' ')
  })()

  const failed = !!result?.error && result.imported === 0

  return (
    <SettingsSection title={t('settings.browser.importCookies')} description={t('settings.browser.importCookiesDesc')}>
      <SettingsCard>
        <SettingsRow label={t('settings.browser.cookieSource')}>
          {sources === null ? (
            <Spinner />
          ) : sources.length === 0 ? (
            <span className="text-label text-tertiary">{t('settings.browser.noBrowsersFound')}</span>
          ) : (
            <SettingsMenuSelect
              value={sourceId}
              onValueChange={setSourceId}
              options={options}
              menuWidth={360}
              aria-label={t('settings.browser.cookieSource')}
            />
          )}
        </SettingsRow>
        <SettingsInput
          label={t('settings.browser.cookieSites')}
          description={t('settings.browser.cookieSitesDesc')}
          value={sites}
          onChange={setSites}
          placeholder={t('settings.browser.cookieSitesPlaceholder')}
          inCard
        />
        <SettingsCardFooter>
          {resultText && (
            <span role="status" className={failed ? 'mr-auto text-label-sm text-destructive' : 'mr-auto text-label-sm text-secondary'}>
              {resultText}
            </span>
          )}
          <Button variant="ghost" size="md" onClick={() => { void loadSources() }} disabled={importing}>
            {t('settings.browser.refreshProfiles')}
          </Button>
          <Button variant="primary" size="md" onClick={() => { void handleImport() }} disabled={!sourceId || importing}>
            {importing ? (<><Spinner />{t('settings.browser.importing')}</>) : t('settings.browser.importCookiesButton')}
          </Button>
        </SettingsCardFooter>
      </SettingsCard>
    </SettingsSection>
  )
}

export default function BrowserSettingsPage() {
  const { t } = useTranslation()
  return (
    <SettingsPage
      title={t('settings.browser.title')}
      description={t('settings.browser.description')}
      actions={<HeaderMenu route={routes.view.settings('browser')} />}
    >
      <CookieImportSection />
    </SettingsPage>
  )
}
