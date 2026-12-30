/**
 * **Connect a place** (SRC-4.2, #902), for the organisation's Owners and Admins: which connection, which space, and of it
 * everything, one page with everything below it, or the pages with a label. Then the files are counted, and only when the
 * person has seen the numbers and presses **Start copying** is anything copied.
 *
 * In SharePoint (SRC-3.2, #899) it is a library or a folder (`SiteBrowser`), and what is left out of it (`FiltersFields`);
 * or a list, or the pages of a site (SRC-14, #917), of which nothing is left out: how it becomes files is said instead. In
 * Notion (SRC-12, #915) it is a page with everything below it, or a database.
 * `change` opens the same fields for a source that is copied already: its files are counted with the other filters, and
 * until the person confirms the new numbers everything stays as it is.
 *
 * - The spaces are read once and found here by name or key; what matches none of them is looked up in the document system,
 *   where an address works too. Pages are looked for there.
 * - The count goes on when the dialog closes: it is a row of **Connected sources** then, and `review` opens it again.
 *   **Choose something else** gives it up.
 * - With the numbers the person says who can read the copies (SRC-6, #908): the same people as at the source, unless they
 *   choose something else. Notion does not say who that is, which stands here before anything is counted: they always choose.
 * - A source of the organisation's own files is for everyone in the organisation or for the projects that are ticked
 *   (SRC-8, #911), before its first file is here.
 * - The server looks the choice up once more and decides every request; its refusals are worded in `choose-model.ts`.
 */
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { createIdempotencyKey, KNOWLEDGE_PLACE_LIMITS, KNOWLEDGE_SOURCE_NAME_MAX_CHARS, type KnowledgeConnection, type KnowledgeOriginals, type KnowledgePlace, type KnowledgeSource, type KnowledgeSourcePreview, type KnowledgeStoredFilters, type PlatformClient } from '@nexgile/platform-client'
import { isFocusLost } from '@nexgile/ui/focus-soon'
import { formatNumber } from '../../format'
import { useErrorSummary } from '../../pages/error-summary'
import { Notice, PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { serverNow } from '../../server-clock'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { Choice } from '../../settings/components/form-fields'
import { useFlag, useOpenSystems } from '../../shell/flags'
import { useOptionalCurrentOrg } from '../../shell/OrgRoute'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { projectsStore } from '../hooks/useSpecsProject'
import { becomesKey, browserWords, byName, canLeaveOut, choiceAgain, choiceOf, choosable, chooseProblem, COUNT_POLL_MS, countErrorKey, isBrowsed, labelFault, LOOK_AFTER_MS, matching, originalsOf, overAs, PAGE_PARTS, pageStatus, SHOWN_PLACES, spaceStatus, type ChooseProblem, type Part, type Trail, type Words } from './choose-model'
import { countSentence } from './counted-model'
import { CountedFiles } from './CountedFiles'
import { EVERYTHING, filtersOf, formOf, formProblems, type FiltersForm } from './filters-model'
import { FiltersFields } from './FiltersFields'
import type { KnowledgeScope } from './model'
import { PlacePicker } from './PlacePicker'
import { NEW_READERS, readersBody, readersFault, systemOf, tellsReaders, withoutSourceRule, type ReadersDraft } from './readers-model'
import { ProjectsChoice } from './ProjectsChoice'
import { ReadersChoice } from './ReadersChoice'
import { FOR_EVERYONE, type SharingDraft } from './sharing-model'
import { SiteBrowser } from './SiteBrowser'
import { whenWords } from './sources-model'
import { usePlaces } from './use-places'

export interface ChoosePlaceDialogProps {
  scope: KnowledgeScope
  orgSlug: string
  client: Pick<PlatformClient, 'call'>
  /** A source that was counted, or is being counted: the dialog opens with its numbers. */
  review?: string
  /** A source that is copied from SharePoint, to leave other files of it out. */
  change?: Pick<KnowledgeSource, 'id' | 'name'>
  /** The connection that is chosen when the dialog opens. */
  connection?: string
  /** SRC-19: after how many days that source deletes the copy of a file that is gone there. */
  deleteAfter?: number | null
  /** A count was started or given up: the list of sources is not what it was. */
  onChanged(): void
  /** `first` is false when a source that was copied already has other filters now. */
  onStarted(source: KnowledgeSource, first: boolean): void
  /** The other filters of a source were given up: it stays as it was. */
  onKept(name: string): void
  onClose(): void
}

type Connections = { status: 'loading' } | { status: 'failed'; problem: ChooseProblem } | { status: 'ready'; items: KnowledgeConnection[] }
type Field = 'connection' | 'space' | 'page' | 'label' | 'place' | 'name'
/** What is copied of SharePoint, by its id and its names from the site down; `trail` where it was opened here. */
interface ChosenPlace {
  id: string
  kind: string
  names: readonly string[]
  trail: Trail
}
const NOWHERE: Trail = []

/** A connection has at most some thousands of spaces; a list that never ends is not read for ever. */
const SPACE_PARTS = 100

export function ChoosePlaceDialog({ scope, orgSlug, client, review, change, connection: chosenConnection, deleteAfter = null, onChanged, onStarted, onKept, onClose }: ChoosePlaceDialogProps) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const id = useId()
  const { orgId, projectId } = scope
  const [connections, setConnections] = useState<Connections>({ status: 'loading' })
  const [connectionsRound, setConnectionsRound] = useState(0)
  const [connectionId, setConnectionId] = useState<string | null>(chosenConnection ?? null)
  const [typedSpace, setTypedSpace] = useState('')
  const [space, setSpace] = useState<KnowledgePlace | null>(null)
  const [part, setPart] = useState<Part>('all')
  const [typedPage, setTypedPage] = useState('')
  const [page, setPage] = useState<KnowledgePlace | null>(null)
  const [label, setLabel] = useState('')
  const [place, setPlace] = useState<ChosenPlace | null>(null)
  const [form, setForm] = useState<FiltersForm>(EVERYTHING)
  /** The source that is copied already and gets other filters; null for a new one. */
  const [changing, setChanging] = useState<{ id: string; name: string } | null>(change ?? null)
  /** What is copied of `change` now is read, or could not be. */
  const [reading, setReading] = useState<{ problem: ChooseProblem | null } | null>(change ? { problem: null } : null)
  const [readingRound, setReadingRound] = useState(0)
  /** What the browser has open when the person wants another place. */
  const [opened, setOpened] = useState<Trail>(NOWHERE)
  /** The source whose count is shown; null while the place is chosen. */
  const [counting, setCounting] = useState<string | null>(review ?? null)
  const [preview, setPreview] = useState<KnowledgeSourcePreview | null>(null)
  const [previewRound, setPreviewRound] = useState(0)
  /** Null: the name the source has. */
  const [name, setName] = useState<string | null>(null)
  const [chosenReaders, setReaders] = useState<ReadersDraft>(NEW_READERS)
  /** SRC-11: what the person chose to keep; null: what fits. */
  const [chosenOriginals, setOriginals] = useState<KnowledgeOriginals | null>(null)
  const [readersAsked, setReadersAsked] = useState(false)
  /** SRC-8: for whom a new source of the organisation's own files is. */
  const [sharing, setSharing] = useState<SharingDraft>(FOR_EVERYONE)
  const [asked, setAsked] = useState(false)
  const [busy, setBusy] = useState<'count' | 'start' | 'back' | null>(null)
  const [problem, setProblem] = useState<ChooseProblem | null>(null)
  const running = useRef(false)
  const connectionWas = useRef(connectionId)
  connectionWas.current = connectionId
  const changed = useRef(onChanged)
  changed.current = onChanged
  const step = useRef<HTMLDivElement>(null)
  const { isOff } = useOpenSystems(orgId)

  useEffect(() => {
    // Someone who only looks at a count, or changes what a source copies, needs no list of connections
    if (counting || changing) return
    let gone = false
    // the list that is there stays while it is read again
    setConnections((before) => (before.status === 'ready' ? before : { status: 'loading' }))
    client.call('specs.knowledgeConnections.list', { params: { orgId } }).then(
      (answer) => {
        if (gone) return
        const items = choosable(answer.connections, locale, isOff)
        setConnections({ status: 'ready', items })
        const open = items.filter((c) => c.state !== 'paused')
        const had = connectionWas.current
        if (had && open.some((c) => c.id === had)) return
        setConnectionId(open.length === 1 ? open[0]!.id : null)
        setPlace(null)
      },
      (error: unknown) => {
        if (!gone) setConnections({ status: 'failed', problem: chooseProblem(error) })
      },
    )
    return () => {
      gone = true
    }
  }, [client, orgId, locale, connectionsRound, counting, changing, isOff])

  const changeId = change?.id
  useEffect(() => {
    if (!changeId) return
    const stop = new AbortController()
    setReading({ problem: null })
    client.call('specs.knowledgeConnections.choice', { params: { orgId, sourceId: changeId } }, { signal: stop.signal }).then(
      ({ choice: now }) => {
        if (stop.signal.aborted || !('place' in now.choice)) return
        takeUp(now.connectionId, now.choice.place, now.filters)
        setReading(null)
      },
      (error: unknown) => {
        if (!stop.signal.aborted) setReading({ problem: chooseProblem(error) })
      },
    )
    return () => stop.abort()
  }, [client, orgId, changeId, readingRound])

  // ── the space ──
  const choosing = counting === null
  const connection = connections.status === 'ready' ? (connections.items.find((c) => c.id === connectionId) ?? null) : null
  /** Its places are opened from the top down, and files of them can be left out; only these can be changed later. */
  const browsed = changing !== null || isBrowsed(connection?.kind)
  /** Whose spaces are asked for: only once the connection is known to be one that has spaces. */
  const spacesOf = choosing && connection && !browsed ? connection.id : null
  const all = usePlaces({ client, orgId, connectionId: spacesOf, question: { kind: 'space' }, until: Number.POSITIVE_INFINITY, parts: SPACE_PARTS })
  const sorted = useMemo(() => byName(all?.places ?? [], locale), [all?.places, locale])
  const wanted = typedSpace.trim()
  const found = useMemo(() => matching(sorted, wanted), [sorted, wanted])
  const unknown = wanted !== '' && found.length === 0
  const looked = usePlaces({ client, orgId, connectionId: unknown ? spacesOf : null, question: { kind: 'space', q: wanted }, until: SHOWN_PLACES, parts: 1, delayMs: LOOK_AFTER_MS })
  const spaces = unknown ? (looked?.places ?? []) : found

  // ── the page ──
  const wantedPage = typedPage.trim()
  const pages = usePlaces({ client, orgId, connectionId: space && part === 'page' ? spacesOf : null, question: { kind: 'page', in: space?.id ?? '', q: wantedPage }, until: SHOWN_PLACES, parts: PAGE_PARTS, delayMs: wantedPage ? LOOK_AFTER_MS : 0 })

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

  // A place was chosen, or another one is wanted: the button that was pressed is gone, and what came says what is there
  const placeId = place?.id ?? null
  const placeWas = useRef(placeId)
  useLayoutEffect(() => {
    if (placeWas.current !== placeId && isFocusLost()) document.getElementById(`${id}-place`)?.focus()
    placeWas.current = placeId
  }, [placeId, id])

  // The dialog opens before its first field is there: that takes the focus when it comes, unless the person moved on
  const fieldsReady = choosing && (changing ? reading === null : connections.status === 'ready')
  /** What each browser gives the focus to when the dialog opens: the content, the dialog itself or its first button. */
  const focusedFirst = useRef<Element | null>(null)
  useEffect(() => {
    focusedFirst.current = document.activeElement
  }, [])
  useEffect(() => {
    const at = document.activeElement
    if (fieldsReady && (at === step.current || at === focusedFirst.current)) step.current?.querySelector<HTMLElement>(placeId ? '[data-place-chosen]' : 'select, a[href]')?.focus()
  }, [fieldsReady, placeId])

  const leftOutFaults = browsed && place ? formProblems(form, serverNow()) : {}
  const faults: Partial<Record<Field, string | null>> = browsed
    ? { place: place ? null : browserWords(connection?.kind).required }
    : {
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
  const leftOutWords = (field: 'types' | 'since'): string | null => (asked && leftOutFaults[field] ? t(leftOutFaults[field].key, leftOutFaults[field].values) : null)
  const shownPreview = state === null ? null : preview
  const alone = useOptionalCurrentOrg()?.personal === true
  // Nobody else is in a personal space, so there is nobody to share with
  const asksForWhom = useFlag('specs.knowledge_shared_sources', orgId) && projectId === null && !alone
  const some = asksForWhom && sharing.only
  const readers = shownPreview === null || tellsReaders(shownPreview.kind) ? chosenReaders : withoutSourceRule(chosenReaders, alone)
  const becomes = place ? becomesKey(place.kind) : null
  const nameBlank = shownPreview?.state === 'counted' && shownPreview.first && name !== null && name.trim() === ''
  const nameWords = words('name') ?? (nameBlank ? t('specs.knowledge.choose.nameRequired') : null)
  const errors = useErrorSummary([
    ...(!choosing
      ? [{ id: `${id}-name`, label: t('specs.knowledge.choose.name'), message: nameWords }]
      : browsed
        ? [
            { id: `${id}-place`, label: t('specs.knowledge.choose.place.legend', { system: systemOf(connection?.kind ?? '') ?? connection?.name ?? '' }), message: words('place') },
            { id: `${id}-types`, label: t('specs.knowledge.places.form.types'), message: leftOutWords('types') },
            { id: `${id}-since`, label: t('specs.knowledge.places.form.since'), message: leftOutWords('since') },
          ]
        : [
            { id: `${id}-connection`, label: t('specs.knowledge.choose.connection'), message: words('connection') },
            ...(connectionId ? [{ id: `${id}-space`, label: t('specs.knowledge.choose.space.legend'), message: words('space') }] : []),
            ...(space && part === 'page' ? [{ id: `${id}-page`, label: t('specs.knowledge.choose.page.legend'), message: words('page') }] : []),
            ...(space && part === 'label' ? [{ id: `${id}-label`, label: t('specs.knowledge.choose.label'), message: words('label') }] : []),
          ]),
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
      if (found.key === 'specs.knowledge.sharing.errors.projectGone') void projectsStore(orgId, client).refresh()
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
    setReaders(NEW_READERS)
    setOriginals(null)
    setReadersAsked(false)
    setAsked(false)
    onChanged()
  }
  /** The fields of a place with folders as they are now, of a source or of a count. */
  function takeUp(from: string, chosen: Omit<ChosenPlace, 'trail'>, filters: KnowledgeStoredFilters) {
    setConnectionId(from)
    setPlace((had) => (had?.id === chosen.id ? had : { id: chosen.id, kind: chosen.kind, names: chosen.names, trail: NOWHERE }))
    setForm(formOf(filters))
    setAsked(false)
  }
  const count = () => {
    if (Object.values(faults).some(Boolean) || Object.keys(leftOutFaults).length > 0) {
      setAsked(true)
      errors.show(true)
      return
    }
    void run('count', async () => {
      if (changing) return showCount((await client.call('specs.knowledgeConnections.recount', { params: { orgId, sourceId: changing.id }, body: { filters: filtersOf(form) } })).preview)
      if (browsed) {
        const answer = await client.call('specs.knowledgeConnections.createSource', { params: { orgId, connectionId: connectionId! }, body: { projectId, choice: { place: place!.id }, filters: filtersOf(form) } }, { idempotencyKey: createIdempotencyKey() })
        return showCount(answer.preview)
      }
      const answer = await client.call('specs.knowledgeConnections.createSource', { params: { orgId, connectionId: connectionId! }, body: { projectId, choice: choiceOf(space!, part, page, label) } }, { idempotencyKey: createIdempotencyKey() })
      showCount(answer.preview)
    })
  }
  const countAgain = (before: KnowledgeSourcePreview) =>
    run('count', async () => {
      const filters = filtersOf(formOf(before.filters))
      if (!before.first) return showCount((await client.call('specs.knowledgeConnections.recount', { params: { orgId, sourceId: before.sourceId }, body: { filters } })).preview)
      const answer = await client.call('specs.knowledgeConnections.createSource', { params: { orgId, connectionId: before.connectionId }, body: { projectId, choice: choiceAgain(before.choice), ...('place' in before.choice ? { filters } : {}) } }, { idempotencyKey: createIdempotencyKey() })
      showCount(answer.preview)
    })
  const start = (counted: KnowledgeSourcePreview) =>
    run('start', async () => {
      const wantedName = name?.trim()
      const answer = await client.call('specs.knowledgeConnections.start', { params: { orgId, sourceId: counted.sourceId }, body: { countId: counted.countId, ...(counted.first && originalsOf(counted, chosenOriginals) === 'at_source' ? { originals: 'at_source' as const } : {}), ...(counted.first ? { readers: readersBody(readers), ...(some ? { projects: [...sharing.projects] } : {}) } : {}), ...(counted.first && wantedName !== undefined && wantedName !== counted.name ? { name: wantedName } : {}) } })
      onStarted(answer.source, counted.first)
    })
  /** The count is given up: another place is chosen then, or a source that is copied already stays as it is. */
  const giveUp = () =>
    run('back', async () => {
      // One that is gone already is what the person wants
      await client.call('specs.knowledgeConnections.discard', { params: { orgId, sourceId: counting! } }).catch((error: unknown) => {
        if (!chooseProblem(error).gone) throw error
      })
      if (preview && !preview.first) return onKept(preview.name)
      setCounting(null)
      setPreview(null)
      setPlace(null)
      onChanged()
    })
  /** The same place, with other files left out. The count stays until the next one takes its place. */
  const changeFilters = ({ choice, connectionId: from, filters, first, sourceId, name: called }: KnowledgeSourcePreview) => {
    if (!('place' in choice)) return
    takeUp(from, choice.place, filters)
    setChanging(first ? null : { id: sourceId, name: called })
    setReading(null)
    setProblem(null)
    setCounting(null)
    setPreview(null)
  }

  const originals = shownPreview ? originalsOf(shownPreview, chosenOriginals) : 'copied'
  const canStart = shownPreview?.state === 'counted' && overAs(shownPreview, originals) === null
  /** A refused space is said under its field, but the count that is made again shows no such field. */
  const atField = problem?.about !== undefined && problem.about !== 'leaveOut' && (choosing ? problem.about !== 'name' : problem.about === 'name' && canStart)
  const close = () => {
    if (!busy) onClose()
  }
  const submit = () => {
    if (choosing) return count()
    if (shownPreview?.state === 'failed') return void countAgain(shownPreview)
    if (canStart && nameBlank) return errors.show(true)
    if (canStart && shownPreview.first && readersFault(readers)) {
      setReadersAsked(true)
      step.current?.querySelector<HTMLElement>('[data-person-input], [data-readers-sure]')?.focus()
      return
    }
    if (canStart) void start(shownPreview)
  }
  const none = changing === null && connections.status === 'ready' && connections.items.length === 0
  const canCount = changing ? reading === null : connections.status === 'ready' && !none
  const keeps = shownPreview !== null && !shownPreview.first
  const titleKey =
    shownPreview === null
      ? changing
        ? 'specs.knowledge.choose.changeTitle'
        : 'specs.knowledge.choose.title'
      : shownPreview.state === 'counted'
        ? keeps
          ? 'specs.knowledge.choose.changedTitle'
          : originals === 'at_source'
            ? 'specs.knowledge.originals.countedTitle'
            : 'specs.knowledge.choose.countedTitle'
        : shownPreview.state === 'failed'
          ? 'specs.knowledge.choose.failedTitle'
          : 'specs.knowledge.choose.countingTitle'
  const system = shownPreview ? (systemOf(shownPreview.kind) ?? shownPreview.name) : ''

  return (
    <SettingsDialog
      name="choose-place"
      wide="lg"
      scrollBody
      title={t(titleKey, { source: shownPreview?.name ?? changing?.name ?? '' })}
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
              <PrimaryButton type="submit" disabled={busy !== null || !canCount} data-choose-count="">
                {t(busy === 'count' ? 'specs.knowledge.choose.countingNow' : 'specs.knowledge.choose.count')}
              </PrimaryButton>
            )}
          </>
        ) : (
          <>
            {/* What it does hangs on the count (`giveUp`): while an opened one is still being read, nobody can press it */}
            <SecondaryButton onClick={() => void giveUp()} disabled={busy !== null || (state === null && problem === null)} data-choose-back="">
              {t(keeps ? 'specs.knowledge.choose.keepOld' : 'specs.knowledge.choose.another')}
            </SecondaryButton>
            {shownPreview && 'place' in shownPreview.choice && canLeaveOut(shownPreview.choice.place.kind) && shownPreview.state !== 'counting' && (
              <SecondaryButton key="filters" onClick={() => changeFilters(shownPreview)} disabled={busy !== null} data-choose-filters="">
                {t('specs.knowledge.choose.changeFilters')}
              </SecondaryButton>
            )}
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
                {t(busy === 'start' ? 'specs.knowledge.choose.starting' : keeps ? 'specs.knowledge.choose.startChange' : originals === 'at_source' ? 'specs.knowledge.originals.start' : 'specs.knowledge.choose.start')}
              </PrimaryButton>
            )}
          </>
        )
      }
    >
      <div ref={step} tabIndex={-1} className="flex min-w-0 flex-col gap-4 outline-none" data-choose-step={choosing ? 'choose' : (state ?? 'counting')}>
        {errors.summary}
        {choosing && changing && reading && (reading.problem ? <SpecsProblemNotice problem={reading.problem} onRetry={reading.problem.gone ? undefined : () => setReadingRound((n) => n + 1)} /> : <SkeletonRows rows={3} label={t('specs.knowledge.places.loading')} />)}
        {choosing && !changing && (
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
                  setPlace(null)
                  setForm(EVERYTHING)
                  setTypedSpace('')
                  setTypedPage('')
                  setAsked(false)
                  setProblem(null)
                }}
              />
            )}
            {connection && !tellsReaders(connection.kind) && (
              <p className="text-label-sm" data-readers-not-told="">
                {t('specs.knowledge.readers.notToldBefore', { system: systemOf(connection.kind) ?? connection.name })}
              </p>
            )}
            {connection && isBrowsed(connection.kind) && !place && (
              <SiteBrowser
                key={connection.id}
                id={`${id}-place`}
                orgId={orgId}
                connection={connection}
                client={client}
                start={opened}
                error={words('place')}
                onChoose={(trail) => {
                  const chosen = trail[trail.length - 1]!
                  setPlace({ id: chosen.id, kind: chosen.kind, names: trail.map((p) => p.name), trail })
                  setForm(EVERYTHING)
                  setAsked(false)
                  setProblem(null)
                }}
              />
            )}
            {connectionId && connections.status === 'ready' && !browsed && (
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
            {space && connectionId && !browsed && (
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
            {space && connectionId && !browsed && part === 'page' && (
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
            {space && connectionId && !browsed && part === 'label' && (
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
        {choosing && browsed && place && connectionId && !reading && (
          <>
            <div className="flex min-w-0 flex-wrap items-start justify-between gap-x-4 gap-y-2">
              <div className="flex min-w-0 flex-1 basis-56 flex-col gap-1">
                <h3 id={`${id}-place`} tabIndex={-1} aria-describedby={words('place') ? `${id}-place-error` : undefined} className="min-w-0 rounded text-label font-semibold outline-none wrap-anywhere focus-visible:ring-2 focus-visible:ring-accent" data-place-chosen="">
                  {place.names.join(' / ')}
                </h3>
                {words('place') && (
                  <p id={`${id}-place-error`} className="text-label-sm text-destructive">
                    {words('place')}
                  </p>
                )}
                {changing && <p className="text-label-sm">{t('specs.knowledge.choose.changeHelp')}</p>}
                {becomes && (
                  <p className="text-label-sm" data-place-help={place.kind}>
                    {t(becomes)}
                  </p>
                )}
              </div>
              {!changing && (
                <SecondaryButton
                  className="min-h-9 !px-3 !text-label-sm"
                  disabled={busy !== null}
                  onClick={() => {
                    setOpened(place.trail.slice(0, -1))
                    setPlace(null)
                    setProblem(null)
                  }}
                  data-place-another=""
                >
                  {t('specs.knowledge.choose.place.another')}
                </SecondaryButton>
              )}
            </div>
            {canLeaveOut(place.kind) && (
              <FiltersFields
                id={id}
                form={form}
                problems={asked ? leftOutFaults : {}}
                busy={busy !== null}
                now={serverNow()}
                onChange={(next) => {
                  setForm(next)
                  if (problem?.about === 'leaveOut') setProblem(null)
                }}
                folders={{ client, orgId, connectionId, within: place.id }}
              />
            )}
          </>
        )}
        {!choosing && (
          <>
            {/* The number changes every two seconds: only what the count became is read out */}
            <p role="status" className={shownPreview?.state === 'counted' ? 'sr-only' : 'text-label-sm'} data-choose-status="">
              {shownPreview?.state === 'counted' ? `${t('specs.knowledge.choose.counted')}${'place' in shownPreview.choice ? ` ${countSentence(shownPreview, t, locale)}` : ''}` : shownPreview?.state === 'failed' ? `${t(countErrorKey(shownPreview.errorCode, shownPreview.choice), { files: number(shownPreview.limits.files), system })} ${t(keeps ? 'specs.knowledge.choose.failed.staysAsIs' : 'specs.knowledge.choose.failed.nothingCopied')}` : problem?.gone ? '' : t('specs.knowledge.choose.countingHelp')}
            </p>
            {shownPreview?.state === 'counting' && (
              <p className="text-label-sm font-medium tabular-nums" data-choose-found={shownPreview.found}>
                {t('specs.knowledge.choose.foundSoFar', { count: shownPreview.found, number: number(shownPreview.found) })}
              </p>
            )}
            {shownPreview?.state === 'counting' && shownPreview.relayAwaySince && (
              <p className="text-label-sm" data-choose-wait="">
                {t('specs.knowledge.choose.relayAway', { when: whenWords(shownPreview.relayAwaySince, serverNow(), locale) })}
              </p>
            )}
            {shownPreview?.state === 'counting' && !shownPreview.relayAwaySince && shownPreview.waitUntil && Date.parse(shownPreview.waitUntil) > serverNow() && (
              <p className="text-label-sm" data-choose-wait="">
                {t('specs.knowledge.choose.waitUntil', { system, when: whenWords(shownPreview.waitUntil, serverNow(), locale) })}
              </p>
            )}
            {shownPreview?.state === 'counted' && (
              <>
                {shownPreview.first && shownPreview.textOnly && (
                  <Choice
                    legend={t('specs.knowledge.originals.legend')}
                    name="originals"
                    value={originals}
                    busy={busy !== null}
                    onPick={(next: KnowledgeOriginals) => {
                      setOriginals(next)
                      setProblem(null)
                    }}
                    options={[
                      { value: 'copied', label: t('specs.knowledge.originals.copied'), hint: t('specs.knowledge.originals.copiedHint', { system }) },
                      // a relay gives the addresses of documents only when its file says so
                      shownPreview.kind === 'relay'
                        ? { value: 'at_source', label: t('specs.knowledge.originals.textOnlyRelay'), hint: t('specs.knowledge.originals.textOnlyRelayHint', { system }) }
                        : { value: 'at_source', label: t('specs.knowledge.originals.textOnly'), hint: t('specs.knowledge.originals.textOnlyHint', { system }) },
                    ]}
                  />
                )}
                <CountedFiles preview={shownPreview} locale={locale} originals={originals} deleteAfter={deleteAfter} />
                {canStart && !keeps && (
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
                {canStart && shownPreview.first && asksForWhom && <ProjectsChoice draft={sharing} orgId={orgId} client={client} busy={busy !== null} onChange={setSharing} />}
                {canStart && shownPreview.first && <ReadersChoice draft={readers} orgId={orgId} projectId={projectId} shared={some} system={system} client={client} busy={busy !== null} asked={readersAsked} notTold={!tellsReaders(shownPreview.kind)} onChange={setReaders} />}
                <p className="text-label-sm text-foreground/70">{t(keeps ? 'specs.knowledge.choose.expiresChange' : 'specs.knowledge.choose.expires', { when: whenWords(shownPreview.expiresAt, serverNow(), locale) })}</p>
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
