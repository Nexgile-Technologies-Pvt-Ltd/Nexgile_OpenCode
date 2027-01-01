/**
 * SOU-1: beside the areas of a long run, "What I read": the code, the knowledge files and the copied tickets, each with what it is and how
 * much of it was read, and why a file was not; and "Only on paper": what these promise and no code does. Each promise opens at its words.
 *
 * What the person may not open is a number here, without a name. The list is read again when an area ends and when the run changes its state.
 */
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { AudioLines, Code, FileText, Image, Mail, MessageSquare, Mic, NotebookText, Plus, PenTool, Presentation, Sheet, Text, Ticket, type LucideIcon } from 'lucide-react'
import { trackerName, type RecoveryArea, type RecoveryPromise, type RecoveryRun, type RecoverySourceFile, type RecoveryFileKind, type RecoverySources, type RecoverySourceTickets } from '@nexgile/platform-client'
import { formatList, formatNumber } from '../../format'
import { SECONDARY_BUTTON_CLASS } from '../../pages/page-parts'
import { useKeptOpen } from '../../shell/kept-place'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { SPECS_LINK, SPECS_PANEL } from '../components/specs-styles'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { knowledgeFilePath, knowledgePath } from '../paths'
import type { RunParams } from './dialogs'
import { isOver, recoveryProblem, type RecoveryProblem } from './model'
import { usePersonName } from './parts'
import { sourceTitle } from './product-tree'
import { factsOfFile, hasNoSources, NOT_READ_KEYS, PROMISES_SHOWN, repositoriesRead, sortedSources, sourcesMark, SOURCES_SHOWN, type RepositoryRead } from './sources-model'

export interface SourcePlace {
  orgSlug: string
  projectKey: string
}

const KIND_ICONS = { document: FileText, note: FileText, table: Sheet, slides: Presentation, drawing: PenTool, picture: Image, email: Mail, recording: Mic, transcript: AudioLines } as const satisfies Record<RecoveryFileKind, LucideIcon>
const WRITTEN_ICONS = { page: NotebookText, description: Text, answers: MessageSquare } as const satisfies Record<RecoverySources['written'][number]['kind'], LucideIcon>
const LINK = `${SPECS_LINK} hover:text-accent pointer-coarse:inline-block pointer-coarse:py-3.5`
const HEADING = 'text-label-lg font-semibold'

/** What the run read; null until it is known, and for a run that reads the code only. */
export function useSources(client: SpecsClient, { orgId, projectId, runId }: RunParams, run: RecoveryRun | null) {
  const [sources, setSources] = useState<RecoverySources | null>(null)
  const [problem, setProblem] = useState<RecoveryProblem | null>(null)
  const round = useRef(0)
  const mark = run?.withSources ? sourcesMark(run) : null
  const read = useCallback(async () => {
    const mine = ++round.current
    try {
      const now = await client.call('specs.recovery.sources', { params: { orgId, projectId, runId } })
      if (mine !== round.current) return
      setSources(now)
      setProblem(null)
    } catch (error) {
      if (mine === round.current) setProblem(recoveryProblem(error))
    }
  }, [client, orgId, projectId, runId])
  useEffect(() => {
    if (mark !== null) void read()
    return () => {
      // an answer after the page is left is nobody's
      round.current += 1
    }
  }, [mark, read])
  return { sources: mark === null ? null : sources, problem: mark === null ? null : problem, read }
}

function Row({ icon: Icon, name, facts, ...data }: { icon: LucideIcon; name: ReactNode; facts: ReactNode; [data: `data-${string}`]: string | number | undefined }) {
  return (
    <li className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 py-2 text-label-sm" {...data}>
      <span className="flex min-w-0 items-baseline gap-2">
        <Icon aria-hidden="true" className="size-4 shrink-0 translate-y-0.5 text-foreground/70" />
        <span className="min-w-0 wrap-anywhere">{name}</span>
      </span>
      <span className="ms-auto min-w-0 text-end text-foreground/70 wrap-anywhere">{facts}</span>
    </li>
  )
}

