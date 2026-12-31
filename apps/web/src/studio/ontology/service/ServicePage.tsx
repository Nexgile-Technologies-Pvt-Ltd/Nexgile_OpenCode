/**
 * "Take in a service" (CNX-12, docs/agents/drafts-from-openapi.md): the description of a service, or commands that call it, become drafts of
 * the business map. It takes the whole step Rules, because a person compares many operations here.
 */
import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft, LockKeyhole } from 'lucide-react'
import type { PackageFiles, ReadResult } from '@nexgile/agent-spec/files'
import type { StudioMapDrafts, StudioMapKey } from '@nexgile/platform-client'
import { formatNumber } from '../../../format'
import { Notice, PrimaryButton, SecondaryButton } from '../../../pages/page-parts'
import { codeOf } from '../../../shell/errors'
import { FeatureDisabledPage } from '../../../shell/FlagGate'
import { flagsStore, useFlagOffByDefault } from '../../../shell/flags'
import { LoadingRows, LoadingStatus } from '../../../shell/LoadingState'
import { ShellLink } from '../../../shell/ShellLink'
import { SaidHere } from '../../changes/parts'
import { FilesWorker, type WorkerLike } from '../../code/files-worker'
import { idsOf } from '../../edit/new-things'
import { useGap } from '../../gaps'
import type { StudioClient } from '../../home-store'
import { CARD, SECTION_TITLE } from '../../layout'
import { focusLater, usePress, type TakeFocus } from '../../meanwhile'
import { useNameInTitle } from '../../project/title'
import { DraftsStanding, useStanding } from '../DraftsStanding'
import { Drafted } from '../FilePage'
import { mapProblem } from '../map-words'
import { FIELD, LABEL, LINK, Problem } from '../parts'
import type { ServiceAnswer, ServiceQuestion } from './answers'
import { Compared } from './Compared'
import { FromWhere, type Form } from './FromWhere'
import { Operations } from './Operations'
import { ReadySystems, type ReadySystemsProps } from './ReadySystems'
import { accessFor, ConnectionNotAdded, connectionProblem, goneFrom, refProblem, ServiceStore, type Access } from './service-store'

/** A file of 40 MB takes about ten seconds on a slow computer. */
const WORKER_LIMIT_MS = 90_000
// Vite finds the program of a worker by this very form
const startWorker = () => new FilesWorker<ServiceQuestion, ServiceAnswer>(() => new Worker(new URL('./service-worker.ts', import.meta.url), { type: 'module', name: 'studio-service' }) as unknown as WorkerLike<ServiceQuestion, ServiceAnswer>, WORKER_LIMIT_MS)

export interface ServicePageProps {
  client: StudioClient
  params: { orgId: string; projectId: string }
  mayEdit: boolean
  files: PackageFiles
  read: ReadResult
  version: number
  /** Roles that entries of this map belong to. */
  roles: readonly string[]
  /** The services that the map knows, by the names that it gives them. */
  services: readonly string[]
  backHref: string
  hrefOf(key: StudioMapKey): string
  readyHref: ReadySystemsProps['readyHref']
  thingHref: ReadySystemsProps['thingHref']
  /** The entries of one service in the list. */
  listHref(ref: string): string
  /** Better texts for the calls of one service (TOL-3). */
  textsHref(ref: string): string
  onReload(): Promise<void>
  /** Drafts came in. */
  onDone(): void
}

export function ServicePage(props: ServicePageProps) {
  const { t } = useTranslation()
  const { params: { orgId }, mayEdit, backHref } = props
  const state = useFlagOffByDefault('studio.gaps.cnx', orgId)
  useNameInTitle(t('studio.map.service.title'))
  if (state === 'off') return <FeatureDisabledPage flag="studio.gaps.cnx" />
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-4 px-4 py-3 text-label sm:px-6 sm:py-5 min-[50rem]:min-h-0 min-[50rem]:overflow-y-auto" data-studio-service={state} data-keeps-place="page">
      <p><ShellLink href={backHref} className={`${LINK} inline-flex min-h-7 items-center gap-1.5 text-label-sm`} data-map-back=""><ArrowLeft aria-hidden="true" className="size-4 shrink-0 rtl:-scale-x-100" />{t('studio.map.service.back')}</ShellLink></p>
      {state === 'wait' ? <LoadingRows label={t('studio.map.loading')} /> : mayEdit ? <TakeIn {...props} /> : <Notice tone="info">{t('studio.map.service.notAllowed')}</Notice>}
    </div>
  )
}

