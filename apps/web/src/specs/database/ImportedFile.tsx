/**
 * One file of an imported database (DBR-1.2) or of uploaded code (RPO-17), read only: as it was imported, at the version of the address
 * (`?file=…&commit=…`), the lines of its fragment (`#L5-L9`) marked and in view. A link of a document, of an answer or of
 * a rule's evidence opens here.
 *
 * With `&before=<commit>` the page shows what changed in the file since that version instead.
 *
 * The numbers and the code are one text each beside each other, not an element per line: a file may have 30,000 lines. The
 * code is text, never HTML.
 */
import { useCallback, useEffect, useMemo, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import type { CodeImport } from '@nexgile/platform-client'
import { ArrowLeft } from 'lucide-react'
import { formatBytes, formatNumber } from '../../format'
import { useShellHash } from '../../shell/router'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { SPECS_PANEL } from '../components/SpecsScreen'
import { useQuietRead } from '../feature-rules/useQuietRead'
import type { ImportedFilePlace } from '../paths'
import { changedLines, importProblem, linesOfHash } from './model'
import type { ImportsClient } from './parts'

/** Of a line of the code, in pixels: the marked lines are placed by it. */
const LINE = 20
const LINK = 'font-medium text-accent underline underline-offset-4'

export function ImportedCode({ text, marked, truncated = false }: { text: string; marked: { from: number; to: number } | null; truncated?: boolean }) {
  const { t } = useTranslation()
  const mark = useRef<HTMLDivElement>(null)
  const lines = useMemo(() => {
    const all = text.replace(/\r\n?/g, '\n')
    return { code: all, count: all.split('\n').length - (all.endsWith('\n') ? 1 : 0) }
  }, [text])
  const numbers = useMemo(() => Array.from({ length: lines.count }, (_, i) => i + 1).join('\n'), [lines.count])
  const from = marked && marked.from <= lines.count ? marked.from : null
  const to = from === null ? null : Math.min(marked!.to, lines.count)
  useEffect(() => {
    if (from !== null) mark.current?.scrollIntoView({ block: 'center' })
  }, [from, to, text])
  return (
    <div className="flex min-w-0 flex-col gap-2">
      {from !== null && <p className="text-label-sm" data-database-marked={`${from}-${to}`}>{from === to ? t('specs.database.file.line', { line: formatNumber(from) }) : t('specs.database.file.lines', { from: formatNumber(from), to: formatNumber(to!) })}</p>}
      {marked && from === null && <p className="text-label-sm" data-database-not-marked={marked.from}>{t(truncated ? 'specs.database.file.lineCut' : 'specs.database.file.lineMissing', { line: formatNumber(marked.from), lines: formatNumber(lines.count) })}</p>}
      <div dir="ltr" className="relative flex min-w-0 overflow-hidden rounded-md border border-border bg-background font-mono text-label-sm" style={{ lineHeight: `${LINE}px` }}>
        {from !== null && <div ref={mark} aria-hidden="true" className="pointer-events-none absolute inset-x-0 border-s-2 border-accent bg-accent/10" style={{ top: (from - 1) * LINE + 8, height: (to! - from + 1) * LINE }} />}
        <pre aria-hidden="true" className="shrink-0 border-e border-border px-2 py-2 text-end text-foreground/65 select-none" style={{ lineHeight: 'inherit' }}>{numbers}</pre>
        {/* the code scrolls sideways, so the keyboard must reach it */}
        <pre tabIndex={0} role="region" aria-label={t('specs.database.file.code')} className="min-w-0 flex-1 overflow-x-auto px-3 py-2 outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-inset" style={{ lineHeight: 'inherit', tabSize: 4 }} data-database-code="">{lines.code}</pre>
      </div>
    </div>
  )
}

/** Rows of a comparison that are shown. */
const ROWS_MAX = 5_000

/** What changed in a file since an earlier version: the changed lines, with a few around them. */
export function ImportedChanges({ before, after }: { before: string; after: string }) {
  const { t } = useTranslation()
  const rows = useMemo(() => changedLines(before, after), [before, after])
  if (rows.every((r) => r === null)) return <p className="text-label-sm" data-database-changes="0">{t('specs.database.file.same')}</p>
  const shown = rows.slice(0, ROWS_MAX)
  return (
    <>
      <div dir="ltr" tabIndex={0} role="region" aria-label={t('specs.database.file.changes')} className="min-w-0 overflow-x-auto rounded-md border border-border bg-background outline-none focus-visible:ring-2 focus-visible:ring-accent" data-database-changes={rows.filter((r) => r && r.kind !== 'same').length}>
        <table className="w-full border-collapse font-mono text-label-sm">
          <tbody>
            {shown.map((r, i) =>
              r === null ? (
                <tr key={i} className="border-y border-border text-foreground/65"><td colSpan={4} className="px-2">…</td></tr>
              ) : (
                <tr key={i} className={r.kind === 'added' ? 'bg-success/10' : r.kind === 'removed' ? 'bg-destructive/10' : ''} data-database-change={r.kind}>
                  <td aria-hidden="true" className="w-px px-2 text-end text-foreground/65 tabular-nums select-none">{r.oldNo ?? ''}</td>
                  <td aria-hidden="true" className="w-px px-2 text-end text-foreground/65 tabular-nums select-none">{r.newNo ?? ''}</td>
                  <td className="w-px px-1 select-none">
                    <span aria-hidden="true">{r.kind === 'added' ? '+' : r.kind === 'removed' ? '-' : ''}</span>
                    {r.kind !== 'same' && <span className="sr-only">{t(r.kind === 'added' ? 'specs.database.file.addedLine' : 'specs.database.file.removedLine')}</span>}
                  </td>
                  <td className="pe-3 whitespace-pre" style={{ tabSize: 4 }}>{r.text}</td>
                </tr>
              ),
            )}
          </tbody>
        </table>
      </div>
      {rows.length > ROWS_MAX && <p className="text-label-sm text-foreground/70">{t('specs.database.file.changesCut', { shown: formatNumber(ROWS_MAX) })}</p>}
    </>
  )
}

/** Where the import's own page is, and a file of it. */
export interface ImportLinks {
  page: string
  /** What the way back is called; an imported database's without it. */
  back?: string
  file(path: string, at?: ImportedFilePlace): string
}

export function ImportedFile({ orgId, projectId, item, links, path, commit, before, client }: { orgId: string; projectId: string; item: CodeImport; links: ImportLinks; path: string; commit: string | null; before: string | null; client: ImportsClient }) {
  const { t } = useTranslation()
  const marked = linesOfHash(useShellHash())
  const read = useCallback(async () => {
    const at = (sha: string | null) => client.call('specs.codeImports.file', { params: { orgId, importId: item.id }, query: { path, ...(sha ? { commit: sha } : {}) } })
    const [file, earlier] = await Promise.all([at(commit), before ? at(before) : null])
    return { ...file, earlier }
  }, [before, client, commit, item.id, orgId, path])
  const { state, reload } = useQuietRead(read, orgId, projectId)
  const problem = state.status === 'error' ? importProblem(state.error) : null
  const newest = item.current?.number ?? null
  return (
    <section aria-labelledby="database-file-title" className={`${SPECS_PANEL} flex min-w-0 flex-col gap-3 p-4 sm:p-5`} data-database-file={path}>
      <ShellLink href={links.page} className="inline-flex w-fit items-center gap-1.5 text-label-sm font-medium text-muted-foreground hover:text-accent">
        <ArrowLeft aria-hidden="true" className="size-4 rtl:rotate-180" />
        {links.back ?? t('specs.database.file.back')}
      </ShellLink>
      <h2 id="database-file-title" className="font-mono text-label-lg font-semibold wrap-anywhere"><bdi>{path}</bdi></h2>
      {state.status === 'loading' && <SkeletonRows rows={4} label={t('specs.database.file.loading')} />}
      {problem && (problem.gone
        ? <p className="text-label-sm" data-database-file-gone="">{t('specs.database.file.gone')}</p>
        : <SpecsProblemNotice problem={problem} onRetry={() => void reload(false)} />)}
      {/* a version that is not kept, or a file that is only in the newest one */}
      {problem?.gone && commit && <ShellLink href={links.file(path)} className={`w-fit text-label-sm ${LINK}`}>{t('specs.database.file.newest')}</ShellLink>}
      {state.status === 'ready' && (
        <>
          <p className="text-label-sm text-foreground/70" data-database-file-version={state.value.version}>
            {t('specs.database.file.facts', { version: formatNumber(state.value.version), size: formatBytes(state.value.sizeBytes) })}
            {newest !== null && state.value.version < newest && (
              <> {t('specs.database.file.older', { version: formatNumber(newest) })} <ShellLink href={links.file(path)} className={LINK} data-database-newest="">{t('specs.database.file.newest')}</ShellLink></>
            )}
          </p>
          {state.value.truncated && <p className="text-label-sm" data-database-truncated="">{t('specs.database.file.truncated', { size: formatBytes(state.value.sizeBytes) })}</p>}
          {state.value.binary || state.value.earlier?.binary
            ? <p className="text-label-sm" data-database-binary="">{t('specs.database.file.binary')}</p>
            : state.value.earlier
            ? (
                <>
                  <p className="text-label-sm">
                    {t('specs.database.file.changedSince', { version: formatNumber(state.value.earlier.version) })}{' '}
                    <ShellLink href={links.file(path, { commit })} className={LINK} data-database-whole="">{t('specs.database.file.whole')}</ShellLink>
                  </p>
                  <ImportedChanges before={state.value.earlier.text} after={state.value.text} />
                </>
              )
            : <ImportedCode text={state.value.text} marked={marked} truncated={state.value.truncated} />}
        </>
      )}
    </section>
  )
}
