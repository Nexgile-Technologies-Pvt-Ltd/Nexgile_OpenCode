/**
 * Compare two versions of an artifact (ART-38, #271): any two kept versions, picked in From and
 * To. Text types (doc, code, html, svg, mermaid) show a line diff side by side or inline with the
 * changed lines marked; slides list each slide as same, changed, added or removed; a sheet lists
 * its changed cells; a dashboard its changed tiles and data rows; a whiteboard its added, moved,
 * removed and edited nodes. The comparison itself is `artifactVersionDiff` (shared, unit tested).
 * An app (ART-74, #316) shows its two built pages side by side above the diff of its TSX; each is
 * drawn in the same sandbox and no-network policy as the viewer's static frame, with no live
 * capability bridge: each holds the rows the app keeps now, read-only, as an export does (#550: they
 * are the same local data whichever version draws them), so nothing it does is written.
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft, ArrowLeftRight } from 'lucide-react'
import type { ArtifactConfig, ArtifactVersion } from '@nexgile/core/types'
import { artifactVersionDiff, sideBySideRows, type ArtifactVersionDiff, type DiffLine } from '@nexgile/shared/artifacts/version-diff'
import { withArtifactFramePolicy } from '@nexgile/shared/artifacts/frame-policy'
import type { ArtifactPageResult } from '@nexgile/shared/artifacts/page-types'
import { Button } from '@/components/ui/button'
import { LoadingIndicator } from '@nexgile/ui'
import { IsolatedFrame } from '@nexgile/ui/frames'
import { cn } from '@/lib/utils'

interface ArtifactCompareProps {
  workspaceId: string
  artifact: ArtifactConfig
  versions: readonly ArtifactVersion[]
  from: number
  to: number
  onChange: (pair: { from: number; to: number }) => void
  onBack: () => void
  /** The artifact's own theme (an app's previews are drawn in it). */
  theme?: 'light' | 'dark'
}

type Loaded = { key: string; diff: ArtifactVersionDiff } | { key: string; error: number }

