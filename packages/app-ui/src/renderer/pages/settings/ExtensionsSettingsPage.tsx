import { normalizeSearchText, searchRelevance } from '@nexgile/shared/search'
/**
 * ExtensionsSettingsPage (#67)
 *
 * VS Code-compatible extensions: search the extension registry (Open VSX, or the registry your
 * organization or you set) and install from it, install a .vsix file, or copy extensions from a
 * local VS Code. Installed extensions can be turned off, removed and inspected (their output),
 * and a color theme they contribute can be used in the code editor.
 *
 * An organization policy can set the registry, allow only some extensions, or turn installing off.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { HeaderMenu } from '@/components/ui/HeaderMenu'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { routes } from '@/lib/navigate'
import { setExtensionsSnapshot, useExtensionsState } from '@/lib/extensions'
import type { ExtensionsState, ExtensionSummary, RegistrySearchResponse } from '@nexgile/shared/extensions'
import type { VsCodeExtensionFolder } from '@nexgile/shared/extensions/vscode-extensions'
import type { DetailsPageMeta } from '@/lib/navigation-registry'

import {
  SettingsPage,
  SettingsSection,
  SettingsCard,
  SettingsCardContent,
  SettingsCardFooter,
  SettingsRow,
  SettingsMenuSelectRow,
} from '@/components/settings'

export const meta: DetailsPageMeta = {
  navigator: 'settings',
  slug: 'extensions',
}

type SearchResult = RegistrySearchResponse['extensions'][number]
type VsCodeFound = VsCodeExtensionFolder & { installedVersion?: string; allowed: boolean }
type LogLine = { time: string; channel: string; level: 'info' | 'warn' | 'error'; text: string }

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function hostLabel(t: (key: string) => string, host: ExtensionsState['host']): string {
  return t(`settings.extensions.host.${host}`)
}

export default function ExtensionsSettingsPage() {
  const { t } = useTranslation()
  const state = useExtensionsState()
  const [busy, setBusy] = useState<string | null>(null)

  const run = useCallback(async (key: string, action: () => Promise<ExtensionsState | null | undefined>, success?: string) => {
    setBusy(key)
    try {
      const next = await action()
      setExtensionsSnapshot(next)
      if (next && success) toast.success(success)
    } catch (error) {
      toast.error(t('settings.extensions.actionFailed', { error: message(error) }))
    } finally {
      setBusy(null)
    }
  }, [t])

  // ── Registry
  const policy = state?.policy
  const installDisabled = policy?.installDisabled === true
  const registryLocked = !!policy?.registryUrl
  const [registryDraft, setRegistryDraft] = useState('')
  useEffect(() => { setRegistryDraft(state?.userRegistryUrl ?? '') }, [state?.userRegistryUrl])

  // ── Search
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<RegistrySearchResponse | null>(null)
  const [searching, setSearching] = useState(false)
  const searchRequest = useRef(0)
  useEffect(() => () => { searchRequest.current++ }, [])
  const search = useCallback(async (text: string) => {
    const request = ++searchRequest.current
    setSearching(true)
    try {
      const query = normalizeSearchText(text)
      const next = await window.electronAPI.searchExtensions(query)
      // Keep the registry's full-text matches; put visible name matches first.
      const rank = (item: SearchResult) => searchRelevance(query, item.displayName, item.name, item.id, item.description)
      if (request === searchRequest.current) setResults({ ...next, extensions: [...next.extensions].sort((a, b) => rank(b) - rank(a)) })
    } catch (error) {
      if (request !== searchRequest.current) return
      setResults(null)
      toast.error(t('settings.extensions.searchFailed', { error: message(error) }))
    } finally {
      if (request === searchRequest.current) setSearching(false)
    }
  }, [t])

  // ── VS Code
  const [vscode, setVsCode] = useState<VsCodeFound[] | null>(null)
  const loadVsCode = useCallback(async () => {
    try {
      setVsCode(await window.electronAPI.listVsCodeExtensions())
    } catch {
      setVsCode([])
    }
  }, [])
  useEffect(() => { void loadVsCode() }, [loadVsCode, state?.extensions.length])

  const importVsCode = useCallback(async (paths: string[]) => {
    setBusy('vscode')
    try {
      const result = await window.electronAPI.importVsCodeExtensions(paths)
      setExtensionsSnapshot(result.state)
      if (result.failed.length) toast.error(t('settings.extensions.vscode.someFailed', { list: result.failed.map(f => `${f.id}: ${f.error}`).join('; ') }))
      else toast.success(t('settings.extensions.vscode.done', { number: result.imported }))
    } catch (error) {
      toast.error(t('settings.extensions.actionFailed', { error: message(error) }))
    } finally {
      setBusy(null)
    }
  }, [t])

  // ── Output
  const [logFor, setLogFor] = useState<string | null>(null)
  const [log, setLog] = useState<LogLine[]>([])
  useEffect(() => {
    if (!logFor) return
    let cancelled = false
    window.electronAPI.getExtensionLog(logFor).then((lines) => { if (!cancelled) setLog(lines) }).catch(() => {})
    return () => { cancelled = true }
  }, [logFor, state])

  const installed = useMemo(() => state?.extensions ?? [], [state?.extensions])
  const installedVersions = useMemo(() => new Map(installed.map(item => [item.id, item.version])), [installed])

  return (
    <SettingsPage
      title={t('settings.extensions.title')}
      description={t('settings.extensions.description')}
      actions={<HeaderMenu route={routes.view.settings('extensions')} />}
    >
      <SettingsSection title={t('settings.extensions.registry.title')} description={t('settings.extensions.registry.description')}>
        <SettingsCard>
          <SettingsRow
            label={t('settings.extensions.registry.inUse')}
            description={registryLocked
              ? t('settings.extensions.registry.byPolicy', { sources: policy?.sources.join(', ') ?? '' })
              : undefined}
          >
            <code className="text-sm" data-testid="extensions-registry-url">{state?.registryUrl ?? ''}</code>
          </SettingsRow>
          {!registryLocked && (
            <SettingsRow label={t('settings.extensions.registry.custom')} description={t('settings.extensions.registry.customDesc')}>
              <Input
                className="w-64"
                value={registryDraft}
                placeholder="https://open-vsx.org"
                aria-label={t('settings.extensions.registry.custom')}
                onChange={event => setRegistryDraft(event.target.value)}
                enterKeyHint="done"
                onKeyDown={(event) => {
                  if (event.key === 'Enter') void run('registry', () => window.electronAPI.setExtensionRegistry(registryDraft.trim() || null))
                }}
              />
              <Button variant="outline" size="sm" disabled={busy !== null} onClick={() => { void run('registry', () => window.electronAPI.setExtensionRegistry(registryDraft.trim() || null)) }}>
                {t('common.save')}
              </Button>
            </SettingsRow>
          )}
          {(installDisabled || policy?.allowed) && (
            <SettingsCardContent>
              <div className="text-sm text-muted-foreground space-y-1" data-testid="extensions-policy">
                {installDisabled && <p>{t('settings.extensions.policy.installDisabled')}</p>}
                {policy?.allowed && <p>{t('settings.extensions.policy.allowed', { list: policy.allowed.join(', ') })}</p>}
              </div>
            </SettingsCardContent>
          )}
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title={t('settings.extensions.marketplace.title')}>
        <SettingsCard>
          <SettingsCardContent>
            <form
              className="flex gap-2"
              onSubmit={(event) => {
                event.preventDefault()
                void search(query)
              }}
            >
              <Input
                value={query}
                onChange={event => setQuery(event.target.value)}
                placeholder={t('settings.extensions.marketplace.placeholder')}
                aria-label={t('settings.extensions.marketplace.placeholder')}
                data-testid="extensions-search"
              />
              <Button type="submit" size="sm" disabled={searching}>
                {searching ? t('settings.extensions.marketplace.searching') : t('settings.extensions.marketplace.search')}
              </Button>
            </form>
          </SettingsCardContent>
          {results && results.extensions.length === 0 && (
            <SettingsCardContent>
              <p className="text-sm text-muted-foreground">{t('settings.extensions.marketplace.noResults')}</p>
            </SettingsCardContent>
          )}
          {results?.extensions.map((item: SearchResult) => {
            const current = installedVersions.get(item.id)
            const upToDate = current !== undefined && current === item.version
            const label = upToDate ? t('settings.extensions.installed') : current ? t('settings.extensions.update') : t('settings.extensions.install')
            return (
              <SettingsRow
                key={item.id}
                label={<span>{item.displayName} <span className="text-xs text-muted-foreground">{item.id} · {item.version}</span></span>}
                description={item.allowed ? item.description : t('settings.extensions.notAllowed')}
              >
                <Button
                  size="sm"
                  variant={upToDate ? 'outline' : 'primary'}
                  data-testid={`extension-install-${item.id}`}
                  disabled={upToDate || !item.allowed || installDisabled || busy !== null}
                  onClick={() => { void run(item.id, () => window.electronAPI.installExtension(item.id), t('settings.extensions.installDone', { name: item.displayName })) }}
                >
                  {busy === item.id ? t('settings.extensions.installing') : label}
                </Button>
              </SettingsRow>
            )
          })}
        </SettingsCard>
      </SettingsSection>

      <SettingsSection
        title={t('settings.extensions.installedTitle')}
        description={state ? t('settings.extensions.hostState', { state: hostLabel(t, state.host) }) : undefined}
      >
        <SettingsCard>
          {installed.length === 0 && (
            <SettingsCardContent>
              <p className="text-sm text-muted-foreground">{t('settings.extensions.none')}</p>
            </SettingsCardContent>
          )}
          {installed.map((item: ExtensionSummary) => (
            <div key={item.id} data-testid={`extension-row-${item.id}`}>
              <SettingsRow
                label={<span>{item.displayName} <span className="text-xs text-muted-foreground">{item.id} · {item.version}</span></span>}
                description={item.problem ?? item.statusError ?? [item.description, contributesSummary(t, item), statusLabel(t, item)].filter(Boolean).join(' · ')}
              >
                {item.hasCode && (
                  <Button variant="ghost" size="sm" onClick={() => setLogFor(current => (current === item.id ? null : item.id))}>
                    {logFor === item.id ? t('settings.extensions.hideOutput') : t('settings.extensions.showOutput')}
                  </Button>
                )}
                <Button
                  variant="danger"
                  size="sm"
                  disabled={busy !== null}
                  onClick={() => { void run(`remove:${item.id}`, () => window.electronAPI.uninstallExtension(item.id), t('settings.extensions.removed', { name: item.displayName })) }}
                >
                  {t('settings.extensions.uninstall')}
                </Button>
                <Switch
                  checked={item.enabled}
                  aria-label={t('settings.extensions.enabled', { name: item.displayName })}
                  disabled={busy !== null}
                  onCheckedChange={(checked) => { void run(`enable:${item.id}`, () => window.electronAPI.setExtensionEnabled(item.id, checked)) }}
                />
              </SettingsRow>
              {logFor === item.id && (
                <SettingsCardContent>
                  <pre className="text-xs max-h-48 overflow-auto whitespace-pre-wrap" data-testid="extension-output">
                    {log.length ? log.map(line => `[${line.channel}] ${line.text}`).join('\n') : t('settings.extensions.noOutput')}
                  </pre>
                </SettingsCardContent>
              )}
            </div>
          ))}
          <SettingsCardFooter>
            <Button
              variant="outline"
              size="sm"
              disabled={installDisabled || busy !== null}
              onClick={() => { void run('vsix', () => window.electronAPI.installExtensionVsix(), t('settings.extensions.installDone', { name: 'VSIX' })) }}
            >
              {t('settings.extensions.installVsix')}
            </Button>
          </SettingsCardFooter>
        </SettingsCard>
      </SettingsSection>

      <ColorThemeSection state={state} onChange={label => run('theme', () => window.electronAPI.setExtensionColorTheme(label))} />

      <SettingsSection title={t('settings.extensions.vscode.title')} description={t('settings.extensions.vscode.description')}>
        <SettingsCard>
          {vscode !== null && vscode.length === 0 && (
            <SettingsCardContent>
              <p className="text-sm text-muted-foreground">{t('settings.extensions.vscode.none')}</p>
            </SettingsCardContent>
          )}
          {vscode?.map(item => (
            <SettingsRow
              key={item.path}
              label={<span>{item.displayName} <span className="text-xs text-muted-foreground">{item.id} · {item.version} · {item.editor}</span></span>}
              description={item.allowed ? item.description : t('settings.extensions.notAllowed')}
            >
              <Button
                size="sm"
                variant="outline"
                disabled={!item.allowed || installDisabled || busy !== null || item.installedVersion === item.version}
                onClick={() => { void importVsCode([item.path]) }}
              >
                {item.installedVersion === item.version ? t('settings.extensions.installed') : t('settings.extensions.vscode.copy')}
              </Button>
            </SettingsRow>
          ))}
          {vscode && vscode.some(item => item.allowed && item.installedVersion !== item.version) && (
            <SettingsCardFooter>
              <Button
                size="sm"
                disabled={installDisabled || busy !== null}
                onClick={() => { void importVsCode(vscode.filter(item => item.allowed && item.installedVersion !== item.version).map(item => item.path)) }}
              >
                {t('settings.extensions.vscode.copyAll')}
              </Button>
            </SettingsCardFooter>
          )}
        </SettingsCard>
      </SettingsSection>
    </SettingsPage>
  )
}

function contributesSummary(t: (key: string, options?: Record<string, unknown>) => string, item: ExtensionSummary): string {
  const parts: string[] = []
  const c = item.contributes
  if (c.languages) parts.push(t('settings.extensions.contributes.languages', { count: c.languages }))
  if (c.themes) parts.push(t('settings.extensions.contributes.themes', { count: c.themes }))
  if (c.commands) parts.push(t('settings.extensions.contributes.commands', { count: c.commands }))
  if (c.snippets) parts.push(t('settings.extensions.contributes.snippets', { count: c.snippets }))
  return parts.join(', ')
}

function statusLabel(t: (key: string) => string, item: ExtensionSummary): string {
  if (!item.enabled) return t('settings.extensions.status.disabled')
  return item.status ? t(`settings.extensions.status.${item.status}`) : ''
}

function ColorThemeSection({ state, onChange }: { state: ExtensionsState | null; onChange: (label: string | null) => Promise<void> }) {
  const { t } = useTranslation()
  const [themes, setThemes] = useState<Array<{ label: string; extensionId: string }>>([])
  const themeCount = state?.extensions.reduce((sum, item) => sum + (item.enabled ? item.contributes.themes : 0), 0) ?? 0
  useEffect(() => {
    if (themeCount === 0) {
      setThemes([])
      return
    }
    let cancelled = false
    window.electronAPI.getExtensionContributions()
      .then((contributions) => { if (!cancelled) setThemes(contributions.themes) })
      .catch(() => {})
    return () => { cancelled = true }
  }, [themeCount, state?.extensions])

  if (themes.length === 0 && !state?.colorTheme) return null
  const options = [
    { value: '', label: t('settings.extensions.theme.app') },
    ...themes.map(theme => ({ value: theme.label, label: theme.label, description: theme.extensionId })),
  ]
  return (
    <SettingsSection title={t('settings.extensions.theme.title')}>
      <SettingsCard>
        <SettingsMenuSelectRow
          label={t('settings.extensions.theme.label')}
          description={t('settings.extensions.theme.description')}
          value={state?.colorTheme ?? ''}
          onValueChange={(value) => { void onChange(value || null) }}
          options={options}
        />
      </SettingsCard>
    </SettingsSection>
  )
}
