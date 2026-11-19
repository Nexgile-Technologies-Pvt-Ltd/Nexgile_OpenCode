/**
 * MarkdownInlineVisualBlock: a short visual inside a reply (ART-48, #281), from a ```chart,
 * ```table or ```timeline fence whose body is one JSON object (`parseInlineVisualResult`, ported
 * from the Coding Agent's AR-14). Drawn in the message, sized to it, in the app's tokens so light
 * and dark both read. A chart is drawn by the shared chart renderer (ART-34) with hover values.
 *
 * **Save as artifact** sits on the block's header where the surface can keep a visual
 * (`InlineVisualHostContext`): chart → data artifact, table → sheet, timeline → doc. The host
 * keys a save by chat and visual, so saving the same visual again makes a new version of the
 * same artifact. A block that is not a visual in its form shows the error over its source.
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { BarChart3, BookmarkPlus, Check, ListOrdered, Table2 } from 'lucide-react'
import {
  canonicalInlineVisual,
  inlineChartToChartSpec,
  inlineVisualTitle,
  parseInlineVisualResult,
  type InlineTable,
  type InlineTimeline,
  type InlineVisual,
  type InlineVisualKind,
} from '@nexgile/shared/artifact-types/inline-visual'
import { cn } from '../../lib/utils'
import { CodeBlock } from './CodeBlock'
import { PreviewBlockAction, PreviewBlockError, PreviewBlockFrame, PreviewBlockHeader } from './PreviewBlockChrome'
import { ArtifactChart, useDocumentScheme } from '../charts'

/** What a save answers: the artifact and the version this save made. */
export interface InlineVisualSaved {
  artifactId: string
  version: number
}

/** Where a reply's visuals can be kept. Without it the block has no Save button. */
export interface InlineVisualHost {
  /** Saves the block's source as an artifact (the host parses it again); the same `key` updates the same artifact. */
  save: (request: { kind: InlineVisualKind; source: string; key: string; title?: string }) => Promise<InlineVisualSaved>
  /** Opens a saved artifact. */
  open?: (artifactId: string) => void
}

export const InlineVisualHostContext = React.createContext<InlineVisualHost | null>(null)

const ICONS: Record<InlineVisualKind, React.ReactNode> = {
  chart: <BarChart3 />,
  table: <Table2 />,
  timeline: <ListOrdered />,
}

/** A short, stable key for one visual: the same data with other spacing is the same visual. */
export function inlineVisualKey(visual: InlineVisual): string {
  const text = canonicalInlineVisual(visual)
  let hash = 2166136261
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return `${visual.kind}-${(hash >>> 0).toString(36)}`
}