export function ArtifactCompare({ workspaceId, artifact, versions, from, to, onChange, onBack, theme = 'light' }: ArtifactCompareProps) {
  const { t } = useTranslation()
  const [mode, setMode] = React.useState<'split' | 'inline'>('split')
  const [loaded, setLoaded] = React.useState<Loaded | null>(null)
  const key = `${artifact.id}:${from}:${to}`

  React.useEffect(() => {
    let stale = false
    const read = async (n: number) => {
      const result = await window.electronAPI.getArtifactVersion(workspaceId, artifact.id, n)
      if ('error' in result) throw n
      return result.content
    }
    Promise.all([read(from), read(to)])
      .then(([before, after]) => { if (!stale) setLoaded({ key, diff: artifactVersionDiff(artifact.type, before, after) }) })
      .catch((n: unknown) => { if (!stale) setLoaded({ key, error: typeof n === 'number' ? n : from }) })
    return () => { stale = true }
  }, [workspaceId, artifact.id, artifact.type, from, to, key])

  const chooseMode = setMode

  // An app's previews run out of process: the main process answers their prefers-color-scheme, as for the viewer's frame
  const previews = artifact.type === 'app'
  React.useEffect(() => {
    if (!previews) return
    void window.electronAPI.setArtifactFrameTheme?.(theme)?.catch(() => {})
    return () => { void window.electronAPI.setArtifactFrameTheme?.(null)?.catch(() => {}) }
  }, [previews, theme])

  const readable = [...versions].filter(v => !v.unreadable).sort((a, b) => a.n - b.n)
  const current = loaded?.key === key ? loaded : null

  return (
    <section
      aria-label={t('artifacts.compare.label', { from, to })}
      className="flex h-full w-full flex-col gap-2 py-2"
      data-testid="artifact-compare"
      data-from={from}
      data-to={to}
    >
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="ghost" className="h-7 px-2 text-label-sm" onClick={onBack}>
          <ArrowLeft className="size-3.5" aria-hidden /> {t('artifacts.compare.back')}
        </Button>
        <VersionSelect label={t('artifacts.compare.from')} value={from} versions={readable} onChange={n => onChange({ from: n, to })} />
        <button
          type="button"
          aria-label={t('artifacts.compare.swap')}
          title={t('artifacts.compare.swap')}
          onClick={() => onChange({ from: to, to: from })}
          className="inline-flex size-7 items-center justify-center rounded-md text-secondary hover:bg-fill-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <ArrowLeftRight className="size-3.5" aria-hidden />
        </button>
        <VersionSelect label={t('artifacts.compare.to')} value={to} versions={readable} onChange={n => onChange({ from, to: n })} />
        {current && 'diff' in current && current.diff.kind === 'text' && (
          <div role="radiogroup" aria-label={t('artifacts.compare.layout')} className="ml-auto flex items-center gap-0.5">
            {(['split', 'inline'] as const).map(id => (
              <button
                key={id}
                type="button"
                role="radio"
                aria-checked={mode === id}
                onClick={() => chooseMode(id)}
                className={cn(
                  'h-7 rounded-md px-2.5 text-label-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                  mode === id ? 'bg-foreground/8 font-medium text-foreground' : 'text-secondary hover:text-foreground',
                )}
              >
                {id === 'split' ? t('artifacts.compare.sideBySide') : t('artifacts.compare.inline')}
              </button>
            ))}
          </div>
        )}
      </div>

      {artifact.type === 'app' && (
        <div className="grid shrink-0 grid-cols-1 gap-2 md:grid-cols-2" data-testid="artifact-compare-previews">
          <AppVersionPreview workspaceId={workspaceId} artifactId={artifact.id} name={artifact.name} n={from} side="from" theme={theme} />
          <AppVersionPreview workspaceId={workspaceId} artifactId={artifact.id} name={artifact.name} n={to} side="to" theme={theme} />
        </div>
      )}

      {/* Scrolls on its own (an app's previews take room above it), so it takes focus for the keyboard */}
      <div
        className="min-h-0 flex-1 overflow-auto rounded-lg border border-subtle bg-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        data-testid="artifact-compare-body"
        role="region"
        aria-label={t('artifacts.compare.changes')}
        tabIndex={0}
      >
        {!current ? (
          <div className="flex h-32 items-center justify-center"><LoadingIndicator label={t('common.loading')} /></div>
        ) : 'error' in current ? (
          <p className="p-4 text-label text-destructive" role="alert">{t('artifacts.compare.unreadable', { n: current.error })}</p>
        ) : current.diff.changed === 0 ? (
          <p className="p-4 text-label text-tertiary" data-testid="artifact-compare-same">{t('artifacts.compare.same', { from, to })}</p>
        ) : (
          <>
            <p className="sr-only" role="status">{t('artifacts.compare.summary', { count: current.diff.changed })}</p>
            <DiffBody diff={current.diff} mode={mode} />
          </>
        )}
      </div>
    </section>
  )
}

/**
 * One version's built page (ART-74): read with `artifacts:getPage` (built again when missing) with
 * the rows the app keeps now, read-only (#550), drawn in a sandboxed frame with the viewer's
 * no-network policy and no live capability bridge.
 */