function ShowAll({ count, onPress, ...data }: { count: number; onPress(): void; [data: `data-${string}`]: string | number | undefined }) {
  const { t } = useTranslation()
  return <button type="button" className={`${LINK} min-h-9 self-start text-label-sm pointer-coarse:min-h-11`} onClick={onPress} {...data}>{t('specs.recovery.sources.showAll', { count, number: formatNumber(count) })}</button>
}

function RepositoryRow({ repository: r, started }: { repository: RepositoryRead; started: boolean }) {
  const { t } = useTranslation()
  const facts = !started ? '' : r.read === r.files ? t('specs.recovery.sources.allRead') : t('specs.recovery.sources.someRead', { read: formatNumber(r.read), files: formatNumber(r.files) })
  return <Row icon={Code} name={t('specs.recovery.sources.repository', { name: r.name, count: r.files, files: formatNumber(r.files) })} facts={facts} data-source-repository={`${r.read}/${r.files}`} />
}

function FileRow({ file, at, started }: { file: RecoverySourceFile; at: SourcePlace; started: boolean }) {
  const { t } = useTranslation()
  return (
    <Row
      icon={KIND_ICONS[file.kind]}
      name={<ShellLink href={knowledgeFilePath(at.orgSlug, at.projectKey, file.id)} className={`${LINK} pointer-coarse:-my-2`}><bdi>{file.name}</bdi></ShellLink>}
      facts={formatList(factsOfFile(file, { started }).map((w) => (typeof w === 'string' ? w : t(w.key, w.values))), { style: 'narrow' })}
      data-source-file={file.id}
      data-source-state={file.state}
    />
  )
}

function TicketsRow({ tickets: s, named, started }: { tickets: RecoverySourceTickets; /** There is another one with the same name. */ named: boolean; started: boolean }) {
  const { t } = useTranslation()
  const tracker = named ? `${trackerName(s.kind)} ${s.key}` : trackerName(s.kind)
  return (
    <Row
      icon={Ticket}
      name={t('specs.recovery.sources.tickets', { tracker, count: s.tickets, tickets: formatNumber(s.tickets) })}
      facts={[t('specs.recovery.sources.openAndDone'), ...(started ? [t('specs.recovery.sources.ticketsRead', { count: s.read, read: formatNumber(s.read) })] : [])].join(', ')}
      data-source-tickets={`${s.read}/${s.tickets}`}
    />
  )
}

/** The files that were not read, each with the reason. */
function NotRead({ files, at, run }: { files: readonly RecoverySourceFile[]; at: SourcePlace; run: Pick<RecoveryRun, 'startedBy' | 'createdBy' | 'startedAt'> }) {
  const { t } = useTranslation()
  const person = usePersonName()
  if (files.length === 0) return null
  return (
    <details className="min-w-0 text-label-sm" data-sources-not-read={files.length}>
      <summary className="cursor-pointer py-2 font-medium pointer-coarse:py-3">{t(run.startedAt === null ? 'specs.recovery.sources.willNotRead' : 'specs.recovery.sources.notRead', { count: files.length, files: formatNumber(files.length) })}</summary>
      <ul className="flex min-w-0 flex-col gap-1.5 pb-1">
        {files.map((f) => (
          <li key={f.id} className="min-w-0 wrap-anywhere" data-source-file={f.id} data-source-why={f.why}>
            <ShellLink href={knowledgeFilePath(at.orgSlug, at.projectKey, f.id)} className={LINK}><bdi>{f.name}</bdi></ShellLink>
            <span className="block text-foreground/70">{t(NOT_READ_KEYS[f.why ?? 'not_opened'], { person: person(run.startedBy ?? run.createdBy) })}</span>
          </li>
        ))}
      </ul>
    </details>
  )
}

