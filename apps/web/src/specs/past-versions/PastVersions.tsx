/**
 * JSY-5: **Before Nexgile**, the part of the History tab under the document's versions. It shows what a person took
 * over from the document's earlier life: each entry says where it comes from, what the original says, who took it over
 * and what proves it. It looks different from a version on purpose: an entry cannot be opened, compared or restored,
 * and it is no approval of a phase.
 *
 * People who may restore versions (project Admins and Owners) also see how many entries wait for them, and can take over
 * more (`TakeOverDialog`) and remove an entry. Everybody else sees nothing while there is nothing.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { History } from 'lucide-react'
import type { PastVersion, PastVersionList, PlatformClient } from '@nexgile/platform-client'
import { DangerButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { SpecsProblemNotice } from '../components/parts'
import { eventsProjectOf, type SpecDocumentContext } from '../editor/registries'
import { knowledgeDownloadPath } from '../knowledge/model'
import { fileAt, OpenAtSource } from '../knowledge/OpenAtSource'
import type { SpecsProblem } from '../specs-errors'
import { useVersionTimes } from '../versions/parts'
import { onProjectEvent } from '../versions/store'
import { factWords, FIELD_KEYS, originWords, PAST_VERSIONS_EVENT, pastVersionProblem, titleOf } from './model'
import { TakeOverDialog } from './TakeOverDialog'

export type PastVersionsClient = Pick<PlatformClient, 'call'>

const LINK = 'underline underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-accent'

/** An entry in words. `actions`: what the reader may do with it. */
export function PastVersionItem({ orgId, entry, onRemove }: { orgId: string; entry: PastVersion; onRemove?(): void }) {
  const { t } = useTranslation()
  const { day, date } = useDays()
  const title = titleOf(entry)
  const name = t(title.key, title.values)
  const origin = originWords(entry, date)
  const { proof } = entry
  return (
    <li className="flex min-w-0 flex-col gap-1 border-l-2 border-dashed border-border py-1 pl-3 text-label-sm" data-past-version={entry.id} data-past-version-origin={entry.origin}>
      <span className="flex min-w-0 flex-wrap items-center gap-1.5">
        <span className="min-w-0 break-words font-medium" dir="auto">{name}</span>
        <span className="shrink-0 rounded border border-dashed border-border px-1 text-foreground/70">{t('specs.pastVersions.badge')}</span>
      </span>
      <p className="min-w-0 break-words" data-past-version-words="">
        {[origin, ...factWords(entry, day)].flatMap((w) => (w ? [t(w.key, w.values)] : [])).join(' ')}
      </p>
      {entry.corrected && <p className="min-w-0 break-words" data-past-version-corrected="">{t('specs.pastVersions.entry.corrected', { what: entry.corrected.map((f) => t(FIELD_KEYS[f])).join(', ') })}</p>}
      {entry.quote && (
        <p className="min-w-0 break-words text-foreground/70" data-past-version-quote="">
          {t('specs.pastVersions.entry.quote')} <q dir="auto">{entry.quote}</q>
        </p>
      )}
      {proof.removedAt && <p className="text-foreground/70" data-past-version-removed="">{t('specs.sources.passageRemoved', { date: date(proof.removedAt) })}</p>}
      <span className="flex min-w-0 flex-wrap gap-x-3 gap-y-1">
        {proof.atSource && <OpenAtSource file={fileAt(proof.fileName ?? name, proof.atSource)} className={`${LINK} inline-flex items-center gap-1`} />}
        {proof.fileId && proof.fileVersion !== null && proof.fileName !== null && !proof.atSource && (
          <a href={knowledgeDownloadPath(orgId, proof.fileId, proof.fileVersion)} className={LINK} aria-label={t('specs.pastVersions.entry.proofFileOf', { name: proof.fileName, entry: name })} data-past-version-proof="file">
            {t('specs.pastVersions.entry.proofFile')}
          </a>
        )}
        {proof.url && (
          <a href={proof.url} target="_blank" rel="noopener noreferrer nofollow" className={LINK} aria-label={t('specs.pastVersions.entry.proofLinkOf', { entry: name })} data-past-version-proof="link">
            {t('specs.pastVersions.entry.proofLink')}
          </a>
        )}
        {onRemove && (
          <button type="button" className={LINK} onClick={onRemove} aria-label={t('specs.pastVersions.removeOf', { entry: name })} data-past-version-remove="">
            {t('specs.pastVersions.remove')}
          </button>
        )}
      </span>
      <details className="min-w-0 text-foreground/70">
        <summary className="w-fit cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-accent" aria-label={t('specs.pastVersions.entry.moreOf', { entry: name })}>{t('specs.pastVersions.entry.more')}</summary>
        <dl className="mt-1 grid min-w-0 grid-cols-[auto_minmax(0,1fr)] gap-x-2 gap-y-0.5" data-past-version-more="">
          <dt>{t('specs.pastVersions.entry.takenBy')}</dt>
          <dd className="min-w-0 break-words" dir="auto">{entry.takenOverByName ?? t('specs.pastVersions.entry.nobody')}</dd>
          {proof.fileName && (
            <>
              <dt>{t('specs.pastVersions.entry.file')}</dt>
              <dd className="min-w-0 break-words" dir="auto">{t('specs.pastVersions.entry.fileVersion', { name: proof.fileName, version: proof.fileVersion })}</dd>
            </>
          )}
          {proof.sha256 && (
            <>
              <dt>{t('specs.pastVersions.entry.sum')}</dt>
              <dd className="min-w-0 break-all font-mono" data-past-version-sum="">{proof.sha256}</dd>
            </>
          )}
        </dl>
      </details>
    </li>
  )
}

