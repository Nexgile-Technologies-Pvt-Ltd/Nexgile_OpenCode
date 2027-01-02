/**
 * **Shared with this project** (SRC-8, #911), on a project's Knowledge page: the organisation's sources that its Owners and
 * Admins share with the project, with the connection each is read through and the files of each. They are read and searched
 * here as the project's own, and changed on the organisation's page only.
 *
 * An Owner or Admin of the project who may not connect anything asks the organisation's for documents here, in their own
 * words; the open question stands here until something is shared or somebody takes it back.
 */
import { useKeptOpen } from '../../shell/kept-place'
import { unlessGone } from '../specs-errors'
import { serverNow } from '../../server-clock'
import { SPECS_LIST } from '../components/specs-styles'
import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronDown, Share2 } from 'lucide-react'
import { KNOWLEDGE_SOURCE_ASK_MAX_CHARS, type KnowledgeFile, type KnowledgeSharedSource, type KnowledgeSourceAsk, type KnowledgeSourceList, type PlatformClient } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { usePagedList } from '../../settings/components/use-paged-list'
import { formatShortDateTime } from '../../settings/format'
import { useFlag } from '../../shell/flags'
import { useShellPath } from '../../shell/router'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { useOpened } from '../../shell/opened'
import { knowledgeFileHref } from '../paths'
import type { SpecsProblem } from '../specs-errors'
import { OriginalLink } from './FileSource'
import { KNOWLEDGE_PAGE } from './model'
import { sharingProblem, throughWords } from './sharing-model'
import { connectionKey, whenWords } from './sources-model'
import { KNOWLEDGE_PASSAGES_FLAG } from './text-blocks'

export interface SharedSourcesProps {
  orgId: string
  projectId: string
  /** Of the answer with the project's own sources; null until it is read. */
  shared: KnowledgeSourceList['shared'] | null
  ask: KnowledgeSourceAsk | null
  /** May ask the organisation's Owners and Admins for a source, and take the question back. */
  canAsk: boolean
  client: Pick<PlatformClient, 'call'>
  onAsk(ask: KnowledgeSourceAsk | null): void
}

export function SharedSources({ orgId, projectId, shared, ask, canAsk, client, onAsk }: SharedSourcesProps) {
  const { t, i18n } = useTranslation()
  const id = useId()
  const locale = i18n.language || 'en'
  if (!shared || (shared.length === 0 && !ask && !canAsk)) return null
  return (
    <section aria-labelledby={`${id}-title`} className="flex min-w-0 flex-col gap-3 rounded-lg border border-border bg-background p-3 sm:p-4" data-knowledge-shared="">
      <div className="flex min-w-0 items-center gap-3">
        <Share2 aria-hidden="true" className="size-5 shrink-0 text-accent" />
        <div className="flex min-w-0 flex-col gap-1">
          <h2 id={`${id}-title`} className="text-label-lg font-semibold">
            {t('specs.knowledge.shared.title')}
          </h2>
          <p className="text-label-sm text-foreground/70">{t(shared.length > 0 ? 'specs.knowledge.shared.intro' : 'specs.knowledge.shared.introNone')}</p>
        </div>
      </div>
      {shared.length > 0 && (
        <ul className={SPECS_LIST}>
          {shared.map((source) => (
            <SharedSourceRow key={source.id} source={source} orgId={orgId} projectId={projectId} client={client} locale={locale} />
          ))}
        </ul>
      )}
      {(ask || canAsk) && <AskForSource orgId={orgId} projectId={projectId} ask={ask} canAsk={canAsk} client={client} locale={locale} onAsk={onAsk} />}
    </section>
  )
}

