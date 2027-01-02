/**
 * Two texts of a document compared (SPC-06 step 6), from `specs.versions.compare`'s hunks, in two views: the changed
 * blocks as written, removed ones then added ones, and the Markdown lines side by side (`sideBySideRows`). Changes are
 * marked by more than colour: a `+` or `-` gutter and the words "Added" and "Removed" read out. In a text that was changed, the
 * words that the other one does not have are marked, and underlined, too. Next change and
 * Previous change move the focus to a change (keyboard and pointer); the stats line sums it up.
 */
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import type { VersionCompare, VersionCompareHunk } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { ChangedWords } from '../components/ChangedWords'
import { gutterOf, hunkRows, lineMarks, markedBlocks, statsLine, stepChange, type CompareMode } from './compare-model'
import { useVersionTimes } from './parts'
import { KIND_KEYS } from './history-model'
import { historyStoreFor, setVersionView, versionProblem, type VersionsClient } from './store'

export interface CompareViewProps {
  client: VersionsClient
  orgId: string
  documentId: string
  from: string
  to: string
  /** The view it opens in: lines for source text (an API contract), blocks otherwise. */
  initialMode?: CompareMode
}

export function CompareView({ client, orgId, documentId, from, to, initialMode }: CompareViewProps) {
  const { t } = useTranslation()
  const [state, setState] = useState<{ status: 'loading' } | { status: 'ready'; compare: VersionCompare } | { status: 'error'; error: unknown }>({ status: 'loading' })
  const [round, setRound] = useState(0)
  // The current text goes on changing, and what was typed a moment ago is in it a few seconds later: a compare with it is
  // read again with each revision the history hears of, in place of what shows
  const history = historyStoreFor(client, orgId, documentId)
  const revision = useSyncExternalStore(history.subscribe, history.snapshot, history.snapshot).currentRevision
  const textNow = to === 'current' || from === 'current' ? revision : null
  const asked = useRef('')

  useEffect(() => {
    let live = true
    const question = JSON.stringify([orgId, documentId, from, to, round])
    if (asked.current !== question) setState({ status: 'loading' })
    asked.current = question
    client.call('specs.versions.compare', { params: { orgId, documentId }, query: { from, to } }).then(
      (compare) => live && setState({ status: 'ready', compare }),
      (error) => live && setState((shown) => (shown.status === 'ready' ? shown : { status: 'error', error })),
    )
    return () => {
      live = false
    }
  }, [client, orgId, documentId, from, to, round, textNow])

  const back = () => setVersionView(documentId, { kind: 'live' })
  if (state.status === 'loading') return <SkeletonRows rows={8} label={t('specs.versions.compare.loading')} />
  if (state.status === 'error')
    return (
      <div className="flex flex-col gap-2">
        <SpecsProblemNotice problem={versionProblem(state.error)} onRetry={() => setRound((r) => r + 1)} />
        <SecondaryButton onClick={back}>{t('specs.versions.preview.back')}</SecondaryButton>
      </div>
    )
  return <CompareBody compare={state.compare} onBack={back} initialMode={initialMode} />
}

export interface CompareBodyProps {
  /** Without `from` and `to` when the two texts are no versions of a document: `names` says what they are then. */
  compare: Pick<VersionCompare, 'hunks' | 'stats'> & Partial<Pick<VersionCompare, 'from' | 'to'>>
  onBack(): void
  initialMode?: CompareMode
  names?: { from: string; to: string }
  /** The two texts are two files: the page says which of them each colour is of. */
  files?: boolean
  backLabel?: string
}

/**
 * The compare itself (separate so the view tests render it with `react-dom/server`). `names` and `backLabel` say what
 * the two sides are and where Back goes when they are not versions of the open document (a release's, SCP-4).
 */
