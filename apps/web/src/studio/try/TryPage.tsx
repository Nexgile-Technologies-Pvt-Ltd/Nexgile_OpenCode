/** A try, or several that were started together (STU-10): what was tried, where, by whom and with which input, and each of them as it runs. */
import { startOf } from '@nexgile/agent-spec/cut'
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import type { ReadResult } from '@nexgile/agent-spec/files'
import { fieldPlaces } from '@nexgile/agent-spec/make-tests'
import { STUDIO_TRY_LIMITS } from '@nexgile/platform-client'
import { formatDateTime } from '../../format'
import { Notice } from '../../pages/page-parts'
import { navigateShell } from '../../shell/router'
import { ShellLink } from '../../shell/ShellLink'
import { LINK, Problem, Reading, SaidHere } from '../changes/parts'
import { useRead } from '../changes/use-read'
import type { StudioClient } from '../home-store'
import { withFileNames } from '../given/given'
import { FileDeskContext, useFileDesk } from '../given/kept-files'
import { useNameInTitle } from '../project/title'
import { SUMMARY } from '../tests/parts'
import { whoWords } from '../who'
import { MakeTest } from './MakeTest'
import { Shown } from './parts'
import type { TryPlace } from './place'
import { areasFor, keyOfStart, thingOf } from './start'
import { namesOf } from './steps'
import { TryColumn } from './TryColumn'
import type { SeenTry } from './seen'
import { TryStore } from './try-store'
import { goneOn } from './words'

export interface TryPageProps {
  client: StudioClient
  params: { orgId: string; projectId: string }
  tryId: string
  read: ReadResult
  /** The newest version that this page has. */
  version: number
  mayEdit: boolean
  heading: RefObject<HTMLHeadingElement>
  hrefOf(to: Partial<TryPlace>): string
  onMove(): void
  /** The page is there: the focus can go to its heading. */
  onArrived(): void
  onTestMade(path: string): void
}

/** What stands in the browser of a long input is only its beginning. */
const LONGEST_SHOWN = 100 * 1024

const GRID: readonly string[] = ['', '', 'min-[60rem]:grid-cols-2', 'min-[60rem]:grid-cols-2 min-[90rem]:grid-cols-3', 'min-[60rem]:grid-cols-2 min-[110rem]:grid-cols-4']

/** One store for each try, for as long as the page is open. */
function useStores(client: StudioClient, params: TryPageProps['params']): (id: string) => TryStore {
  return useMemo(() => {
    const stores = new Map<string, TryStore>()
    return (id) => {
      const known = stores.get(id) ?? new TryStore({ client, params }, id)
      stores.set(id, known)
      return known
    }
  }, [client, params])
}