const NEW = '\n'

function TakeIn({ client, params, files, read, version, roles, services, hrefOf, readyHref, thingHref, listHref, textsHref, onReload, onDone }: ServicePageProps) {
  const { t } = useTranslation()
  const id = useId()
  const [worker] = useState(startWorker)
  useEffect(() => () => worker.close(), [worker])
  const store = useMemo(() => new ServiceStore({ client, params, ask: (some, question) => worker.run(some, question) }), [client, params, worker])
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
  const { taken, chosen, ref, connection, drafts, notDrafted, known, knownError, compared, sending, takingOne, error, report } = snapshot
  const connections = useMemo(() => idsOf(files, 'connections'), [files])
  useEffect(() => store.hasConnections(connections), [store, connections])
  const takesFiles = useGap('fil', params.orgId)
  useEffect(() => store.setTakesFiles(takesFiles), [store, takesFiles])

  const [form, setForm] = useState<Form>('openapi')
  /** What was wrong with the names at the last press. */
  const [wrong, setWrong] = useState<{ ref: string | null; connection: string | null; choice: string | null }>({ ref: null, connection: null, choice: null })
  const [addsConnection, setAddsConnection] = useState(true)
  /** Null: what fits the file. */
  const [ownAccess, setOwnAccess] = useState<Access | null>(null)
  const access = ownAccess ?? (taken ? accessFor(taken.read.service) : 'itself')
  /** The person said "a new one", although a connection with the name is there. */
  const [namesNew, setNamesNew] = useState(false)
  const [connectionError, setConnectionError] = useState<unknown>(null)
  const [isAdding, setIsAdding] = useState(false)
  const standing = useStanding(() => {})

  // The switch was turned off while the page was open: the shell asks again, and the page says so
  const isOff = [error, knownError, snapshot.notRead?.by === 'call' ? snapshot.notRead.error : null].some((one) => one !== null && codeOf(one) === 'feature_disabled')
  useEffect(() => { if (isOff) void flagsStore.load(params.orgId) }, [isOff, params.orgId])

  // --- The focus goes where the person goes on ----------------------------------------------------------------------------------------------
  const page = useRef<HTMLDivElement>(null)
  const commands = useRef<HTMLTextAreaElement>(null)
  const operations = useRef<HTMLHeadingElement>(null)
  const comparison = useRef<HTMLHeadingElement>(null)
  const moving = useRef<TakeFocus | null>(null)
  const turn = taken?.turn
  useEffect(() => {
    if (turn === undefined) return
    moving.current?.(operations.current)
    moving.current = null
  }, [turn])
  const hasCompared = compared !== null
  useEffect(() => {
    if (!hasCompared || !moving.current) return
    moving.current(comparison.current)
    moving.current = null
  }, [hasCompared])
  const toField = () => requestAnimationFrame(() => (commands.current ?? page.current?.querySelector<HTMLElement>('input[type="radio"]:checked'))?.focus())
  const again = () => { store.startAgain(); setWrong({ ref: null, connection: null, choice: null }); setNamesNew(false); setOwnAccess(null); setConnectionError(null); toField() }

  // --- Into the map -------------------------------------------------------------------------------------------------------------------------
  const press = usePress(mapProblem)
  const isKnown = known !== null && known.length > 0
  const isNew = namesNew || !connections.includes(connection)
  const busy = sending !== null || isAdding
  const nameWords = (problem: 'missing' | 'wrong' | null, what: 'ref' | 'connection') => problem && t(`studio.map.service.name.${what}.${problem}`)
  const isReady = () => {
    const now = {
      ref: nameWords(refProblem(ref), 'ref'),
      connection: nameWords(connectionProblem(connection), 'connection'),
      choice: chosen.size === 0 ? t('studio.map.service.draft.nothingChosen') : null,
    }
    setWrong(now)
    const field = now.choice ? '[data-find-operation], [data-operation] input' : now.ref ? '[data-service-ref]' : now.connection ? '[data-service-connection-name]' : null
    if (field) page.current?.querySelector<HTMLElement>(field)?.focus()
    return field === null
  }
  const compare = async () => {
    if (busy || !isReady() || !drafts) return
    const now = press()
    moving.current = focusLater()
    try { await store.compare() } catch (caught) { now.failed(caught) }
  }
  /** The connection first: when only this comes through, the next press finds it there. */
  const takeIn = async (only?: number[]) => {
    if (busy || !isReady() || !drafts) return
    const more: Pick<StudioMapDrafts, 'owner' | 'valid'> | null = standing.read()
    if (more === null) return
    const now = press()
    const focus = focusLater()
    setConnectionError(null)
    if (isNew && addsConnection && !connections.includes(connection)) {
      setIsAdding(true)
      try {
        const made = await store.addConnection(files, version, access, t('studio.map.service.connection.message', { name: connection }))
        if (made !== null) await onReload()
        setNamesNew(false)
      } catch (caught) {
        setConnectionError(caught)
        now.failed(caught)
        setIsAdding(false)
        return
      }
      setIsAdding(false)
    }
    try {
      const said = await store.take(more, only)
      if (said === null) return
      onDone()
      // The button is gone, and with many entries it takes a while until all of them are read again
      if (!isKnown && now.isThere()) focus(page.current?.querySelector<HTMLElement>('[data-service-report]'))
      await Promise.all([store.readKnownAgain(), ...(isKnown ? [store.compare(true)] : [])])
    } catch (caught) {
      now.failed(caught)
      return
    }
    // The button of the entry is gone with it
    if (isKnown && now.isThere()) focus(comparison.current)
  }

  if (isOff) return <Notice>{t('web.flags.disabled')}</Notice>
  const count = drafts?.finds.length ?? 0
  /** The entries are not there yet, or cannot be made. Without a name a press says what is missing. */
  const isMaking = chosen.size > 0 && !drafts && refProblem(ref) === null && connectionProblem(connection) === null
  const gone = taken && known ? goneFrom(taken.read, known) : []
  const body = store.body()
  const chosenReads = taken?.read.operations.filter(({ becomes, cannot, place }) => becomes === 'read' && cannot === null && chosen.has(place)).length ?? 0
  /** What comes along with the operations: the things that they are about, and the reads with which an action is checked. */
  const needed = drafts ? ([['objects', drafts.counts.objects], ['links', drafts.counts.links], ['reads', drafts.counts.reads - chosenReads]] as const).filter(([, many]) => many > 0) : []
  return (
    <div ref={page} className="grid min-w-0 items-start gap-4 min-[70rem]:grid-cols-[minmax(0,1fr)_23.75rem]">
      <div className="flex min-w-0 flex-col gap-4">
        <FromWhere store={store} snapshot={snapshot} form={form} onForm={(next) => { store.startAgain(); setForm(next) }} field={commands} onRead={() => { moving.current = focusLater() }} onAgain={again} />
        {taken && (
          <Operations key={turn} operations={taken.read.operations} chosen={chosen} busy={busy} heading={operations} onChoose={(places, isChosen) => { setWrong((all) => ({ ...all, choice: null })); store.choose(places, isChosen) }}>
            {wrong.choice && <p role="alert" className="text-label-sm text-destructive">{wrong.choice}</p>}
            <div className="grid min-w-0 gap-4 border-t border-border pt-3 sm:grid-cols-2">
              <div className="flex min-w-0 flex-col gap-1">
                <label htmlFor={`${id}-ref`} className={LABEL}>{t('studio.map.service.name.ref.label')}</label>
                <input id={`${id}-ref`} dir="auto" autoComplete="off" list={`${id}-services`} maxLength={200} value={ref} readOnly={busy} aria-invalid={wrong.ref !== null || undefined} aria-describedby={`${id}-ref-hint${wrong.ref ? ` ${id}-ref-wrong` : ''}`} onChange={({ target }) => { setWrong({ ...wrong, ref: null }); store.setRef(target.value) }} className={`${FIELD} h-9 w-full`} data-service-ref="" />
                <datalist id={`${id}-services`}>{services.map((one) => <option key={one} value={one} />)}</datalist>
                {wrong.ref && <p id={`${id}-ref-wrong`} role="alert" className="text-label-sm text-destructive">{wrong.ref}</p>}
                <p id={`${id}-ref-hint`} className="text-label-sm text-secondary">{t('studio.map.service.name.ref.hint')}</p>
              </div>
              <div className="flex min-w-0 flex-col gap-1">
                {connections.length > 0 && (
                  <>
                    <label htmlFor={`${id}-connection`} className={LABEL}>{t('studio.map.service.name.connection.label')}</label>
                    <select id={`${id}-connection`} value={isNew ? NEW : connection} disabled={busy} onChange={({ target }) => { setWrong({ ...wrong, connection: null }); setNamesNew(target.value === NEW); store.setConnection(target.value === NEW ? '' : target.value) }} className={`${FIELD} h-9 w-full`} data-service-connection="">
                      {connections.map((one) => <option key={one} value={one}>{connectionWords(read, one)}</option>)}
                      <option value={NEW}>{t('studio.map.service.name.connection.new')}</option>
                    </select>
                  </>
                )}
                {isNew && (
                  <>
                    <label htmlFor={`${id}-new`} className={LABEL}>{t(connections.length > 0 ? 'studio.map.service.name.connection.newLabel' : 'studio.map.service.name.connection.label')}</label>
                    <input id={`${id}-new`} dir="ltr" autoComplete="off" spellCheck={false} maxLength={64} value={connection} readOnly={busy} aria-invalid={wrong.connection !== null || undefined} aria-describedby={`${id}-connection-hint${wrong.connection ? ` ${id}-connection-wrong` : ''}`} onChange={({ target }) => { setWrong({ ...wrong, connection: null }); store.setConnection(target.value) }} className={`${FIELD} h-9 w-full`} data-service-connection-name="" />
                    {wrong.connection && <p id={`${id}-connection-wrong`} role="alert" className="text-label-sm text-destructive">{wrong.connection}</p>}
                    <label className="mt-1 flex items-start gap-2 text-label-sm"><input type="checkbox" checked={addsConnection} disabled={busy} onChange={({ target }) => setAddsConnection(target.checked)} className="mt-0.5 size-4 shrink-0 accent-[var(--accent-solid)]" data-adds-connection="" />{t('studio.map.service.connection.add')}</label>
                    {addsConnection && (
                      <>
                        <label htmlFor={`${id}-access`} className={LABEL}>{t('studio.map.service.connection.access.label')}</label>
                        <select id={`${id}-access`} value={access} disabled={busy} onChange={({ target }) => setOwnAccess(target.value as Access)} className={`${FIELD} h-9 w-full`} data-connection-access="">
                          {(['person', 'itself'] as const).map((one) => <option key={one} value={one}>{t(`studio.map.service.connection.access.${one}`)}</option>)}
                        </select>
                      </>
                    )}
                  </>
                )}
                <p id={`${id}-connection-hint`} className="text-label-sm text-secondary">{t('studio.map.service.name.connection.hint')}</p>
              </div>
            </div>
            {known === null && knownError === null && chosen.size > 0 && <LoadingStatus>{t('studio.map.service.known.reading')}</LoadingStatus>}
            {knownError !== null && <Problem error={knownError} onRetry={() => void store.readKnown()} />}
            <SaidHere>{isKnown && (report === null || compared !== null) && <p data-service-known={known.length}>{t('studio.map.service.known.there', { count: known.length, number: formatNumber(known.length), name: ref.trim() })}</p>}</SaidHere>
            {body && (isKnown ? compared !== null : report === null) && <DraftsStanding drafts={isKnown ? { ...body, entries: body.entries.filter((_, at) => compared?.entries.some((one) => one.at === at && one.becomes === 'added')) } : body} standing={standing} client={client} orgId={params.orgId} roles={roles} busy={busy} />}
            {notDrafted && <Notice>{t(`studio.map.service.refused.${notDrafted.code}`)}</Notice>}
            <Problem error={connectionError instanceof ConnectionNotAdded ? null : connectionError} />
            {connectionError instanceof ConnectionNotAdded && <Notice>{t('studio.map.service.connection.notAdded')}</Notice>}
            {compared === null && <Problem error={error} />}
            {drafts && count === 0 && chosen.size > 0 && <Notice tone="info">{t('studio.map.service.draft.nothing')}</Notice>}
            {report === null && (
              <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
                {isKnown
                  ? compared === null && <PrimaryButton disabled={busy || known === null} aria-disabled={isMaking || undefined} onClick={() => void compare()} data-service-compare="">{t(sending === 'compare' ? 'studio.map.service.draft.comparing' : 'studio.map.service.draft.compare')}</PrimaryButton>
                  : <PrimaryButton disabled={busy || known === null} aria-disabled={isMaking || undefined} onClick={() => void takeIn()} data-service-draft={count}>{sending === 'take' || isAdding ? t('studio.map.service.draft.sending') : count > 0 ? t('studio.map.service.draft.send', { count, number: formatNumber(count) }) : t('studio.map.service.draft.sendSome')}</PrimaryButton>}
                <span className="min-w-0 flex-1 basis-56 text-label-sm text-secondary">
                  {t(isKnown ? 'studio.map.service.draft.comparedFirst' : 'studio.map.service.draft.waits')}
                  {!isKnown && needed.length > 0 && <span className="block" data-service-needed="">{t('studio.map.service.draft.needed', { list: needed.map(([what, many]) => t(`studio.map.service.draft.needs.${what}`, { count: many, number: formatNumber(many) })).join(', ') })}</span>}
                </span>
              </div>
            )}
          </Operations>
        )}
        {compared && drafts && <Compared compared={compared} finds={drafts.finds} gone={gone} heading={comparison} hrefOf={hrefOf} busy={busy} takingOne={takingOne} onTake={(entry) => void takeIn(entry === null ? [...compared.entries].flatMap(({ at, becomes }) => (becomes === 'added' || becomes === 'updated' || becomes === 'proposed' ? [at] : [])) : [entry.at])} />}
        {compared && <Problem error={error} />}
        <SaidHere>
          {report && (
            <div tabIndex={-1} className="flex min-w-0 flex-col gap-3 outline-none" data-service-report="">
              <Drafted said={report} />
              <p className="flex min-w-0 flex-wrap items-center gap-3">
                <ShellLink href={listHref(ref.trim())} className={LINK} data-service-look="">{t('studio.map.service.draft.look')}</ShellLink>
                <ShellLink href={textsHref(ref.trim())} className={LINK} data-service-texts="">{t('studio.map.texts.open')}</ShellLink>
                {!isKnown || compared === null ? <SecondaryButton onClick={again} data-service-next="">{t('studio.map.service.draft.another')}</SecondaryButton> : null}
              </p>
            </div>
          )}
        </SaidHere>
      </div>
      <div className="flex min-w-0 flex-col gap-4">
        <Commands clean={taken?.read.clean ?? null} names={taken?.read.service.taken.map(({ name }) => name) ?? []} canPaste={!(form === 'curl' && !taken)} onPaste={() => { store.startAgain(); setForm('curl'); toField() }} />
        <ReadySystems client={client} params={params} files={files} readyHref={readyHref} thingHref={thingHref} hrefOf={hrefOf} onOwn={toField} />
      </div>
    </div>
  )
}

