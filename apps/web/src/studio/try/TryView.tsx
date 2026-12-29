/**
 * "Try it" of a project (STU-10, docs/agents/try-a-draft.md): starts a draft in an area for tests of a connected Runtime, and shows each step
 * while it runs. The address names the try that is open, or the one before the next.
 */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import { LoadingRows } from '../../shell/LoadingState'
import { PAGE_STACK } from '../layout'
import { roleAllows, type StudioTry } from '@nexgile/platform-client'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { platform } from '../../shell/platform'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { navigateShell, useShellSearch } from '../../shell/router'
import { ShellLink } from '../../shell/ShellLink'
import { LINK, Problem, SCROLLS } from '../changes/parts'
import { useOlder } from '../changes/use-pages'
import { useRead } from '../changes/use-read'
import type { StudioClient } from '../home-store'
import { focusLater, useStillAt, type TakeFocus } from '../meanwhile'
import { studioProjectPath } from '../paths'
import { deskOf, FileDeskContext, KeptFiles } from '../given/kept-files'
import { useGap } from '../gaps'
import type { ProjectViewProps } from '../project/views'
import { useKept } from '../tests/use-kept'
import { useIsApart } from '../units/Belongs'
import { ChatPage } from './chat/ChatPage'
import { TwoWays } from './chat/Setup'
import { agentOf, NEW_CHAT, placeOf, queryOf, startOf, type TryPlace } from './place'
import { NotForRole, ReadBefore, StartForm, type Before, type StartFormProps } from './StartForm'
import { stepToBeginAt } from './start'
import { TryList } from './TryList'
import { TryPage } from './TryPage'
import { PinDeskContext, usePins } from './use-pins'
import { TryStore } from './try-store'

/** What others start shows without a reload, and so does a Runtime that comes back. */
const REFRESH_MS = 15_000

export default function TryView({ project, version, read, mayEdit, onReload, client = platform }: ProjectViewProps & { client?: StudioClient }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const search = useShellSearch()
  const hasChat = useGap('cht', org.orgId)
  const place = useMemo(() => {
    const named = placeOf(search)
    return hasChat ? named : { ...named, chat: null }
  }, [search, hasChat])
  const takesModels = useGap('mdl', org.orgId)
  const begin = useMemo(() => (takesModels && place.chat === NEW_CHAT ? startOf(search) : null), [takesModels, place.chat, search])
  const withAgent = useMemo(() => (place.chat === NEW_CHAT ? agentOf(search) : null), [place.chat, search])
  const params = useMemo(() => ({ orgId: org.orgId, projectId: project.id }), [org.orgId, project.id])
  const hrefOf = useCallback((to: Partial<TryPlace>) => studioProjectPath(org.slug, project.id, 'try', queryOf(to)), [org.slug, project.id])

  // The focus follows what the person does, and stays where it is when a page opens by its address
  const heading = useRef<HTMLHeadingElement>(null)
  const moving = useRef<TakeFocus | null>(null)
  const onMove = useCallback(() => { moving.current = focusLater() }, [])
  const onArrived = useCallback(() => {
    moving.current?.(heading.current)
    moving.current = null
  }, [])
  // The person may have gone on by the time of the answer
  const isStillThere = useStillAt(`${place.open} ${place.again} ${place.step} ${place.chat}`)
  const onStarted = useCallback<StartFormProps['onStarted']>(([first], focus) => {
    if (!isStillThere()) return
    moving.current = focus
    navigateShell(hrefOf({ open: first!.id }))
  }, [hrefOf, isStillThere])
  const onTestMade = useCallback((path: string) => {
    void onReload().finally(() => { if (isStillThere()) navigateShell(studioProjectPath(org.slug, project.id, 'code', { file: path })) })
  }, [onReload, isStillThere, org.slug, project.id])

  const isApart = useIsApart(client, project.unit)
  const shared = { client, params, hrefOf, onMove, heading }
  const hasFiles = useGap('fil', org.orgId) && mayEdit
  const kept = useMemo(() => (hasFiles ? new KeptFiles(client, params) : null), [client, hasFiles, params])
  const { model } = read.package
  const desk = useMemo(() => kept && deskOf(kept, model), [kept, model])
  const pins = usePins(client, params, mayEdit)
  if (place.chat !== null) {
    return (
      <FileDeskContext.Provider value={desk}>
        <ChatPage
          {...shared} chatId={place.chat} begin={begin} withAgent={withAgent} takesModels={takesModels} orgSlug={org.slug} read={read} version={version} mayEdit={mayEdit} mayManageRuntimes={roleAllows(org.role, 'studio.runtime.manage')} isApart={isApart} desk={desk}
          onArrived={onArrived} onReload={onReload} onTestMade={onTestMade}
        />
      </FileDeskContext.Provider>
    )
  }
  return (
    <FileDeskContext.Provider value={desk}>
    <PinDeskContext.Provider value={pins}>
      <div className={SCROLLS} data-keeps-place="page" data-try-view={place.open ? 'try' : place.again ? 'again' : 'all'}>
        <div className={PAGE_STACK}>
          {hasChat && place.open === null && place.again === null && <TwoWays now="case" hrefOf={hrefOf} onMove={onMove} />}
          {(place.open !== null || place.again !== null) && <p><ShellLink href={hrefOf({})} onClick={onMove} className={LINK} data-try-back="">{t('studio.try.back')}</ShellLink></p>}
          {place.open !== null ? <TryPage key={place.open} {...shared} tryId={place.open} read={read} version={version} mayEdit={mayEdit} onArrived={onArrived} onTestMade={onTestMade} />
          : <Start key={`${place.again} ${place.step}`} {...shared} isApart={isApart} place={place} read={read} version={version} mayEdit={mayEdit} orgSlug={org.slug} mayManageRuntimes={roleAllows(org.role, 'studio.runtime.manage')} onStarted={onStarted} onArrived={onArrived} />}
        </div>
      </div>
    </PinDeskContext.Provider>
    </FileDeskContext.Provider>
  )
}