export function WhatIRead({ run, areas, sources: s, at, mayAdd }: { run: RecoveryRun; areas: readonly RecoveryArea[]; sources: RecoverySources; at: SourcePlace; mayAdd: boolean }) {
  const { t } = useTranslation()
  const id = useId()
  const [showsAll, setShowsAll] = useKeptOpen('sources-read')
  const started = run.startedAt !== null
  const { read, notRead } = sortedSources(s.files)
  const shown = showsAll ? read : read.slice(0, SOURCES_SHOWN)
  return (
    <section aria-labelledby={id} className={`${SPECS_PANEL} flex min-w-0 flex-col gap-1 px-4 py-4 sm:px-5`} data-recovery-sources="">
      <h2 id={id} className={HEADING}>{t(started ? 'specs.recovery.sources.title' : 'specs.recovery.sources.titlePlanned')}</h2>
      <ul className="flex min-w-0 flex-col divide-y divide-border">
        {repositoriesRead(run, areas).map((r) => <RepositoryRow key={r.id} repository={r} started={started} />)}
        {s.written.map((w, i) => <Row key={`${w.kind}${i}`} icon={WRITTEN_ICONS[w.kind]} name={<bdi>{w.kind === 'page' ? t('specs.recovery.tree.read.page', { name: w.name }) : sourceTitle({ kind: w.kind, title: w.name }, t)}</bdi>} facts="" data-source-written={w.kind} />)}
        {shown.map((f) => <FileRow key={f.id} file={f} at={at} started={started} />)}
        {s.tickets.map((one) => <TicketsRow key={one.id} tickets={one} named={s.tickets.some((other) => other !== one && trackerName(other.kind) === trackerName(one.kind))} started={started} />)}
      </ul>
      {shown.length < read.length && <ShowAll count={read.length} onPress={() => setShowsAll(true)} data-sources-all="" />}
      {hasNoSources(s) && <p className="max-w-3xl text-label-sm text-foreground/80" data-sources-none="">{t('specs.recovery.sources.none')}</p>}
      <NotRead files={notRead} at={at} run={run} />
      {s.moreFiles > 0 && <p className="text-label-sm text-foreground/80" data-sources-more={s.moreFiles}>{t('specs.recovery.sources.more', { count: s.moreFiles, files: formatNumber(s.moreFiles) })}</p>}
      {s.closed.files > 0 && (
        <p className="max-w-3xl text-label-sm text-foreground/80" data-sources-closed={`${s.closed.read}/${s.closed.files}`}>
          {t('specs.recovery.sources.closed', { count: s.closed.files, files: formatNumber(s.closed.files) })}
          {started && <> {t(s.closed.read === 0 ? 'specs.recovery.sources.closedNone' : 'specs.recovery.sources.closedRead', { count: s.closed.read, files: formatNumber(s.closed.read) })}</>}
        </p>
      )}
      {mayAdd && <ShellLink href={knowledgePath(at.orgSlug, at.projectKey)} className={`${SECONDARY_BUTTON_CLASS} mt-2 gap-2 self-start`} data-sources-add=""><Plus aria-hidden="true" className="size-4 shrink-0" />{t('specs.recovery.sources.add')}</ShellLink>}
    </section>
  )
}

/** Where a promise stands: its file at its words, or its ticket. */
function PromisePlaceLink({ promise: p, at }: { promise: RecoveryPromise; at: SourcePlace }) {
  const { t } = useTranslation()
  if (p.file) {
    const heading = p.file.headings.at(-1)
    return <ShellLink href={knowledgeFilePath(at.orgSlug, at.projectKey, p.file.id, { version: p.file.version, passage: p.id })} className={LINK} data-promise-open=""><bdi>{p.file.name}</bdi>{heading && <> · <bdi>{heading}</bdi></>}</ShellLink>
  }
  if (!p.ticket) return null
  const name = p.ticket.comment === null ? p.ticket.key : t('specs.recovery.sources.comment', { ticket: p.ticket.key, number: formatNumber(p.ticket.comment) })
  return p.ticket.url ? <a href={p.ticket.url} target="_blank" rel="noreferrer noopener" className={LINK} data-promise-open="">{name}</a> : <span>{name}</span>
}

