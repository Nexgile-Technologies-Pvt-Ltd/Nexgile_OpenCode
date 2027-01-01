/** A comparison as code (STU-7): the files that are different, and the lines of one of them. */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { isNoText } from '@nexgile/agent-spec/files'
import { lookedFor, written } from '@nexgile/agent-spec/signs'
import type { DiffLine } from '@nexgile/shared/artifacts/version-diff'
import { formatNumber } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { ShellLink } from '../../shell/ShellLink'
import { BothFiles } from '../files/NoText'
import { useFindInAddress } from '../find-in-address'
import { useFirstNew } from '../first-new'
import type { StudioClient } from '../home-store'
import { cutLine, filePairs, holdsLine, hunksOf, type FilePair, type Hunk, type Pair, type Place, type Side } from './comparison'
import { FOCUS, Problem, Reading } from './parts'
import { useRead } from './use-read'

const WHAT: Readonly<Record<FilePair['what'], string>> = { new: 'studio.changes.files.new', deleted: 'studio.changes.files.deleted', changed: 'studio.changes.files.changed' }
/** Lines that are drawn at once. */
const LINES = 1_000

const LOOK: Readonly<Record<DiffLine['kind'], { sign: string; look: string; word: string | null }>> = {
  same: { sign: ' ', look: '', word: null },
  added: { sign: '+', look: 'bg-[var(--diff-add)]', word: 'studio.changes.text.came' },
  removed: { sign: '−', look: 'bg-destructive/10', word: 'studio.changes.text.went' },
}

function Line({ lines, index, isWanted }: { lines: readonly DiffLine[]; index: number; isWanted: boolean }) {
  const { t } = useTranslation()
  const { kind, text, oldNo, newNo } = lines[index]!
  const { sign, look, word } = LOOK[kind]
  const { from, to } = cutLine(lines, index)
  const more = (count: number) => count > 0 && <span className="text-secondary"> {t('studio.changes.files.longer', { number: formatNumber(count) })} </span>
  const row = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (isWanted) row.current?.scrollIntoView({ block: 'center' })
  }, [isWanted])
  return (
    <div ref={row} className={`grid grid-cols-[3rem_3rem_1rem_minmax(0,1fr)] ${look} ${isWanted ? 'outline-2 -outline-offset-2 outline-accent' : ''}`} data-line={kind} data-wanted={isWanted || undefined}>
      <span aria-hidden="true" className="pe-2 text-end text-secondary select-none">{oldNo}</span>
      <span aria-hidden="true" className="pe-2 text-end text-secondary select-none">{newNo}</span>
      <span aria-hidden="true" className="select-none">{sign}</span>
      <span className="min-w-0 whitespace-pre-wrap wrap-anywhere">
        {word && <span className="sr-only">{t(word)} </span>}
        {more(from)}{written(text.slice(from, to)) || ' '}{more(text.length - to)}
      </span>
    </div>
  )
}

export function Lines({ hunks, wanted, name }: { hunks: readonly Hunk[]; wanted: { side: Side; line: number } | null; name: string }) {
  const { t } = useTranslation()
  // The line that the address names is shown, also when it is the same on both sides
  const [open, setOpen] = useState<ReadonlySet<number>>(() => new Set(wanted ? [hunks.findIndex((hunk) => holdsLine(hunk, wanted.side, wanted.line))] : []))
  const target = wanted ? hunks.flatMap(({ lines }) => lines).findIndex(({ oldNo, newNo }) => (wanted.side === 'before' ? oldNo : newNo) === wanted.line) : -1
  const [most, setMost] = useState(() => Math.max(LINES, target + LINES / 2))
  const [list, goOn] = useFirstNew<HTMLDivElement>()
  let drawn = 0
  let at = 0
  return (
    <div ref={list} role="group" aria-label={name} tabIndex={0} className={`min-w-0 overflow-x-auto rounded-lg border border-border bg-raised py-2 font-mono text-[0.75rem] leading-5 [font-variant-ligatures:none] ${FOCUS}`} data-file-lines="">
      {hunks.map((hunk, index) => {
        const first = at
        at += hunk.lines.length
        if (drawn >= most) return null
        if (hunk.hidden && !open.has(index)) {
          return (
            <button key={index} type="button" onClick={goOn(() => setOpen(new Set([...open, index])))} className={`w-full bg-sunken px-3 py-1 text-start font-sans text-label-sm text-secondary hover:bg-fill-hover ${FOCUS} focus-visible:ring-inset`} data-hidden-lines={hunk.lines.length}>
              {t('studio.changes.files.same', { count: hunk.lines.length, number: formatNumber(hunk.lines.length) })}
            </button>
          )
        }
        const count = Math.min(hunk.lines.length, most - drawn)
        drawn += count
        return Array.from({ length: count }, (_, inside) => <Line key={first + inside} lines={hunk.lines} index={inside} isWanted={first + inside === target} />)
      })}
      {drawn >= most && <button type="button" onClick={goOn(() => setMost(most + LINES))} className={`w-full px-3 py-1 text-start font-sans text-label-sm font-medium text-accent hover:bg-fill-hover ${FOCUS} focus-visible:ring-inset`} data-more-lines="">{t('studio.changes.files.more')}</button>}
    </div>
  )
}

interface FilesProps {
  client: StudioClient
  orgId: string
  projectId: string
  pair: Pair
  file: string | null
  wanted: { side: Side; line: number } | null
  pathOf(place: Partial<Place>): string
}

