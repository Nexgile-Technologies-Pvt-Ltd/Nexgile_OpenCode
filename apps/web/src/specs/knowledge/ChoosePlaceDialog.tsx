/**
 * **Connect a place** (SRC-4.2, #902), for the organisation's Owners and Admins: which connection, which space, and of it
 * everything, one page with everything below it, or the pages with a label. Then the files are counted, and only when the
 * person has seen the numbers and presses **Start copying** is anything copied.
 *
 * - The spaces are read once and found here by name or key; what matches none of them is looked up in the document system,
 *   where an address works too. Pages are looked for there.
 * - The count goes on when the dialog closes: it is a row of **Connected sources** then, and `review` opens it again.
 *   **Choose something else** gives it up.
 * - The server looks the choice up once more and decides every request; its refusals are worded in `choose-model.ts`.
 */
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { createIdempotencyKey, KNOWLEDGE_PLACE_LIMITS, KNOWLEDGE_SOURCE_NAME_MAX_CHARS, type KnowledgeConnection, type KnowledgePlace, type KnowledgeSource, type KnowledgeSourcePreview, type PlatformClient } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { useErrorSummary } from '../../pages/error-summary'
import { Notice, PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { Choice } from '../../settings/pages/ConnectionParts'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { byName, choiceAgain, choiceOf, choosable, chooseProblem, COUNT_POLL_MS, countErrorKey, labelFault, LOOK_AFTER_MS, matching, PAGE_PARTS, pageStatus, SHOWN_PLACES, spaceStatus, type ChooseProblem, type Part, type Words } from './choose-model'
import { CountedFiles } from './CountedFiles'
import type { KnowledgeScope } from './model'
import { PlacePicker } from './PlacePicker'
import { whenWords } from './sources-model'
import { usePlaces } from './use-places'

export interface ChoosePlaceDialogProps {
  scope: KnowledgeScope
  orgSlug: string
  client: Pick<PlatformClient, 'call'>
  /** A source that was counted, or is being counted: the dialog opens with its numbers. */
  review?: string
  /** A count was started or given up: the list of sources is not what it was. */
  onChanged(): void
  onStarted(source: KnowledgeSource): void
  onClose(): void
}

type Connections = { status: 'loading' } | { status: 'failed'; problem: ChooseProblem } | { status: 'ready'; items: KnowledgeConnection[] }
type Field = 'connection' | 'space' | 'page' | 'label' | 'name'

/** A connection has at most some thousands of spaces; a list that never ends is not read for ever. */
const SPACE_PARTS = 100

export function ChoosePlaceDialog({ scope, orgSlug, client, review, onChanged, onStarted, onClose }: ChoosePlaceDialogProps) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const id = useId()
  const { orgId, projectId } = scope
  const [connections, setConnections] = useState<Connections>({ status: 'loading' })
  const [connectionsRound, setConnectionsRound] = useState(0)
  const [connectionId, setConnectionId] = useState<string | null>(null)
  const [typedSpace, setTypedSpace] = useState('')
  const [space, setSpace] = useState<KnowledgePlace | null>(null)
  const [part, setPart] = useState<Part>('all')
  const [typedPage, setTypedPage] = useState('')
  const [page, setPage] = useState<KnowledgePlace | null>(null)
  const [label, setLabel] = useState('')
  /** The source whose count is shown; null while the place is chosen. */
  const [counting, setCounting] = useState<string | null>(review ?? null)
  const [preview, setPreview] = useState<KnowledgeSourcePreview | null>(null)
  const [previewRound, setPreviewRound] = useState(0)
  /** Null: the name the source has. */
  const [name, setName] = useState<string | null>(null)
  const [asked, setAsked] = useState(false)
  const [busy, setBusy] = useState<'count' | 'start' | 'back' | null>(null)
  const [problem, setProblem] = useState<ChooseProblem | null>(null)
  const running = useRef(false)
  const changed = useRef(onChanged)
  changed.current = onChanged
  const step = useRef<HTMLDivElement>(null)

  useEffect(() => {
    // Someone who only looks at a count needs no list of connections
    if (counting) return
    let gone = false
    setConnections({ status: 'loading' })
    client.call('specs.knowledgeConnections.list', { params: { orgId } }).then(
      (answer) => {
        if (gone) return
        const items = choosable(answer.connections, locale)
        setConnections({ status: 'ready', items })
        const open = items.filter((c) => c.state !== 'paused')
        setConnectionId((had) => (had && open.some((c) => c.id === had) ? had : open.length === 1 ? open[0]!.id : null))
      },
      (error: unknown) => {
        if (!gone) setConnections({ status: 'failed', problem: chooseProblem(error) })
      },
    )
    return () => {
      gone = true
    }
  }, [client, orgId, locale, connectionsRound, counting])

  // ── the space ──
  const choosing = counting === null
  const all = usePlaces({ client, orgId, connectionId: choosing ? connectionId : null, question: { kind: 'space' }, until: Number.POSITIVE_INFINITY, parts: SPACE_PARTS })
  const sorted = useMemo(() => byName(all?.places ?? [], locale), [all?.places, locale])
  const wanted = typedSpace.trim()
  const found = useMemo(() => matching(sorted, wanted), [sorted, wanted])
  const unknown = wanted !== '' && found.length === 0
  const looked = usePlaces({ client, orgId, connectionId: choosing && unknown ? connectionId : null, question: { kind: 'space', q: wanted }, until: SHOWN_PLACES, parts: 1, delayMs: LOOK_AFTER_MS })
  const spaces = unknown ? (looked?.places ?? []) : found

  // ── the page ──
  const wantedPage = typedPage.trim()
  const pages = usePlaces({ client, orgId, connectionId: choosing && space && part === 'page' ? connectionId : null, question: { kind: 'page', in: space?.id ?? '', q: wantedPage }, until: SHOWN_PLACES, parts: PAGE_PARTS, delayMs: wantedPage ? LOOK_AFTER_MS : 0 })

  const number = (n: number) => formatNumber(n, { locale })
  const split = (places: readonly KnowledgePlace[]) => {
    const shown = places.filter((p) => p.reason === null).length
    return { shown, refused: shown < places.length }
  }
  const said = (status: Words | null) => (status ? t(status.key, status.values) : '')

  // ── the count ──
  const readPreview = useCallback(
    async (sourceId: string, signal?: AbortSignal) => {
      const answer = await client.call('specs.knowledgeConnections.preview', { params: { orgId, sourceId } }, signal ? { signal } : {})
      return answer.preview
    },
    [client, orgId],
  )
  const state = counting && preview?.sourceId === counting ? preview.state : null
  useEffect(() => {
    if (!counting || state === 'counted' || state === 'failed') return
    const stop = new AbortController()
    const read = () => {
      readPreview(counting, stop.signal).then(
        (next) => {
          if (stop.signal.aborted) return
          setPreview(next)
          setProblem(null)
          if (next.state !== 'counting') changed.current()
        },
        (error: unknown) => {
          if (stop.signal.aborted) return
          const found = chooseProblem(error)
          setProblem(found)
          if (found.gone) clearInterval(timer)
        },
      )
    }
    const timer = setInterval(read, COUNT_POLL_MS)
    // At once for a count that is opened again; one that was started just now has answered
    if (state === null) read()
    return () => {
      clearInterval(timer)
      stop.abort()
    }
  }, [counting, state, readPreview, previewRound])

  // The fields went and the numbers came, or the other way round: the focus goes to what is there now
  const was = useRef(counting)
  useLayoutEffect(() => {
    if (was.current !== counting) step.current?.focus()
    was.current = counting
  }, [counting])

  // The dialog opens before its first field is there: that takes the focus when it comes, unless the person moved on
  const fieldsReady = choosing && connections.status === 'ready'
  /** What each browser gives the focus to when the dialog opens: the content, the dialog itself or its first button. */
  const focusedFirst = useRef<Element | null>(null)
  useEffect(() => {
    focusedFirst.current = document.activeElement
  }, [])
  useEffect(() => {
    const at = document.activeElement
    if (fieldsReady && (at === step.current || at === focusedFirst.current)) step.current?.querySelector<HTMLElement>('select, a[href]')?.focus()
  }, [fieldsReady])

  const faults: Partial<Record<Field, string | null>> = {
    connection: connectionId ? null : 'specs.knowledge.choose.connectionRequired',
    space: space ? null : 'specs.knowledge.choose.space.required',
    ...(part === 'page' ? { page: page ? null : 'specs.knowledge.choose.page.required' } : {}),
    ...(part === 'label' ? { label: labelFault(label) } : {}),
  }
  const words = (field: Field): string | null => {
    if (problem?.about === field) return t(problem.key, problem.values)
    const fault = asked && choosing ? faults[field] : null
    return fault ? t(fault) : null
  }
  const shownPreview = state === null ? null : preview
  const nameBlank = shownPreview?.state === 'counted' && name !== null && name.trim() === ''
  const nameWords = words('name') ?? (nameBlank ? t('specs.knowledge.choose.nameRequired') : null)
  const errors = useErrorSummary([
    ...(choosing
      ? [
          { id: `${id}-connection`, label: t('specs.knowledge.choose.connection'), message: words('connection') },
          ...(connectionId ? [{ id: `${id}-space`, label: t('specs.knowledge.choose.space.legend'), message: words('space') }] : []),
          ...(space && part === 'page' ? [{ id: `${id}-page`, label: t('specs.knowledge.choose.page.legend'), message: words('page') }] : []),
          ...(space && part === 'label' ? [{ id: `${id}-label`, label: t('specs.knowledge.choose.label'), message: words('label') }] : []),
        ]
      : [{ id: `${id}-name`, label: t('specs.knowledge.choose.name'), message: nameWords }]),
  ])

  /** One request that changes something at a time. */
  async function run(what: NonNullable<typeof busy>, work: () => Promise<void>) {
    if (running.current) return
    running.current = true
    setBusy(what)
    setProblem(null)
    try {
      await work()
    } catch (error) {
      const found = chooseProblem(error)
      setProblem(found)
      if (found.about) errors.show(true)
      if (found.stale && counting) {
        const now = await readPreview(counting).catch(() => null)
        if (now) setPreview(now)
        // a count that failed meanwhile says why itself: there are no numbers to read again
        if (now?.state === 'failed') setProblem(null)
      }
    } finally {
      running.current = false
      setBusy(null)
    }
  }

  const showCount = (next: KnowledgeSourcePreview) => {
    setPreview(next)
    setCounting(next.sourceId)
    setName(null)
    setAsked(false)
    onChanged()
  }
  const count = () => {
    if (Object.values(faults).some(Boolean)) {
      setAsked(true)
      errors.show(true)
      return
    }
    void run('count', async () => {
      const answer = await client.call('specs.knowledgeConnections.createSource', { params: { orgId, connectionId: connectionId! }, body: { projectId, choice: choiceOf(space!, part, page, label) } }, { idempotencyKey: createIdempotencyKey() })
      showCount(answer.preview)
    })
  }
  const countAgain = (before: KnowledgeSourcePreview) =>
    run('count', async () => {
      const answer = await client.call('specs.knowledgeConnections.createSource', { params: { orgId, connectionId: before.connectionId }, body: { projectId, choice: choiceAgain(before.choice) } }, { idempotencyKey: createIdempotencyKey() })
      showCount(answer.preview)
    })
  const start = (counted: KnowledgeSourcePreview) =>
    run('start', async () => {
      const wantedName = name?.trim()
      const answer = await client.call('specs.knowledgeConnections.start', { params: { orgId, sourceId: counted.sourceId }, body: wantedName !== undefined && wantedName !== counted.name ? { name: wantedName } : {} })
      onStarted(answer.source)
    })
  const chooseAnother = () =>
    run('back', async () => {
      // One that is gone already is what the person wants
      await client.call('specs.knowledge.sources.delete', { params: { orgId, sourceId: counting! }, query: {} }).catch((error: unknown) => {
        if (!chooseProblem(error).gone) throw error
      })
      setCounting(null)
      setPreview(null)
      onChanged()
    })

  const canStart = shownPreview?.state === 'counted' && shownPreview.limits.over === null
  /** A refused space is said under its field, but the count that is made again shows no such field. */
  const atField = problem?.about !== undefined && (choosing ? problem.about !== 'name' : problem.about === 'name' && canStart)
  const close = () => {
    if (!busy) onClose()
  }
  const submit = () => {
    if (choosing) return count()
    if (shownPreview?.state === 'failed') return void countAgain(shownPreview)
    if (canStart && nameBlank) return errors.show(true)
    if (canStart) void start(shownPreview)
  }
  const none = connections.status === 'ready' && connections.items.length === 0

  return (
    <SettingsDialog
      name="choose-place"
      wide="lg"
      scrollBody
      title={!shownPreview ? t('specs.knowledge.choose.title') : t(shownPreview.state === 'counted' ? 'specs.knowledge.choose.countedTitle' : shownPreview.state === 'failed' ? 'specs.knowledge.choose.failedTitle' : 'specs.knowledge.choose.countingTitle', { source: shownPreview.name })}
      busy={busy !== null}
      onClose={close}
      onSubmit={submit}
      actions={
        choosing ? (
          <>
            <SecondaryButton onClick={close} disabled={busy !== null}>
              {t('specs.knowledge.cancel')}
            </SecondaryButton>
            {!none && (
              <PrimaryButton type="submit" disabled={busy !== null || connections.status !== 'ready'} data-choose-count="">
                {t(busy === 'count' ? 'specs.knowledge.choose.countingNow' : 'specs.knowledge.choose.count')}
              </PrimaryButton>
            )}
          </>
        ) : (
          <>
            <SecondaryButton onClick={() => void chooseAnother()} disabled={busy !== null} data-choose-back="">
              {t('specs.knowledge.choose.another')}
            </SecondaryButton>
            <SecondaryButton onClick={close} disabled={busy !== null} data-choose-close="">
              {t('specs.knowledge.choose.close')}
            </SecondaryButton>
            {shownPreview?.state === 'failed' && (
              <PrimaryButton type="submit" disabled={busy !== null} data-choose-again="">
                {t(busy === 'count' ? 'specs.knowledge.choose.countingNow' : 'specs.knowledge.choose.countAgain')}
              </PrimaryButton>
            )}
            {canStart && (
              <PrimaryButton type="submit" disabled={busy !== null} data-choose-start="">
                {t(busy === 'start' ? 'specs.knowledge.choose.starting' : 'specs.knowledge.choose.start')}
              </PrimaryButton>
            )}
          </>
        )
      }
    >
      <div ref={step} tabIndex={-1} className="flex min-w-0 flex-col gap-4 outline-none" data-choose-step={choosing ? 'choose' : (state ?? 'counting')}>
        {errors.summary}
        {choosing && (
          <>
            <p className="text-label-sm">{t('specs.knowledge.choose.help')}</p>
            {connections.status === 'loading' && <SkeletonRows rows={2} label={t('specs.knowledge.choose.loadingConnections')} />}
            {connections.status === 'failed' && <SpecsProblemNotice problem={connections.problem} onRetry={() => setConnectionsRound((n) => n + 1)} />}
            {none && (
              <p className="text-label-sm" data-choose-no-connection="">
                {t('specs.knowledge.choose.noConnection')}{' '}
                <ShellLink href={`/o/${encodeURIComponent(orgSlug)}/settings/connections`} className="font-medium text-accent underline underline-offset-2">
                  {t('specs.knowledge.choose.toConnections')}
                </ShellLink>
              </p>
            )}
            {connections.status === 'ready' && !none && (
              <ConnectionField
                id={`${id}-connection`}
                connections={connections.items}
                value={connectionId}
                error={words('connection')}
                busy={busy !== null}
                onPick={(next) => {
                  setConnectionId(next)
                  setSpace(null)
                  setPage(null)
                  setTypedSpace('')
                  setTypedPage('')
                  setProblem(null)
                }}
              />
            )}
            {connectionId && connections.status === 'ready' && (
              <PlacePicker
                id={`${id}-space`}
                name="space"
                legend={t('specs.knowledge.choose.space.legend')}
                label={t('specs.knowledge.choose.space.search')}
                hint={t('specs.knowledge.choose.space.searchHint')}
                typed={typedSpace}
                places={spaces}
                chosen={space}
                status={said(spaceStatus({ all: all?.state ?? 'done', of: sorted.length, unknown, looked: looked?.state ?? null, ...split(spaces) }, number))}
                error={words('space')}
                busy={busy !== null}
                onType={setTypedSpace}
                onChoose={(next) => {
                  setSpace(next)
                  if (next.id !== space?.id) {
                    setPage(null)
                    setTypedPage('')
                  }
                  setProblem(null)
                }}
              >
                {all?.state === 'failed' && <SpecsProblemNotice problem={all.problem} onRetry={all.goOn} />}
                {unknown && looked?.state === 'failed' && all?.state !== 'failed' && <SpecsProblemNotice problem={looked.problem} onRetry={looked.goOn} />}
              </PlacePicker>
            )}
            {space && connectionId && (
              <Choice
                legend={t('specs.knowledge.choose.part.legend')}
                name="part"
                value={part}
                busy={busy !== null}
                onPick={(next: Part) => {
                  setPart(next)
                  setProblem(null)
                }}
                options={[
                  { value: 'all', label: t('specs.knowledge.choose.part.all') },
                  { value: 'page', label: t('specs.knowledge.choose.part.page') },
                  { value: 'label', label: t('specs.knowledge.choose.part.label') },
                ]}
              />
            )}
            {space && connectionId && part === 'page' && (
              <PlacePicker
                id={`${id}-page`}
                name="page"
                legend={t('specs.knowledge.choose.page.legend')}
                label={t('specs.knowledge.choose.page.search')}
                hint={t('specs.knowledge.choose.page.searchHint')}
                typed={typedPage}
                places={pages?.places ?? []}
                chosen={page}
                status={said(pages && pageStatus({ state: pages.state, found: split(pages.places).shown, refused: split(pages.places).refused, typed: wantedPage !== '' }, number))}
                error={words('page')}
                busy={busy !== null}
                onType={setTypedPage}
                onChoose={(next) => {
                  setPage(next)
                  setProblem(null)
                }}
              >
                {pages?.state === 'failed' && <SpecsProblemNotice problem={pages.problem} onRetry={pages.goOn} />}
                {pages?.state === 'more' && pages.places.length < SHOWN_PLACES && (
                  <div>
                    <SecondaryButton onClick={pages.goOn} data-place-go-on="">
                      {t('specs.knowledge.choose.page.goOn')}
                    </SecondaryButton>
                  </div>
                )}
              </PlacePicker>
            )}
            {space && connectionId && part === 'label' && (
              <TextField
                id={`${id}-label`}
                label={t('specs.knowledge.choose.label')}
                hint={t('specs.knowledge.choose.labelHint')}
                error={words('label')}
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                maxLength={KNOWLEDGE_PLACE_LIMITS.labelChars}
                value={label}
                disabled={busy !== null}
                onChange={(event) => setLabel(event.target.value)}
                data-choose-label=""
              />
            )}
          </>
        )}
        {!choosing && (
          <>
            {/* The number changes every two seconds: only what the count became is read out */}
            <p role="status" className={shownPreview?.state === 'counted' ? 'sr-only' : 'text-label-sm'} data-choose-status="">
              {shownPreview?.state === 'counted' ? t('specs.knowledge.choose.counted') : shownPreview?.state === 'failed' ? `${t(countErrorKey(shownPreview.errorCode), { files: number(shownPreview.limits.files) })} ${t('specs.knowledge.choose.failed.nothingCopied')}` : problem?.gone ? '' : t('specs.knowledge.choose.countingHelp')}
            </p>
            {shownPreview?.state === 'counting' && (
              <p className="text-label-sm font-medium tabular-nums" data-choose-found={shownPreview.found}>
                {t('specs.knowledge.choose.foundSoFar', { count: shownPreview.found, number: number(shownPreview.found) })}
              </p>
            )}
            {shownPreview?.state === 'counting' && shownPreview.waitUntil && Date.parse(shownPreview.waitUntil) > Date.now() && (
              <p className="text-label-sm" data-choose-wait="">
                {t('specs.knowledge.choose.waitUntil', { when: whenWords(shownPreview.waitUntil, Date.now(), locale) })}
              </p>
            )}
            {shownPreview?.state === 'counted' && (
              <>
                <CountedFiles preview={shownPreview} locale={locale} />
                {canStart && (
                  <TextField
                    id={`${id}-name`}
                    label={t('specs.knowledge.choose.name')}
                    hint={t('specs.knowledge.choose.nameHint')}
                    error={nameWords}
                    autoComplete="off"
                    maxLength={KNOWLEDGE_SOURCE_NAME_MAX_CHARS}
                    value={name ?? shownPreview.name}
                    disabled={busy !== null}
                    onChange={(event) => {
                      setName(event.target.value)
                      if (problem?.about === 'name') setProblem(null)
                    }}
                    data-choose-name=""
                  />
                )}
                <p className="text-label-sm text-foreground/70">{t('specs.knowledge.choose.expires', { when: whenWords(shownPreview.expiresAt, Date.now(), locale) })}</p>
              </>
            )}
          </>
        )}
        {problem && !atField && !problem.silent && (
          <div className="flex flex-col items-start gap-2" data-choose-problem={problem.key}>
            <Notice>{t(problem.key, problem.values)}</Notice>
            {!choosing && state === null && !problem.gone && (
              <SecondaryButton
                onClick={() => {
                  setProblem(null)
                  setPreviewRound((n) => n + 1)
                }}
              >
                {t('specs.project.retry')}
              </SecondaryButton>
            )}
          </div>
        )}
      </div>
    </SettingsDialog>
  )
}

/** The connection the place is chosen from; a paused one is there, and says that it is paused. */
function ConnectionField({ id, connections, value, error, busy, onPick }: { id: string; connections: readonly KnowledgeConnection[]; value: string | null; error: string | null; busy: boolean; onPick(id: string | null): void }) {
  const { t } = useTranslation()
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={id} className="text-label-sm font-medium text-foreground">
        {t('specs.knowledge.choose.connection')}
      </label>
      <select
        id={id}
        value={value ?? ''}
        disabled={busy}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : undefined}
        className={`h-9 min-w-0 max-w-full rounded-md border bg-background px-2 text-label-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-accent ${error ? 'border-destructive' : 'border-border'}`}
        onChange={(event) => onPick(event.target.value || null)}
        data-choose-connection=""
      >
        {value === null && <option value="">{t('specs.knowledge.choose.connectionPick')}</option>}
        {connections.map((c) => (
          <option key={c.id} value={c.id} disabled={c.state === 'paused'}>
            {c.state === 'paused' ? t('specs.knowledge.choose.connectionPaused', { name: c.name }) : c.name}
          </option>
        ))}
      </select>
      {error && (
        <p id={`${id}-error`} className="text-label-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  )
}
