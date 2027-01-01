/**
 * "Better texts" (TOL-3, docs/agents/tool-texts.md): an agent chooses a tool by its name and its description, and the file of a service often says too
 * little. A model proposes, a program looks at it, and a person takes it over. It takes the whole step Rules, as "Take in a service" does.
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft } from 'lucide-react'
import type { StudioToolTextsCall, StudioToolTextsKey, StudioToolTextsSource, StudioToolTextsTaken, StudioToolTextsWritten } from '@nexgile/platform-client'
import { focusSoon } from '@nexgile/ui/focus-soon'
import { formatNumber } from '../../../format'
import { Notice, PrimaryButton, SecondaryButton } from '../../../pages/page-parts'
import { codeOf } from '../../../shell/errors'
import { FeatureDisabledPage } from '../../../shell/FlagGate'
import { flagsStore, useFlagOffByDefault } from '../../../shell/flags'
import { LoadingRows } from '../../../shell/LoadingState'
import { ShellLink } from '../../../shell/ShellLink'
import { SaidHere } from '../../changes/parts'
import type { StudioClient } from '../../home-store'
import { focusLater, usePress, useShown, type TakeFocus } from '../../meanwhile'
import { useNameInTitle } from '../../project/title'
import { isGroup, keepUnsent, unsentOf } from '../../unsent'
import { FIELD, LINK, Problem } from '../parts'
import type { TextsPlace } from '../place'
import { Findings, Measure, Written } from './Beside'
import { CallCard } from './CallCard'
import { CallForm, unsentTexts } from './CallForm'
import { CallList } from './CallList'
import { Pill } from './parts'
import { BeforeRound, RoundPart } from './RoundPart'
import { isRunning, keyOf, TextsStore } from './texts-store'
import { textsProblem } from './words'

export interface TextsPageProps {
  client: StudioClient
  params: { orgId: string; projectId: string }
  mayEdit: boolean
  place: TextsPlace
  backHref: string
  /** The page with this in its address, in the place of the one of now. */
  onPlace(place: TextsPlace): void
  /** Something on the map is another thing now. `version`: the project has a new one. */
  onChanged(version: number | null): void
}

export function TextsPage(props: TextsPageProps) {
  const { t } = useTranslation()
  const { params: { orgId }, backHref } = props
  const state = useFlagOffByDefault('studio.gaps.cnx', orgId)
  useNameInTitle(t('studio.map.texts.title'))
  if (state === 'off') return <FeatureDisabledPage flag="studio.gaps.cnx" />
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-4 px-4 py-3 text-label sm:px-6 sm:py-5 min-[50rem]:min-h-0 min-[50rem]:overflow-y-auto" data-studio-texts={state} data-keeps-place="page">
      <p><ShellLink href={backHref} className={`${LINK} inline-flex min-h-7 items-center gap-1.5 text-label-sm`} data-map-back=""><ArrowLeft aria-hidden="true" className="size-4 shrink-0 rtl:-scale-x-100" />{t('studio.map.service.back')}</ShellLink></p>
      {state === 'wait' ? <LoadingRows label={t('studio.map.texts.loading')} /> : <Texts {...props} />}
    </div>
  )
}

const NONE: ReadonlyMap<string, StudioToolTextsKey> = new Map()
const sourceKey = ({ kind, ref }: StudioToolTextsSource): string => `${kind} ${ref}`

