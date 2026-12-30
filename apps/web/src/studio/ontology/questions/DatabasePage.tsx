/**
 * "Draft from the database" (DAT-4, docs/agents/questions.md): a connected Runtime says which tables a test database has, the person chooses
 * some, and what they mean comes back as drafts of the business map: names, kinds, keys, links, comments, and proposals of a model. Nothing is
 * in the map until the person takes it over, and nothing works before somebody approves it.
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft } from 'lucide-react'
import type { PackageFiles } from '@nexgile/agent-spec/files'
import { TablesDrafted, TablesListed, type TableAt } from '@nexgile/agent-spec/studio-link'
import { written } from '@nexgile/agent-spec/signs'
import type { StudioAsked, StudioDatabase, StudioMapDrafts, StudioMapKey, StudioTablesPlaces, StudioTablesWork } from '@nexgile/platform-client'
import { formatDateTime, formatNumber } from '../../../format'
import { Notice, PrimaryButton, SecondaryButton } from '../../../pages/page-parts'
import { codeOf } from '../../../shell/errors'
import { FeatureDisabledPage } from '../../../shell/FlagGate'
import { flagsStore, useFlagOffByDefault } from '../../../shell/flags'
import { LoadingRows, LoadingStatus } from '../../../shell/LoadingState'
import { ShellLink } from '../../../shell/ShellLink'
import { SaidHere } from '../../changes/parts'
import type { StudioClient } from '../../home-store'
import { CARD, SECTION_TITLE } from '../../layout'
import { focusLater, usePress, type TakeFocus } from '../../meanwhile'
import { studioRuntimesPath } from '../../paths'
import { useNameInTitle } from '../../project/title'
import { dollars } from '../../runtimes/runtime-words'
import { useOnce } from '../../once'
import { DraftsStanding, useStanding } from '../DraftsStanding'
import { Drafted } from '../FilePage'
import { FIELD, LABEL, LINK, Problem } from '../parts'
import { Compared } from '../service/Compared'
import { aboutFind } from './asked-words'
import { databaseProblem } from './database-words'
import { filesToAdd } from './project-files'
import { TableChooser, tableKey } from './TableChooser'
import { useDrafts } from './use-drafts'
import { Working } from './Working'
import { isOver, WorkStore } from './work-store'

export interface DatabasePageProps {
  client: StudioClient
  params: { orgId: string; projectId: string }
  orgSlug: string
  /** Of the project, and its files as they are in this version. */
  title: string
  files: PackageFiles
  version: number
  onReload(): Promise<void>
  mayEdit: boolean
  /** The work that stands in the address. */
  work: string | null
  asked: StudioAsked | null
  /** Roles that entries of this map belong to. */
  roles: readonly string[]
  backHref: string
  /** The list of tables and numbers. */
  lookHref: string
  hrefOf(key: StudioMapKey): string
  /** Puts the work into the address. */
  onWork(id: string | null): void
  /** Drafts came in. */
  onDone(): void
}

export function DatabasePage(props: DatabasePageProps) {
  const { t } = useTranslation()
  const { params: { orgId }, mayEdit, backHref } = props
  const state = useFlagOffByDefault('studio.gaps.dat', orgId)
  useNameInTitle(t('studio.map.questions.database.title'))
  if (state === 'off') return <FeatureDisabledPage flag="studio.gaps.dat" />
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-4 px-4 py-3 text-label sm:px-6 sm:py-5 min-[50rem]:min-h-0 min-[50rem]:overflow-y-auto" data-studio-database={state} data-keeps-place="page">
      <p><ShellLink href={backHref} className={`${LINK} inline-flex min-h-7 items-center gap-1.5 text-label-sm`} data-map-back=""><ArrowLeft aria-hidden="true" className="size-4 shrink-0 rtl:-scale-x-100" />{t('studio.map.back')}</ShellLink></p>
      {state === 'wait' ? <LoadingRows label={t('studio.map.loading')} /> : mayEdit ? <FromDatabase {...props} /> : <Notice tone="info">{t('studio.map.questions.database.notAllowed')}</Notice>}
    </div>
  )
}