type StartProps = Pick<ProjectViewProps, 'read' | 'version' | 'mayEdit'> & Pick<StartFormProps, 'client' | 'params' | 'orgSlug' | 'mayManageRuntimes' | 'isApart' | 'onStarted'> & {
  place: TryPlace
  heading: NonNullable<StartFormProps['heading']>
  hrefOf(to: Partial<TryPlace>): string
  onMove(): void
  onArrived(): void
}

/** The form, and below it what was tried before. */
function Start({ client, params, place, read, version, mayEdit, orgSlug, mayManageRuntimes, isApart, heading, hrefOf, onMove, onArrived, onStarted }: StartProps) {
  const { t } = useTranslation()
  const askTries = useCallback((signal: AbortSignal) => client.call('studio.tries.list', { params, query: {} }, { signal }), [client, params])
  const askRuntimes = useCallback((signal: AbortSignal) => client.call('studio.runtimes.list', { params: { orgId: params.orgId } }, { signal }), [client, params])
  const tries = useKept(askTries)
  // Where the last try was when the page came. One that somebody else starts meanwhile does not move the choice under a person's eyes.
  const last = useRef<StudioTry | null>()
  if (last.current === undefined && (tries.value || tries.error !== null)) last.current = tries.value?.tries[0] ?? null
  const newest = useMemo(() => tries.value && { items: tries.value.tries, more: tries.value.more }, [tries.value])
  const askOlder = useCallback(async (before: string, signal: AbortSignal) => {
    const { tries: items, more } = await client.call('studio.tries.list', { params, query: { before } }, { signal })
    return { items, more }
  }, [client, params])
  const all = useOlder('tries', newest, askOlder)
  const runtimes = useKept(mayEdit ? askRuntimes : null)
  const again = () => {
    if (!tries.reading) tries.again()
    if (!runtimes.reading) runtimes.again()
  }
  usePeriodicRefresh(again, REFRESH_MS)
  const before = useBefore(client, params, place, read.package.model)
  const isReady = tries.value !== null && (!mayEdit || (runtimes.value !== null && before.state === 'there'))
  useEffect(() => {
    if (isReady) onArrived()
  }, [isReady, onArrived])
  return (
    <div className="flex min-w-0 flex-col gap-4" data-ready={isReady ? '' : undefined}>
      {!mayEdit && <NotForRole />}
      {mayEdit && (
        <>
          {runtimes.error !== null && <Problem error={runtimes.error} onRetry={runtimes.again} />}
          {before.state === 'failed' && <Problem error={before.error} onRetry={before.again} />}
          {before.state === 'reading' && <ReadBefore onLeave={() => navigateShell(hrefOf({}))} />}
          {before.state === 'there' && (!runtimes.value || last.current === undefined) && runtimes.error === null && <LoadingRows label={t('studio.try.reading')} />}
          {before.state === 'there' && runtimes.value && last.current !== undefined && (
            <StartForm client={client} params={params} orgSlug={orgSlug} model={read.package.model} version={version} runtimes={runtimes.value} isApart={isApart} before={before.value} last={last.current} mayManageRuntimes={mayManageRuntimes} heading={heading} onStarted={onStarted} onRefused={runtimes.again} />
          )}
        </>
      )}
      {tries.error !== null && <Problem error={tries.error} onRetry={tries.again} />}
      {place.again === null && tries.value && <TryList tries={all} model={read.package.model} hrefOf={hrefOf} onMove={onMove} />}
    </div>
  )
}

type ReadingBefore = { state: 'reading' } | { state: 'failed'; error: unknown; again(): void } | { state: 'there'; value: Before | null }
const NONE: TryStore['getSnapshot'] = () => EMPTY
const EMPTY = { seen: null, error: null }
const NEVER = () => () => {}

/** The try that the next one goes on from: its input, and what the step got at which the next one begins. */
function useBefore(client: StudioClient, params: StartFormProps['params'], { again, step }: TryPlace, model: Parameters<typeof stepToBeginAt>[0]): ReadingBefore {
  const store = useMemo(() => (again === null ? null : new TryStore({ client, params }, again)), [again, client, params])
  const { seen, error } = useSyncExternalStore(store?.subscribe ?? NEVER, store?.getSnapshot ?? NONE, store?.getSnapshot ?? NONE)
  useEffect(() => store?.start(), [store])
  const read = useCallback((signal: AbortSignal) => client.call('studio.tries.input', { params: { ...params, tryId: again! } }, { signal }), [again, client, params])
  const input = useRead(again === null ? null : read)
  // what the form began with stays, also when the package changes below it
  const [value, setValue] = useState<Before | null>(null)
  useEffect(() => {
    if (value || !seen || !input.value || !seen.isWhole) return
    const begin = step === null ? null : stepToBeginAt(model, seen.try.start, step)
    const told = seen.steps.find(({ key }) => key === step)
    const got = told?.input
    setValue({ one: seen.try, input: input.value.input, files: input.value.files, step: begin && { step: begin, input: got && 'value' in got ? got.value : undefined, files: told?.files ?? {} }, isStepGone: step !== null && begin === null })
  }, [input.value, model, seen, step, value])
  if (again === null) return { state: 'there', value: null }
  if (value) return { state: 'there', value }
  const failed = error ?? input.error
  if (failed !== null) return { state: 'failed', error: failed, again: () => { store?.now(); input.again() } }
  return { state: 'reading' }
}
