/**
 * "Try it" beside a script (SBX-2): the values of the last try, one press, and what came of it with everything the script printed. It is a
 * try of this one step in an area for tests (docs/agents/try-a-draft.md): in a sealed box, with the rules that hold in every run.
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { Play } from 'lucide-react'
import { fieldPlaces } from '@nexgile/agent-spec/make-tests'
import type { ScriptStep } from '@nexgile/agent-spec/schema'
import type { StudioNewTry, StudioTry } from '@nexgile/platform-client'
import { formatDateTime } from '../../format'
import { ShellLink } from '../../shell/ShellLink'
import { LINK, Problem, Reading, SaidHere } from '../changes/parts'
import { useRead } from '../changes/use-read'
import { PANEL_BUTTON } from '../edit/panel'
import type { Editing } from '../edit/use-editing'
import { useGap } from '../gaps'
import { usePress } from '../meanwhile'
import { useOnce } from '../once'
import { OFF } from '../not-now'
import type { TriesOf } from '../reshape/use-values'
import { FIELD, LABEL } from '../tests/parts'
import { CodeRuns } from '../try/CodeRuns'
import { draftOf, isKeptInput, isToKeep, readInput, type InputDraft, type ReadInput } from '../try/input'
import { InputForm } from '../try/InputForm'
import { Refused, Shown } from '../try/parts'
import { areasFor, NOTHING, type OutOfUse, type TryArea } from '../try/start'
import { endedWith, tookMs } from '../try/steps'
import { isForGood, TryStore } from '../try/try-store'
import { failureWords, NOT_READY, tookWords, TRY_STATES, tryProblem } from '../try/words'
import { keepUnsent, unsentOf } from '../unsent'
import { lastInput } from './last-input'
import type { ScriptText } from './ScriptEditor'

export interface TryScriptProps {
  editing: Editing
  tries: TriesOf
  workflow: string
  step: ScriptStep
  /** The editor beside it. */
  script: RefObject<ScriptText>
  /** What stands in the editor. */
  text: string
}

const keyOf = ({ runtimeId, area }: Pick<TryArea, 'runtimeId' | 'area'>) => `${runtimeId} ${area}`