function AppVersionPreview({ workspaceId, artifactId, name, n, side, theme }: { workspaceId: string; artifactId: string; name: string; n: number; side: 'from' | 'to'; theme: 'light' | 'dark' }) {
  const { t } = useTranslation()
  const key = `${artifactId}:${n}`
  const [page, setPage] = React.useState<{ key: string; html?: string; rows?: number; error?: string } | null>(null)
  React.useEffect(() => {
    if (!workspaceId) return
    let stale = false
    window.electronAPI
      .getArtifactPage(workspaceId, artifactId, n, { rows: 'kept' })
      .then((result: ArtifactPageResult) => { if (!stale) setPage(result.ok ? { key, html: result.html, rows: result.keptRows ?? 0 } : { key, error: result.error }) })
      .catch((error: unknown) => { if (!stale) setPage({ key, error: error instanceof Error ? error.message : String(error) }) })
    return () => { stale = true }
  }, [workspaceId, artifactId, n, key])
  const shown = page?.key === key ? page : null
  const doc = React.useMemo(() => (shown?.html === undefined ? null : withArtifactFramePolicy(shown.html)), [shown?.html])
  const label = t('artifacts.compare.preview', { n })
  return (
    <figure
      className="flex min-w-0 flex-col overflow-hidden rounded-lg border border-subtle bg-background"
      data-testid={`artifact-compare-preview-${side}`}
      data-version={n}
      data-state={!shown ? 'loading' : doc ? 'ready' : 'failed'}
    >
      <figcaption className="border-b border-subtle px-3 py-1.5 text-label-sm text-secondary">
        {label}
        {(shown?.rows ?? 0) > 0 && <span className="text-tertiary" data-testid={`artifact-compare-rows-${side}`}>{` · ${t('artifacts.compare.previewRows', { count: shown!.rows })}`}</span>}
      </figcaption>
      <div className="h-72 min-h-0" data-art-theme={theme}>
        {!shown ? (
          <div className="flex h-full items-center justify-center"><LoadingIndicator label={t('common.loading')} /></div>
        ) : doc ? (
          <IsolatedFrame
            title={t('artifacts.compare.previewFrame', { name, n })}
            sandbox="allow-scripts allow-forms"
            scripts
            component="ArtifactCompare"
            referrerPolicy="no-referrer"
            html={doc}
            className="block h-full w-full border-0"
            data-theme={theme}
            data-art-theme={theme}
            style={{ colorScheme: theme, background: 'var(--art-paper)' }}
          />
        ) : (
          <p className="p-3 text-label-sm text-destructive" role="alert">{t('artifacts.compare.previewFailed', { n })}</p>
        )}
      </div>
    </figure>
  )
}

function VersionSelect({ label, value, versions, onChange }: { label: string; value: number; versions: readonly ArtifactVersion[]; onChange: (n: number) => void }) {
  const id = React.useId()
  return (
    <span className="inline-flex items-center gap-1.5 text-label-sm text-secondary">
      <label htmlFor={id}>{label}</label>
      <select
        id={id}
        value={value}
        onChange={e => onChange(Number(e.target.value))}
        className="h-7 rounded-md border border-[color:var(--border-control)] bg-background px-1.5 text-label-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        {versions.map(v => <option key={v.n} value={v.n}>v{v.n}</option>)}
      </select>
    </span>
  )
}

const LINE_TONE: Record<DiffLine['kind'], string> = {
  same: '',
  added: 'bg-success/10',
  removed: 'bg-destructive/10',
}
const MARK: Record<DiffLine['kind'], string> = { same: ' ', added: '+', removed: '−' }

