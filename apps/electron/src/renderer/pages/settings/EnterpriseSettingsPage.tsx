/**
 * EnterpriseSettingsPage
 *
 * Organization controls for the desktop app:
 * - OpenTelemetry export of agent activity (#80)
 */

import { useState, useEffect, useCallback, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { HeaderMenu } from '@/components/ui/HeaderMenu'
import { routes } from '@/lib/navigate'
import { Spinner } from '@nexgile/ui'
import type { DetailsPageMeta } from '@/lib/navigation-registry'
import type {
  OpenTelemetrySettings,
  OpenTelemetryState,
  OpenTelemetryStatus,
  OtlpProtocol,
} from '@nexgile/shared/telemetry/otlp'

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

/** "Key: value" lines (headers) or "key=value" lines (attributes) into a record. */
export function parseLines(text: string, separator: ':' | '='): Record<string, string> {
  const out: Record<string, string> = {}
  for (const line of text.split('\n')) {
    const at = line.indexOf(separator)
    if (at <= 0) continue
    const key = line.slice(0, at).trim()
    if (key) out[key] = line.slice(at + 1).trim()
  }
  return out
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
// Main Component
// ============================================

export default function EnterpriseSettingsPage() {
  const { t } = useTranslation()

  const [otelState, setOtelState] = useState<OpenTelemetryState | null>(null)
  const [otelForm, setOtelForm] = useState<OtelForm>(EMPTY_OTEL_FORM)
  const [savedOtelForm, setSavedOtelForm] = useState<OtelForm>(EMPTY_OTEL_FORM)
  const [otelError, setOtelError] = useState<string | undefined>()
  const [isSavingOtel, setIsSavingOtel] = useState(false)
  const [otelStatus, setOtelStatus] = useState<OpenTelemetryStatus | null>(null)
  const [isTesting, setIsTesting] = useState(false)
  const [testMessage, setTestMessage] = useState<{ ok: boolean; text: string } | null>(null)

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
  }, [applyState, refreshStatus])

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
        : { ok: false, text: t('settings.enterprise.otel.testFailed', { error: result.error ?? '' }) })
    } catch (error) {
      setTestMessage({ ok: false, text: t('settings.enterprise.otel.testFailed', { error: error instanceof Error ? error.message : String(error) }) })
    } finally {
      setIsTesting(false)
      await refreshStatus()
    }
  }, [refreshStatus, t])

  const statusText = useMemo(() => {
    if (!otelStatus?.enabled) return t('settings.enterprise.otel.statusOff')
    const parts = [t('settings.enterprise.otel.statusCounts', {
      logs: otelStatus.exported.logs,
      spans: otelStatus.exported.spans,
      metrics: otelStatus.exported.metricPoints,
    })]
    if (otelStatus.lastError && (otelStatus.lastErrorAt ?? 0) > (otelStatus.lastSuccessAt ?? 0)) {
      parts.push(t('settings.enterprise.otel.statusLastError', { error: otelStatus.lastError }))
    }
    return parts.join(' · ')
  }, [otelStatus, t])

  return (
    <SettingsPage
      title={t('settings.enterprise.title')}
      description={t('settings.enterprise.description')}
      actions={<HeaderMenu route={routes.view.settings('enterprise')} />}
    >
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
                placeholder="http://localhost:4318"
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
            <SettingsRow label={t('settings.enterprise.otel.endpoint')}>
              <span className="text-label-sm text-secondary break-all">
                {otelState.effective.enabled ? `${otelState.effective.logsEndpoint ?? ''} (${otelState.effective.protocol})` : t('settings.enterprise.otel.statusOff')}
              </span>
            </SettingsRow>
          )}
          <SettingsRow label={t('settings.enterprise.otel.status')}>
            <div className="flex items-center gap-2">
              <span className="text-label-sm text-secondary" data-testid="otel-status">{statusText}</span>
              {otelStatus?.enabled && (
                <Button variant="secondary" size="md" onClick={handleTest} disabled={isTesting || isOtelDirty}>
                  {isTesting ? <><Spinner />{t('settings.enterprise.otel.testing')}</> : t('settings.enterprise.otel.sendTest')}
                </Button>
              )}
            </div>
          </SettingsRow>
          {testMessage && (
            <SettingsRow label="">
              <span className={testMessage.ok ? 'text-label-sm text-success' : 'text-label-sm text-destructive'} data-testid="otel-test-result">{testMessage.text}</span>
            </SettingsRow>
          )}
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
    </SettingsPage>
  )
}