export function CompareBody({ compare, onBack, initialMode = 'rendered', names, files = false, backLabel }: CompareBodyProps) {
  const { t } = useTranslation()
  const { dateTime } = useVersionTimes()
  const [mode, setMode] = useState<CompareMode>(initialMode)
  const [chosen, setCurrent] = useState(-1)
  const hunks = useRef<Array<HTMLElement | null>>([])
  const stats = statsLine(compare)
  const count = compare.hunks.length
  const current = chosen < count ? chosen : -1

  const sideName = (side: VersionCompare['from'] | undefined) =>
    !side || side.versionId === null ? t('specs.versions.compare.current') : (side.name ?? t('specs.versions.untitled', { kind: t(KIND_KEYS[side.kind ?? 'auto']), time: side.createdAt ? dateTime(side.createdAt) : '' }))

  const from = names?.from ?? sideName(compare.from)
  const to = names?.to ?? sideName(compare.to)

  const go = (direction: 1 | -1) => {
    const next = stepChange(current, count, direction)
    if (next < 0) return
    setCurrent(next)
    const el = hunks.current[next]
    el?.focus()
    el?.scrollIntoView?.({ block: 'center' })
  }

  return (
    <section className="flex flex-col gap-3" aria-label={t('specs.versions.compare.label', { from, to })} data-version-compare-view="" data-compare-mode={mode}>
      <div className="flex flex-col gap-2 rounded-md border border-accent/40 bg-accent/5 p-3">
        <h2 className="text-label font-medium" data-compare-title="">
          {t('specs.versions.compare.title', { from, to })}
        </h2>
        <p className="text-label-sm" role="status" data-compare-stats="">{t(files && count === 0 ? 'specs.knowledge.copies.same' : stats.key, stats.values)}</p>
        {files && count > 0 && <p className="text-label-sm" data-compare-sides="">{t('specs.knowledge.copies.sides', { from, to })}</p>}
        <div className="flex flex-wrap items-center gap-2">
          <PrimaryButton onClick={onBack} data-version-back="">{backLabel ?? t('specs.versions.preview.back')}</PrimaryButton>
          <div role="radiogroup" aria-label={t('specs.versions.compare.viewLabel')} className="flex gap-1">
            {(['rendered', 'lines'] as const).map((m) => (
              <button
                key={m}
                type="button"
                role="radio"
                aria-checked={mode === m}
                onClick={() => setMode(m)}
                className={`rounded-md border px-2 py-1 text-label-sm ${mode === m ? 'border-accent font-medium' : 'border-border'}`}
                data-compare-mode-option={m}
              >
                {t(m === 'rendered' ? 'specs.versions.compare.rendered' : 'specs.versions.compare.lines')}
              </button>
            ))}
          </div>
          <SecondaryButton onClick={() => go(-1)} disabled={count === 0 || current === 0} data-compare-previous="">{t('specs.versions.compare.previous')}</SecondaryButton>
          <SecondaryButton onClick={() => go(1)} disabled={count === 0 || current === count - 1} data-compare-next="">{t('specs.versions.compare.next')}</SecondaryButton>
          {count > 0 && current >= 0 && <span className="text-label-sm text-foreground/70" data-compare-position="">{t('specs.versions.compare.position', { n: formatNumber(current + 1), count })}</span>}
        </div>
      </div>
      {compare.hunks.map((hunk, i) => (
        <section
          key={i}
          ref={(el) => {
            hunks.current[i] = el
          }}
          tabIndex={-1}
          aria-label={t('specs.versions.compare.change', { n: formatNumber(i + 1), count })}
          className={`rounded-md border p-2 outline-none focus-visible:ring-2 focus-visible:ring-accent ${i === current ? 'border-accent' : 'border-border'}`}
          data-compare-hunk={i}
        >
          <p className="mb-1 text-label-sm text-foreground/70">{t('specs.versions.compare.where', { from: hunk.from.startLine, to: hunk.to.startLine })}</p>
          {mode === 'rendered' ? <RenderedHunk hunk={hunk} /> : <LinesHunk hunk={hunk} />}
        </section>
      ))}
    </section>
  )
}

