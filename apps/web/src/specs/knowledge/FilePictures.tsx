/**
 * DRD-8: the pictures in a knowledge file whose content nobody can search. The dialog shows each picture beside what is
 * known of it, and **Describe the drawings** asks the organisation's agent for proposals.
 *
 * - People who may change the file compare a proposal with its picture, correct it and confirm it, or reject it; they can
 *   also write what a picture shows themselves. Only what a person confirmed becomes text of the file.
 * - The button needs the organisation's setting, the kill switches and an AI connection; without one of them the dialog
 *   says what is missing, and writing by hand still works.
 * - The list is read again every few seconds while the agent works and until a confirmed description stands in the text.
 *   Words that a person is writing are kept.
 * - Everyone else sees the pictures and what is confirmed. A picture the browser cannot show says so.
 */
import { LoadingStatus } from '../../shell/LoadingState'
import { useCallback, useEffect, useId, useRef, useState, type ComponentType } from 'react'
import { useTranslation } from 'react-i18next'
import { ImageOff } from 'lucide-react'
import { KNOWLEDGE_DESCRIPTION_MAX_CHARS, type KnowledgeFile, type KnowledgePicture, type KnowledgePictures, type PlatformClient } from '@nexgile/platform-client'
import { DangerButton, Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { JobInLine, waitingJob } from '../../cloud/line/JobInLine'
import { SettingsDialog, type SettingsDialogProps } from '../../settings/components/SettingsDialog'
import { settingsPath } from '../../settings/registry'
import { useOpened, type Opened } from '../../shell/opened'
import { AgentSetupCard } from '../agent/AgentSetupCard'
import { JobTrouble } from '../agent/JobTrouble'
import { agentProblem, isActive, jobErrorKey } from '../agent/model'
import { ShellLink } from '../components/parts'
import { changedTo } from '../meanwhile'
import type { SpecsProblem } from '../specs-errors'
import { KNOWLEDGE_POLL_MS } from './model'

/** The picture itself through the person's session (`specs.knowledge.pictures.view`). */
export function pictureSrc(orgId: string, fileId: string, key: string): string {
  return `/api/v1/orgs/${encodeURIComponent(orgId)}/knowledge/${encodeURIComponent(fileId)}/pictures/${encodeURIComponent(key)}`
}

/** The pictures the agent could still describe. */
export const openPictures = (pictures: readonly KnowledgePicture[]) => pictures.filter((p) => p.viewable && p.description === null)

/** Whether the list changes on its own: the agent works, or confirmed words are on their way into the text. */
export function stillChanging({ pictures, agent }: KnowledgePictures): boolean {
  return isActive(agent?.job ?? null) || pictures.some((p) => p.description?.state === 'confirmed' && !p.description.inText)
}

/** What the last describing job left to say, as a catalogue key and its values; null while it runs and when there is none. */
export function lastJobWords({ pictures, agent }: KnowledgePictures): { key: string; values?: Record<string, unknown> } | null {
  const job = agent?.job
  if (!job || isActive(job)) return null
  if (job.status !== 'succeeded') return { key: job.errorCode === 'no_verdict' ? 'specs.knowledge.pictures.noAnswer' : (jobErrorKey(job) ?? 'specs.agent.errors.unexpected') }
  const proposed = pictures.filter((p) => p.description?.state === 'proposed').length
  if (proposed > 0) return { key: 'specs.knowledge.pictures.proposed', values: { count: proposed } }
  return job.suggestionCount === 0 && openPictures(pictures).length > 0 ? { key: 'specs.knowledge.pictures.nothingProposed' } : null
}

/** Behind a picture that is see-through in places: drawings are made for white paper, in the dark theme too. */
// eslint-disable-next-line craft-styles/no-raw-palette-colors
const PAPER = 'bg-white'

const STATE_KEYS = {
  none: 'specs.knowledge.pictures.state.none',
  proposed: 'specs.knowledge.pictures.state.proposed',
  agent: 'specs.knowledge.pictures.state.agent',
  person: 'specs.knowledge.pictures.state.person',
} as const
const stateOf = ({ description }: KnowledgePicture): keyof typeof STATE_KEYS => (!description ? 'none' : description.state === 'proposed' ? 'proposed' : description.byAgent ? 'agent' : 'person')

export interface PictureItemProps {
  picture: KnowledgePicture
  src: string
  canManage: boolean
  busy: boolean
  problem: SpecsProblem | null
  /** `seen`: the words that a person had confirmed when this one began. */
  onSave(text: string, seen: Opened<{ text: string | null }>): void
  onRemove(): void
}

/** One picture, what is known of it, and (for people who may change the file) the words to correct or write. */
export function PictureItem({ picture, src, canManage, busy, problem, onSave, onRemove }: PictureItemProps) {
  const { t } = useTranslation()
  const id = useId()
  const [draft, setDraft] = useState<string | null>(null)
  const [writing, setWriting] = useState(false)
  const [broken, setBroken] = useState(false)
  const [isAsked, setIsAsked] = useState(false)
  const { description } = picture
  const state = stateOf(picture)
  const stored = description?.text ?? ''
  const text = draft ?? stored
  const over = Array.from(text).length > KNOWLEDGE_DESCRIPTION_MAX_CHARS
  const proposed = state === 'proposed'
  const editing = canManage && (description !== null || writing)
  const title = picture.place ? t('specs.knowledge.pictures.titleAt', { number: picture.number, place: picture.place }) : t('specs.knowledge.pictures.title', { number: picture.number })

  // stored as sent: the field follows the server again. Words that were not sent stay, also when the agent's proposal or a
  // colleague's description comes while somebody writes them
  const sent = useRef<string | null>(null)
  const now = `${state} ${stored}`
  const confirmed = description?.state === 'confirmed' ? description.text : null
  const seen = useOpened({ text: confirmed })
  const [known, setKnown] = useState(now)
  if (now !== known) {
    setKnown(now)
    const words = draft?.trim() ?? stored
    // what was refused is not stored: it stays too
    const isKept = words !== stored && (problem !== null || words !== sent.current)
    sent.current = null
    if (!isKept) {
      setDraft(null)
      seen.saw({ text: confirmed })
    }
    setWriting(isKept)
  }
  const send = (change: () => void) => {
    sent.current = text.trim()
    change()
  }

  return (
    <li className="flex min-w-0 flex-col gap-3 rounded-md border border-border p-3" aria-labelledby={`${id}-title`} data-knowledge-picture={picture.number} data-knowledge-picture-state={state}>
      <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h3 id={`${id}-title`} className="min-w-0 break-words text-label font-medium">{title}</h3>
        <span className="text-label-sm text-foreground/70">{t(STATE_KEYS[state])}</span>
      </div>
      {picture.viewable && !broken ? (
        <img src={src} alt={title} loading="lazy" onError={() => setBroken(true)} className={`max-h-80 min-h-16 max-w-full self-start rounded-md border border-border ${PAPER} object-contain`} data-knowledge-picture-image="" />
      ) : (
        <p className="flex items-start gap-2 text-label-sm text-foreground/70" data-knowledge-picture-none="">
          <ImageOff aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          {t(broken ? 'specs.knowledge.pictures.broken' : 'specs.knowledge.pictures.notShown')}
          {broken && (
            <button type="button" onClick={() => setBroken(false)} aria-describedby={`${id}-title`} className="underline underline-offset-2">{t('specs.knowledge.pictures.again')}</button>
          )}
        </p>
      )}
      {!canManage && description && <p className="whitespace-pre-line break-words text-label-sm" data-knowledge-picture-text="">{description.text}</p>}
      {canManage && !editing && (
        <div>
          <SecondaryButton onClick={() => setWriting(true)} aria-label={t('specs.knowledge.pictures.writeOf', { picture: title })} data-knowledge-picture-write="">{t('specs.knowledge.pictures.write')}</SecondaryButton>
        </div>
      )}
      {editing && (
        // no form of its own: the dialog around it is one
        <div role="group" aria-labelledby={`${id}-title`} className="flex flex-col gap-2">
          <label htmlFor={`${id}-text`} className="text-label-sm font-medium">{t(proposed ? 'specs.knowledge.pictures.proposal' : 'specs.knowledge.pictures.words')}</label>
          <textarea
            id={`${id}-text`}
            className="min-h-24 rounded-md border border-border bg-background px-3 py-2 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent"
            value={text}
            onChange={(e) => setDraft(e.target.value)}
            disabled={busy}
            autoFocus={writing}
            aria-describedby={over || problem ? `${id}-problem` : undefined}
            aria-invalid={over || problem ? true : undefined}
            data-knowledge-picture-text=""
          />
          {(over || problem) && (
            <p id={`${id}-problem`} role="alert" className="text-label-sm text-destructive">
              {over ? t('specs.knowledge.describe.tooLong', { max: KNOWLEDGE_DESCRIPTION_MAX_CHARS }) : t(problem!.key, problem!.values)}
            </p>
          )}
          {state !== 'none' && !proposed && draft === null && !description!.inText && <p role="status" className="text-label-sm text-foreground/70">{t('specs.knowledge.pictures.onItsWay')}</p>}
          <div className="flex flex-wrap items-center gap-2">
            {(proposed || text.trim() !== stored) && (
              <PrimaryButton onClick={() => send(() => onSave(text.trim(), seen))} disabled={busy || over || !text.trim()} data-knowledge-picture-confirm="">
                {t(proposed ? (text.trim() === stored ? 'specs.knowledge.pictures.confirm' : 'specs.knowledge.pictures.confirmCorrected') : 'specs.knowledge.pictures.save')}
              </PrimaryButton>
            )}
            {description && isAsked && !proposed ? (
              <span className="inline-flex flex-wrap items-center gap-2" role="group" aria-label={t('specs.knowledge.pictures.removeAsk')}>
                <span className="text-label-sm">{t('specs.knowledge.pictures.removeAsk')}</span>
                <DangerButton autoFocus onClick={() => (setIsAsked(false), send(onRemove))} disabled={busy} data-knowledge-picture-remove-confirm="">{t('specs.knowledge.pictures.removeConfirm')}</DangerButton>
                <SecondaryButton onClick={() => setIsAsked(false)} disabled={busy}>{t('specs.knowledge.cancel')}</SecondaryButton>
              </span>
            ) : description ? (
              // the agent proposes again what somebody rejects; words that a person confirmed are gone, so those are asked for
              <DangerButton onClick={() => (proposed ? send(onRemove) : setIsAsked(true))} disabled={busy} aria-label={t(proposed ? 'specs.knowledge.pictures.rejectOf' : 'specs.knowledge.pictures.removeOf', { picture: title })} data-knowledge-picture-remove="">
                {t(proposed ? 'specs.knowledge.pictures.reject' : 'specs.knowledge.pictures.remove')}
              </DangerButton>
            ) : (
              <SecondaryButton onClick={() => (setWriting(false), setDraft(null))} disabled={busy}>{t('specs.knowledge.cancel')}</SecondaryButton>
            )}
          </div>
        </div>
      )}
    </li>
  )
}

export interface DescribeDrawingsProps {
  data: KnowledgePictures & { agent: NonNullable<KnowledgePictures['agent']> }
  settingsHref: string
  busy: boolean
  problem: SpecsProblem | null
  /** The card that sets up an AI connection, when the agent has none it can use. */
  setup: React.ReactNode
  onDescribe(): void
}

/** The button with what is missing for it, or what the last job left. */
export function DescribeDrawings({ data, settingsHref, busy, problem, setup, onDescribe }: DescribeDrawingsProps) {
  const { t } = useTranslation()
  const { allowed, enabled, readiness, job } = data.agent
  const open = openPictures(data.pictures).length
  const active = isActive(job)
  const last = lastJobWords(data)
  if (!enabled) return <p className="text-label-sm text-foreground/70" data-knowledge-describe-drawings="off">{t('specs.knowledge.pictures.off')}</p>
  if (!allowed) {
    return (
      <p className="text-label-sm" data-knowledge-describe-drawings="not-allowed">
        {t('specs.knowledge.pictures.notAllowed')} <ShellLink href={settingsHref} className="underline underline-offset-2">{t('specs.agent.setup.openSettings')}</ShellLink>
      </p>
    )
  }
  if (!readiness.ready) return <div data-knowledge-describe-drawings="not-ready">{setup}</div>
  return (
    <div className="flex flex-col items-start gap-2" data-knowledge-describe-drawings="ready">
      {active ? (
        <JobInLine projectId={job!.projectId} jobId={waitingJob(job)}>
          <p role="status" className="text-label-sm" data-knowledge-describing="">{t('specs.knowledge.pictures.working')}</p>
        </JobInLine>
      ) : (
        <>
          {last && <p role="status" className="text-label-sm" data-knowledge-described={job?.status ?? ''}>{t(last.key, last.values)}</p>}
          {job?.status === 'failed' && <JobTrouble projectId={job.projectId} errorCode={job.errorCode} at={job.createdAt} />}
          {open > 0 ? (
            <PrimaryButton onClick={onDescribe} disabled={busy} data-knowledge-describe-start="">{t('specs.knowledge.pictures.describe')}</PrimaryButton>
          ) : (
            !last && <p className="text-label-sm text-foreground/70">{t('specs.knowledge.pictures.nothingLeft')}</p>
          )}
        </>
      )}
      {problem && !problem.silent && <Notice>{t(problem.key, problem.values)}</Notice>}
    </div>
  )
}

export interface FilePicturesDialogProps {
  orgId: string
  orgSlug: string
  file: Pick<KnowledgeFile, 'id' | 'name'>
  canManage: boolean
  client: Pick<PlatformClient, 'call'>
  problemOf(error: unknown): SpecsProblem
  /** The file is not there any more, or not for this person. */
  onGone(problem: SpecsProblem): void
  onClose(): void
  /** What it is drawn in: a dialog, which needs a page (the tests draw its parts without one). */
  Frame?: ComponentType<SettingsDialogProps>
}

export function FilePicturesDialog({ orgId, orgSlug, file, canManage, client, problemOf, onGone, onClose, Frame = SettingsDialog }: FilePicturesDialogProps) {
  const { t } = useTranslation()
  const [data, setData] = useState<KnowledgePictures | null>(null)
  const [busy, setBusy] = useState(false)
  const [describeProblem, setDescribeProblem] = useState<SpecsProblem | null>(null)
  const [pictureProblem, setPictureProblem] = useState<{ key: string; problem: SpecsProblem } | null>(null)
  const params = { orgId, fileId: file.id }
  const live = useRef(true)
  /** A read that began before a change must not bring back what was there before it. */
  const changes = useRef(0)

  const load = useCallback(async () => {
    const at = changes.current
    const answer = await client.call('specs.knowledge.pictures.list', { params: { orgId, fileId: file.id } })
    if (live.current && at === changes.current) setData(answer)
  }, [client, orgId, file.id])

  useEffect(() => {
    live.current = true
    load().catch((error: unknown) => live.current && onGone(problemOf(error)))
    return () => {
      live.current = false
    }
    // read once, when it opens
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const polling = data !== null && stillChanging(data)
  useEffect(() => {
    if (!polling) return
    // a read that fails is made again by the next turn
    const timer = setInterval(() => void load().catch(() => undefined), KNOWLEDGE_POLL_MS)
    return () => clearInterval(timer)
  }, [polling, load])

  async function run(change: () => Promise<void>, failed: (error: unknown) => void) {
    if (busy) return
    setBusy(true)
    setDescribeProblem(null)
    setPictureProblem(null)
    try {
      await change()
    } catch (error) {
      if (live.current) failed(error)
    } finally {
      if (live.current) setBusy(false)
    }
  }
  const changePicture = (key: string, change: () => Promise<KnowledgePicture['description']>, heard?: (error: unknown) => boolean) =>
    run(
      async () => {
        const description = await change()
        changes.current++
        if (live.current) setData((d) => d && { ...d, pictures: d.pictures.map((p) => (p.key === key ? { ...p, description } : p)) })
      },
      (error) => {
        setPictureProblem({ key, problem: changedTo(error, 'text') ?? problemOf(error) })
        if (heard?.(error)) void load().catch(() => undefined)
      },
    )
  const describe = () =>
    run(
      async () => {
        const { job } = await client.call('specs.knowledge.pictures.describe', { params })
        changes.current++
        if (live.current) setData((d) => d && { ...d, agent: d.agent && { ...d.agent, job } })
      },
      (error) => setDescribeProblem(agentProblem(error)),
    )

  const { agent } = data ?? { agent: null }
  return (
    <Frame
      name="knowledge-pictures"
      title={t('specs.knowledge.pictures.dialog', { name: file.name })}
      description={<p>{t(canManage ? 'specs.knowledge.pictures.intro' : 'specs.knowledge.pictures.introRead')}</p>}
      wide="lg"
      scrollBody
      steady
      onClose={onClose}
      actions={<SecondaryButton onClick={onClose} data-knowledge-pictures-close="">{t('specs.knowledge.pictures.close')}</SecondaryButton>}
    >
      {data === null ? (
        <LoadingStatus>{t('specs.knowledge.loading')}</LoadingStatus>
      ) : (
        <div className="flex min-w-0 flex-col gap-4">
          {agent && (
            <DescribeDrawings
              data={{ pictures: data.pictures, agent }}
              settingsHref={settingsPath(orgSlug, 'ai')}
              busy={busy}
              problem={describeProblem}
              setup={<AgentSetupCard client={client} orgId={orgId} orgSlug={orgSlug} readiness={agent.readiness} onChanged={load} />}
              onDescribe={() => void describe()}
            />
          )}
          {data.pictures.length === 0 && <p className="text-label-sm">{t('specs.knowledge.pictures.none')}</p>}
          <ul className="flex min-w-0 flex-col gap-3" aria-label={t('specs.knowledge.pictures.dialog', { name: file.name })}>
            {data.pictures.map((picture) => (
              <PictureItem
                key={picture.key}
                picture={picture}
                src={pictureSrc(orgId, file.id, picture.key)}
                canManage={canManage}
                busy={busy}
                problem={pictureProblem?.key === picture.key ? pictureProblem.problem : null}
                onSave={(text, { opened, heard }) => void changePicture(picture.key, async () => (await client.call('specs.knowledge.pictures.confirm', { params: { ...params, key: picture.key }, body: { text, was: opened } })).picture.description, heard)}
                onRemove={() => void changePicture(picture.key, async () => (await client.call('specs.knowledge.pictures.forget', { params: { ...params, key: picture.key } }), null))}
              />
            ))}
          </ul>
        </div>
      )}
    </Frame>
  )
}