export function TryPage({ client, params, tryId, read, version, mayEdit, heading, hrefOf, onMove, onArrived, onTestMade }: TryPageProps) {
  const { t } = useTranslation()
  const storeOf = useStores(client, params)
  const store = storeOf(tryId)
  const { seen, error } = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
  const together = useRef<readonly string[]>([])
  if (seen && seen.together.join() !== together.current.join()) together.current = seen.together
  const ids = seen ? together.current : NO_IDS
  useEffect(() => store.start(), [store])
  useEffect(() => {
    const stops = ids.filter((id) => id !== tryId).map((id) => storeOf(id).start())
    return () => stops.forEach((stop) => stop())
  }, [ids, storeOf, tryId])
  // the answer to a message stands in its conversation
  const chat = seen?.try.chat?.id
  useEffect(() => { if (chat !== undefined) navigateShell(hrefOf({ chat }), { replace: true }) }, [chat, hrefOf])
  const isThere = seen !== null
  useEffect(() => {
    if (isThere) onArrived()
  }, [isThere, onArrived])

  const { model } = read.package
  const start = seen?.try.start
  const title = start && (thingOf(model, start)?.title ?? start.id)
  // Every try of a workflow has the same words, so the time tells them apart
  useNameInTitle(title === undefined ? (error === null ? undefined : null) : `${t('studio.try.page.title', { title })}, ${formatDateTime(seen!.try.startedAt)}`)
  const started = start && keyOfStart(start)
  // eslint-disable-next-line react-hooks/exhaustive-deps -- each look has a new one that says the same
  const nameOf = useMemo(() => namesOf(model, start ?? { kind: 'workflow', id: '' }), [model, started])
  const readTyped = useCallback((signal: AbortSignal) => client.call('studio.tries.input', { params: { ...params, tryId } }, { signal }), [client, params, tryId])
  const typed = useRead(readTyped)
  const [toTest, setToTest] = useState<SeenTry | null>(null)
  // whether a question of this try takes a file: only the area says so
  const desk = useFileDesk()
  const isRunning = seen !== null && seen.try.endedAt === null
  const readAreas = useCallback((signal: AbortSignal) => client.call('studio.runtimes.list', { params: { orgId: params.orgId } }, { signal }), [client, params])
  const runtimes = useRead(desk && isRunning ? readAreas : null)
  const known = useRef<{ takesFiles: boolean } | null>(null)
  if (runtimes.value && seen) known.current = { takesFiles: areasFor(runtimes.value).ready.some(({ runtimeId, area, takesFiles }) => runtimeId === seen.try.runtime.id && area === seen.try.area && takesFiles) }

  if (!seen || !start || title === undefined) return error === null ? <Reading text={t('studio.try.page.reading')} /> : <Problem error={error} onRetry={store.now} />
  const { try: one, newestVersion } = seen
  const thing = thingOf(model, start)
  const newest = Math.max(version, newestVersion)
  const name = one.startedBy?.name && whoWords(t, one.startedBy, '')
  // for the eye, a file is its name
  const input = typed.value && (thing ? withFileNames(thing.input, typed.value.input, typed.value.files) : typed.value.input)
  const text = typed.value ? JSON.stringify(input) : ''
  return (
    <>
      <header className="flex min-w-0 flex-col gap-2">
        <h2 ref={heading} tabIndex={-1} dir="auto" className="text-label-lg font-semibold outline-none wrap-anywhere">{t(ids.length > 1 ? 'studio.try.page.titleSeveral' : 'studio.try.page.title', { title, count: ids.length })}</h2>
        <p className="text-secondary wrap-anywhere" data-try-about="">
          {t(name ? 'studio.try.page.about' : 'studio.try.page.aboutSomebody', { version: one.version, runtime: one.runtime.name, area: one.area, name, time: formatDateTime(one.startedAt) })}
        </p>
        {one.from && (
          <p className="wrap-anywhere" data-try-from="">
            {t('studio.try.page.from', { step: model.workflows && start.kind === 'workflow' && Object.hasOwn(model.workflows, start.id) ? nameOf({ key: one.from.step, id: one.from.step }).title : one.from.step })}{' '}
            {one.from.tryId && <ShellLink href={hrefOf({ open: one.from.tryId })} onClick={onMove} className={LINK} data-try-before="">{t('studio.try.page.before')}</ShellLink>}
          </p>
        )}
        <SaidHere>
          {newest > one.version && (
            <Notice tone="info">
              <span data-newer-version={newest}>{t('studio.try.page.newer', { version: newest, tried: one.version })}</span>{' '}
              {mayEdit && <ShellLink href={hrefOf({ again: one.id })} onClick={onMove} className={LINK}>{t('studio.try.page.tryNewer', { version: newest })}</ShellLink>}
            </Notice>
          )}
        </SaidHere>
        <details data-try-typed="">
          <summary className={SUMMARY}>{t('studio.try.start.input')}</summary>
          <div className="mt-2">
            {typed.error !== null && <Problem error={typed.error} onRetry={typed.again} />}
            {typed.value && <Shown label={t('studio.try.page.typed')} value={text.length > LONGEST_SHOWN ? { cut: startOf(text, LONGEST_SHOWN), bytes: new Blob([text]).size } : { value: input }} fields={thing ? fieldPlaces(thing.input) : []} name="typed" />}
          </div>
        </details>
        <p className="text-label-sm text-secondary" data-try-gone="">{t('studio.try.page.gone', { count: STUDIO_TRY_LIMITS.days, time: goneOn(one) })}</p>
      </header>
      <FileDeskContext.Provider value={desk && known.current && !known.current.takesFiles ? 'not-here' : desk}>
        <div className={`grid min-w-0 items-start gap-4 ${GRID[ids.length] ?? ''}`} data-try-group={ids.length} data-side-by-side={ids.length > 1 ? '' : undefined}>
          {ids.map((one) => (
            <TryColumn key={one} client={client} params={params} store={storeOf(one)} model={model} nameOf={nameOf} mayEdit={mayEdit} isOneOfSeveral={ids.length > 1} hrefOf={hrefOf} onMove={onMove} onMakeTest={setToTest} />
          ))}
        </div>
      </FileDeskContext.Provider>
      {one.state !== 'not_run' && <p className="rounded-md border border-border bg-background p-3" data-proves-nothing="">{t(ids.length > 1 ? 'studio.try.page.provesNothingSeveral' : 'studio.try.page.provesNothing')}</p>}
      {toTest && typed.value && (
        <MakeTest client={client} params={params} read={read} version={version} seen={toTest} input={typed.value.input} files={typed.value.files} title={title} onClose={() => setToTest(null)} onMade={(path) => { setToTest(null); onTestMade(path) }} />
      )}
    </>
  )
}
const NO_IDS: readonly string[] = []
