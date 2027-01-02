/**
 * REG-4: what rests on an assumption, on its page: the requirements that name it as their source, the designs that name
 * those requirements, and the work items that build them with their state.
 *
 * Once it was wrong, **Suggest the changes** starts one agent job that writes these requirements again as suggestions,
 * which a person accepts or rejects in the document, and proposes a follow-up for each finished work item, which a person
 * makes a work item of here. The list is read again every few seconds while the agent works, and when the point or one
 * of the project's documents changes.
 */
import { SPECS_LINK_WRAP as LINK } from '../components/specs-styles'
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { createIdempotencyKey, isFinalAgentJobStatus, type AgentJobStatus, type OpenPoint, type PointFollowUp, type RestingItem, type RestingPlace, type RestsOnPoint, type WorkItemStatus } from '@nexgile/platform-client'
import { kindOfAnchorId, writtenAnchorId } from '@nexgile/spec-model/source-anchors'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { JobInLine, waitingJob } from '../../cloud/line/JobInLine'
import { useFlag } from '../../shell/flags'
import { documentPath } from '../agent/chat/answer-changes'
import { JobTrouble } from '../agent/JobTrouble'
import { agentProblem, jobErrorKey } from '../agent/model'
import { nameInWhole } from '../by-name'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { useProjectEventsOf } from '../design-docs/links-store'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { STATUS_KEYS } from '../items/model'
import { workItemPath } from '../paths'
import { placeName } from '../sources/model'
import type { SpecsProblem } from '../specs-errors'
import { isQuestion, pointProblem } from './model'
import type { Place } from './parts'

/** How often the list is read again while the agent works. */
export const RESTS_POLL_MS = 4_000

type Job = NonNullable<RestsOnPoint['job']>
export const jobActive = (job: Pick<Job, 'status'> | null): boolean => job !== null && !isFinalAgentJobStatus(job.status as AgentJobStatus)

/**
 * What the newest job came to, as a string of the app; null while it works and when there is none. `allChanged` says that
 * every requirement of the list has changed since: nothing is then left to accept, so the words no longer ask for it.
 */
export function jobWords(job: Job | null, allChanged = false): { key: string; values?: Record<string, unknown>; failed: boolean } | null {
  if (!job || jobActive(job)) return null
  if (job.status !== 'succeeded') return { key: job.errorCode === 'no_verdict' ? 'specs.openPoints.rests.noAnswer' : (jobErrorKey({ status: job.status as AgentJobStatus, errorCode: job.errorCode as never }) ?? 'specs.agent.errors.unexpected'), failed: true }
  if (job.suggestions > 0) return { key: allChanged ? 'specs.openPoints.rests.suggestedChanged' : 'specs.openPoints.rests.suggested', values: { count: job.suggestions }, failed: false }
  return job.skipped > 0 ? { key: 'specs.openPoints.rests.skipped', failed: true } : { key: 'specs.openPoints.rests.nothingSuggested', failed: false }
}

export interface RestsViewProps {
  at: Place
  projectId?: string
  /** Null while it is read the first time. */
  rests: RestsOnPoint | null
  /** Nobody assumed anything (`isQuestion`): the words name a question. */
  question?: boolean
  /** The assumption was wrong: its changes can be asked for. */
  wrong: boolean
  mayEdit: boolean
  mayMakeItems: boolean
  /** Whether the agent can be asked at all (`specs.agent_drafting`). */
  agentOn: boolean
  busy: boolean
  problem: SpecsProblem | null
  onRetry: (() => void) | null
  onChanges(): void
  onFollowUp(followUp: PointFollowUp): void
}

function Part({ title, count, children }: { title: string; count: number; children: ReactNode }) {
  const id = useId()
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <h4 id={id} className="text-label-sm font-medium">{title}</h4>
      <ul aria-labelledby={id} className="flex min-w-0 flex-col divide-y divide-border rounded-lg border border-border" data-rests-count={count}>{children}</ul>
    </div>
  )
}

function PlaceLine({ place, at }: { place: RestingPlace; at: Place }) {
  const { t } = useTranslation()
  const d = place.document
  const { id, nth } = writtenAnchorId(place.anchor)
  const kind = kindOfAnchorId(place.anchor)
  const name = placeName({ id: place.anchor, kind, text: kind === 'heading' ? place.text || id.slice(1) : '', ...(nth > 1 ? { repeated: true } : {}) }, t)
  const href = documentPath({ documentId: d.id, kind: d.kind as never, name: d.name, specSlug: d.specSlug }, at)
  const title = `${nameInWhole(d.specTitle, d.title)}, ${name}`
  return (
    <li className="flex min-w-0 flex-col gap-0.5 px-3 py-2 text-label-sm" data-rests-place={place.anchor} data-rests-changed={place.changed || undefined}>
      {href ? <ShellLink href={href} className={LINK}><span dir="auto">{title}</span></ShellLink> : <span className="min-w-0 wrap-anywhere" dir="auto">{title}</span>}
      {kind !== 'heading' && place.text && <span className="line-clamp-3 min-w-0 wrap-anywhere text-foreground/70" dir="auto">{place.text}</span>}
      {(place.approved || place.changed) && <span className="text-foreground/70">{[...(place.changed ? [t('specs.openPoints.rests.changed')] : []), ...(place.approved ? [t('specs.openPoints.rests.approved')] : [])].join(' · ')}</span>}
    </li>
  )
}