function connectionWords({ package: { model } }: ReadResult, name: string): string {
  const { connections } = model.connections ?? {}
  const title = connections && Object.hasOwn(connections, name) ? connections[name]!.title : undefined
  return title && title !== name ? `${title} (${name})` : name
}

/** Beside the page: what a pasted command looks like without its key, or that a command is enough. */
function Commands({ clean, names, canPaste, onPaste }: { clean: string | null; names: readonly string[]; canPaste: boolean; onPaste(): void }) {
  const { t } = useTranslation()
  const id = useId()
  return (
    <aside aria-labelledby={id} className={CARD} data-service-commands={clean === null ? 'none' : 'read'}>
      <h2 id={id} className={SECTION_TITLE}>{t('studio.map.service.commands.title')}</h2>
      {clean === null ? (
        <>
          <p>{t('studio.map.service.commands.about')}</p>
          {canPaste && <div><SecondaryButton onClick={onPaste} data-paste-command="">{t('studio.map.service.commands.paste')}</SecondaryButton></div>}
        </>
      ) : (
        <>
          <pre dir="ltr" tabIndex={0} role="group" aria-labelledby={id} className="max-h-80 min-w-0 overflow-auto rounded-md border border-border bg-sunken p-2 font-mono text-[0.75rem] leading-5 whitespace-pre-wrap wrap-anywhere outline-none focus-visible:ring-2 focus-visible:ring-accent" data-clean-command="">{clean}</pre>
          <p className="flex min-w-0 items-start gap-2 text-label-sm text-secondary" data-service-keys={names.length}>
            <LockKeyhole aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
            <span className="min-w-0 wrap-anywhere">{names.length > 0 ? t('studio.map.service.keys.takenCommand', { names: [...new Set(names)].join(', ') }) : t('studio.map.service.keys.none')}</span>
          </p>
        </>
      )}
    </aside>
  )
}