function Texts({ client, params, mayEdit, place, onPlace, onChanged }: TextsPageProps) {
  const { t } = useTranslation()
  const id = useId()
  const store = useMemo(() => new TextsStore({ client, params, isHidden: () => document.visibilityState === 'hidden' }), [client, params])
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
  const { about, aboutError, list, at, show, estimate, doing, error } = snapshot
  const look = about?.look ?? null
  const { round, call } = store
  const [chosen, setChosen] = useState(NONE)
  /** The call whose texts the person writes. */
  const [writes, setWrites] = useState<string | null>(null)
  /** What the last press did, for them to read and for a screen reader to say. */
  const [done, setDone] = useState<string | null>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const title = useRef<HTMLHeadingElement>(null)
  const press = usePress(textsProblem)

  const placeText = JSON.stringify(place)
  useShown(() => {
    void store.open({ ...(JSON.parse(placeText) as TextsPlace), search: store.getSnapshot().search })
    return () => store.close()
  }, [store, placeText])
  // What is open stands in the address, so that a reload and a link show it again
  const source = look?.source ?? null
  const openKey = call && keyOf(call)
  const placed = useRef(onPlace)
  useEffect(() => { placed.current = onPlace })
  useEffect(() => {
    if (source === null || list === null) return
    const now: TextsPlace = { source, show, call: openKey }
    if (JSON.stringify(now) !== placeText) placed.current(now)
    // the address follows what is shown, and not the other way round
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source, show, openKey, list === null])
  // Words that nobody sent bring their form back
  useEffect(() => {
    if (openKey === null) return
    const [kind, ...rest] = openKey.split('/')
    if (mayEdit && unsentOf(unsentTexts(params.projectId, { kind: kind as StudioToolTextsKey['kind'], id: rest.join('/') }), isGroup)) setWrites(openKey)
  }, [openKey, mayEdit, params.projectId])

  // The switch was turned off while the page was open: the shell asks again, and the page says so
  const isOff = [error?.error, aboutError, snapshot.listError].some((one) => one !== null && one !== undefined && codeOf(one) === 'feature_disabled')
  useEffect(() => { if (isOff) void flagsStore.load(params.orgId) }, [isOff, params.orgId])

  const busy = doing !== null
  const running = isRunning(round)
  /** After a press the focus goes to what the page shows then. */
  const then = async <T,>(send: () => Promise<T | null>, said: (answer: T) => string | null, to: () => HTMLElement | null, changed?: (answer: T) => void): Promise<void> => {
    const now = press()
    const focus: TakeFocus = focusLater()
    setDone(null)
    try {
      const answer = await send()
      if (answer === null) return
      changed?.(answer)
      if (!now.isThere()) return
      setDone(said(answer))
      requestAnimationFrame(() => focus(to()))
    } catch (caught) { now.failed(caught) }
  }
  const taken = ({ version }: StudioToolTextsTaken) => onChanged(version)
  const toCard = () => heading.current ?? title.current
  const take = (one: StudioToolTextsCall, written?: StudioToolTextsWritten) => void then(
    () => store.take(one, written),
    ({ renamed }) => (renamed[0] ? t('studio.map.texts.done.renamed', { from: renamed[0].from, to: renamed[0].to }) : t('studio.map.texts.done.taken', { name: one.id })),
    toCard,
    (answer) => { keepUnsent(unsentTexts(params.projectId, one), null); setWrites(null); taken(answer) },
  )
  const ask = useCallback((calls: Parameters<TextsStore['estimate']>[0]) => { setDone(null); void store.estimate(calls) }, [store])
  const choose = (calls: readonly StudioToolTextsCall[], isChosen: boolean) => setChosen((all) => {
    const next = new Map(all)
    for (const one of calls) isChosen ? next.set(keyOf(one), { kind: one.kind, id: one.id }) : next.delete(keyOf(one))
    return next
  })
  const named = Array.isArray(estimate?.calls) ? estimate.calls : chosen.size > 0 ? [...chosen.values()] : null

  if (isOff) return <Notice>{t('web.flags.disabled')}</Notice>
  if (about === null) return aboutError === null ? <LoadingRows label={t('studio.map.texts.loading')} /> : <Problem error={aboutError} problemOf={textsProblem} onRetry={() => void store.open({ ...place, search: '' })} />
  if (look === null || source === null) return <Notice tone="info">{t('studio.map.texts.noSource')}</Notice>
  const mostWords = look.weak > 0 ? t('studio.map.texts.propose.weak', { count: look.weak, number: formatNumber(look.weak) }) : t('studio.map.texts.propose.all', { count: look.calls, number: formatNumber(look.calls) })
  return (
    <>
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
        <h2 ref={title} tabIndex={-1} className="min-w-0 text-title font-semibold outline-none wrap-anywhere">{t('studio.map.texts.of', { name: source.ref })}</h2>
        <span className="flex flex-wrap gap-1.5">
          <Pill data-texts-calls={look.calls}>{t('studio.map.texts.calls', { count: look.calls, number: formatNumber(look.calls) })}</Pill>
          {look.weak > 0 && <Pill tone="weak" data-texts-weak={look.weak}>{t('studio.map.texts.weakMany', { count: look.weak, number: formatNumber(look.weak) })}</Pill>}
        </span>
        {mayEdit && (
          <span className="flex flex-wrap gap-2 sm:ms-auto">
            {round !== null && round.open > 0 && !running && <SecondaryButton disabled={busy || writes !== null} onClick={() => void then(() => store.takeAll(), ({ taken: count }) => t('studio.map.texts.done.takenAll', { count, number: formatNumber(count) }), () => title.current, taken)} data-texts-take-all={round.open}>{t('studio.map.texts.takeAll', { count: round.open, number: formatNumber(round.open) })}</SecondaryButton>}
            {!running && estimate === null && <PrimaryButton disabled={busy} onClick={() => ask(look.weak > 0 ? 'weak' : 'all')} data-texts-propose="">{mostWords}</PrimaryButton>}
          </span>
        )}
      </div>
      {about.sources.length > 1 && (
        <div className="flex max-w-md min-w-0 flex-col gap-1">
          <label htmlFor={`${id}-source`} className="text-label-sm font-medium">{t('studio.map.texts.service')}</label>
          <select
            id={`${id}-source`} value={sourceKey(source)} className={`${FIELD} h-9 w-full`} data-texts-source=""
            onChange={({ target }) => { const next = about.sources.find((one) => sourceKey(one) === target.value); setChosen(NONE); setWrites(null); setDone(null); if (next) onPlace({ source: { kind: next.kind, ref: next.ref }, show: null, call: null }) }}
          >
            {about.sources.map((one) => <option key={sourceKey(one)} value={sourceKey(one)}>{t('studio.map.filter.withCount', { name: one.ref, count: one.calls, number: formatNumber(one.calls) })}</option>)}
          </select>
        </div>
      )}
      {estimate && mayEdit && (
        <BeforeRound
          look={look} estimate={estimate} named={named} error={error?.doing === 'estimate' || error?.doing === 'start' ? error.error : null} busy={busy} onFor={ask}
          onClose={() => { void store.estimate(null); focusSoon(() => title.current) }}
          onStart={() => void then(async () => { await store.start(estimate.calls); return true }, () => null, () => title.current, () => setChosen(NONE))}
        />
      )}
      {round && <RoundPart round={round} busy={busy} onWork={mayEdit ? (what) => void then(async () => { await store.work(what); return true }, () => null, () => title.current) : null} />}
      {aboutError !== null && <Problem error={aboutError} problemOf={textsProblem} onRetry={() => void store.again()} />}
      {(error?.doing === 'stop' || error?.doing === 'go_on' || error?.doing === 'measure' || error?.doing === 'take_all') && <Problem error={error.error} problemOf={textsProblem} />}
      <SaidHere isResult>{done && <p className="rounded-lg bg-fill-selected px-3 py-2 text-label-sm wrap-anywhere" data-texts-did="">{done}</p>}</SaidHere>
      <div className="grid min-w-0 items-start gap-4 min-[70rem]:grid-cols-[minmax(0,1fr)_33.5rem]">
        <div className="flex min-w-0 flex-col gap-4">
          {call && list && (
            <CallCard
              key={openKey} call={call} at={at} total={list.total} heading={heading} busy={busy} isRunning={running} onShow={(next) => { setDone(null); setWrites(null); void store.show(next) }}
              actions={mayEdit ? { take: () => take(call), change: () => { setDone(null); store.stay(true); setWrites(openKey); focusSoon(() => document.querySelector<HTMLElement>('[data-texts-form] input:enabled')) }, leave: (leave) => void then(() => store.leave(call, leave).then((is) => is || null), () => t(leave ? 'studio.map.texts.done.left' : 'studio.map.texts.done.opened', { name: call.id }), toCard), ask: () => ask([{ kind: call.kind, id: call.id }]) } : null}
              form={writes === openKey ? <CallForm key={`${openKey} ${call.revision} ${call.state}`} call={call} projectId={params.projectId} busy={busy} onTake={(written) => take(call, written)} onClose={() => { setWrites(null); focusSoon(() => heading.current) }} /> : null}
            >
              {(error?.doing === 'take' || error?.doing === 'leave') && <Problem error={error.error} problemOf={textsProblem} />}
            </CallCard>
          )}
          <CallList
            look={look} snapshot={snapshot} chosen={chosen} onChoose={mayEdit && !running ? choose : null} onAskChosen={() => ask([...chosen.values()])} busy={busy}
            onShow={(next) => { setDone(null); void store.read({ show: next, at: 0 }) }} onSearch={(search) => void store.read({ search })} onRetry={() => void store.read({})}
            onOpen={(next) => { setDone(null); setWrites(null); void store.show(next).then(() => heading.current?.focus()) }} onPage={(from) => { setWrites(null); void store.read({ from, at: from, quiet: true }) }}
          />
        </div>
        <div className="flex min-w-0 flex-col gap-4">
          <Measure look={look} busy={busy} onMeasure={mayEdit ? () => void then(async () => { await store.work('measure'); return true }, () => null, () => title.current) : null} />
          <Findings look={look} onOpen={(key) => { setDone(null); setWrites(null); void store.go(keyOf(key)).then(() => heading.current?.focus()) }} />
          <Written look={look} />
        </div>
      </div>
    </>
  )
}