function TableView({ table }: { table: InlineTable }) {
  return (
    <div className="max-w-full overflow-x-auto" data-testid="inline-table">
      <table className="w-max min-w-full border-collapse text-[13px]">
        <thead>
          <tr>
            {table.columns.map((column, n) => (
              <th key={n} scope="col" className="border-b border-subtle px-3 py-1.5 text-left font-medium text-secondary">
                {column}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {table.rows.map((row, r) => (
            <tr key={r} className="border-b border-subtle last:border-b-0">
              {table.columns.map((_, n) => {
                const cell = row[n]
                const isNumber = typeof cell === 'number'
                const oneWord = typeof cell === 'string' && cell.length > 0 && !/\s/.test(cell)
                return (
                  <td key={n} className={cn('px-3 py-1.5 align-top text-foreground', isNumber && 'text-right tabular-nums', oneWord && 'whitespace-nowrap')}>
                    {cell === null || cell === undefined ? '' : String(cell)}
                  </td>
                )
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

const TONE_DOT: Record<string, string> = {
  good: 'bg-success',
  warn: 'bg-info',
  bad: 'bg-destructive',
  info: 'bg-accent',
}

function TimelineView({ timeline }: { timeline: InlineTimeline }) {
  const { t } = useTranslation()
  return (
    <ol className="m-0 flex max-w-[640px] list-none flex-col p-0" data-testid="inline-timeline">
      {timeline.items.map((item, n) => (
        <li key={n} className="relative flex gap-3 pb-3 last:pb-0" data-tone={item.tone}>
          {/* The rail: a dot per event, joined by a line down to the next one */}
          <span aria-hidden className="relative flex w-3 shrink-0 justify-center">
            <span className={cn('mt-1.5 size-2.5 rounded-full ring-2 ring-[var(--background)]', item.tone ? TONE_DOT[item.tone] : 'bg-muted-foreground')} />
            {n < timeline.items.length - 1 && <span className="absolute top-4 bottom-[-6px] w-px bg-separator" />}
          </span>
          <div className="flex min-w-0 flex-col gap-0.5">
            {item.time && <time className="text-[12px] text-tertiary">{item.time}</time>}
            <span className="font-medium wrap-anywhere text-foreground">
              {item.title}
              {item.tone && <span className="sr-only"> ({t(`inlineVisual.tone.${item.tone}`)})</span>}
            </span>
            {item.text && <span className="text-[13px] wrap-anywhere text-secondary">{item.text}</span>}
          </div>
        </li>
      ))}
    </ol>
  )
}

type SaveState = { status: 'idle' } | { status: 'saving' } | { status: 'saved'; saved: InlineVisualSaved } | { status: 'failed' }

function SaveAction({ host, visual, source }: { host: InlineVisualHost; visual: InlineVisual; source: string }) {
  const { t } = useTranslation()
  const [state, setState] = React.useState<SaveState>({ status: 'idle' })
  const key = inlineVisualKey(visual)
  const save = () => {
    setState({ status: 'saving' })
    host.save({ kind: visual.kind, source, key, title: inlineVisualTitle(visual) }).then(
      (saved) => setState({ status: 'saved', saved }),
      () => setState({ status: 'failed' }),
    )
  }
  return (
    <>
      {state.status === 'saved' && (
        <button
          type="button"
          className="mr-1 inline-flex h-6 items-center gap-1 rounded-sm px-1.5 text-[12px] text-success hover:bg-fill-hover"
          data-testid="inline-visual-saved"
          onClick={() => host.open?.(state.saved.artifactId)}
        >
          <Check className="size-3.5" aria-hidden />
          {t('inlineVisual.saved', { version: state.saved.version })}
        </button>
      )}
      {state.status === 'failed' && <span className="mr-1 text-[12px] text-destructive">{t('inlineVisual.saveFailed')}</span>}
      <PreviewBlockAction
        aria-label={t('inlineVisual.save')}
        data-testid="inline-visual-save"
        disabled={state.status === 'saving'}
        icon={<BookmarkPlus />}
        onClick={save}
      />
    </>
  )
}

/** A chart fence drawn by the shared chart renderer: hover values, legend toggles, View data, in the app's light or dark. */
function InlineChart({ chart }: { chart: Extract<InlineVisual, { kind: 'chart' }>['chart'] }) {
  const scheme = useDocumentScheme()
  const spec = React.useMemo(() => inlineChartToChartSpec(chart), [chart])
  return (
    <div data-testid="inline-chart" data-chart-kind={spec.kind}>
      <ArtifactChart spec={spec} scheme={scheme} height={240} />
    </div>
  )
}

export interface MarkdownInlineVisualBlockProps {
  kind: InlineVisualKind
  code: string
  className?: string
}

export function MarkdownInlineVisualBlock({ kind, code, className }: MarkdownInlineVisualBlockProps) {
  const { t } = useTranslation()
  const host = React.useContext(InlineVisualHostContext)
  const parsed = React.useMemo(() => parseInlineVisualResult(kind, code), [kind, code])

  if (!parsed.ok) {
    return (
      <div className={className} data-testid="inline-visual-error" data-kind={kind}>
        <PreviewBlockFrame>
          <PreviewBlockHeader icon={ICONS[kind]} title={t(`inlineVisual.kind.${kind}`)} />
          <PreviewBlockError className="justify-start py-3">{t('inlineVisual.invalid', { kind, message: parsed.error })}</PreviewBlockError>
        </PreviewBlockFrame>
        <CodeBlock code={code} language="json" mode="full" className="mt-1" />
      </div>
    )
  }

  const visual = parsed.visual
  const title = inlineVisualTitle(visual) ?? t(`inlineVisual.kind.${kind}`)
  return (
    <figure className={cn('m-0', className)} data-testid="inline-visual" data-kind={kind} aria-label={title}>
      <PreviewBlockFrame>
        <PreviewBlockHeader icon={ICONS[kind]} title={title}>
          {host && <SaveAction host={host} visual={visual} source={code} />}
        </PreviewBlockHeader>
        <div className="bg-background p-3">
          {visual.kind === 'chart' ? (
            <InlineChart chart={visual.chart} />
          ) : visual.kind === 'table' ? (
            <TableView table={visual.table} />
          ) : (
            <TimelineView timeline={visual.timeline} />
          )}
        </div>
      </PreviewBlockFrame>
    </figure>
  )
}