export function OnlyOnPaper({ run, sources: s, at }: { run: Pick<RecoveryRun, 'state' | 'startedAt'>; sources: RecoverySources; at: SourcePlace }) {
  const { t } = useTranslation()
  const id = useId()
  const [showsAll, setShowsAll] = useKeptOpen('sources-on-paper')
  const all = s.onPaper.length + s.moreOnPaper + s.closedOnPaper
  // until the run has ended, an empty list says nothing yet
  if (all === 0 && (!isOver(run) || run.startedAt === null || hasNoSources(s))) return null
  const shown = showsAll ? s.onPaper : s.onPaper.slice(0, PROMISES_SHOWN)
  return (
    <section aria-labelledby={id} className={`${SPECS_PANEL} flex min-w-0 flex-col gap-2 px-4 py-4 sm:px-5`} data-recovery-on-paper={all}>
      <h2 id={id} className={HEADING}>{t('specs.recovery.sources.onPaper.title')}</h2>
      <p className="max-w-3xl text-label-sm text-foreground/80">{t(all === 0 ? 'specs.recovery.sources.onPaper.none' : 'specs.recovery.sources.onPaper.text')}</p>
      {shown.length > 0 && (
        <ul className="flex min-w-0 flex-col divide-y divide-border">
          {shown.map((p) => (
            <li key={p.id} className="flex min-w-0 flex-col gap-1 py-2.5 text-label-sm" data-promise={p.id}>
              <p className="font-medium wrap-anywhere" dir="auto">{p.says}</p>
              <blockquote className="max-h-40 min-w-0 overflow-auto border-s-2 border-border ps-2 whitespace-pre-wrap text-foreground/80 wrap-anywhere" dir="auto">{p.quote}</blockquote>
              <p className="min-w-0 text-foreground/70 wrap-anywhere">
                <PromisePlaceLink promise={p} at={at} />
                {p.area !== null && <span className="block">{t('specs.recovery.sources.onPaper.area', { area: p.area })}</span>}
              </p>
            </li>
          ))}
        </ul>
      )}
      {shown.length < s.onPaper.length && <ShowAll count={s.onPaper.length} onPress={() => setShowsAll(true)} data-on-paper-all="" />}
      {s.moreOnPaper > 0 && <p className="text-label-sm text-foreground/80">{t('specs.recovery.sources.onPaper.more', { count: s.moreOnPaper, number: formatNumber(s.moreOnPaper) })}</p>}
      {s.closedOnPaper > 0 && <p className="text-label-sm text-foreground/80" data-on-paper-closed={s.closedOnPaper}>{t('specs.recovery.sources.onPaper.closed', { count: s.closedOnPaper, number: formatNumber(s.closedOnPaper) })}</p>}
    </section>
  )
}

/** Both cards of a run, beside each other where there is room. */
export function RunSources({ client, params, run, areas, at, mayAdd }: { client: SpecsClient; params: RunParams; run: RecoveryRun; areas: readonly RecoveryArea[]; at: SourcePlace; mayAdd: boolean }) {
  const { t } = useTranslation()
  const { sources, problem, read } = useSources(client, params, run)
  if (!run.withSources) return null
  if (!sources) return problem ? <SpecsProblemNotice problem={problem} onRetry={() => void read()} /> : <SkeletonRows rows={3} label={t('specs.recovery.sources.loading')} />
  return (
    <>
      <SpecsProblemNotice problem={problem} onRetry={() => void read()} />
      <WhatIRead run={run} areas={areas} sources={sources} at={at} mayAdd={mayAdd} />
      {/* nobody built it: all of it is only on paper */}
      {!run.isNew && <OnlyOnPaper run={run} sources={sources} at={at} />}
    </>
  )
}
