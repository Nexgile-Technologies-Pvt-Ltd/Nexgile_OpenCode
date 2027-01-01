/**
 * One maker of models on the page "Add a provider" (BLD-1): the key, where it runs, what it can, and beside it its models. "Test" asks the maker for its list and one
 * model the five questions, before anything is saved. The key stays on this page until then, and in no address.
 */
import { type AddressId, type MakerId, makerOf, whoGets } from '@nexgile/agent-spec/model-makers'
import { type MutableRefObject, useEffect, useId, useRef, useState } from 'react'
import type { Answer, ApiError } from '../../api/client.ts'
import type { AreaOfMe } from '../../pages/index.ts'
import { areaPath } from '../../state/address.ts'
import { type Shown, useConsole, useTexts, useWayOn } from '../../state/console.tsx'
import { failureOf, Lost } from '../../state/lost.ts'
import { Button } from '../../ui/Button.tsx'
import { CARD } from '../../ui/card.ts'
import { FIELD } from '../../ui/field.ts'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Field } from '../../ui/PageField.tsx'
import { type Failure, ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { Segments } from '../../ui/Segments.tsx'
import { Tick } from '../../ui/Tick.tsx'
import type { ModelsOfArea } from '../draft.ts'
import { notAllowedText } from '../not-allowed.ts'
import { NAME, valueOf } from '../provider.ts'
import { useWrong, WhyNot } from '../pages/ProviderFields.tsx'
import { namesIn, problemText } from '../words.ts'
import { MakerFacts, Outside } from './MakerFacts.tsx'
import { MakerModels, type Tried } from './MakerModels.tsx'
import {
  addressAt, begin, cardOf, draftFor, firstToTest, forbiddenAt, keyParts, lacksOf, labelsIn, type LookedAt, type ModelOfMaker, nameFor, namesTaken, placeNow, savedAs, type Typed, typedModel, valuesFor,
} from './makers.ts'
import { keepFound, useTries } from './use-tries.ts'

/** The Runtime waits 40 seconds for a list, and 90 for a model. */
const LOOK_MS = 50_000
const TRY_MS = 100_000
/** What somebody has typed stays while they look at another maker or another page, except the key. */
const kept = new Map<string, Typed>()

export interface MakerFormProps {
  area: AreaOfMe
  me: string
  maker: MakerId
  known: Shown<ModelsOfArea>
  /** Somebody goes from one maker to the other on the same card. The form is another one then, and the focus has to be in it. */
  isTurned: MutableRefObject<boolean>
}

export function MakerForm({ area, me, maker, known, isTurned }: MakerFormProps) {
  const texts = useTexts()
  const { t } = texts
  const { client, address, voice } = useConsole()
  const leadOn = useWayOn()
  const whole = useRef<HTMLElement>(null)
  const box = useRef<HTMLDivElement>(null)
  const { wrong, heal, check, say, clear } = useWrong(box)
  const place = `${area.id}/${maker}`
  const [typed, setKept] = useState<Typed>(() => kept.get(place) ?? begin(maker))
  const [key, setKey] = useState('')
  const [looked, setLooked] = useState<LookedAt | null>(null)
  const [own, setOwn] = useState<readonly ModelOfMaker[]>([])
  const [isLooking, setLooking] = useState(false)
  const [problem, setProblem] = useState<ApiError | Lost | null>(null)
  const { tried, test, clear: forget } = useTries()
  const round = useRef<AbortController | null>(null)

  const { name, addresses, keyAt, onlyTries } = makerOf(maker)
  const { rules, labels: ofArea } = known.data!
  const draft = draftFor(maker, typed)
  const now = placeNow(maker, typed)
  const at = addresses.find(({ id }) => id === now)
  const forbidden = forbiddenAt(rules, draft, maker)
  const parts = keyParts(draft)
  const taken = namesTaken(known.data!)
  const called = typed.name ?? nameFor(maker, taken)
  const { makers } = cardOf(maker)
  const isGood = [...tried.values()].some((one) => one.state === 'over' && one.problem === null)
  const isTesting = [...tried.values()].some(({ state }) => state === 'running')

  useEffect(() => {
    if (isTurned.current) whole.current?.querySelector<HTMLElement>('[data-field="maker"] input:checked')?.focus()
    isTurned.current = false
    return () => round.current?.abort()
  }, [])
  useEffect(() => {
    if (key === '') return
    // the browser asks before it throws away what nobody has saved
    const stay = (event: BeforeUnloadEvent): void => event.preventDefault()
    window.addEventListener('beforeunload', stay)
    return () => window.removeEventListener('beforeunload', stay)
  }, [key === ''])

  const set = (next: Typed): void => {
    kept.set(place, next)
    setKept(next)
  }
  /** The answers belong to the key and the address with which they were asked. */
  const isOther = (): void => {
    round.current?.abort()
    round.current = null
    setLooked(null)
    setLooking(false)
    setProblem(null)
    forget()
  }
  const setAddress = (text: string): void => {
    heal('address')
    isOther()
    set({ ...typed, address: text })
  }
  const keys: Record<string, string> = parts.length === 0 ? {} : { key }
  const body = () => ({ name: NAME.test(called) ? called : maker, value: valueOf(draft), keys })
  const isFilledIn = (others: Parameters<typeof check>[2] = []): boolean =>
    check(draft, parts.filter(() => key.trim() === ''), [...others, ...(typed.address.trim() === '' && now === 'own' ? [['address', 'connect.problem.missing'] as const] : [])] as Parameters<typeof check>[2])

  const testOne = (one: ModelOfMaker): Promise<Tried | null> =>
    test(one.model, async () => {
      const answer = await client('models.try_model', { params: { area: area.id }, body: { ...body(), chosen: { model: one.model, ...valuesFor(one) } } }, { timeoutMs: TRY_MS })
      if (answer.state === 'too_long') return { state: 'too_long' }
      if (answer.state === 'not_allowed') return { state: 'not_allowed', notAllowed: answer.notAllowed }
      return { state: 'over', problem: answer.problem, lines: answer.lines }
    })
  const testAll = async (): Promise<void> => {
    if (isLooking || isTesting || !isFilledIn()) return
    isOther()
    const its = new AbortController()
    round.current = its
    setLooking(true)
    voice.say(t('models.makers.looking', { name }))
    let answer: LookedAt | null = null
    try {
      answer = await client('models.look_at_maker', { params: { area: area.id }, body: body() }, { timeoutMs: LOOK_MS, signal: its.signal })
    } catch (error) {
      if (its.signal.aborted) return
      const failure = failureOf(error)
      if (!(failure instanceof Lost)) say(draft, failure)
      setProblem(failure)
    }
    if (its.signal.aborted) return
    setLooking(false)
    setLooked(answer)
    if (!answer || (answer.state !== 'list' && answer.state !== 'no_list')) return
    const all = [...answer.models, ...own.filter(({ model }) => !answer.models.some((one) => one.model === model))]
    const first = firstToTest(all, answer.today!)
    if (first) await testOne(first)
    else voice.say(t(all.length === 0 ? 'models.makers.none' : 'models.makers.noneToTest'))
  }

  const done = useRef<Answer<'models.save_connection'> | null>(null)
  const models = looked ? [...own.filter(({ model }) => !looked.models.some((one) => one.model === model)), ...looked.models] : own
  const lacks = lacksOf(ofArea, labelsIn(typed.labels))
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-4 xl:grid-cols-2">
      <section ref={whole} aria-label={name} className={`${CARD} space-y-4`}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-label-lg font-semibold">{name}</h2>
          {makers.length > 1 && (
            <Segments
              label={t('models.makers.which')}
              field="maker"
              options={makers.map((id) => ({ id, name: makerOf(id).name }))}
              chosen={maker}
              onChoose={(id) => {
                isTurned.current = true
                address.go(pathOf(area.id, id), { replace: true })
              }}
            />
          )}
        </div>
        <div ref={box} className="space-y-4">
          {addresses.length > 1 && (
            <div className="space-y-2">
              <Segments label={t('models.makers.where')} field="where" options={addresses.map(({ id }) => ({ id, name: t(whereWords(maker, id)) }))} chosen={now} onChoose={(id) => setAddress(addressAt(maker, id))} />
              {at?.morePercent !== undefined && <p className="text-label text-secondary">{t('models.makers.more', { percent: at.morePercent })}</p>}
            </div>
          )}
          {forbidden && (
            <Notice kind="bad" title={t('models.makers.forbidden', { name })}>
              <p>{forbidden.makers.length + forbidden.places.length > 0 ? notAllowedText(texts, { ...forbidden, labels: [] }, 'choose') : t('models.makers.forbidden.labels', { labels: namesIn(texts, forbidden.labels) })}</p>
            </Notice>
          )}
          <div className="@container">
            <div className="grid grid-cols-[minmax(0,1fr)] items-end gap-4 @md:grid-cols-[repeat(2,minmax(0,1fr))]">
              {!forbidden && draft.way === 'key' && (
                <KeyField
                  keyAt={keyAt}
                  value={key}
                  error={wrong.get('keys.key') ?? null}
                  set={(text) => {
                    heal('keys.key')
                    isOther()
                    setKey(text)
                  }}
                />
              )}
              <div className={forbidden || draft.way !== 'key' ? 'min-w-0 @md:col-span-2' : 'min-w-0'}>
                <Field field="address" label={t('models.provider.address')} error={wrong.get('address') ?? null}>
                  {(shared) => <input {...shared} value={typed.address} maxLength={2000} placeholder={at?.example} spellCheck={false} autoComplete="off" autoCapitalize="none" dir="ltr" onChange={(event) => setAddress(event.target.value)} />}
                </Field>
              </div>
            </div>
          </div>
          {now === 'own' && (
            <Tick
              field="hasNoKey"
              label={t('models.makers.noKey')}
              error={null}
              isOn={typed.hasNoKey}
              set={(hasNoKey) => {
                heal('keys.key')
                isOther()
                if (hasNoKey) setKey('')
                set({ ...typed, hasNoKey })
              }}
            />
          )}
          {onlyTries !== undefined && now !== 'own' && (
            <Notice>
              {t('models.makers.onlyTries', { name })} <Outside to={onlyTries}>{t('models.makers.says')}</Outside>
            </Notice>
          )}
        </div>
        <MakerFacts maker={maker} place={now} places={whoGets({ kind: draft.kind, address: draft.fields.address ?? '', maker }).places} />
        <div role="alert" className="empty:hidden">
          {problem instanceof Lost ? <Notice kind="bad">{t('models.makers.lost')}</Notice> : problem && <WhyNot draft={draft} failure={{ error: problem, reason: '', since: 0, isHeard: true }} />}
          {looked?.state === 'failed' && (
            <Notice kind="bad" title={problemText(texts, looked.problem!)}>
              <p lang="en" className="wrap-anywhere">
                {visible(looked.problem!.message)}
              </p>
            </Notice>
          )}
          {looked?.state === 'not_allowed' && <Notice kind="bad">{notAllowedText(texts, looked.notAllowed!, 'choose')}</Notice>}
        </div>
        {!forbidden && (
          <div className="flex flex-wrap items-center gap-3">
            <Button look={isGood ? 'usual' : 'main'} disabled={isLooking || isTesting} onClick={() => void testAll()}>
              {t('models.test')}
            </Button>
            <ReasonDialog
              label={t('models.makers.add')}
              look={isGood ? 'main' : 'usual'}
              confirmLook="main"
              title={t('models.makers.add.title', { name })}
              confirm={t('models.provider.add.now')}
              reasonLabel={t('changes.reason')}
              isForm
              mayOpen={() => isFilledIn()}
              onOpen={() => {
                clear()
                done.current = null
              }}
              isReady={() => isFilledIn(!NAME.test(called) ? [['name', 'models.provider.name.wrong']] : taken.includes(called) ? [['name', 'models.provider.name.taken']] : [])}
              send={async (reason) => {
                done.current = null
                try {
                  done.current = await client('models.save_connection', { params: { area: area.id, connection: called }, body: { value: valueOf(draft), keys: parts.length === 0 ? null : { key }, replaces: null, reason } })
                } catch (error) {
                  if (error instanceof Error && 'fields' in error) say(draft, error as NonNullable<Failure['error']>)
                  throw error
                }
              }}
              failed={(failure) => <WhyNot draft={draft} failure={failure} />}
              refresh={() => void known.refresh()}
              at={known.at}
              hasArrived={({ reason }) => {
                const state = savedAs(known.data!, called, me, reason)
                if (state) done.current ??= { state, number: null, proposal: null, key: 'none' }
                return state !== null
              }}
              said={() => t(done.current?.state === 'waits' ? 'changes.said.waits' : 'models.provider.said.saved')}
              onDone={() => {
                const isThere = done.current?.state === 'changed'
                kept.delete(place)
                setKey('')
                if (isThere && looked) keepFound(area.id, called, { looked: { ...looked, models: [...models] }, tried })
                void known.refresh().then(() => leadOn(isThere ? areaPath(area.id, 'models', 'of', called) : areaPath(area.id, 'models')))
              }}
            >
              <div className="space-y-4">
                {!isGood && <Notice>{t('models.makers.add.notTested')}</Notice>}
                <Field field="name" label={t('models.provider.name')} hint={t('models.provider.name.hint')} error={wrong.get('name') ?? null}>
                  {(shared) => (
                    <input
                      {...shared}
                      value={called}
                      maxLength={64}
                      spellCheck={false}
                      autoComplete="off"
                      autoCapitalize="none"
                      dir="ltr"
                      onChange={(event) => {
                        heal('name')
                        set({ ...typed, name: event.target.value })
                      }}
                    />
                  )}
                </Field>
                <Field field="labels" label={t('models.provider.labels')} hint={t('models.provider.labels.hint')} error={wrong.get('labels') ?? null}>
                  {(shared) => (
                    <input
                      {...shared}
                      value={typed.labels}
                      maxLength={2000}
                      spellCheck={false}
                      autoComplete="off"
                      autoCapitalize="none"
                      onChange={(event) => {
                        heal('labels')
                        set({ ...typed, labels: event.target.value })
                      }}
                    />
                  )}
                </Field>
                {lacks.length > 0 && <p className="text-label">{t('models.makers.add.lacks', { labels: namesIn(texts, lacks) })}</p>}
              </div>
            </ReasonDialog>
            <span className="text-label text-secondary">{t('models.makers.test.what')}</span>
          </div>
        )}
        {!forbidden && <p className="text-label text-secondary">{t('models.makers.madeUp')}</p>}
      </section>
      {!forbidden && (
        <section aria-label={t('models.makers.models')} aria-busy={isLooking} className={`${CARD} space-y-3`}>
          <h2 className="text-label-lg font-semibold">{t('models.makers.models')}</h2>
          {isLooking ? (
            <p className="text-label">{t('models.makers.looking', { name })}</p>
          ) : looked && (looked.state === 'list' || looked.state === 'no_list') ? (
            <>
              {looked.state === 'no_list' && <Notice>{t('models.makers.noList', { name })}</Notice>}
              <MakerModels models={models} today={looked.today!} others={looked.others} isWhole={looked.isWhole} tried={tried} test={(one) => void testOne(one)} add={(model) => setOwn([typedModel(model), ...own])} />
            </>
          ) : (
            <p className="text-label text-secondary">{t('models.makers.list.first', { name })}</p>
          )}
        </section>
      )}
    </div>
  )
}