export function SharedSourceRow({ source, orgId, projectId, client, locale, now = serverNow() }: { source: KnowledgeSharedSource; orgId: string; projectId: string; client: Pick<PlatformClient, 'call'>; locale: string; now?: number }) {
  const { t } = useTranslation()
  const id = useId()
  const [open, setOpen] = useKeptOpen(`shared.${source.id}`)
  const through = throughWords(source)
  const connection = connectionKey(source)
  return (
    <li className="flex min-w-0 flex-col gap-2 p-3 text-label-sm" data-knowledge-shared-source={source.id}>
      <h3 className="min-w-0 break-words text-label font-medium">{source.name}</h3>
      <p className="break-words text-foreground/70">
        {[
          ...(through ? [t(through.key, through.values)] : []),
          t('specs.knowledge.sources.files', { count: source.fileCount, number: formatNumber(source.fileCount, { locale }) }),
          source.syncedAt ? t('specs.knowledge.sources.syncedAt', { when: whenWords(source.syncedAt, now, locale) }) : t('specs.knowledge.sources.neverSynced'),
        ].join(' · ')}
      </p>
      {connection && <p className="break-words">{t(connection)}</p>}
      {source.fileCount > 0 && (
        <div className="flex min-w-0 flex-col gap-2">
          <button
            type="button"
            className="flex min-h-6 w-fit items-center gap-1.5 rounded font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            aria-expanded={open}
            aria-controls={`${id}-files`}
            aria-label={t(open ? 'specs.knowledge.shared.hideOf' : 'specs.knowledge.shared.showOf', { source: source.name })}
            onClick={() => setOpen(!open)}
            data-knowledge-shared-toggle=""
          >
            {t(open ? 'specs.knowledge.shared.hide' : 'specs.knowledge.shared.show')}
            <ChevronDown aria-hidden="true" className={`size-4 shrink-0 ${open ? 'rotate-180' : ''}`} />
          </button>
          <div id={`${id}-files`} className={open ? 'flex min-w-0 flex-col gap-2' : 'hidden'}>
            {open && <SharedFiles key={source.fileCount} source={source} orgId={orgId} projectId={projectId} client={client} />}
          </div>
        </div>
      )}
    </li>
  )
}

function SharedFiles({ source, orgId, projectId, client }: { source: KnowledgeSharedSource; orgId: string; projectId: string; client: Pick<PlatformClient, 'call'> }) {
  const { t } = useTranslation()
  const path = useShellPath()
  const reads = useFlag(KNOWLEDGE_PASSAGES_FLAG, orgId)
  const [snap, list] = usePagedList<KnowledgeFile>(`${projectId}:${source.id}`, (cursor) =>
    client.call('specs.knowledge.project.list', { params: { orgId, projectId }, query: { limit: KNOWLEDGE_PAGE, sourceId: source.id, ...(cursor ? { cursor } : {}) } }),
  )
  if (snap.status === 'loading') return <SkeletonRows rows={2} label={t('specs.knowledge.loading')} />
  if (snap.status === 'error' && snap.items.length === 0) return <SpecsProblemNotice problem={sharingProblem(snap.error)} onRetry={() => void list.load()} />
  if (snap.items.length === 0) return <p className="text-foreground/70">{t('specs.knowledge.shared.noFiles')}</p>
  return (
    <>
      <ul className="flex max-h-96 min-w-0 flex-col divide-y divide-border overflow-y-auto rounded-md border border-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" tabIndex={0} aria-label={t('specs.knowledge.shared.filesOf', { source: source.name })} data-knowledge-shared-files="">
        {snap.items.map((file) => {
          const href = reads && file.kind === 'file' && file.status === 'ready' ? knowledgeFileHref(path, file.id) : null
          return (
            <li key={file.id} className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2" data-knowledge-shared-file={file.id}>
              {href ? (
                <ShellLink href={href} className="min-w-0 break-words font-medium underline underline-offset-2">
                  {file.name}
                </ShellLink>
              ) : (
                <span className="min-w-0 break-words font-medium">{file.name}</span>
              )}
              {file.source?.state === 'withdrawn' && <span className="text-foreground/70">{t('specs.knowledge.source.withdrawn')}</span>}
              <OriginalLink name={file.name} url={file.source?.url} />
            </li>
          )
        })}
      </ul>
      {snap.error !== null && <SpecsProblemNotice problem={sharingProblem(snap.error)} />}
      {snap.hasMore && (
        <div>
          <SecondaryButton onClick={() => void list.loadMore()} disabled={snap.loadingMore} data-knowledge-shared-more="">
            {t(snap.loadingMore ? 'specs.knowledge.loading' : 'specs.knowledge.files.more')}
          </SecondaryButton>
        </div>
      )}
    </>
  )
}

