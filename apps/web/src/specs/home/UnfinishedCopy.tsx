/**
 * #2408: the home of a project that was made as a copy (**Copy project**, **Divide the project**) and is not whole says so to those who
 * may archive it: that it is still being copied, or at which part it stopped and why, what is there and what is not. **Copy the rest**
 * goes on with what is missing, **Keep it as it is** ends the notice, and **Archive project** takes the project away.
 *
 * While somebody copies, the project is read again every few seconds, so the notice goes by itself once everything is there; then the
 * rest of the page is read again too. Other pages of the project say nothing of it.
 */
import { useEffect, useId, useRef, useState, type Ref } from 'react'
import { useTranslation } from 'react-i18next'
import { CircleAlert, CircleCheck, LoaderCircle } from 'lucide-react'
import type { ProjectCopy, SpecProjectDetail, UnfinishedProjectCopy } from '@nexgile/platform-client'
import { formatList, formatNumber } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { ConfirmDialog } from '../../settings/components/ConfirmDialog'
import { reasonOf } from '../../shell/errors'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { ArchiveProjectDialog } from '../components/ArchiveProjectDialog'
import { LeftOut } from '../components/CopyProjectDialog'
import { SpecsProblemNotice } from '../components/parts'
import { browser, keepAsking } from '../hooks/use-comes-back'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { copyOutcome, COPY_PART_KEYS, copyProblem, stoppedBecause, type CopyOutcome } from '../project-copy'
import { specsProblem, type SpecsProblem } from '../specs-errors'

/** How often the project is read again while it is copied. */
export const COPY_LOOKS_MS = 4_000

/** How it ended while the page was open: whole, or kept without the rest. */
export type CopyEnd = { kind: 'whole'; outcome: Pick<CopyOutcome, 'skipped' | 'stayed'> } | { kind: 'kept' }

const NOTHING_LEFT_OUT = { skipped: 0, stayed: 0 }

/** What an answer of **Copy the rest** says: null while it is not whole. Somebody else may have kept the project as it is meanwhile. */
export function endOf(copy: Pick<ProjectCopy, 'status' | 'failedPart' | 'error' | 'counts' | 'done'>, wanted: UnfinishedProjectCopy['left']): CopyEnd | null {
  if (copy.status !== 'done') return null
  return wanted.every(part => copy.done.includes(part)) ? { kind: 'whole', outcome: copyOutcome(copy) } : { kind: 'kept' }
}

export interface UnfinishedCopyProps {
  client: SpecsClient
  org: Pick<CurrentOrg, 'orgId' | 'slug'>
  project: SpecProjectDetail
  className: string
  /** Reads the project again. */
  reload(): Promise<void>
  /** Something came into the project. */
  onCopied(): void
}

export function UnfinishedCopy({ client, org, project, className, reload, onCopied }: UnfinishedCopyProps) {
  const { t } = useTranslation()
  const params = { orgId: org.orgId, projectId: project.id }
  const now = project.unfinishedCopy ?? null
  const [isCopying, setIsCopying] = useState(false)
  const [end, setEnd] = useState<CopyEnd | null>(null)
  /** Whether the person pressed for it: then the focus goes to what is said, as the button is gone. Else they may be writing further down. */
  const [isOwn, setIsOwn] = useState(false)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const [asked, setAsked] = useState<'keep' | 'archive' | null>(null)
  const panel = useRef<HTMLElement>(null)
  const isRunning = isCopying || now?.state === 'running'

  const latest = useRef({ reload, onCopied })
  latest.current = { reload, onCopied }
  useEffect(() => (isRunning ? keepAsking(() => latest.current.reload(), browser(), COPY_LOOKS_MS) : undefined), [isRunning])
  // somebody else copied the rest, or the first copy went on to its end
  const before = useRef(now?.state ?? null)
  useEffect(() => {
    const was = before.current
    before.current = now?.state ?? null
    if (now?.state === 'running') setProblem(null)
    if (was !== 'running' || now !== null) return
    setEnd(known => known ?? { kind: 'whole', outcome: NOTHING_LEFT_OUT })
    latest.current.onCopied()
  }, [now])

  const copyRest = async () => {
    const wanted = now?.left ?? []
    setProblem(null)
    setIsOwn(true)
    setIsCopying(true)
    // the button goes: whoever reads the screen aloud stays at what it says now
    panel.current?.focus()
    try {
      setEnd(endOf(await client.call('specs.projects.copyRest', { params }), wanted))
    } catch (error) {
      // somebody else was faster: the notice says that it is copied, and that everything is there when they are through before the next look
      if (reasonOf(error) === 'copy_running') before.current = 'running'
      else setProblem(copyProblem(error))
    }
    await reload()
    setIsCopying(false)
    onCopied()
  }

  if (!now) return end && <CopyEnded end={end} takesFocus={isOwn} className={className} />
  return (
    <>
      <UnfinishedCopyView
        copy={now}
        isRunning={isRunning}
        problem={isRunning ? null : problem}
        panel={panel}
        className={className}
        onRest={() => void copyRest()}
        onKeep={() => setAsked('keep')}
        onArchive={() => setAsked('archive')}
      />
      {asked === 'keep' && (
        <ConfirmDialog
          name="keep-copy"
          title={t('specs.project.copy.rest.keepTitle', { name: project.name })}
          description={<p>{t('specs.project.copy.rest.keepText')}</p>}
          confirmLabel={t('specs.project.copy.rest.keep')}
          busyLabel={t('specs.project.copy.rest.keeping')}
          describe={(error) => {
            if (reasonOf(error) === 'copy_running') void reload()
            return specsProblem(error)
          }}
          onClose={() => setAsked(null)}
          onConfirm={async () => {
            await client.call('specs.projects.keepCopy', { params })
            setAsked(null)
            setIsOwn(true)
            setEnd({ kind: 'kept' })
            await reload()
            onCopied()
          }}
        />
      )}
      {asked === 'archive' && <ArchiveProjectDialog org={org} project={project} client={client} reload={reload} onClose={() => setAsked(null)} />}
    </>
  )
}

