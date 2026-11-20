/**
 * MarkdownDashboardBlock — renders a ```dashboard code block (ART-34, #267): the `data` artifact's
 * JSON (KPIs, charts, tables; see components/charts/data-artifact.ts and the agent guide
 * resources/docs/data-and-dashboards.md) drawn by the same viewer as a saved data artifact, with
 * the dashboard check's findings under it.
 *
 * Invalid JSON (for example while the block is still streaming) shows the code; a spec error shows
 * the reason so the agent can fix it.
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { LayoutDashboard } from 'lucide-react'
import { CodeBlock } from './CodeBlock'
import { PreviewBlockError, PreviewBlockFrame, PreviewBlockHeader } from './PreviewBlockChrome'
import { DataArtifactRenderer } from '../charts/DataArtifactRenderer'
import { checkDashboard, compileDataArtifact, type CompiledDataArtifact, type DashboardFinding } from '../charts/data-artifact'

class DashboardErrorBoundary extends React.Component<{ children: React.ReactNode; fallback: React.ReactNode }, { hasError: boolean }> {
  state = { hasError: false }
  static getDerivedStateFromError() { return { hasError: true } }
  componentDidCatch(error: Error) {
    console.warn('[MarkdownDashboardBlock] Render failed, falling back to CodeBlock:', error)
  }
  render() {
    return this.state.hasError ? this.props.fallback : this.props.children
  }
}

export interface MarkdownDashboardBlockProps {
  code: string
  className?: string
}

type Parsed =
  | { status: 'invalid-json' }
  | { status: 'error'; message: string }
  | { status: 'ready'; compiled: CompiledDataArtifact; findings: DashboardFinding[] }

export function MarkdownDashboardBlock({ code, className }: MarkdownDashboardBlockProps) {
  const { t } = useTranslation()
  const parsed = React.useMemo<Parsed>(() => {
    let raw: unknown
    try {
      raw = JSON.parse(code)
    } catch {
      return { status: 'invalid-json' }
    }
    try {
      const compiled = compileDataArtifact(raw)
      return { status: 'ready', compiled, findings: checkDashboard(compiled) }
    } catch (error) {
      return { status: 'error', message: error instanceof Error ? error.message : String(error) }
    }
  }, [code])
  const fallback = <CodeBlock code={code} language="json" mode="full" className={className} />

  if (parsed.status === 'invalid-json') return fallback

  return (
    <PreviewBlockFrame className={className} data-testid="dashboard-block">
      <PreviewBlockHeader icon={<LayoutDashboard />} title={parsed.status === 'ready' ? parsed.compiled.title : t('charts.dashboard')} />
      {parsed.status === 'error'
        ? <PreviewBlockError>{t('charts.invalid', { message: parsed.message })}</PreviewBlockError>
        : (
          <DashboardErrorBoundary fallback={fallback}>
            <DataArtifactRenderer content={code} findings={parsed.findings} className="p-3 sm:p-3" />
          </DashboardErrorBoundary>
        )}
    </PreviewBlockFrame>
  )
}