export function AskForSource({ orgId, projectId, ask, canAsk, client, locale, onAsk }: { orgId: string; projectId: string; ask: KnowledgeSourceAsk | null; canAsk: boolean; client: Pick<PlatformClient, 'call'>; locale: string; onAsk(ask: KnowledgeSourceAsk | null): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [writing, setWriting] = useState(false)
  const [note, setNote] = useState('')
  const opened = useOpened({ note: ask?.note ?? null })
  const [missing, setMissing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const [announcement, setAnnouncement] = useState('')
  const running = useRef(false)
  const field = useRef<HTMLTextAreaElement>(null)
  const start = useRef<HTMLButtonElement>(null)
  const was = useRef(false)
  // The field opens and closes under the button that was pressed
  useEffect(() => {
    if (writing) field.current?.focus()
    else if (was.current) start.current?.focus()
    was.current = writing
  }, [writing])
  const params = { orgId, projectId }

  async function run(work: () => Promise<void>): Promise<boolean> {
    if (running.current) return false
    running.current = true
    setBusy(true)
    setProblem(null)
    try {
      await work()
      return true
    } catch (error) {
      setProblem(sharingProblem(error))
      return false
    } finally {
      running.current = false
      setBusy(false)
    }
  }
  const send = async (event: FormEvent) => {
    event.preventDefault()
    const words = note.trim()
    setMissing(words === '')
    if (words === '') return field.current?.focus()
    const sent = await run(async () => {
      onAsk((await opened.send((was) => client.call('specs.knowledgeShared.ask', { params, body: { note: words, was } }))).ask)
      setAnnouncement(t('specs.knowledge.shared.ask.sent'))
    })
    if (sent) setWriting(false)
  }
  // Its button goes away with the question: the focus moves to the one beside it
  const takeBack = () => {
    start.current?.focus()
    void run(async () => {
      await unlessGone(client.call('specs.knowledgeShared.dropAsk', { params }))
      onAsk(null)
      setNote('')
      setAnnouncement(t('specs.knowledge.shared.ask.takenBack'))
    })
  }

  return (
    <div className="flex min-w-0 flex-col gap-2 text-label-sm" data-knowledge-ask={ask ? 'open' : 'none'}>
      <p role="status" className="sr-only">
        {announcement}
      </p>
      {ask && !writing && (
        <div className="flex min-w-0 flex-col gap-1 rounded-md border border-border bg-foreground/[0.03] px-3 py-2" data-knowledge-ask-note="">
          <p className="text-foreground/70">
            {ask.askedBy
              ? t('specs.knowledge.shared.ask.askedBy', { person: ask.askedBy, when: formatShortDateTime(ask.askedAt, locale) ?? '' })
              : t('specs.knowledge.shared.ask.asked', { when: formatShortDateTime(ask.askedAt, locale) ?? '' })}
          </p>
          <p className="whitespace-pre-wrap wrap-anywhere">{ask.note}</p>
        </div>
      )}
      {canAsk && !writing && (
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <SecondaryButton
            ref={start}
            className="min-h-9 aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
            aria-disabled={busy || undefined}
            onClick={() => {
              if (busy) return
              setNote(ask?.note ?? '')
              opened.saw({ note: ask?.note ?? null })
              setMissing(false)
              setProblem(null)
              setWriting(true)
            }}
            data-knowledge-ask-start=""
          >
            {t(ask ? 'specs.knowledge.shared.ask.change' : 'specs.knowledge.shared.ask.start')}
          </SecondaryButton>
          {ask && (
            <SecondaryButton className="min-h-9" disabled={busy} onClick={takeBack} data-knowledge-ask-drop="">
              {t('specs.knowledge.shared.ask.takeBack')}
            </SecondaryButton>
          )}
        </div>
      )}
      {canAsk && writing && (
        <form className="flex min-w-0 flex-col gap-2" noValidate onSubmit={(event) => void send(event)}>
          <label htmlFor={`${id}-note`} className="font-medium">
            {t('specs.knowledge.shared.ask.label')}
          </label>
          <textarea
            ref={field}
            id={`${id}-note`}
            rows={3}
            maxLength={KNOWLEDGE_SOURCE_ASK_MAX_CHARS}
            value={note}
            disabled={busy}
            aria-invalid={missing ? true : undefined}
            aria-describedby={missing ? `${id}-hint ${id}-missing` : `${id}-hint`}
            onChange={(event) => {
              setNote(event.target.value)
              setMissing(false)
            }}
            className={`w-full rounded-md border bg-background px-3 py-2 text-foreground outline-none focus-visible:ring-2 focus-visible:ring-accent ${missing ? 'border-destructive' : 'border-border'}`}
            data-knowledge-ask-field=""
          />
          <p id={`${id}-hint`} className="text-foreground/70">
            {t('specs.knowledge.shared.ask.hint', { max: formatNumber(KNOWLEDGE_SOURCE_ASK_MAX_CHARS, { locale }) })}
          </p>
          {missing && (
            <p id={`${id}-missing`} role="alert" className="text-destructive">
              {t('specs.knowledge.shared.ask.missing')}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <PrimaryButton type="submit" disabled={busy} data-knowledge-ask-send="">
              {t(busy ? 'specs.knowledge.shared.ask.sending' : 'specs.knowledge.shared.ask.send')}
            </PrimaryButton>
            <SecondaryButton disabled={busy} onClick={() => setWriting(false)}>
              {t('specs.knowledge.cancel')}
            </SecondaryButton>
          </div>
        </form>
      )}
      <SpecsProblemNotice problem={problem} />
    </div>
  )
}