function DiffBody({ diff, mode }: { diff: ArtifactVersionDiff; mode: 'split' | 'inline' }) {
  const { t } = useTranslation()
  switch (diff.kind) {
    case 'text':
      return mode === 'inline' ? <InlineDiff lines={diff.lines} /> : <SplitDiff lines={diff.lines} />
    case 'slides':
      return (
        <ChangeList
          testId="artifact-compare-slides"
          items={diff.slides.map(s => ({ key: `${s.status}-${s.index}`, status: s.status, text: t('artifacts.compare.slide', { n: s.index, title: s.title }) }))}
        />
      )
    case 'sheet':
      return (
        <table className="w-full text-label-sm" data-testid="artifact-compare-cells">
          <thead>
            <tr className="text-left text-tertiary">
              <th scope="col" className="px-3 py-1.5 font-normal">{t('artifacts.compare.cell')}</th>
              <th scope="col" className="px-3 py-1.5 font-normal">{t('artifacts.compare.before')}</th>
              <th scope="col" className="px-3 py-1.5 font-normal">{t('artifacts.compare.after')}</th>
            </tr>
          </thead>
          <tbody>
            {diff.cells.map(c => (
              <tr key={`${c.sheet}!${c.cell}`} data-status={c.status} className="border-t border-subtle">
                <td className="px-3 py-1 font-mono">{c.sheet}!{c.cell}</td>
                <td className={cn('px-3 py-1 font-mono', c.before !== undefined && 'bg-destructive/10')}>{c.before ?? ''}</td>
                <td className={cn('px-3 py-1 font-mono', c.after !== undefined && 'bg-success/10')}>{c.after ?? ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )
    case 'data':
      return (
        <div className="flex flex-col gap-3 p-1">
          <ChangeList
            testId="artifact-compare-tiles"
            items={diff.tiles.map(tile => ({ key: `${tile.status}-${tile.index}`, status: tile.status, text: tile.label }))}
          />
          {diff.rows.length > 0 && (
            <ChangeList
              testId="artifact-compare-rows"
              items={diff.rows.map((row, i) => ({ key: `${row.table}-${row.status}-${row.row}-${i}`, status: row.status, text: `${row.table} · ${t('artifacts.compare.row', { n: row.row })}: ${row.cells.join(' | ')}` }))}
            />
          )}
        </div>
      )
    case 'whiteboard':
      return (
        <ChangeList
          testId="artifact-compare-nodes"
          items={[
            ...diff.nodes.map(n => ({ key: `n-${n.status}-${n.id}`, status: n.status, text: n.label })),
            ...diff.edges.map((e, i) => ({ key: `e-${e.status}-${e.id}-${i}`, status: e.status, text: e.label })),
          ]}
        />
      )
  }
}

const STATUS_TONE: Record<string, string> = {
  same: 'text-tertiary',
  changed: 'bg-info/10',
  edited: 'bg-info/10',
  moved: 'bg-info/10',
  added: 'bg-success/10',
  removed: 'bg-destructive/10',
}

function ChangeList({ items, testId }: { items: Array<{ key: string; status: string; text: string }>; testId: string }) {
  const { t } = useTranslation()
  return (
    <ul className="flex flex-col gap-0.5 p-1" data-testid={testId}>
      {items.map(item => (
        <li key={item.key} data-status={item.status} className={cn('flex items-center gap-2 rounded-md px-2 py-1 text-label-sm', STATUS_TONE[item.status])}>
          <span className="w-20 shrink-0 text-secondary">{t(`artifacts.compare.status.${item.status}`)}</span>
          <span className="min-w-0 flex-1 truncate text-foreground">{item.text}</span>
        </li>
      ))}
    </ul>
  )
}

function InlineDiff({ lines }: { lines: readonly DiffLine[] }) {
  const { t } = useTranslation()
  return (
    <table className="w-full border-collapse font-mono text-label-sm" data-testid="artifact-compare-inline">
      <tbody>
        {lines.map((line, i) => (
          <tr key={i} data-kind={line.kind} className={LINE_TONE[line.kind]}>
            <td className="w-10 select-none px-2 text-right text-tertiary tabular-nums">{line.oldNo ?? ''}</td>
            <td className="w-10 select-none px-2 text-right text-tertiary tabular-nums">{line.newNo ?? ''}</td>
            <td className="w-4 select-none text-secondary">
              <span aria-hidden>{MARK[line.kind]}</span>
              {line.kind !== 'same' && <span className="sr-only">{t(`artifacts.compare.status.${line.kind}`)}</span>}
            </td>
            <td className="whitespace-pre-wrap break-words pr-3 text-foreground">{line.text || ' '}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

function SplitDiff({ lines }: { lines: readonly DiffLine[] }) {
  const { t } = useTranslation()
  const rows = React.useMemo(() => sideBySideRows(lines), [lines])
  return (
    <table className="w-full table-fixed border-collapse font-mono text-label-sm" data-testid="artifact-compare-split">
      <colgroup>
        <col className="w-12" />
        <col />
        <col className="w-12" />
        <col />
      </colgroup>
      <thead className="sr-only">
        <tr>
          <th scope="col">{t('artifacts.compare.line')}</th>
          <th scope="col">{t('artifacts.compare.before')}</th>
          <th scope="col">{t('artifacts.compare.line')}</th>
          <th scope="col">{t('artifacts.compare.after')}</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row, i) => (
          <tr key={i} data-kind={row.kind}>
            <td className="w-10 select-none px-2 text-right align-top text-tertiary tabular-nums">{row.left?.no ?? ''}</td>
            <td className={cn('whitespace-pre-wrap break-words border-r border-subtle pr-3 align-top text-foreground', row.left && row.kind !== 'same' && 'bg-destructive/10')}>
              {row.left?.text ?? ''}
            </td>
            <td className="w-10 select-none px-2 text-right align-top text-tertiary tabular-nums">{row.right?.no ?? ''}</td>
            <td className={cn('whitespace-pre-wrap break-words pr-3 align-top text-foreground', row.right && row.kind !== 'same' && 'bg-success/10')}>
              {row.right?.text ?? ''}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}