function Gutter({ change, side }: { change: 'same' | 'added' | 'removed' | 'changed'; side: 'left' | 'right' }) {
  const { t } = useTranslation()
  const g = gutterOf(change, side)
  return (
    <>
      <span aria-hidden="true" className="inline-block w-4 shrink-0 select-none text-center font-mono" data-compare-gutter={g.mark.trim()}>{g.mark}</span>
      {g.labelKey && <span className="sr-only">{t(g.labelKey)} </span>}
    </>
  )
}

export function RenderedHunk({ hunk }: { hunk: VersionCompareHunk }) {
  const blocks = useMemo(() => markedBlocks(hunk), [hunk])
  return (
    <div className="flex flex-col gap-1">
      {blocks.map((block, i) => {
        if (block.change === 'same') {
          return (
            <div key={i} className="flex gap-1 px-1" data-compare-block="same">
              <Gutter change="same" side="right" />
              <p className="min-w-0 flex-1 whitespace-pre-wrap break-words text-label-sm">{block.text}</p>
            </div>
          )
        }
        const Tag = block.change === 'removed' ? 'del' : 'ins'
        return (
          <div key={i} className={`flex gap-1 rounded px-1 ${block.change === 'removed' ? 'bg-destructive/10' : 'bg-accent/10'}`} data-compare-block={block.change}>
            <Gutter change={block.change} side={block.change === 'removed' ? 'left' : 'right'} />
            <Tag className={`min-w-0 flex-1 whitespace-pre-wrap break-words text-label-sm ${block.change === 'removed' ? 'line-through decoration-2' : 'no-underline'}`}>
              {block.parts ? <ChangedWords parts={block.parts} removed={block.change === 'removed'} /> : block.text}
            </Tag>
          </div>
        )
      })}
    </div>
  )
}

function LinesHunk({ hunk }: { hunk: VersionCompareHunk }) {
  const { t } = useTranslation()
  const marks = useMemo(() => lineMarks(hunk), [hunk])
  const words = (row: { no: number; text: string }, side: 'left' | 'right') => {
    const parts = marks[side].get(row.no)
    return parts ? <ChangedWords parts={parts} removed={side === 'left'} /> : row.text
  }
  return (
    <table className="w-full table-fixed border-collapse font-mono text-label-sm" data-compare-lines="">
      {/* a fixed table takes its widths from here, not from the cells below its head */}
      <colgroup>
        <col className="w-14" />
        <col />
        <col className="w-14" />
        <col />
      </colgroup>
      <thead className="sr-only">
        <tr>
          <th scope="col">{t('specs.versions.compare.oldLine')}</th>
          <th scope="col">{t('specs.versions.compare.oldText')}</th>
          <th scope="col">{t('specs.versions.compare.newLine')}</th>
          <th scope="col">{t('specs.versions.compare.newText')}</th>
        </tr>
      </thead>
      <tbody>
        {hunkRows(hunk).map((row, i) => (
          <tr key={i} data-compare-row={row.kind}>
            <td className="pr-1 text-right align-top text-foreground/65">{row.left?.no ?? ''}</td>
            <td className={`align-top ${row.left && row.kind !== 'same' ? 'bg-destructive/10' : ''}`}>
              {row.left && (
                <span className="flex gap-1">
                  <Gutter change={row.kind === 'added' ? 'same' : row.kind} side="left" />
                  <span className="min-w-0 flex-1 whitespace-pre-wrap break-words">{row.kind === 'same' ? row.left.text : words(row.left, 'left')}</span>
                </span>
              )}
            </td>
            <td className="pr-1 text-right align-top text-foreground/65">{row.right?.no ?? ''}</td>
            <td className={`align-top ${row.right && row.kind !== 'same' ? 'bg-accent/10' : ''}`}>
              {row.right && (
                <span className="flex gap-1">
                  <Gutter change={row.kind === 'removed' ? 'same' : row.kind} side="right" />
                  <span className="min-w-0 flex-1 whitespace-pre-wrap break-words">{row.kind === 'same' ? row.right.text : words(row.right, 'right')}</span>
                </span>
              )}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}