export function TryScript({ editing, tries, workflow, step, script, text }: TryScriptProps) {
  const { t } = useTranslation()
  const id = useId()
  const { client, orgId, projectId, isApart, hrefOf } = tries
  const params = useMemo(() => ({ orgId, projectId }), [orgId, projectId])
  const hasBoxes = useGap('lib', orgId)
  const places = useRead(useCallback((signal: AbortSignal) => client.call('studio.runtimes.list', { params: { orgId } }, { signal }), [client, orgId]))
  const last = useRead(useCallback((signal: AbortSignal) => lastInput(client, params, { workflow, step: step.id }, signal), [client, params, workflow, step.id]))
  // What was there stays while it is looked for again
  const where = useRef(places.value)
  where.current = places.value ?? where.current
  const known = where.current
  const { ready, notReady } = useMemo(() => areasFor(known ?? { runtimes: [], ours: null }, isApart), [known, isApart])
  const areas = ready.filter(({ code }) => code === 'on')
  const [chosen, setChosen] = useState('')
  const area = areas.find((one) => keyOf(one) === chosen) ?? areas[0]
  const hasPlace = area !== undefined
  const lookAgain = places.again
  // Somebody allows code in the Console, in another tab or window, and comes back
  useEffect(() => {
    if (hasPlace) return
    const look = () => { if (document.visibilityState === 'visible') lookAgain() }
    window.addEventListener('focus', look)
    document.addEventListener('visibilitychange', look)
    return () => {
      window.removeEventListener('focus', look)
      document.removeEventListener('visibilitychange', look)
    }
  }, [hasPlace, lookAgain])

  const schema = step.input ?? NOTHING
  const shape = JSON.stringify(schema)
  // The step is read again with each change of the package, and mostly says the same
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const fields = useMemo(() => fieldPlaces(schema), [shape])
  const unsent = `script.try.${projectId}.${workflow}.${step.id}`
  const [typed, setTyped] = useState<InputDraft | null>(() => unsentOf(unsent, isKeptInput))
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const first = useMemo(() => draftOf(schema, fields, last.value?.input, t('studio.try.input.earlier')), [shape, fields, last.value, t])
  const input = typed ?? first
  const [read, setRead] = useState<ReadInput | null>(null)
  const change = (next: InputDraft) => {
    setTyped(next)
    keepUnsent(unsent, isToKeep(next) ? next : null)
    setRead(null)
    setError(null)
  }

  /** `is`: what was tried, to say when it is another one by now. */
  const [tried, setTried] = useState<{ store: TryStore; is: string } | null>(null)
  const [state, setState] = useState<'saving' | 'starting' | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [isHeld, setHeld] = useState(false)
  const form = useRef<HTMLFormElement>(null)
  const [asked, setAsked] = useState(0)
  useEffect(() => {
    if (asked > 0) form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus()
  }, [asked])
  const once = useOnce()
  const press = usePress(tryProblem)
  const own = JSON.stringify([step.script, step.language, step.input, step.output, step.limits])

  const start = async () => {
    if (!area || state !== null || last.reading) return
    const given = readInput(schema, fields, input, null)
    if (!given.ok) {
      setRead(given)
      setAsked((count) => count + 1)
      return
    }
    const now = press()
    setError(null)
    setHeld(false)
    setState('saving')
    try {
      const is = JSON.stringify([own, script.current?.now()])
      const version = script.current?.keep() === false ? null : await editing.store.whenSaved()
      if (version === null) return setHeld(true)
      setState('starting')
      const body: StudioNewTry = { runtimeId: area.runtimeId, area: area.area, version, start: { kind: 'step', id: workflow, step: step.id }, models: [null], input: given.input }
      const { tries: [one] } = await once(body, (idempotencyKey) => client.call('studio.tries.start', { params, body }, { idempotencyKey }))
      setTried({ store: new TryStore({ client, params }, one!.id), is })
    } catch (caught) {
      setError(caught)
      now.failed(caught)
      places.again()
    } finally {
      setState(null)
    }
  }

  return (
    <section aria-labelledby={`${id}-title`} className="flex min-w-0 flex-col gap-3 border-t border-border pt-3" data-try-script={area ? 'ready' : known === null ? 'reading' : 'no-place'}>
      <h5 id={`${id}-title`} className="text-label font-medium">{t('studio.script.try.title')}</h5>
      {places.reading && known === null && <Reading text={t('studio.script.try.reading')} />}
      {places.error !== null && <Problem error={places.error} onRetry={places.again} />}
      {known && !area && <NoPlace ready={ready} notReady={notReady} />}
      {area && (
        <form ref={form} noValidate onSubmit={(event) => { event.preventDefault(); void start() }} className="flex min-w-0 flex-col gap-3">
          {last.reading ? <Reading text={t('studio.script.try.readingLast')} /> : (
            <>
              {last.value && typed === null && (
                <p className="text-label-sm text-secondary" data-last-try={last.value.tryId}>
                  {t('studio.script.try.last', { time: formatDateTime(last.value.startedAt) })} <ShellLink href={hrefOf(last.value.tryId)} className={LINK}>{t('studio.script.try.openLast')}</ShellLink>
                </p>
              )}
              <InputForm schema={schema} fields={fields} draft={input} onChange={change} read={read} disabled={state !== null} hasBoxes={hasBoxes} />
            </>
          )}
          {areas.length > 1 && (
            <div className="flex min-w-0 flex-col gap-1">
              <label htmlFor={`${id}-where`} className={LABEL}>{t('studio.try.start.where')}</label>
              <select id={`${id}-where`} value={keyOf(area)} disabled={state !== null} onChange={(event) => setChosen(event.target.value)} className={`${FIELD} h-9 w-full`} data-try-where="">
                {areas.map((one) => <option key={keyOf(one)} value={keyOf(one)}>{t(one.isOurs ? 'studio.try.start.placeOfOurs' : 'studio.try.start.place', { runtime: one.runtime, area: one.area })}</option>)}
              </select>
            </div>
          )}
          <button type="submit" aria-disabled={state !== null || last.reading || undefined} className={`${PANEL_BUTTON} ${OFF} self-start`} data-start-script="">
            <Play aria-hidden="true" className="size-4 shrink-0" />{t(state === null ? 'studio.script.try.go' : state === 'saving' ? 'studio.script.try.saving' : 'studio.try.start.starting')}
          </button>
          <SaidHere>{isHeld && <p className="text-label-sm text-destructive" data-script-held="">{t('studio.script.try.held')}</p>}</SaidHere>
          <Refused error={error} />
        </form>
      )}
      {tried && <Came key={tried.store.tryId} {...{ client, params, step, hrefOf }} store={tried.store} isOther={tried.is !== JSON.stringify([own, text])} onLine={(line) => script.current?.goTo(line)} />}
    </section>
  )
}

