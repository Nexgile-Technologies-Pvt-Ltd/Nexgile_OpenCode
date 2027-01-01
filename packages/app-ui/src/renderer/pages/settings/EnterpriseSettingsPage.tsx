/**
 * EnterpriseSettingsPage
 *
 * Organization controls for the desktop app:
 * - Managed settings set by the organization with MDM / Group Policy / a policy file (#79)
 * - OpenTelemetry export of agent activity (#80)
 * - Audit export of sessions and tool calls (#81)
 *
 * In a cloud workspace (WEB-17) the page shows the organisation's policies the runner applied, and each other section
 * only while the host offers the method it is built on (the cloud's audit log is platform-api's, PLT-10).
 */

import { useState, useEffect, useCallback, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { HeaderMenu } from '@/components/ui/HeaderMenu'
import { routes } from '@/lib/navigate'
import { useAppShellContext } from '@/context/AppShellContext'
import { Spinner } from '@nexgile/ui'
import { cn } from '@/lib/utils'
import type { DetailsPageMeta } from '@/lib/navigation-registry'
import type {
  OpenTelemetrySettings,
  OpenTelemetryState,
  OpenTelemetryStatus,
  OtlpProtocol,
} from '@nexgile/shared/telemetry/otlp'
import type { AuditExportFormat, AuditExportResult, AuditVerifyResult } from '@nexgile/shared/audit/types'
import { MANAGED_SETTING_KEYS, type ManagedSettingKey, type ManagedSettings } from '@nexgile/shared/managed-settings/types'
import { refreshManagedSettings, useManagedSettings } from '@/hooks/useManagedSettings'
import { permissionLevelLabelKey } from '@/lib/permission-labels'
import { permittedPermissionMode, shownEntry } from '@nexgile/shared/managed-settings/match'
import { managedArtifactsEntries } from '@nexgile/shared/artifacts/policy'
import { hostNow } from '@nexgile/ui/host-clock'
import { useHostCapabilities, useProviderHost, useRoleAllows } from '@/host'
import type { ProviderHostKind } from '@config/provider-availability'

import {
  SettingsPage,
  SettingsSection,
  SettingsCard,
  SettingsCardFooter,
  SettingsRow,
  SettingsToggle,
  SettingsInput,
  SettingsTextarea,
  SettingsSegmentedControl,
} from '@/components/settings'
import { exportErrorText } from './otel-error-text'
import { parseLines, unreadableLine, unsendableHeader } from './otel-lines'

export const meta: DetailsPageMeta = {
  navigator: 'settings',
  slug: 'enterprise',
}

// ============================================
// OpenTelemetry form helpers
// ============================================

interface OtelForm {
  enabled: boolean
  endpoint: string
  protocol: OtlpProtocol
  headers: string
  includeContent: boolean
  resourceAttributes: string
}

const EMPTY_OTEL_FORM: OtelForm = {
  enabled: false,
  endpoint: '',
  protocol: 'http/protobuf',
  headers: '',
  includeContent: false,
  resourceAttributes: '',
}

function formatLines(record: Record<string, string> | undefined, separator: ': ' | '='): string {
  return Object.entries(record ?? {}).map(([k, v]) => `${k}${separator}${v}`).join('\n')
}

function toOtelForm(settings: OpenTelemetrySettings): OtelForm {
  return {
    enabled: settings.enabled,
    endpoint: settings.endpoint ?? '',
    protocol: settings.protocol ?? 'http/protobuf',
    headers: formatLines(settings.headers, ': '),
    includeContent: settings.includeContent ?? false,
    resourceAttributes: formatLines(settings.resourceAttributes, '='),
  }
}

function toOtelSettings(form: OtelForm): OpenTelemetrySettings {
  return {
    enabled: form.enabled,
    endpoint: form.endpoint.trim() || undefined,
    protocol: form.protocol,
    headers: parseLines(form.headers, ':'),
    includeContent: form.includeContent,
    resourceAttributes: parseLines(form.resourceAttributes, '='),
  }
}

function validateEndpoint(endpoint: string): 'missing' | 'format' | undefined {
  if (!endpoint.trim()) return 'missing'
  try {
    const url = new URL(endpoint.trim())
    return url.protocol === 'http:' || url.protocol === 'https:' ? undefined : 'format'
  } catch {
    return 'format'
  }
}

// ============================================
// Audit export helpers
// ============================================

type AuditScope = 'all' | 'current'
type AuditRange = 'all' | '7' | '30' | '90'

const DAY_MS = 86_400_000

// ============================================
// Managed settings (issue #79)
// ============================================

const MANAGED_KEY_LABELS: Record<ManagedSettingKey, string> = {
  defaultPermissionMode: 'settings.enterprise.managed.key.defaultPermissionMode',
  allowBypassPermissions: 'settings.enterprise.managed.key.allowBypassPermissions',
  allowCloudFolders: 'settings.enterprise.managed.key.allowCloudFolders',
  highestPermissionMode: 'settings.enterprise.managed.key.highestPermissionMode',
  allowedModels: 'settings.enterprise.managed.key.allowedModels',
  allowedMcpServers: 'settings.enterprise.managed.key.allowedMcpServers',
  teamSteering: 'settings.enterprise.managed.key.teamSteering',
  teamSteeringPaths: 'settings.enterprise.managed.key.teamSteeringPaths',
  updateChannel: 'settings.enterprise.managed.key.updateChannel',
  appUpdates: 'settings.enterprise.managed.key.appUpdates',
  skillsPolicy: 'settings.enterprise.managed.key.skillsPolicy',
  artifacts: 'settings.enterprise.managed.key.artifacts',
}

/**
 * The page's words about where managed settings come from. In a cloud workspace the only policy source is the
 * runner's policy file, which holds the organisation's policies from Nexgile Cloud (WEB-17: the image has no
 * /etc/nexgile/managed-settings.json and the runner sets `NEXGILE_MANAGED_SETTINGS_FILE` itself), so the page and each
 * row name the organisation instead of MDM, Group Policy or a path on a server; on the desktop the words stay as they
 * were ("from <location>").
 */
export function enterpriseTextKeys(host: ProviderHostKind) {
  return host === 'cloud'
    ? { page: 'cloud.enterprise.description', managed: 'cloud.enterprise.managedDescription', none: 'cloud.enterprise.noneDesc', origin: 'cloud.enterprise.source' } as const
    : { page: 'settings.enterprise.description', managed: 'settings.enterprise.managed.description', none: 'settings.enterprise.managed.noneDesc', origin: 'settings.enterprise.managed.from' } as const
}

function ManagedSettingsSection() {
  const { t } = useTranslation()
  const state = useManagedSettings()
  const words = enterpriseTextKeys(useProviderHost())
  const [isChecking, setIsChecking] = useState(false)

  const formatValue = (key: ManagedSettingKey, settings: ManagedSettings): string => {
    switch (key) {
      case 'defaultPermissionMode':
        return t(permissionLevelLabelKey(settings.defaultPermissionMode && permittedPermissionMode(settings, settings.defaultPermissionMode)))
      case 'highestPermissionMode':
        return t(permissionLevelLabelKey(settings.highestPermissionMode))
      case 'allowBypassPermissions':
        return settings.allowBypassPermissions === false ? t('settings.enterprise.managed.bypassForbidden') : t('settings.enterprise.managed.bypassAllowed')
      case 'allowCloudFolders':
        return settings.allowCloudFolders === false ? t('settings.enterprise.managed.cloudFoldersForbidden') : t('settings.enterprise.managed.cloudFoldersAllowed')
      case 'allowedModels':
      case 'allowedMcpServers':
      case 'teamSteeringPaths': {
        const list = settings[key] ?? []
        return list.length > 0 ? list.map(shownEntry).join(', ') : t('settings.enterprise.managed.noneAllowed')
      }
      case 'teamSteering':
        return (settings.teamSteering ?? []).map(doc => doc.name).join(', ')
      case 'updateChannel':
        return settings.updateChannel === 'beta' ? t('settings.about.updateChannelBeta') : t('settings.about.updateChannelStable')
      case 'appUpdates':
        return settings.appUpdates === 'off' ? t('settings.enterprise.managed.appUpdatesOff') : t('settings.enterprise.managed.appUpdatesAutomatic')
      case 'skillsPolicy': {
        // SKL-04: the keys it sets; Settings → Skills says what each one does
        const value = settings.skillsPolicy
        if (!value) return ''
        if ('failedClosed' in value) return t('settings.enterprise.managed.skillsPolicyFailedClosed')
        const keys = Object.keys(value.policy).filter(key => key !== '$schema' && key !== 'version')
        return keys.length > 0 ? keys.join(', ') : t('settings.enterprise.managed.skillsPolicyEmpty')
      }
      case 'artifacts':
        // ART-37: each key it sets, as written; Settings → Artifacts shows them locked
        return managedArtifactsEntries(settings.artifacts).map(entry => `${entry.key} = ${entry.value}`).join('; ')
    }
  }

  const handleCheck = useCallback(async () => {
    setIsChecking(true)
    try {
      await refreshManagedSettings()
    } finally {
      setIsChecking(false)
    }
  }, [])

  const managedKeys = MANAGED_SETTING_KEYS.filter(key => state.settings[key] !== undefined)

  return (
    <SettingsSection
      title={t('settings.enterprise.managed.title')}
      description={t(words.managed)}
    >
      <SettingsCard>
        {!state.active && (
          <SettingsRow label={t('settings.enterprise.managed.none')} description={t(words.none)}>
            <span data-testid="managed-settings-none" />
          </SettingsRow>
        )}
        {managedKeys.map(key => (
          <SettingsRow
            key={key}
            label={t(MANAGED_KEY_LABELS[key])}
            description={t(words.origin, { location: state.origins[key] ?? '' })}
          >
            <span className="text-label-sm text-secondary break-words text-right max-w-[22rem]" data-testid={`managed-setting-${key}`}>
              {formatValue(key, state.settings)}
            </span>
          </SettingsRow>
        ))}
        {state.problems.map((problem, index) => (
          <SettingsRow key={`problem-${index}`} label={t('settings.enterprise.managed.problem')} description={problem.location}>
            <span className="text-label-sm text-destructive break-words text-right max-w-[22rem]" data-testid="managed-settings-problem">
              {problem.key ? `${problem.key}: ` : ''}{problem.message}
            </span>
          </SettingsRow>
        ))}
        <SettingsCardFooter>
          <Button variant="secondary" size="md" onClick={handleCheck} disabled={isChecking} data-testid="managed-settings-check">
            {isChecking ? <><Spinner />{t('settings.enterprise.managed.checking')}</> : t('settings.enterprise.managed.checkAgain')}
          </Button>
        </SettingsCardFooter>
      </SettingsCard>
    </SettingsSection>
  )
}

// ============================================
// Main Component
// ============================================

export default function EnterpriseSettingsPage() {
  const { t } = useTranslation()
  const capabilities = useHostCapabilities()
  const host = useProviderHost()
  const words = enterpriseTextKeys(host)
  const offersOtel = capabilities.isMethodAvailable('getOpenTelemetrySettings')
  const offersAudit = capabilities.isMethodAvailable('exportAuditRecord')

  const [otelState, setOtelState] = useState<OpenTelemetryState | null>(null)
  const [otelForm, setOtelForm] = useState<OtelForm>(EMPTY_OTEL_FORM)
  const [savedOtelForm, setSavedOtelForm] = useState<OtelForm>(EMPTY_OTEL_FORM)
  const [otelError, setOtelError] = useState<string | undefined>()
  const [isSavingOtel, setIsSavingOtel] = useState(false)
  const [otelStatus, setOtelStatus] = useState<OpenTelemetryStatus | null>(null)
  const mayTest = useRoleAllows('telemetry:sendOtelTest')
  const [isTesting, setIsTesting] = useState(false)
  const [testMessage, setTestMessage] = useState<{ ok: boolean; text: string } | null>(null)

  // Audit export
  const { activeWorkspaceId } = useAppShellContext()
  const [auditScope, setAuditScope] = useState<AuditScope>('all')
  const [auditRange, setAuditRange] = useState<AuditRange>('all')
  const [auditFormat, setAuditFormat] = useState<AuditExportFormat>('jsonl')
  const [auditContent, setAuditContent] = useState(false)
  const [auditArchived, setAuditArchived] = useState(true)
  const [isExporting, setIsExporting] = useState(false)
  const [auditResult, setAuditResult] = useState<AuditExportResult | null>(null)
  const [auditError, setAuditError] = useState<string | undefined>()
  const [verifyResult, setVerifyResult] = useState<AuditVerifyResult | null>(null)
  const [isVerifying, setIsVerifying] = useState(false)

  const handleAuditExport = useCallback(async () => {
    setIsExporting(true)
    setAuditError(undefined)
    setAuditResult(null)
    try {
      const result = await window.electronAPI.exportAuditRecord({
        format: auditFormat,
        includeContent: auditContent,
        includeArchived: auditArchived,
        workspaceIds: auditScope === 'current' && activeWorkspaceId ? [activeWorkspaceId] : undefined,
        from: auditRange === 'all' ? undefined : hostNow() - Number(auditRange) * DAY_MS,
      })
      if (!result.canceled) setAuditResult(result)
    } catch (error) {
      setAuditError(error instanceof Error ? error.message : String(error))
    } finally {
      setIsExporting(false)
    }
  }, [auditFormat, auditContent, auditArchived, auditScope, auditRange, activeWorkspaceId])

  const handleAuditVerify = useCallback(async () => {
    setVerifyResult(null)
    setIsVerifying(true)
    try {
      const result = await window.electronAPI.verifyAuditRecord()
      if (!result.canceled) setVerifyResult(result)
    } catch (error) {
      // The request failed (not the file): say so rather than calling the file "not intact"
      setVerifyResult({ ok: false, records: 0, couldNotCheck: true, error: error instanceof Error ? error.message : String(error) })
    } finally {
      setIsVerifying(false)
    }
  }, [])

  const applyState = useCallback((state: OpenTelemetryState) => {
    setOtelState(state)
    const form = toOtelForm(state.settings)
    setOtelForm(form)
    setSavedOtelForm(form)
  }, [])

  const refreshStatus = useCallback(async () => {
    try {
      setOtelStatus(await window.electronAPI.getOpenTelemetryStatus())
    } catch {
      // status is informational only
    }
  }, [])

  useEffect(() => {
    if (!offersOtel) return
    let cancelled = false
    ;(async () => {
      try {
        const state = await window.electronAPI.getOpenTelemetrySettings()
        if (!cancelled) applyState(state)
      } catch (error) {
        console.error('Failed to load OpenTelemetry settings:', error)
      }
      if (!cancelled) await refreshStatus()
    })()
    const timer = setInterval(() => { void refreshStatus() }, 5000)
    return () => {
      cancelled = true
      clearInterval(timer)
    }
  }, [applyState, refreshStatus, offersOtel])

  const isOtelDirty = useMemo(() => JSON.stringify(otelForm) !== JSON.stringify(savedOtelForm), [otelForm, savedOtelForm])
  const managed = otelState?.managedByEnvironment ?? false

  const handleSaveOtel = useCallback(async () => {
    if (otelForm.enabled) {
      const problem = validateEndpoint(otelForm.endpoint)
      if (problem) {
        setOtelError(problem === 'missing' ? t('settings.enterprise.otel.errorMissingEndpoint') : t('settings.enterprise.otel.errorEndpointFormat'))
        return
      }
    }
    // A line that cannot be read would be lost without a word, and with it a token somebody typed.
    const header = unreadableLine(otelForm.headers, ':')
    const attribute = unreadableLine(otelForm.resourceAttributes, '=')
    if (header !== null || attribute !== null) {
      setOtelError(header !== null ? t('settings.enterprise.otel.errorHeaderLine', { line: header }) : t('settings.enterprise.otel.errorAttributeLine', { line: attribute }))
      return
    }
    const unsendable = unsendableHeader(otelForm.headers)
    if (unsendable) {
      setOtelError(t(unsendable.character === 0 ? 'settings.enterprise.otel.errorHeaderName' : 'settings.enterprise.otel.errorHeaderValue', unsendable))
      return
    }
    setOtelError(undefined)
    setIsSavingOtel(true)
    try {
      applyState(await window.electronAPI.setOpenTelemetrySettings(toOtelSettings(otelForm)))
      setTestMessage(null)
      await refreshStatus()
    } catch (error) {
      setOtelError(error instanceof Error ? error.message : String(error))
    } finally {
      setIsSavingOtel(false)
    }
  }, [otelForm, applyState, refreshStatus, t])

  const handleTest = useCallback(async () => {
    setIsTesting(true)
    setTestMessage(null)
    try {
      const result = await window.electronAPI.sendOpenTelemetryTest()
      setTestMessage(result.ok
        ? { ok: true, text: t('settings.enterprise.otel.testSuccess') }
        : { ok: false, text: t('settings.enterprise.otel.testFailed', { error: exportErrorText(t, result.error ?? '', { endpoint: savedOtelForm.endpoint, host }) }) })
    } catch (error) {
      setTestMessage({ ok: false, text: t('settings.enterprise.otel.testFailed', { error: exportErrorText(t, error instanceof Error ? error.message : String(error), { endpoint: savedOtelForm.endpoint, host }) }) })
    } finally {
      setIsTesting(false)
      await refreshStatus()
    }
  }, [refreshStatus, savedOtelForm.endpoint, host, t])

  const statusText = useMemo(() => {
    if (!otelStatus?.enabled) return t('settings.enterprise.otel.statusOff')
    const parts = [t('settings.enterprise.otel.statusCounts', {
      logs: otelStatus.exported.logs,
      spans: otelStatus.exported.spans,
      metrics: otelStatus.exported.metricPoints,
    })]
    if (otelStatus.lastError && (otelStatus.lastErrorAt ?? 0) > (otelStatus.lastSuccessAt ?? 0)) {
      parts.push(t('settings.enterprise.otel.statusLastError', { error: exportErrorText(t, otelStatus.lastError, { endpoint: savedOtelForm.endpoint, host }) }))
    }
    return parts.join(' · ')
  }, [otelStatus, savedOtelForm.endpoint, host, t])

  return (
    <SettingsPage
      title={t('settings.enterprise.title')}
      description={t(words.page)}
      actions={<HeaderMenu route={routes.view.settings('enterprise')} />}
    >
      <ManagedSettingsSection />

      {offersOtel && (
      <SettingsSection
        title={t('settings.enterprise.otel.title')}
        description={managed ? t('settings.enterprise.otel.managedByEnvironment') : t('settings.enterprise.otel.description')}
      >
        <SettingsCard>
          <SettingsToggle
            label={t('settings.enterprise.otel.enable')}
            description={t('settings.enterprise.otel.enableDesc')}
            checked={otelForm.enabled}
            disabled={managed}
            onCheckedChange={(enabled) => setOtelForm(prev => ({ ...prev, enabled }))}
          />
          {otelForm.enabled && !managed && (
            <>
              <SettingsInput
                label={t('settings.enterprise.otel.endpoint')}
                description={t('settings.enterprise.otel.endpointDesc')}
                value={otelForm.endpoint}
                onChange={(endpoint) => setOtelForm(prev => ({ ...prev, endpoint }))}
                // A collector on the machine itself is the usual one; a cloud workspace reaches none there
                placeholder={host === 'cloud' ? 'https://collector.example.com' : 'http://localhost:4318'}
                type="url"
                inCard
              />
              <SettingsRow label={t('settings.enterprise.otel.protocol')} description={t('settings.enterprise.otel.protocolDesc')}>
                <SettingsSegmentedControl<OtlpProtocol>
                  value={otelForm.protocol}
                  onValueChange={(protocol) => setOtelForm(prev => ({ ...prev, protocol }))}
                  options={[
                    { value: 'http/protobuf', label: 'HTTP/protobuf' },
                    { value: 'http/json', label: 'HTTP/JSON' },
                  ]}
                  aria-label={t('settings.enterprise.otel.protocol')}
                />
              </SettingsRow>
              <SettingsTextarea
                label={t('settings.enterprise.otel.headers')}
                description={t('settings.enterprise.otel.headersDesc')}
                value={otelForm.headers}
                onChange={(headers) => setOtelForm(prev => ({ ...prev, headers }))}
                placeholder="Authorization: Bearer …"
                rows={3}
                inCard
              />
              <SettingsTextarea
                label={t('settings.enterprise.otel.resourceAttributes')}
                description={t('settings.enterprise.otel.resourceAttributesDesc')}
                value={otelForm.resourceAttributes}
                onChange={(resourceAttributes) => setOtelForm(prev => ({ ...prev, resourceAttributes }))}
                placeholder="department=engineering"
                rows={2}
                inCard
              />
              <SettingsToggle
                label={t('settings.enterprise.otel.includeContent')}
                description={t('settings.enterprise.otel.includeContentDesc')}
                checked={otelForm.includeContent}
                onCheckedChange={(includeContent) => setOtelForm(prev => ({ ...prev, includeContent }))}
              />
            </>
          )}
          {managed && otelState && (
            <SettingsRow
              label={t('settings.enterprise.otel.endpoint')}
              description={otelState.effective.enabled ? `${otelState.effective.logsEndpoint ?? ''} (${otelState.effective.protocol})` : t('settings.enterprise.otel.statusOff')}
            />
          )}
          {/* The status and the answer to a test can be a whole sentence: they stand under the label, where they wrap */}
          <SettingsRow
            label={t('settings.enterprise.otel.status')}
            description={
              <>
                <span data-testid="otel-status">{statusText}</span>
                {testMessage && (
                  <span className={cn('block', testMessage.ok ? 'text-success' : 'text-destructive')} data-testid="otel-test-result">{testMessage.text}</span>
                )}
              </>
            }
          >
            {otelStatus?.enabled && mayTest && (
              <Button variant="secondary" size="md" className="ml-3" onClick={handleTest} disabled={isTesting || isOtelDirty}>
                {isTesting ? <><Spinner />{t('settings.enterprise.otel.testing')}</> : t('settings.enterprise.otel.sendTest')}
              </Button>
            )}
          </SettingsRow>
          {(isOtelDirty || otelError) && !managed && (
            <SettingsCardFooter>
              {otelError && <span className="mr-auto text-label-sm text-destructive">{otelError}</span>}
              <Button variant="ghost" size="md" onClick={() => { setOtelForm(savedOtelForm); setOtelError(undefined) }} disabled={!isOtelDirty || isSavingOtel}>
                {t('common.reset')}
              </Button>
              <Button variant="primary" size="md" onClick={handleSaveOtel} disabled={!isOtelDirty || isSavingOtel}>
                {isSavingOtel ? <><Spinner />{t('common.saving')}</> : t('common.save')}
              </Button>
            </SettingsCardFooter>
          )}
        </SettingsCard>
      </SettingsSection>
      )}

      {offersAudit && (
      <SettingsSection title={t('settings.enterprise.audit.title')} description={t('settings.enterprise.audit.description')}>
        <SettingsCard>
          <SettingsRow label={t('settings.enterprise.audit.workspaces')}>
            <SettingsSegmentedControl<AuditScope>
              value={auditScope}
              onValueChange={setAuditScope}
              options={[
                { value: 'all', label: t('settings.enterprise.audit.allWorkspaces') },
                { value: 'current', label: t('settings.enterprise.audit.thisWorkspace') },
              ]}
              aria-label={t('settings.enterprise.audit.workspaces')}
            />
          </SettingsRow>
          <SettingsRow label={t('settings.enterprise.audit.period')}>
            <SettingsSegmentedControl<AuditRange>
              value={auditRange}
              onValueChange={setAuditRange}
              options={[
                { value: 'all', label: t('settings.enterprise.audit.allTime') },
                { value: '7', label: t('settings.enterprise.audit.lastDays', { days: 7 }) },
                { value: '30', label: t('settings.enterprise.audit.lastDays', { days: 30 }) },
                { value: '90', label: t('settings.enterprise.audit.lastDays', { days: 90 }) },
              ]}
              aria-label={t('settings.enterprise.audit.period')}
            />
          </SettingsRow>
          <SettingsRow label={t('settings.enterprise.audit.format')} description={t('settings.enterprise.audit.formatDesc')}>
            <SettingsSegmentedControl<AuditExportFormat>
              value={auditFormat}
              onValueChange={setAuditFormat}
              options={[
                { value: 'jsonl', label: 'JSON Lines' },
                { value: 'csv', label: 'CSV' },
              ]}
              aria-label={t('settings.enterprise.audit.format')}
            />
          </SettingsRow>
          <SettingsToggle
            label={t('settings.enterprise.audit.includeContent')}
            description={t('settings.enterprise.audit.includeContentDesc')}
            checked={auditContent}
            onCheckedChange={setAuditContent}
          />
          <SettingsToggle
            label={t('settings.enterprise.audit.includeArchived')}
            checked={auditArchived}
            onCheckedChange={setAuditArchived}
          />
          {auditResult?.filePath && (
            <SettingsRow label={t('settings.enterprise.audit.exported')}>
              <div className="flex flex-col items-end gap-1 text-right" data-testid="audit-result">
                <span className="text-label-sm text-secondary">
                  {t('settings.enterprise.audit.exportedCounts', {
                    sessions: auditResult.counts?.sessions ?? 0,
                    toolCalls: auditResult.counts?.toolCalls ?? 0,
                    messages: auditResult.counts?.messages ?? 0,
                  })}
                </span>
                <span className="text-label-sm text-tertiary break-all">{auditResult.filePath}</span>
                <span className="text-label-sm text-tertiary font-mono break-all">SHA-256 {auditResult.sha256}</span>
              </div>
            </SettingsRow>
          )}
          {verifyResult && (
            <SettingsRow label={t('settings.enterprise.audit.verification')}>
              <span className={verifyResult.ok ? 'text-label-sm text-success' : 'text-label-sm text-destructive'} data-testid="audit-verify-result">
                {verifyResult.ok
                  ? t('settings.enterprise.audit.verifyOk', { records: verifyResult.records })
                  : verifyResult.couldNotCheck
                    ? t('settings.enterprise.audit.verifyCouldNotCheck', { error: verifyResult.error ?? '' })
                    : verifyResult.brokenAtLine != null
                      ? t('settings.enterprise.audit.verifyFailed', { line: verifyResult.brokenAtLine, error: verifyResult.error ?? '' })
                      : t('settings.enterprise.audit.verifyFailedNoLine', { error: verifyResult.error ?? (verifyResult.fileHashMatches === false ? 'SHA-256' : '') })}
              </span>
            </SettingsRow>
          )}
          <SettingsCardFooter>
            {auditError && <span className="mr-auto text-label-sm text-destructive">{auditError}</span>}
            {auditResult?.filePath && (
              <Button variant="ghost" size="md" onClick={() => { void window.electronAPI.showInFolder(auditResult.filePath!) }}>
                {t('settings.enterprise.audit.showInFolder')}
              </Button>
            )}
            <Button variant="secondary" size="md" onClick={handleAuditVerify} disabled={isVerifying}>
              {isVerifying ? <><Spinner />{t('settings.enterprise.audit.verifying')}</> : t('settings.enterprise.audit.verify')}
            </Button>
            <Button variant="primary" size="md" onClick={handleAuditExport} disabled={isExporting}>
              {isExporting ? <><Spinner />{t('settings.enterprise.audit.exporting')}</> : t('settings.enterprise.audit.export')}
            </Button>
          </SettingsCardFooter>
        </SettingsCard>
      </SettingsSection>
      )}
    </SettingsPage>
  )
}