const HEAD = 'flex min-w-0 items-center gap-2'
const HEADING = 'min-w-0 text-label-lg font-semibold wrap-anywhere'

export interface UnfinishedCopyViewProps {
  copy: UnfinishedProjectCopy
  isRunning: boolean
  problem: SpecsProblem | null
  panel?: Ref<HTMLElement>
  className: string
  onRest(): void
  onKeep(): void
  onArchive(): void
}

/** The notice itself, without what it asks the server (unit tests render it with `react-dom/server`). */
export function UnfinishedCopyView({ copy, isRunning, problem, panel, className, onRest, onKeep, onArchive }: UnfinishedCopyViewProps) {
  const { t, i18n } = useTranslation()
  const id = useId()
  const names = (parts: UnfinishedProjectCopy['left']) => formatList(parts.map(part => t(COPY_PART_KEYS[part].label)), { locale: i18n.language || 'en' })
  const all = copy.done.length + copy.left.length
  const part = copy.failedPart ? t(COPY_PART_KEYS[copy.failedPart].label) : ''
  return (
    <section ref={panel} tabIndex={-1} aria-labelledby={id} className={`${className} flex min-w-0 flex-col gap-3 p-4 outline-none focus-visible:ring-2 focus-visible:ring-accent sm:p-5`} data-unfinished-copy={isRunning ? 'running' : 'failed'}>
      <div className={HEAD}>
        {isRunning ? <LoaderCircle aria-hidden="true" className="size-5 shrink-0 text-accent motion-safe:animate-spin" /> : <CircleAlert aria-hidden="true" className="size-5 shrink-0 text-destructive" />}
        <h2 id={id} className={HEADING}>{t(isRunning ? 'specs.project.copy.rest.running' : 'specs.project.copy.rest.title')}</h2>
      </div>
      {isRunning
        ? (
            <p role="status" className="text-label-sm" data-copy-progress={copy.done.length}>
              {t('specs.project.copy.rest.progress', { count: all, done: formatNumber(copy.done.length), all: formatNumber(all) })}
            </p>
          )
        : (
            <>
              <p className="text-label-sm" data-copy-stopped={copy.failedPart ?? ''}>{t(copy.source ? 'specs.project.copy.rest.stoppedOf' : 'specs.project.copy.rest.stopped', { part, name: copy.source?.name })} {t(stoppedBecause(copy.error))}</p>
              <dl className="grid min-w-0 grid-cols-1 gap-x-4 gap-y-1 text-label-sm sm:grid-cols-[max-content_minmax(0,1fr)]">
                <dt className="font-medium">{t('specs.project.copy.rest.missing')}</dt>
                <dd data-copy-left="">{names(copy.left)}</dd>
                <dt className="font-medium max-sm:pt-1">{t('specs.project.copy.rest.there')}</dt>
                <dd data-copy-there="">{copy.done.length > 0 ? names(copy.done) : t('specs.project.copy.nothingCopied')}</dd>
              </dl>
              <p className="text-label-sm text-foreground/70" data-copy-rest-note={copy.rest}>{t(REST_NOTES[copy.rest], { name: copy.source?.name })}</p>
              <SpecsProblemNotice problem={problem} />
              <div className="flex min-w-0 flex-wrap gap-2">
                {copy.rest === 'yes' && <PrimaryButton onClick={onRest} data-copy-rest="">{t('specs.project.copy.rest.button')}</PrimaryButton>}
                <SecondaryButton onClick={onKeep} data-copy-keep="">{t('specs.project.copy.rest.keep')}</SecondaryButton>
                <SecondaryButton onClick={onArchive} data-copy-archive="">{t('specs.project.archive.button')}</SecondaryButton>
              </div>
            </>
          )}
    </section>
  )
}

const REST_NOTES: Readonly<Record<UnfinishedProjectCopy['rest'], string>> = {
  yes: 'specs.project.copy.rest.how',
  noSource: 'specs.project.copy.rest.noSource',
  notAllowed: 'specs.project.copy.rest.notAllowed',
}

/** Once, while the page stays open: that nothing is missing any more, or that it stays as it is. */
export function CopyEnded({ end, takesFocus = false, className }: { end: CopyEnd; takesFocus?: boolean; className: string }) {
  const { t } = useTranslation()
  const said = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (takesFocus) said.current?.focus()
  }, [takesFocus])
  return (
    <div ref={said} tabIndex={-1} role="status" className={`${className} flex min-w-0 flex-col gap-1 p-4 outline-none`} data-copy-ended={end.kind}>
      <p className={HEAD}>
        <CircleCheck aria-hidden="true" className="size-5 shrink-0 text-success" />
        <span className="min-w-0 text-label-sm font-medium">{t(end.kind === 'whole' ? 'specs.project.copy.rest.whole' : 'specs.project.copy.rest.kept')}</span>
      </p>
      {end.kind === 'whole' && <LeftOut outcome={end.outcome} />}
    </div>
  )
}