const placeKey = ({ runtimeId, area, connection }: Pick<StudioDatabase, 'runtimeId' | 'area' | 'connection'>): string => JSON.stringify([runtimeId, area, connection])

function FromDatabase(props: DatabasePageProps) {
  const { client, params, orgSlug, work: openWork, asked, onWork } = props
  const { t } = useTranslation()
  const id = useId()
  const [places, setPlaces] = useState<StudioTablesPlaces | null>(null)
  const [placesError, setPlacesError] = useState<unknown>(null)
  const [reads, setReads] = useState(0)
  useEffect(() => {
    let isGone = false
    client.call('studio.tables.places', { params }).then((answer) => { if (!isGone) { setPlaces(answer); setPlacesError(null) } }, (error: unknown) => { if (!isGone) setPlacesError(error) })
    return () => { isGone = true }
  }, [client, params, reads])

  const [list] = useState(() => new WorkStore({ client, params }))
  const [draft] = useState(() => new WorkStore({ client, params }))
  const listed = useSyncExternalStore(list.subscribe, list.getSnapshot, list.getSnapshot)
  const drafted = useSyncExternalStore(draft.subscribe, draft.getSnapshot, draft.getSnapshot)
  useEffect(() => () => { list.leave(); draft.leave() }, [list, draft])
  // The address names a work: a reload and the way back find it again. A list that it names is the one whose tables are chosen here
  useEffect(() => {
    if (openWork === null || list.getSnapshot().work?.id === openWork) draft.forget()
    else draft.follow(openWork)
  }, [openWork, list, draft])
  const isDraft = drafted.work?.do === 'draft'
  useEffect(() => { if (drafted.work?.do === 'list') { list.follow(drafted.work.id) } }, [drafted.work, list])

  const databases = useMemo(() => places?.databases ?? [], [places])
  const [own, setOwn] = useState<string | null>(null)
  const shown = isDraft ? drafted.work : listed.work
  // Of several databases it is the one that the map knows already. Else the person says it: the first of a list is easily taken for theirs
  const usual = databases.find(({ connection }) => asked?.tables.some((one) => one.connection === connection)) ?? (databases.length === 1 ? databases[0] : undefined)
  const here = own ?? (shown ? placeKey(shown) : null) ?? (usual && placeKey(usual)) ?? null
  const database = databases.find((one) => placeKey(one) === here) ?? null
  // another database has other tables
  const listWork = listed.work && placeKey(listed.work) === here ? listed.work : null
  const tables = useMemo(() => { const read = TablesListed.safeParse(listWork?.state === 'done' ? listWork.result : null); return read.success ? read.data : null }, [listWork])
  const [chosen, setChosen] = useState<ReadonlyMap<string, TableAt>>(new Map())
  const [model, setModel] = useState<string | null | undefined>(undefined)
  const [examples, setExamples] = useState(true)
  const role = model === undefined ? (database?.models[0]?.role ?? null) : database?.models.some((one) => one.role === model) ? model : null
  const known = useMemo(() => new Set(asked?.tables.flatMap(({ table, connection }) => (table !== null && connection === database?.connection ? [table] : []))), [asked, database])

  const isOff = [placesError, listed.error, drafted.error].some((one) => one !== null && codeOf(one) === 'feature_disabled')
  useEffect(() => { if (isOff) void flagsStore.load(params.orgId) }, [isOff, params.orgId])

  // The focus goes where the person goes on, unless they use something else by then
  const page = useRef<HTMLDivElement>(null)
  const moving = useRef<TakeFocus | null>(null)
  const hasTables = tables !== null
  const hasDraft = isDraft && drafted.work?.state === 'done'
  useEffect(() => {
    if ((!hasTables && !hasDraft) || !moving.current) return
    moving.current(page.current?.querySelector<HTMLElement>(hasDraft ? '[data-database-drafted] h2' : '[data-database-tables] h2'))
    moving.current = null
  }, [hasTables, hasDraft])

  if (isOff) return <Notice>{t('web.flags.disabled')}</Notice>
  if (placesError !== null) return <Problem error={placesError} onRetry={() => setReads(reads + 1)} />
  if (places === null) return <LoadingRows label={t('studio.map.loading')} />

  const look = async () => {
    if (!database || listed.asking) return
    moving.current = focusLater()
    setChosen(new Map())
    const { runtimeId, area, connection } = database
    const work = await list.ask({ do: 'list', runtimeId, area, connection })
    if (work) onWork(work.id)
  }
  const make = async () => {
    if (!database || drafted.asking || chosen.size === 0) return
    moving.current = focusLater()
    const { runtimeId, area, connection } = database
    const work = await draft.ask({ do: 'draft', runtimeId, area, connection, tables: [...chosen.values()].map(({ schema, name }) => ({ schema, name })), model: role, examples })
    if (work) onWork(work.id)
  }
  const again = () => {
    const take = focusLater()
    draft.forget()
    onWork(listWork?.id ?? null)
    if (hasTables) moving.current = take
    else take(page.current?.querySelector<HTMLElement>('[data-database-look]'))
  }
  const isWorking = isDraft && drafted.work !== null && !isOver(drafted.work)
  const { last } = places
  return (
    <div ref={page} className="flex min-w-0 max-w-5xl flex-col gap-4">
      <section aria-labelledby={`${id}-title`} className={CARD} data-database-where="">
        <h2 id={`${id}-title`} className={SECTION_TITLE}>{t('studio.map.questions.database.title')}</h2>
        <p>{t('studio.map.questions.database.about')}</p>
        {databases.length === 0 ? <NoDatabase others={places.others} runtimesHref={studioRuntimesPath(orgSlug)} onRetry={() => setReads(reads + 1)} /> : (
          <form onSubmit={(event) => { event.preventDefault(); void look() }} className="flex min-w-0 flex-wrap items-end gap-3">
            <div className="flex min-w-0 flex-1 basis-72 flex-col gap-1">
              <label htmlFor={`${id}-place`} className={LABEL}>{t('studio.map.questions.database.which')}</label>
              <select id={`${id}-place`} value={here ?? ''} disabled={isWorking} onChange={({ target }) => { setOwn(target.value); setChosen(new Map()); setModel(undefined) }} className={`${FIELD} h-9 w-full`} data-database-place="">
                {here === null && <option value="" disabled>{t('studio.map.questions.database.chooseFirst')}</option>}
                {databases.map((one) => <option key={placeKey(one)} value={placeKey(one)}>{t(one.isThere ? 'studio.map.questions.database.place' : 'studio.map.questions.database.placeSilent', { connection: one.connection, area: one.area, runtime: one.runtime })}</option>)}
              </select>
            </div>
            <SecondaryButton type="submit" disabled={database === null || listed.asking || isWorking || (listWork !== null && !isOver(listWork))} data-database-look="">{t(tables ? 'studio.map.questions.database.lookAgain' : 'studio.map.questions.database.look')}</SecondaryButton>
          </form>
        )}
        <Working snapshot={listWork || listed.asking || listed.error !== null ? { ...listed, work: listWork } : null} store={list} />
        {last && openWork === null && !isDraft && (
          <p className="text-label-sm" data-database-last="">
            {t('studio.map.questions.database.last', { time: formatDateTime(last.startedAt), connection: last.connection })}{' '}
            <button type="button" onClick={() => { moving.current = focusLater(); onWork(last.id) }} className="rounded-sm font-medium text-accent underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">{t('studio.map.questions.database.lastOpen')}</button>
          </p>
        )}
      </section>

      {tables && !isDraft && (
        <section aria-labelledby={`${id}-tables`} className={CARD} data-database-tables={tables.tables.length}>
          <h2 id={`${id}-tables`} tabIndex={-1} className={SECTION_TITLE}>{t('studio.map.questions.database.choose')}</h2>
          {tables.warnings.length > 0 && <Notice tone="info"><span className="font-medium">{t('studio.map.questions.database.warnings')}</span>{tables.warnings.map((one, index) => <span key={index} className="block wrap-anywhere">{written(one)}</span>)}</Notice>}
          {tables.tables.length === 0 ? <p data-no-tables="">{t('studio.map.questions.database.noTables')}</p> : (
            <>
              <TableChooser
                listed={tables} chosen={chosen} known={known} disabled={drafted.asking}
                onChoose={(some, isChosen) => setChosen((all) => { const next = new Map(all); for (const one of some) { if (isChosen) next.set(tableKey(one), one); else next.delete(tableKey(one)) } return next })}
              />
              <div className="grid min-w-0 gap-4 border-t border-border pt-3 sm:grid-cols-2">
                <div className="flex min-w-0 flex-col gap-1">
                  <label htmlFor={`${id}-model`} className={LABEL}>{t('studio.map.questions.database.model')}</label>
                  <select id={`${id}-model`} value={role ?? ''} disabled={drafted.asking} onChange={({ target }) => setModel(target.value || null)} aria-describedby={`${id}-model-hint`} className={`${FIELD} h-9 w-full`} data-database-model="">
                    {database?.models.map((one) => <option key={one.role} value={one.role}>{t('studio.map.questions.database.modelRole', { role: one.role, model: one.model })}</option>)}
                    <option value="">{t('studio.map.questions.database.modelNone')}</option>
                  </select>
                  <p id={`${id}-model-hint`} className="text-label-sm text-secondary">{t(role === null ? 'studio.map.questions.database.modelNoneHint' : 'studio.map.questions.database.modelHint')}</p>
                </div>
                <label className="flex min-w-0 items-start gap-2 text-label-sm sm:pt-6">
                  <input type="checkbox" checked={examples} disabled={drafted.asking} onChange={({ target }) => setExamples(target.checked)} className="mt-0.5 size-4 shrink-0 accent-[color:var(--accent)]" data-database-examples="" />
                  <span className="min-w-0">{t('studio.map.questions.database.examples')}<span className="mt-0.5 block text-secondary">{t('studio.map.questions.database.examplesHint')}</span></span>
                </label>
              </div>
              <div className="flex min-w-0 flex-wrap items-center gap-3">
                <PrimaryButton disabled={chosen.size === 0 || drafted.asking} onClick={() => void make()} data-database-draft={chosen.size}>{chosen.size === 0 ? t('studio.map.questions.database.draftNone') : t('studio.map.questions.database.draft', { count: chosen.size, number: formatNumber(chosen.size) })}</PrimaryButton>
                <span className="text-label-sm text-secondary">{t('studio.map.questions.database.waits')}</span>
              </div>
            </>
          )}
          <Problem error={drafted.error} problemOf={databaseProblem} />
        </section>
      )}

      {isDraft && <Working snapshot={drafted} store={draft} isDraft />}
      {openWork !== null && drafted.work === null && (drafted.error !== null ? <div className={CARD}><Problem error={drafted.error} problemOf={databaseProblem} /><div><SecondaryButton onClick={() => onWork(null)}>{t('studio.map.questions.database.again')}</SecondaryButton></div></div> : !drafted.asking && listed.work === null && <LoadingRows label={t('studio.map.loading')} />)}
      {isDraft && drafted.work && isOver(drafted.work) && (
        <Found key={drafted.work.id} {...props} work={drafted.work} onAgain={again} />
      )}
    </div>
  )
}