/** Why nothing can be tried here now, and what to do about it. */
function NoPlace({ ready, notReady }: { ready: readonly TryArea[]; notReady: readonly OutOfUse[] }) {
  const { t } = useTranslation()
  const isOff = ready.filter(({ code }) => code === 'off')
  const why = isOff.length > 0 ? t('studio.script.try.off', { area: isOff[0]!.area, runtime: isOff[0]!.runtime })
    : t(ready.length > 0 ? 'studio.script.try.notHere' : 'studio.try.where.none')
  return (
    <div className="flex min-w-0 flex-col gap-1 text-label-sm text-secondary wrap-anywhere" data-no-place={isOff.length > 0 ? 'off' : ready.length > 0 ? 'not_here' : 'none'}>
      <p>{why}</p>
      {ready.length === 0 && notReady.length > 0 && (
        <ul className="flex list-disc flex-col gap-1 ps-5">{notReady.map(({ runtime, why: one }) => <li key={runtime.id} dir="auto" data-why-not={one}>{t(NOT_READY[one], { name: runtime.name })}</li>)}</ul>
      )}
    </div>
  )
}

const isRunning = ({ state }: StudioTry): boolean => state === 'waiting' || state === 'running'

function Came({ client, params, step, hrefOf, store, isOther, onLine }: Pick<TriesOf, 'client' | 'hrefOf'> & { params: { orgId: string; projectId: string }; step: ScriptStep; store: TryStore; /** The script or its step is not what was tried. */ isOther: boolean; onLine(line: number): void }) {
  const { t } = useTranslation()
  const { seen, error } = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
  useEffect(() => store.start(), [store])
  const [refused, setRefused] = useState<unknown>(null)
  const output = useMemo(() => (step.output.type === 'object' ? fieldPlaces(step.output) : []), [step.output])
  const stop = async () => {
    setRefused(null)
    await client.call('studio.tries.stop', { params: { ...params, tryId: store.tryId } }).catch(setRefused)
    store.now()
  }
  const one = seen?.try
  const isOver = one !== undefined && seen!.isWhole && !isRunning(one)
  const last = seen?.steps.at(-1)
  const did = last && isOver ? endedWith(last, one!.endedAt) : last
  const took = did && did.endedAt !== null ? tookMs(did, 0) : null
  const problem = did?.problem ?? seen?.result?.problem ?? null
  const isBad = isOver && one!.state !== 'done'
  return (
    <div className="flex min-w-0 flex-col gap-2 rounded-md border border-border bg-sunken p-3 text-label-sm" data-script-try={one?.state ?? 'waiting'}>
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
        {/* Read out once when it changes */}
        <p role="status" className={`font-medium ${isBad ? 'text-destructive' : ''}`}>{took === null || !isOver ? t(TRY_STATES[one?.state ?? 'waiting']) : t('studio.script.try.took', { state: t(TRY_STATES[one!.state]), time: tookWords(t, took) })}</p>
        {one && isRunning(one) && <button type="button" onClick={() => void stop()} className={PANEL_BUTTON} data-stop-script="">{t('studio.try.page.stop')}</button>}
        <ShellLink href={hrefOf(store.tryId)} className={`${LINK} ms-auto`} data-open-try={store.tryId}>{t('studio.script.try.open')}</ShellLink>
      </div>
      {isOther && <p className="text-secondary" data-script-changed="">{t('studio.script.try.other')}</p>}
      {problem && <p dir="auto" className="text-destructive wrap-anywhere" data-step-problem={problem.code}>{problem.message}</p>}
      {seen?.failure && (
        <div data-try-failure={seen.failure.reason}>
          <p className="text-destructive">{failureWords(t, seen.failure)}</p>
          {seen.failure.message && <p dir="auto" className="wrap-anywhere">{seen.failure.message}</p>}
        </div>
      )}
      {did && <Shown label={t('studio.try.step.output')} value={did.output} fields={output} name="output" />}
      <CodeRuns runs={did?.code ?? []} onLine={isOther ? undefined : onLine} />
      <Refused error={refused} />
      {error !== null && (isForGood(error) ? <Refused error={error} /> : <p className="text-destructive" data-no-answer="">{t('studio.try.page.noAnswer')}</p>)}
    </div>
  )
}