function ItemLine({ item, at }: { item: RestingItem; at: Place }) {
  const { t } = useTranslation()
  return (
    <li className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1 px-3 py-2 text-label-sm" data-rests-item={item.key} data-rests-status={item.category}>
      <ShellLink href={workItemPath(at.orgSlug, at.projectKey, item.key)} className={LINK}><span className="font-mono">{item.key}</span> <span dir="auto">{item.title}</span></ShellLink>
      <span className="text-foreground/70">{item.status ?? t(STATUS_KEYS[item.category as WorkItemStatus])}</span>
      <span className="text-foreground/70">{t('specs.openPoints.rests.builds', { ids: item.requirements.join(', ') })}</span>
    </li>
  )
}

export function RestsView({ at, projectId, rests, question = false, wrong, mayEdit, mayMakeItems, agentOn, busy, problem, onRetry, onChanges, onFollowUp }: RestsViewProps) {
  const { t } = useTranslation()
  const id = useId()
  const job = rests?.job ?? null
  const active = jobActive(job)
  const none = rests !== null && rests.requirements.length + rests.designs.length + rests.items.length === 0
  const toWrite = rests?.requirements.some((p) => !p.changed) ?? false
  const words = jobWords(job, !toWrite)
  return (
    <section aria-labelledby={`${id}-title`} aria-busy={rests === null && !problem} className="flex min-w-0 flex-col gap-3" data-rests-on-it="">
      <h3 id={`${id}-title`} className="text-label font-semibold">{t('specs.openPoints.rests.title')}</h3>
      {rests === null && !problem && <SkeletonRows rows={2} label={t('specs.openPoints.loading')} />}
      {none && <p className="text-label-sm text-foreground/70" data-rests-none="">{t(question ? 'specs.openPoints.rests.noneOfQuestion' : 'specs.openPoints.rests.none')}</p>}
      {rests && rests.requirements.length > 0 && <Part title={t('specs.openPoints.rests.requirements')} count={rests.requirements.length}>{rests.requirements.map((p) => <PlaceLine key={`${p.document.id} ${p.anchor}`} place={p} at={at} />)}</Part>}
      {rests && rests.designs.length > 0 && <Part title={t('specs.openPoints.rests.designs')} count={rests.designs.length}>{rests.designs.map((p) => <PlaceLine key={`${p.document.id} ${p.anchor}`} place={p} at={at} />)}</Part>}
      {rests && rests.items.length > 0 && <Part title={t('specs.openPoints.rests.items')} count={rests.items.length}>{rests.items.map((i) => <ItemLine key={i.id} item={i} at={at} />)}</Part>}
      {wrong && rests && (toWrite || job) && (
        <div className="flex min-w-0 flex-col gap-2 rounded-lg border border-border p-3 text-label-sm" data-rests-changes={job?.status ?? 'none'}>
          <div role="status" className="flex min-w-0 flex-col gap-1">
            {active && !waitingJob(job) && <p>{t('specs.openPoints.rests.writing')}</p>}
            {words && <p className={words.failed ? 'text-destructive' : undefined}>{t(words.key, words.values)}</p>}
          </div>
          {projectId && waitingJob(job) && <JobInLine projectId={projectId} jobId={waitingJob(job)}><p role="status">{t('specs.openPoints.rests.writing')}</p></JobInLine>}
          {projectId && job?.status === 'failed' && <JobTrouble projectId={projectId} errorCode={job.errorCode} at={job.at} />}
          {job && job.documents.length > 0 && (
            <ul className="flex min-w-0 flex-col gap-1.5">
              {job.documents.map(({ document: d, suggestions }) => {
                const href = documentPath({ documentId: d.id, kind: d.kind as never, name: d.name, specSlug: d.specSlug }, at)
                const name = t('specs.openPoints.rests.inDocument', { count: suggestions, name: nameInWhole(d.specTitle, d.title) })
                return <li key={d.id} data-rests-document={d.id}>{href ? <ShellLink href={href} className={LINK}><span dir="auto">{name}</span></ShellLink> : <span dir="auto">{name}</span>}</li>
              })}
            </ul>
          )}
          {mayEdit && toWrite && !active && (agentOn ? (
            <>
              {!job && <p>{t('specs.openPoints.rests.changesHint')}</p>}
              <div>{job ? <SecondaryButton onClick={onChanges} disabled={busy} data-rests-action="changes">{t('specs.openPoints.rests.changesAgain')}</SecondaryButton> : <PrimaryButton onClick={onChanges} disabled={busy} data-rests-action="changes">{t('specs.openPoints.rests.changes')}</PrimaryButton>}</div>
            </>
          ) : <p className="text-foreground/70">{t('specs.openPoints.rests.agentOff')}</p>)}
        </div>
      )}
      {job && job.followUps.length > 0 && (
        <Part title={t('specs.openPoints.rests.followUps')} count={job.followUps.length}>
          {job.followUps.map((f) => (
            <li key={f.itemId} className="flex min-w-0 flex-col gap-1 px-3 py-2 text-label-sm" data-rests-follow-up={f.itemKey}>
              <span className="min-w-0 font-medium wrap-anywhere" dir="auto">{f.title}</span>
              {f.purpose && <span className="min-w-0 whitespace-pre-wrap wrap-anywhere text-foreground/70" dir="auto">{f.purpose}</span>}
              {f.createdKey ? (
                <span>{t('specs.openPoints.rests.followUpMade')} <ShellLink href={workItemPath(at.orgSlug, at.projectKey, f.createdKey)} className={LINK} data-rests-follow-up-made={f.createdKey}><span className="font-mono">{f.createdKey}</span></ShellLink></span>
              ) : (
                <span className="flex min-w-0 flex-wrap items-center gap-2">
                  <span className="text-foreground/70">{t('specs.openPoints.rests.followUpOf', { key: f.itemKey })}</span>
                  {mayMakeItems && <SecondaryButton className="h-8 px-2 text-label-sm" onClick={() => onFollowUp(f)} disabled={busy} aria-label={t('specs.openPoints.rests.followUpMakeOf', { title: f.title })} data-rests-action="follow-up">{t('specs.openPoints.rests.followUpMake')}</SecondaryButton>}
                </span>
              )}
            </li>
          ))}
        </Part>
      )}
      <SpecsProblemNotice problem={problem} {...(onRetry ? { onRetry } : {})} />
    </section>
  )
}