/** One file on both sides. `contentOf` (keep it with `useCallback`): its text at one side, or what `wordsOf` makes of its bytes. */
export function OneFile({ file: { path, what }, contentOf, wanted = null }: { file: FilePair; contentOf(side: Side, path: string, signal: AbortSignal): Promise<string>; wanted?: FilesProps['wanted'] }) {
  const { t } = useTranslation()
  const read = useCallback(async (signal: AbortSignal) => {
    const [before, after] = await Promise.all([what === 'new' ? '' : contentOf('before', path, signal), what === 'deleted' ? '' : contentOf('after', path, signal)])
    if (isNoText(before) || isNoText(after)) return { before: what === 'new' ? undefined : before, after: what === 'deleted' ? undefined : after }
    return hunksOf(before, after)
  }, [contentOf, path, what])
  const { value, error, again } = useRead(read)
  if (error !== null) return <Problem error={error} onRetry={again} />
  if (!value) return <Reading text={t('studio.changes.files.reading')} />
  if (!Array.isArray(value)) return <BothFiles path={path} {...value} />
  if (!value.some(({ lines }) => lines.some(({ kind }) => kind !== 'same'))) return <p className="text-label" data-same-lines="">{t('studio.changes.files.onlyEnds')}</p>
  return <Lines key={path} hunks={value} wanted={wanted} name={t('studio.changes.files.linesOf', { file: path })} />
}

export function InFiles({ client, orgId, projectId, pair, file, wanted, pathOf }: FilesProps) {
  const { t } = useTranslation()
  const { from, to, of } = pair
  const older = of ?? projectId
  const read = useCallback(async (signal: AbortSignal) => {
    const filesOf = async (id: string, version: number) => (await client.call('studio.versions.files', { params: { orgId, projectId: id, version } }, { signal })).files
    const [before, after] = await Promise.all([from === null ? [] : filesOf(older, from), filesOf(projectId, to)])
    return filePairs(before, after)
  }, [client, orgId, older, projectId, from, to])
  const contentOf = useCallback(async (side: Side, path: string, signal: AbortSignal) =>
    (await client.call('studio.versions.file', { params: { orgId, ...(side === 'before' ? { projectId: older, version: from! } : { projectId, version: to }) }, query: { path } }, { signal })).content, [client, orgId, older, projectId, from, to])
  const { value: files, error, again } = useRead(read)
  if (error !== null) return <Problem error={error} onRetry={again} />
  if (!files) return <Reading text={t('studio.changes.files.reading')} />
  if (files.length === 0) return <p className="text-label" data-equal="">{t('studio.changes.note.equal')}</p>
  return (
    <FileChooser files={files} file={file} pathOf={pathOf}>
      {(open) => <OneFile key={open.path} contentOf={contentOf} file={open} wanted={file === null ? null : wanted} />}
    </FileChooser>
  )
}

/** The names of the files, and what `children` make of the open one: the one that the address names, or the first. */
export function FileChooser({ files, file, pathOf, noteOf, children }: Pick<FilesProps, 'file' | 'pathOf'> & {
  files: readonly FilePair[]
  /** What somebody still has to do in a file, or has done. */
  noteOf?(path: string): string | null
  children(open: FilePair): ReactNode
}) {
  const { t } = useTranslation()
  const [query, setQuery] = useFindInAddress('find')
  const shown = useMemo(() => files.filter(({ path }) => lookedFor(path).includes(lookedFor(query.trim()))), [files, query])
  const open = files.find(({ path }) => path === file) ?? (file === null ? files[0]! : null)
  return (
    <div className="flex min-w-0 flex-col gap-4 min-[60rem]:flex-row min-[60rem]:items-start" data-changed-files={files.length}>
      <nav aria-label={t('studio.changes.files.label')} className="flex min-w-0 flex-col gap-2 min-[60rem]:w-72 min-[60rem]:shrink-0">
        <p className="text-label-sm text-secondary">{t('studio.changes.files.count', { count: files.length, number: formatNumber(files.length) })}</p>
        {files.length > 10 && <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} aria-label={t('studio.changes.files.find')} placeholder={t('studio.changes.files.find')} className={`h-8 w-full min-w-0 rounded-md border border-[color:var(--border-control)] bg-background px-2 text-label-sm ${FOCUS}`} />}
        <ul role="list" className="flex max-h-60 min-w-0 flex-col overflow-y-auto min-[60rem]:max-h-[70dvh]">
          {shown.map(({ path, what }) => (
            <li key={path} className="min-w-0">
              <ShellLink href={pathOf({ form: 'files', file: path })} aria-current={path === open?.path ? 'true' : undefined} className={`flex min-w-0 flex-col rounded-md px-2 py-1 text-label-sm hover:bg-fill-hover focus-visible:ring-inset ${path === open?.path ? 'bg-accent-tint text-accent' : ''}`} data-changed-file={path}>
                <span dir="ltr" className="font-mono text-[0.75rem] wrap-anywhere">{path}</span>
                <span className="text-secondary">{t(WHAT[what])}</span>
                {noteOf?.(path) && <span className="font-medium text-foreground" data-file-note="">{noteOf(path)}</span>}
              </ShellLink>
            </li>
          ))}
        </ul>
      </nav>
      <section aria-label={open?.path ?? t('studio.changes.files.label')} className="flex min-w-0 flex-1 flex-col gap-2 min-[60rem]:max-w-5xl">
        {open ? (
          <>
            <h3 dir="ltr" className="font-mono text-label-sm font-semibold wrap-anywhere">{open.path}</h3>
            {children(open)}
          </>
        ) : <p className="text-label" data-same-file="">{t('studio.changes.files.sameFile', { file })}</p>}
      </section>
    </div>
  )
}