/** For people who write code: the drafts as a file, from their own machine. */
const BY_FILE = 'nexgile-agents map draft --from-sql … --connection warehouse'

/** Nothing to ask: which Runtimes there are, and what is missing at each. The way over a file is always open. */
function NoDatabase({ others, runtimesHref, onRetry }: { others: StudioTablesPlaces['others']; runtimesHref: string; onRetry(): void }) {
  const { t } = useTranslation()
  return (
    <div className="flex min-w-0 flex-col gap-3" data-no-database={others.length}>
      <p className="font-medium">{t('studio.map.questions.database.none')}</p>
      {others.length > 0 && <ul role="list" className="flex min-w-0 list-disc flex-col gap-1 ps-5">{others.map(({ runtimeId, runtime, why }) => <li key={runtimeId} className="wrap-anywhere" data-why={why}>{t(`studio.map.questions.database.why.${why}`, { runtime })}</li>)}</ul>}
      <p className="text-secondary">{t('studio.map.questions.database.byFile')} <code dir="ltr" className="wrap-anywhere">{BY_FILE}</code></p>
      <div className="flex flex-wrap items-center gap-3">
        <ShellLink href={runtimesHref} className={LINK}>{t('studio.map.questions.database.runtimes')}</ShellLink>
        <SecondaryButton onClick={onRetry}>{t('common.retry')}</SecondaryButton>
      </div>
    </div>
  )
}