/** The day of a moment, and a `YYYY-MM-DD`, in the person's language. */
export function useDays() {
  const { day } = useVersionTimes()
  const date = useCallback((iso: string) => day(localDay(new Date(iso))), [day])
  return { day, date }
}
const localDay = (at: Date): string => `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, '0')}-${String(at.getDate()).padStart(2, '0')}`

/** The list, read when the panel opens and on the project's events; `set` keeps a newer state than a read that is on its way. */
export function usePastVersions(client: PastVersionsClient, at: { orgId: string; documentId: string; eventsProject: string | null }) {
  const { orgId, documentId, eventsProject } = at
  const [data, setData] = useState<PastVersionList | null>(null)
  const [error, setError] = useState<unknown>(null)
  const { current: round } = useRef({ now: 0 })
  const load = useCallback(async () => {
    const mine = ++round.now
    try {
      const answer = await client.call('specs.pastVersions.list', { params: { orgId, documentId } })
      if (mine !== round.now) return
      setData(answer)
      setError(null)
    } catch (err) {
      if (mine === round.now) setError(err)
    }
  }, [client, orgId, documentId, round])
  useEffect(() => {
    setData(null)
    void load()
    const stop = eventsProject === null ? () => undefined : onProjectEvent(orgId, eventsProject, (event) => void (event.documentId === documentId && event.type === PAST_VERSIONS_EVENT && load()))
    return () => {
      stop()
      round.now++
    }
  }, [load, orgId, documentId, eventsProject, round])
  return { data, error, load }
}

export interface PastVersionsViewProps {
  orgId: string
  data: PastVersionList | null
  problem: SpecsProblem | null
  onRetry(): void
  onOpen(): void
  onRemove(entry: PastVersion): void
}

/** The part of the panel; nothing for a reader while there is nothing. */
export function PastVersionsView({ orgId, data, problem, onRetry, onOpen, onRemove }: PastVersionsViewProps) {
  const { t } = useTranslation()
  if (problem) return <SpecsProblemNotice problem={problem} onRetry={onRetry} />
  if (!data) return <div data-answer-waits="" />
  const { items, proposed, manage } = data
  const offers = manage?.enabled === true
  if (items.length === 0 && !offers) return null
  return (
    <section className="flex min-w-0 flex-col gap-2 border-t border-border pt-2" aria-labelledby="past-versions-title" data-past-versions={items.length}>
      <h3 id="past-versions-title" className="flex items-center gap-1.5 text-label-sm font-medium text-foreground/70">
        <History aria-hidden="true" className="size-3.5 shrink-0" />
        {t('specs.pastVersions.title')}
      </h3>
      {items.length > 0 && (
        <>
          <p className="text-label-sm text-foreground/70">{t('specs.pastVersions.about')}</p>
          <ul className="flex min-w-0 flex-col gap-3">
            {items.map((entry) => (
              <PastVersionItem key={entry.id} orgId={orgId} entry={entry} {...(manage ? { onRemove: () => onRemove(entry) } : {})} />
            ))}
          </ul>
        </>
      )}
      {offers && proposed.length > 0 && <p className="text-label-sm" data-past-versions-waiting={proposed.length}>{t('specs.pastVersions.waiting', { count: proposed.length })}</p>}
      {offers && (
        <SecondaryButton className="self-start" onClick={onOpen} aria-haspopup="dialog" data-past-versions-open="">
          {t(proposed.length > 0 ? 'specs.pastVersions.check' : 'specs.pastVersions.takeOver')}
        </SecondaryButton>
      )}
    </section>
  )
}

export function PastVersions({ ctx, client }: { ctx: SpecDocumentContext; client: PastVersionsClient }) {
  const { orgId, documentId, projectId } = ctx
  const { data, error, load } = usePastVersions(client, { orgId, documentId, eventsProject: eventsProjectOf(ctx) })
  const [open, setOpen] = useState(false)
  const [removing, setRemoving] = useState<PastVersion | null>(null)
  return (
    <>
      <PastVersionsView orgId={orgId} data={data} problem={error ? pastVersionProblem(error) : null} onRetry={() => void load()} onOpen={() => setOpen(true)} onRemove={setRemoving} />
      {open && data?.manage && <TakeOverDialog client={client} orgId={orgId} projectId={projectId} documentId={documentId} data={data} reload={load} onClose={() => setOpen(false)} />}
      {removing && (
        <RemoveDialog
          client={client}
          orgId={orgId}
          entry={removing}
          onClose={() => setRemoving(null)}
          onRemoved={() => {
            setRemoving(null)
            void load()
          }}
        />
      )}
    </>
  )
}

export function RemoveDialog({ client, orgId, entry, onClose, onRemoved }: { client: PastVersionsClient; orgId: string; entry: PastVersion; onClose(): void; onRemoved(): void }) {
  const { t } = useTranslation()
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const title = titleOf(entry)
  async function remove() {
    if (busy) return
    setBusy(true)
    setProblem(null)
    try {
      await client.call('specs.pastVersions.remove', { params: { orgId, documentId: entry.documentId }, body: { ids: [entry.id] } })
      onRemoved()
    } catch (error) {
      setProblem(pastVersionProblem(error))
      setBusy(false)
    }
  }
  return (
    <SettingsDialog
      name="past-version-remove"
      title={t('specs.pastVersions.removeTitle', { entry: t(title.key, title.values) })}
      description={<p>{t('specs.pastVersions.removeWords')}</p>}
      busy={busy}
      onClose={onClose}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.versions.cancel')}</SecondaryButton>
          <DangerButton onClick={() => void remove()} disabled={busy} data-past-version-remove-confirm="">{t(busy ? 'specs.pastVersions.removing' : 'specs.pastVersions.remove')}</DangerButton>
        </>
      }
    >
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}