const whereWords = (maker: MakerId, id: AddressId) =>
  id === 'own' ? (maker === 'hugging-face' ? 'models.makers.where.endpoint' : 'models.makers.where.own') : id === 'hosted' ? (maker === 'hugging-face' ? 'models.makers.where.service' : 'models.makers.where.hosted') : (`models.makers.where.${id}` as const)

/** The page with one maker open. */
export const pathOf = (area: string, maker: MakerId): string => `${areaPath(area, 'models', 'add')}?${new URLSearchParams({ maker }).toString()}`

/** The key, with the way to the page of the maker where somebody makes one. */
function KeyField({ keyAt, value, error, set }: { keyAt: string; value: string; error: React.ReactNode; set(text: string): void }) {
  const { t } = useTexts()
  const id = useId()
  return (
    <div data-field="keys.key" className="min-w-0">
      <p className="mb-1 text-label font-medium">
        <label htmlFor={id}>{t('models.provider.part.key')}</label> · <Outside to={keyAt}>{t('models.makers.keyAt')}</Outside>
      </p>
      <input id={id} type="password" autoComplete="new-password" spellCheck={false} maxLength={10_000} value={value} aria-invalid={error !== null} aria-describedby={error === null ? undefined : `${id}-error`} className={FIELD} onChange={(event) => set(event.target.value)} />
      {error !== null && (
        <p id={`${id}-error`} className="mt-1 text-label font-medium text-destructive">
          {error}
        </p>
      )}
    </div>
  )
}