const NONE: TablesDrafted['finds'] = []

/** What the drafts say, compared with the map, and the way into it. */
function Found({ work, client, params, roles, title, files, version, lookHref, hrefOf, onAgain, onDone, onReload }: { work: StudioTablesWork; onAgain(): void } & Omit<DatabasePageProps, 'work'>) {
  const { t } = useTranslation()
  const said = useMemo(() => { const read = TablesDrafted.safeParse(work.result); return read.success ? read.data : null }, [work])
  const { body, compared, report, sending, takingOne, error, compare, take } = useDrafts(client, params, said?.finds ?? NONE)
  const standing = useStanding(() => {})
  const press = usePress(databaseProblem)
  const once = useOnce()
  /** The files of the project are on their way. */
  const [isPreparing, setIsPreparing] = useState(false)
  const [filesError, setFilesError] = useState<unknown>(null)
  const { connection } = work
  const added = useCallback((owner?: string) => filesToAdd(files, { connection, title, owner, about: t('studio.map.questions.found.headAbout', { connection }) }), [files, connection, title, t])
  const isNewConnection = useMemo(() => added().length > 0, [added])
  const isBusy = sending !== null || isPreparing
  const heading = useRef<HTMLHeadingElement>(null)
  /** Where the person goes on when nothing is left to take over. */
  const reportAt = useRef<HTMLDivElement>(null)
  useEffect(() => void compare(), [compare])
  const button = <div><SecondaryButton onClick={onAgain} data-database-again="">{t('studio.map.questions.database.again')}</SecondaryButton></div>
  if (!said) return button

  const takeIn = async (only: number[]) => {
    const more = standing.read(toSay)
    if (more === null) return
    if (isBusy) return
    const now = press()
    // The connection first: when only this comes through, the next press finds it there
    const missing = only.some((at) => said.finds[at]?.kind === 'object') ? added(more.owner) : []
    if (missing.length > 0) {
      setIsPreparing(true)
      setFilesError(null)
      const save = { base: version, message: t('studio.map.service.connection.message', { name: connection }), files: missing, deleted: [] }
      try {
        await once(save, (idempotencyKey) => client.call('studio.versions.save', { params, body: save }, { idempotencyKey }))
        await onReload()
      } catch (caught) {
        setFilesError(caught)
        return now.failed(caught)
      } finally {
        setIsPreparing(false)
      }
    }
    try {
      if ((await take(more, only)) === null) return
      onDone()
      await compare()
    } catch (caught) {
      return now.failed(caught)
    }
    // the button of the entry is gone with it
    if (now.isThere()) now.focus(heading.current ?? reportAt.current)
  }
  const titles = new Map(said.finds.flatMap(({ kind, content: { fields } }) => (kind === 'object' && typeof fields === 'object' && fields !== null ? Object.entries(fields).flatMap(([name, field]) => { const { title } = field as { title?: unknown }; return typeof title === 'string' ? [[name, title] as const] : [] }) : [])))
  const open = compared?.entries.filter(({ becomes }) => becomes !== 'unchanged' && becomes !== 'stayRemoved') ?? []
  /** Those that would say who is responsible. What waits beside the words of a person keeps what they have said. */
  const toSay = { ...body, entries: body.entries.filter((_, at) => open.some((one) => one.at === at && one.becomes !== 'proposed')) }
  const count = (kind: string) => said.finds.filter((one) => one.kind === kind).length
  const [tables, links, numbers] = [count('object'), count('link'), count('number')]
  const notes = [
    ...said.leftOut.map(({ table, why, message }) => t('studio.map.questions.found.leftOut', { table, why: message ?? why })),
    ...said.questions,
    ...said.notNumbers.map((one) => t('studio.map.questions.found.notNumber', { why: one })),
  ]
  return (
    <>
      <section className={CARD} data-database-drafted={said.finds.length}>
        <h2 tabIndex={-1} className={SECTION_TITLE}>{t('studio.map.questions.found.title', { connection: work.connection })}</h2>
        <p data-found-counts={`${tables} ${links} ${numbers}`}>
          {[t('studio.map.questions.found.tables', { count: tables, number: formatNumber(tables) }), t('studio.map.questions.found.links', { count: links, number: formatNumber(links) }), t('studio.map.questions.found.numbers', { count: numbers, number: formatNumber(numbers) })].join(', ')}.{' '}
          <span className="text-secondary">{said.model === null ? t('studio.map.questions.found.noModel') : t('studio.map.questions.found.model', { model: said.model, cost: dollars(said.costUsd) })}</span>
        </p>
        {said.broke !== null && <Notice><span data-found-broke="" className="wrap-anywhere">{t('studio.map.questions.found.broke', { count: said.missed.length, number: formatNumber(said.missed.length), why: written(said.broke), tables: said.missed.slice(0, 10).map(({ schema, name }) => `${schema}.${name}`).join(', ') })}</span></Notice>}
        {said.modelBroke !== null && <Notice tone="info"><span data-found-model-broke="" className="wrap-anywhere">{t('studio.map.questions.found.modelBroke', { why: written(said.modelBroke) })}</span></Notice>}
        {said.modelBroke === null && said.unanswered > 0 && <Notice tone="info">{t('studio.map.questions.found.unanswered', { count: said.unanswered, number: formatNumber(said.unanswered) })}</Notice>}
        {notes.length > 0 && (
          <details className="min-w-0" data-found-notes={notes.length}>
            <summary className="cursor-pointer rounded-sm text-label font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">{t('studio.map.questions.found.notes', { count: notes.length, number: formatNumber(notes.length) })}</summary>
            <ul className="mt-2 flex min-w-0 list-disc flex-col gap-1 ps-5 text-label-sm">{notes.map((one, index) => <li key={index} dir="auto" className="wrap-anywhere">{written(one)}</li>)}</ul>
          </details>
        )}
        {toSay.entries.length > 0 && <DraftsStanding drafts={toSay} standing={standing} client={client} orgId={params.orgId} roles={roles} busy={isBusy} />}
        {open.some(({ kind }) => kind === 'object') && isNewConnection && <p className="text-label-sm text-secondary" data-adds-connection="">{t('studio.map.questions.found.addsConnection', { connection })}</p>}
        {compared === null && error === null && said.finds.length > 0 && <LoadingStatus>{t('studio.map.questions.found.comparing')}</LoadingStatus>}
        <Problem error={filesError} />
        <Problem error={error} {...(compared === null && { onRetry: () => void compare(), reading: sending !== null })} />
        <SaidHere>
          {report && (
            <div ref={reportAt} tabIndex={-1} className="flex min-w-0 flex-col gap-3 outline-none" data-database-report="">
              <Drafted said={report} />
              <p><ShellLink href={lookHref} className={LINK} data-database-tables-link="">{t('studio.map.questions.found.look')}</ShellLink></p>
            </div>
          )}
        </SaidHere>
        {button}
      </section>
      {compared && said.finds.length > 0 && (report === null || open.length > 0) && (
        <Compared
          compared={compared} finds={said.finds} gone={[]} heading={heading} hrefOf={hrefOf} busy={isBusy} takingOne={takingOne} onTake={(entry) => void takeIn(entry ? [entry.at] : compared.entries.flatMap(({ at, becomes }) => (becomes === 'added' || becomes === 'updated' || becomes === 'proposed' ? [at] : [])))}
          nothing={t('studio.map.questions.found.nothing')}
          aboutNew={({ kind }, content) => aboutFind(t, kind, content, said.finds, titles)}
        />
      )}
    </>
  )
}