export function RestsOnIt({ client, at, projectId, point, mayEdit, mayMakeItems }: { client: SpecsClient; at: Place; projectId: string; point: OpenPoint; mayEdit: boolean; mayMakeItems: boolean }) {
  const [rests, setRests] = useState<RestsOnPoint | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const reads = useRef(0)
  const running = useRef(false)
  const agentOn = useFlag('specs.agent_drafting', at.orgId)
  const { orgId } = at
  const { number, updatedAt } = point
  const read = useCallback(
    async (quiet: boolean) => {
      const mine = ++reads.current
      try {
        const next = await client.call('specs.openPoints.restsOnIt', { params: { orgId, projectId, number } })
        if (mine !== reads.current) return
        setRests(next)
        setProblem((now) => (quiet ? now : null))
      } catch (error) {
        // a quiet read that failed leaves the list as it is
        if (mine === reads.current && !quiet) setProblem(pointProblem(error))
      }
    },
    [client, number, orgId, projectId],
  )
  useEffect(() => {
    void read(false)
    return () => {
      reads.current += 1
    }
    // the point itself changed: another state, or another place that names it
  }, [read, updatedAt])
  useProjectEventsOf(orgId, projectId, (event) => event.type === 'document.changed' || event.type === 'suggestion.changed' || event.type === 'work_item.changed' || event.type === 'open_point.changed', () => void read(true))
  const active = jobActive(rests?.job ?? null)
  useEffect(() => {
    if (!active) return
    const timer = setInterval(() => void read(true), RESTS_POLL_MS)
    return () => clearInterval(timer)
  }, [active, read])

  async function send(call: () => Promise<RestsOnPoint | PointFollowUp>, words: (error: unknown) => SpecsProblem) {
    if (running.current) return
    running.current = true
    setBusy(true)
    setProblem(null)
    try {
      const answer = await call()
      reads.current += 1
      setRests((now) => ('requirements' in answer ? answer : now?.job ? { ...now, job: { ...now.job, followUps: now.job.followUps.map((f) => (f.itemId === answer.itemId ? answer : f)) } } : now))
    } catch (error) {
      setProblem(words(error))
      void read(true)
    } finally {
      running.current = false
      setBusy(false)
    }
  }
  return (
    <RestsView
      at={at}
      projectId={projectId}
      rests={rests}
      question={isQuestion(point)}
      wrong={point.state === 'wrong'}
      mayEdit={mayEdit}
      mayMakeItems={mayMakeItems}
      agentOn={agentOn}
      busy={busy}
      problem={problem}
      onRetry={rests === null ? () => { setProblem(null); void read(false) } : null}
      onChanges={() => {
        const idempotencyKey = createIdempotencyKey()
        void send(() => client.call('specs.openPoints.changes', { params: { orgId, projectId, number } }, { idempotencyKey }), agentProblem)
      }}
      onFollowUp={(followUp) => {
        const idempotencyKey = createIdempotencyKey()
        void send(() => client.call('specs.openPoints.followUp', { params: { orgId, projectId, number }, body: { itemId: followUp.itemId } }, { idempotencyKey }), pointProblem)
      }}
    />
  )
}
