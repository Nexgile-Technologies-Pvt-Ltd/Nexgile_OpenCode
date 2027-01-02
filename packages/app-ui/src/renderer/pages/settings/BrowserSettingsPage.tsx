/**
 * BrowserSettingsPage
 *
 * Settings for the browser the agent uses, with the Nexgile Coding Agent's controls (BRW-01, #127):
 * - Let the agent use a browser, Use the browser installed on this machine, Check UI changes in the
 *   browser, Show what the agent does in the browser, Offer a visible browser window, Use the inline
 *   Browser panel, Chromium ("Which browser will be used?")
 * - Which browser the agent uses: the built-in one or the user's own Chrome (issue #75, CW-53) ➕
 * - Test accounts and Saved sign-ins of the folder's .nexgile/browser.json
 * - Sites: allow-list and block-list (issue #16, CW-54) and the project's .nexgile/browser.json
 * - Import cookies from Chrome, Edge or Firefox (issue #74, CW-52) ➕
 *
 * In the web app (WEB-08) the browser is the workspace runner's: the person's own Chrome (`chromeBrowser`, with "Use
 * the browser installed on this machine") and cookie import (`browserCookies`) are not offered, so they do not show
 * (`isMethodAvailable`), and neither do the separate window's two switches (the runner has no window to open).
 */

