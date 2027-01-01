/**
 * OutputSettingsPage — the Output panel (#87, KR-117 / KR-133).
 *
 * One channel at a time, like an IDE's Output view:
 * - MCP servers: connection lifecycle, failed tool calls and every stderr line
 *   of local (stdio) servers, per source.
 * - Hooks: each automation / hook run (prompt, webhook, script) and its result.
 *
 * Lines arrive live (output:appended). Below the log: the log folders (Open),
 * the log files with their sizes, and "Export logs", which writes a debug zip
 * to Downloads. Opened from View/Help → Output (⌘⇧U / Ctrl+Shift+U), the
 * sidebar's More menu and the Settings navigator.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Copy, Download, FolderOpen, Trash2 } from 'lucide-react'
import type { OutputLogChannel, OutputLogEntry } from '@nexgile/shared/output-logs'
import type { LogsInfo } from '../../../shared/types'
import { HeaderMenu } from '@/components/ui/HeaderMenu'
import { Button } from '@/components/ui/button'
import { routes } from '@/lib/navigate'
import { cn } from '@/lib/utils'
import { useHostCapabilities } from '@/host'
import type { DetailsPageMeta } from '@/lib/navigation-registry'
import {
  SettingsPage,
  SettingsSection,
  SettingsCard,
  SettingsRow,
  SettingsSegmentedControl,
} from '@/components/settings'
import {
  filterOutputLines,
  formatBytes,
  formatOutputLine,
  formatOutputTime,
  mergeOutputLines,
  outputSources,
} from './output-panel'

export const meta: DetailsPageMeta = {
  navigator: 'settings',
  slug: 'output',
}

const LEVEL_CLASS: Record<OutputLogEntry['level'], string> = {
  debug: 'text-tertiary',
  info: 'text-secondary',
  warn: 'text-info',
  error: 'text-destructive',
}

export default function OutputSettingsPage() {
  const { t } = useTranslation()
  const [channel, setChannel] = useState<OutputLogChannel>('mcp')
  const [lines, setLines] = useState<Record<OutputLogChannel, OutputLogEntry[]>>({ mcp: [], hooks: [] })
  const [loaded, setLoaded] = useState(false)
  const [source, setSource] = useState('')
  const [query, setQuery] = useState('')
  const [problemsOnly, setProblemsOnly] = useState(false)
  const [logsInfo, setLogsInfo] = useState<LogsInfo | null>(null)
  const [exporting, setExporting] = useState(false)
  const [exportError, setExportError] = useState<string | null>(null)
  const logRef = useRef<HTMLDivElement>(null)
  const stickToBottom = useRef(true)
  // The log files are the computer's: a browser (WEB-12) has no folders to list, open or export from
  const { isMethodAvailable } = useHostCapabilities()
  const canListLogFiles = isMethodAvailable('getLogsInfo')
  const canExportLogs = isMethodAvailable('exportLogs')
  const canOpenLogsFolder = isMethodAvailable('openLogsFolder')

  // Initial load of both channels, then live lines
  useEffect(() => {
    let cancelled = false
    Promise.all([
      window.electronAPI.listOutputLogs('mcp'),
      window.electronAPI.listOutputLogs('hooks'),
    ]).then(([mcp, hooks]) => {
      if (cancelled) return
      setLines(prev => ({ mcp: mergeOutputLines(mcp, prev.mcp), hooks: mergeOutputLines(hooks, prev.hooks) }))
      setLoaded(true)
    }).catch(error => {
      console.error('[Output] Failed to load logs:', error)
      setLoaded(true)
    })
    const unsubscribe = window.electronAPI.onOutputLogsAppended(entries => {
      setLines(prev => ({
        mcp: mergeOutputLines(prev.mcp, entries.filter(e => e.channel === 'mcp')),
        hooks: mergeOutputLines(prev.hooks, entries.filter(e => e.channel === 'hooks')),
      }))
    })
    return () => {
      cancelled = true
      unsubscribe()
    }
  }, [])

  const refreshLogsInfo = useCallback(() => {
    if (!canListLogFiles) return
    window.electronAPI.getLogsInfo().then(setLogsInfo).catch(error => console.error('[Output] Failed to read log folders:', error))
  }, [canListLogFiles])
  useEffect(refreshLogsInfo, [refreshLogsInfo])

  // Source filter resets when switching channels
  useEffect(() => setSource(''), [channel])

  const channelLines = lines[channel]
  const sources = useMemo(() => outputSources(channelLines), [channelLines])
  const visible = useMemo(
    () => filterOutputLines(channelLines, { source, query, problemsOnly }),
    [channelLines, source, query, problemsOnly],
  )

  // Follow new lines while the view is scrolled to the bottom
  useEffect(() => {
    const el = logRef.current
    if (el && stickToBottom.current) el.scrollTop = el.scrollHeight
  }, [visible.length, channel])

  const handleScroll = useCallback(() => {
    const el = logRef.current
    if (!el) return
    stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24
  }, [])

  const handleCopy = useCallback(async () => {
    await navigator.clipboard.writeText(visible.map(formatOutputLine).join('\n'))
    toast.success(t('settings.output.copied', { count: visible.length }))
  }, [visible, t])

  const handleClear = useCallback(async () => {
    await window.electronAPI.clearOutputLogs(channel)
    setLines(prev => ({ ...prev, [channel]: [] }))
    refreshLogsInfo()
  }, [channel, refreshLogsInfo])

  const handleExport = useCallback(async () => {
    setExporting(true)
    setExportError(null)
    try {
      const result = await window.electronAPI.exportLogs()
      toast.success(t('settings.output.exported'), {
        description: result.path,
        action: { label: t('settings.output.showInFolder'), onClick: () => window.electronAPI.showInFolder(result.path) },
      })
      refreshLogsInfo()
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      toast.error(t('settings.output.exportFailed'), { description: message })
      // A toast goes away after a few seconds; the row keeps saying why until the next attempt
      setExportError(message)
    } finally {
      setExporting(false)
    }
  }, [t, refreshLogsInfo])

  const handleOpenFolder = useCallback(async (which: 'app' | 'nexgile') => {
    try {
      await window.electronAPI.openLogsFolder(which)
    } catch (error) {
      toast.error(t('settings.output.openFolderFailed'), { description: error instanceof Error ? error.message : String(error) })
    }
  }, [t])

  return (
    <SettingsPage
      title={t('settings.output.title')}
      description={t('settings.output.description')}
      actions={<HeaderMenu route={routes.view.settings('output')} />}
    >
      <SettingsSection title={t('settings.output.logs')}>
        <div className="flex flex-wrap items-center gap-2 mb-2">
          <SettingsSegmentedControl<OutputLogChannel>
            aria-label={t('settings.output.channel')}
            value={channel}
            onValueChange={setChannel}
            size="sm"
            options={[
              { value: 'mcp', label: t('settings.output.channelMcp') },
              { value: 'hooks', label: t('settings.output.channelHooks') },
            ]}
          />
          <select
            aria-label={t('settings.output.source')}
            className="h-control-sm rounded-sm border border-[color:var(--border-control)] bg-raised px-2 text-label-sm text-foreground"
            value={source}
            onChange={e => setSource(e.target.value)}
          >
            <option value="">{t('settings.output.allSources')}</option>
            {sources.map(s => <option key={s} value={s}>{s}</option>)}
          </select>
          <input
            type="search"
            aria-label={t('settings.output.filter')}
            placeholder={t('settings.output.filter')}
            className="h-control-sm min-w-32 flex-1 rounded-sm border border-[color:var(--border-control)] bg-raised px-2 text-label-sm text-foreground placeholder:text-tertiary"
            value={query}
            onChange={e => setQuery(e.target.value)}
          />
          <label className="flex items-center gap-1 text-label-sm text-secondary select-none">
            <input type="checkbox" checked={problemsOnly} onChange={e => setProblemsOnly(e.target.checked)} />
            {t('settings.output.problemsOnly')}
          </label>
          <Button variant="ghost" size="sm" onClick={handleCopy} disabled={visible.length === 0}>
            <Copy />
            {t('settings.output.copy')}
          </Button>
          <Button variant="ghost" size="sm" onClick={handleClear} disabled={channelLines.length === 0}>
            <Trash2 />
            {t('settings.output.clear')}
          </Button>
        </div>
        <div
          ref={logRef}
          onScroll={handleScroll}
          role="log"
          aria-label={t('settings.output.logOf', { channel: channel === 'mcp' ? t('settings.output.channelMcp') : t('settings.output.channelHooks') })}
          aria-live="polite"
          className="h-[360px] overflow-auto rounded-md bg-raised shadow-elev-1 p-2 font-mono text-[0.71875rem] leading-[1.125rem] select-text"
        >
          {visible.length === 0 ? (
            <p className="pane-empty min-h-full p-2 text-secondary font-sans text-label">
              {!loaded
                ? t('common.loading')
                : channelLines.length === 0
                  ? (channel === 'mcp' ? t('settings.output.emptyMcp') : t('settings.output.emptyHooks'))
                  : t('settings.output.noMatches')}
            </p>
          ) : (
            visible.map(line => (
              <div key={line.seq} className="whitespace-pre-wrap break-words" data-level={line.level}>
                <span className="text-tertiary">{formatOutputTime(line.ts)}</span>{' '}
                <span className={cn('uppercase', LEVEL_CLASS[line.level])}>{line.level.padEnd(5, ' ')}</span>{' '}
                <span className="text-accent">[{line.source}]</span>{' '}
                <span className={line.level === 'error' ? 'text-destructive' : 'text-foreground'}>{line.message}</span>
              </div>
            ))
          )}
        </div>
      </SettingsSection>

      {(canListLogFiles || canExportLogs) && (
        <SettingsSection title={t('settings.output.logFiles')} description={t('settings.output.logFilesDesc')}>
          <SettingsCard>
            {canExportLogs && (
              <SettingsRow
                label={t('settings.output.exportLogs')}
                description={exportError
                  ? <span className="text-destructive" role="alert" data-testid="export-logs-error">{t('settings.output.exportFailed')}: {exportError}</span>
                  : t('settings.output.exportLogsDesc')}
                action={
                  <Button variant="secondary" size="sm" onClick={handleExport} disabled={exporting}>
                    <Download />
                    {exporting ? t('settings.output.exporting') : t('settings.output.exportLogs')}
                  </Button>
                }
              />
            )}
            {canListLogFiles && (
              <SettingsRow
                label={t('settings.output.nexgileLogsFolder')}
                description={<span className="font-mono break-all">{logsInfo?.logsFolder ?? '…'}</span>}
                action={canOpenLogsFolder ? (
                  <Button variant="ghost" size="sm" onClick={() => handleOpenFolder('nexgile')} aria-label={t('settings.output.openNexgileLogsFolder')}>
                    <FolderOpen />
                    {t('settings.output.open')}
                  </Button>
                ) : undefined}
              />
            )}
            {logsInfo?.appLogsFolder && logsInfo.appLogsFolder !== logsInfo.logsFolder && (
              <SettingsRow
                label={t('settings.output.appLogsFolder')}
                description={<span className="font-mono break-all">{logsInfo.appLogsFolder}</span>}
                action={canOpenLogsFolder ? (
                  <Button variant="ghost" size="sm" onClick={() => handleOpenFolder('app')} aria-label={t('settings.output.openAppLogsFolder')}>
                    <FolderOpen />
                    {t('settings.output.open')}
                  </Button>
                ) : undefined}
              />
            )}
            {logsInfo && logsInfo.files.length > 0 && (
              <SettingsRow
                label={t('settings.output.files', { count: logsInfo.files.length })}
                description={
                  <ul className="mt-1 space-y-0.5 font-mono text-[0.71875rem]">
                    {logsInfo.files.map(file => (
                      <li key={file.path} className="flex gap-2">
                        <span className="truncate">{file.name}</span>
                        <span className="ml-auto text-tertiary shrink-0">{formatBytes(file.bytes)}</span>
                      </li>
                    ))}
                  </ul>
                }
              />
            )}
          </SettingsCard>
        </SettingsSection>
      )}
    </SettingsPage>
  )
}