import { useCallback, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { HeaderMenu } from '@/components/ui/HeaderMenu'
import { routes } from '@/lib/navigate'
import { Spinner } from '@nexgile/ui'
import type { DetailsPageMeta } from '@/lib/navigation-registry'
import type { AgentBrowserChoice, BrowserEngineCheck, BrowserSettings, BrowserSettingsState, ChromeBrowserStatus, CookieImportResult, CookieImportSource } from '../../../shared/types'
import {
  SettingsPage,
  SettingsSection,
  SettingsCard,
  SettingsCardFooter,
  SettingsRow,
  SettingsInput,
  SettingsMenuSelect,
  SettingsSegmentedControl,
  SettingsToggle,
  WorkspaceSettingsPart,
} from '@/components/settings'
import { BrowserSitesSettings } from './BrowserSitesSettings'
import { BrowserProjectFileCard, BrowserSavedSignInsSection, BrowserTestAccountsSection, useProjectFile } from './BrowserProjectSettings'
import { useBrowserSettings } from '@/hooks/useBrowserSettings'
import { useBrowserPageView, useHostCapabilities } from '@/host'

export const meta: DetailsPageMeta = {
  navigator: 'settings',
  slug: 'browser',
}

function parseSites(input: string): string[] {
  return input.split(/[\s,]+/).map(s => s.trim()).filter(Boolean)
}

/** The Browser settings, kept current when another window changes them. */
/** Settings > Browser's switches, labelled as in the Coding Agent. */
function BrowserBehaviourSection({ state, update, onChange, ownChrome, windows }: { state: BrowserSettingsState | null; update: ReturnType<typeof useBrowserSettings>['update']; onChange: () => void; ownChrome: boolean; windows: boolean }) {
  const { t } = useTranslation()
  const [check, setCheck] = useState<BrowserEngineCheck | null>(null)
  if (!state) return null
  const set = (settings: Partial<BrowserSettings>) => { void update({ settings }).then(onChange); setCheck(null) }
  const { settings, enabled } = state

  const checkText = check
    ? check.browser === 'chrome'
      ? t('settings.browser.download.usesChrome', { state: check.chromeConnected ? t('settings.browser.chromeConnected') : t('settings.browser.chromeWaiting') })
      : t('settings.browser.download.usesBuiltIn', { version: check.chromiumVersion })
    : null

  return (
    // The page header already names it: the switches come first, without a heading of their own
    <SettingsCard>
        <SettingsToggle
          label={t('settings.browser.enabled.label')}
          description={t('settings.browser.enabled.description')}
          checked={enabled}
          onCheckedChange={(value) => { void update({ enabled: value }).then(onChange) }}
        />
        {ownChrome && (
          <SettingsToggle
            label={t('settings.browser.useSystemChrome.label')}
            description={t('settings.browser.useSystemChrome.description')}
            checked={settings.useSystemChrome}
            disabled={!enabled}
            onCheckedChange={(value) => set({ useSystemChrome: value })}
          />
        )}
        <SettingsToggle
          label={t('settings.browser.checkUiChanges.label')}
          description={t('settings.browser.checkUiChanges.description')}
          checked={settings.checkUiChanges}
          disabled={!enabled}
          onCheckedChange={(value) => set({ checkUiChanges: value })}
        />
        <SettingsToggle
          label={t('settings.browser.showActions.label')}
          description={t('settings.browser.showActions.description')}
          checked={settings.showActions}
          disabled={!enabled}
          onCheckedChange={(value) => set({ showActions: value })}
        />
        {windows && (<>
          <SettingsToggle
            label={t('settings.browser.window.label')}
            description={t('settings.browser.window.description')}
            checked={settings.window}
            onCheckedChange={(value) => set({ window: value })}
          />
          <SettingsToggle
            label={t('settings.browser.inlinePanel.label')}
            description={t('settings.browser.inlinePanel.description')}
            checked={settings.inlinePanel}
            disabled={!settings.window}
            onCheckedChange={(value) => set({ inlinePanel: value })}
          />
        </>)}
        <SettingsRow label={t('settings.browser.download.label')} description={t('settings.browser.download.description')}>
          <Button variant="secondary" size="md" onClick={() => { void window.electronAPI.browserSettings.checkBrowser().then(setCheck) }}>
            {t('settings.browser.download.check')}
          </Button>
        </SettingsRow>
        {checkText && (
          <SettingsCardFooter>
            <span role="status" className="mr-auto text-label-sm text-secondary">{checkText}</span>
          </SettingsCardFooter>
        )}
    </SettingsCard>
  )
}

function AgentBrowserSection({ useSystemChrome, refreshKey }: { useSystemChrome: boolean; refreshKey: number }) {
  const { t } = useTranslation()
  const [status, setStatus] = useState<ChromeBrowserStatus | null>(null)
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    try {
      setStatus(await window.electronAPI.chromeBrowser.getStatus())
    } catch (err) {
      console.error('[BrowserSettings] Failed to read the Chrome connection:', err)
    }
  }, [])

  useEffect(() => { void refresh() }, [refresh, refreshKey])

  // While waiting for Chrome, show the connection as soon as the extension pairs
  useEffect(() => {
    if (status?.agentBrowser !== 'chrome') return
    const timer = setInterval(() => { void refresh() }, 1500)
    return () => clearInterval(timer)
  }, [status?.agentBrowser, refresh])

  const run = useCallback(async (action: () => Promise<ChromeBrowserStatus | string>) => {
    setBusy(true)
    setError(null)
    try {
      const result = await action()
      if (typeof result !== 'string') setStatus(result)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }, [])

  const choose = (browser: AgentBrowserChoice) => run(() => window.electronAPI.chromeBrowser.setAgentBrowser(browser))

  const copyCode = async () => {
    if (!status?.connectionCode) return
    await navigator.clipboard.writeText(status.connectionCode)
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }

  const chrome = status?.agentBrowser === 'chrome'

  return (
    <SettingsSection title={t('settings.browser.agentBrowser')} description={t('settings.browser.agentBrowserDesc')}>
      <SettingsCard>
        <SettingsRow label={t('settings.browser.agentBrowserLabel')}>
          <SettingsSegmentedControl<AgentBrowserChoice>
            value={status?.agentBrowser ?? 'builtin'}
            onValueChange={(value) => { void choose(value) }}
            aria-label={t('settings.browser.agentBrowserLabel')}
            options={[
              { value: 'builtin', label: t('settings.browser.builtInOption') },
              { value: 'chrome', label: t('settings.browser.chromeOption'), disabled: !useSystemChrome },
            ]}
          />
        </SettingsRow>
        {chrome && status && (
          <>
            <SettingsRow
              label={t('settings.browser.chromeStatus')}
              description={status.connected ? t('settings.browser.chromeConnectedDesc') : t('settings.browser.chromeWaitingDesc')}
            >
              <span role="status" aria-label={t('settings.browser.chromeStatus')} className={status.connected ? 'text-label font-medium text-success' : 'text-label text-tertiary'}>
                {status.connected ? t('settings.browser.chromeConnected') : status.listening ? t('settings.browser.chromeWaiting') : t('settings.browser.chromeNotListening')}
              </span>
            </SettingsRow>
            <SettingsRow label={t('settings.browser.connectionCode')} description={t('settings.browser.connectionCodeDesc')}>
              <code data-testid="chrome-connection-code" className="max-w-[260px] truncate rounded bg-fill-hover px-2 py-1 font-mono text-label-sm">
                {status.connectionCode ?? '—'}
              </code>
              <Button variant="secondary" size="md" onClick={() => { void copyCode() }} disabled={!status.connectionCode}>
                {copied ? t('settings.browser.copied') : t('settings.browser.copyCode')}
              </Button>
            </SettingsRow>
            <SettingsRow label={t('settings.browser.installExtension')} description={t('settings.browser.installExtensionSteps', { folder: status.extensionDir })}>
              <Button variant="secondary" size="md" onClick={() => { void run(() => window.electronAPI.chromeBrowser.showExtensionFolder()) }} disabled={busy}>
                {t('settings.browser.showExtensionFolder')}
              </Button>
            </SettingsRow>
            <SettingsCardFooter>
              {error && <span className="mr-auto text-label-sm text-destructive">{error}</span>}
              <Button variant="ghost" size="md" onClick={() => { void run(() => window.electronAPI.chromeBrowser.resetConnectionCode()) }} disabled={busy}>
                {t('settings.browser.newCode')}
              </Button>
            </SettingsCardFooter>
          </>
        )}
        {!chrome && error && (
          <SettingsCardFooter>
            <span className="mr-auto text-label-sm text-destructive">{error}</span>
          </SettingsCardFooter>
        )}
      </SettingsCard>
    </SettingsSection>
  )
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
  const { state, update } = useBrowserSettings()
  const project = useProjectFile()
  const [refreshKey, setRefreshKey] = useState(0)
  const { isMethodAvailable } = useHostCapabilities()
  // The person's own Chrome and cookie import are the computer's; the web app's browser runs on the runner (WEB-08)
  const ownChrome = isMethodAvailable('chromeBrowser.getStatus')
  const cookieImport = isMethodAvailable('browserCookies.listSources')
  // A session in its own window needs a window on this computer (BRW-13); the runner's browser has none
  const windows = useBrowserPageView() !== 'stream'
  return (
    <SettingsPage
      title={t('settings.browser.title')}
      description={t('settings.browser.description')}
      actions={<HeaderMenu route={routes.view.settings('browser')} />}
    >
      <WorkspaceSettingsPart changes="browser-settings:set">
        <BrowserBehaviourSection state={state} update={update} onChange={() => setRefreshKey(k => k + 1)} ownChrome={ownChrome} windows={windows} />
      </WorkspaceSettingsPart>
      {ownChrome && <AgentBrowserSection useSystemChrome={state?.settings.useSystemChrome ?? true} refreshKey={refreshKey} />}
      <BrowserTestAccountsSection project={project} />
      <BrowserSavedSignInsSection project={project} />
      <BrowserSitesSettings>
        <BrowserProjectFileCard project={project} />
      </BrowserSitesSettings>
      {cookieImport && <CookieImportSection />}
    </SettingsPage>
  )
}
