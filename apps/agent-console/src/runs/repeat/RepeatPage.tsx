/**
 * `runs/<run>/repeat?step=<key>`: a run is repeated from one of its steps (FLW-10, docs/agents/repeat.md). Before the button stands everything that
 * will happen: what the new run takes over, what it does again and what of that is done already, with which release, and with which values.
 */
import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import type { ObjectData } from '@nexgile/agent-spec/schema'
import { ApiError, type Answer } from '../../api/client.ts'
import { useSend } from '../../inbox/use-send.ts'
import type { Texts } from '../../i18n/index.ts'
import { type AreaOfMe, isHere } from '../../pages/index.ts'
import { InputFields } from '../../starts/pages/InputFields.tsx'
import { type GroupDraft, placeFor, placesOf } from '../../starts/input.ts'
import { namesOfRequests } from '../../api/names-of-requests.ts'
import { areaPath } from '../../state/address.ts'
import { useAnswer, useConsole, useTexts, type Shown } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { ErrorNotice } from '../../ui/ErrorNotice.tsx'
import { FIELD } from '../../ui/field.ts'
import { fieldProblem } from '../../ui/FormField.tsx'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { KnownPart, Page } from '../../ui/Page.tsx'
import { Switch } from '../../ui/Switch.tsx'
import { useFocusAfterDrawing } from '../../ui/use-focus.ts'
import { toldSentence } from '../budget.ts'
import { nameOfRun } from '../name.ts'
import { kindWord } from '../picture/words.ts'
import { useTimes } from '../pages/useTimes.ts'
import { Dot } from '../pages/StateMark.tsx'
import type { Times } from '../times.ts'
import { placeOf } from '../words.ts'
import { LookNow } from './LookNow.tsx'
import { firstDraft, valuesOf, writable } from './values.ts'
import { actionWords, asksPeople, type Again, quoted, type RepeatLook, whyWords } from './words.ts'

type Run = Answer<'runs.get'>
const CARD = 'rounded-lg border bg-paper p-4'
const EVERY_MS = 10_000

export interface RepeatPageProps {
  area: AreaOfMe
  run: string
}

export function RepeatPage({ area, run: id }: RepeatPageProps) {
  const { t } = useTexts()
  const { address } = useConsole()
  const step = address.query().get('step')
  const known = useAnswer('runs.get', { params: { area: area.id, run: id } })
  const run = known.data
  const picture = areaPath(area.id, 'runs', id, isHere({ feature: 'runs' }, area) ? 'picture' : 'steps')
  return (
    <Page
      title={run ? t('repeat.title', { name: visible(nameOfRun(run)) }) : t('repeat.one')}
      known={known}
      above={
        <p className="mb-2 text-label">
          <Link to={step === null ? picture : `${picture}?step=${encodeURIComponent(placeOf(step).id)}`} className="underline underline-offset-2">
            {t('repeat.back')}
          </Link>
        </p>
      }
    >
      {run && (step === null ? <Notice>{t('repeat.choose')}</Notice> : <Asked key={step} area={area.id} run={run} step={step} />)}
    </Page>
  )
}

function Asked({ area, run, step }: { area: string; run: Run; step: string }) {
  const { t } = useTexts()
  const known = useAnswer('runs.repeat_look', { params: { area, run: run.id }, query: { step } }, { every: EVERY_MS })
  const times = useTimes(run.createdAt, run.lastEventAt ?? undefined)
  const { data, error } = known
  const why = error && whyWords(t, { reason: error.reason })
  // the Runtime says no in words that this page has: nothing is broken
  if (why) return <Notice title={t('repeat.cannot')}>{why}</Notice>
  return <KnownPart known={known}>{data && <Looked area={area} run={run} step={step} look={data} known={known} times={times} />}</KnownPart>
}

const placed = (t: Texts['t'], { title, key }: { title: string; key: string }): string => {
  const { places } = placeOf(key)
  return places.length === 0 ? visible(title) : `${visible(title)} · ${t('runs.steps.place', { place: places.join('.') })}`
}

function Looked({ area, run, step, look, known, times }: { area: string; run: Run; step: string; look: RepeatLook; known: Shown<RepeatLook>; times: Times }) {
  const { t } = useTexts()
  const begins = quoted(t, look.begins.title)
  // no answer came: the run that is there now can be the one of this person, and their second press goes there
  const [isUnsure, setUnsure] = useState(false)
  const why = isUnsure ? null : look.whyNot
  return (
    <div className="grid max-w-4xl gap-4">
      {why && (
        <Notice kind="bad" title={t('repeat.cannot')}>
          <p>{whyWords(t, why) ?? visible(why.message)}</p>
          {why.runId !== undefined && why.runId !== run.id && (
            <Link to={areaPath(area, 'runs', why.runId)} className="font-medium underline underline-offset-2">
              {t('repeat.openRun')}
            </Link>
          )}
        </Notice>
      )}
      {look.settled && (
        <Notice kind="bad" title={t('repeat.settled', { who: look.settled.person.name === null ? t('shell.somebody') : visible(look.settled.person.name), at: times.moment(look.settled.at) })}>
          {look.settled.reason !== null && (
            <blockquote className="my-1 border-s-2 border-control ps-3 break-words whitespace-pre-line">
              <bdi>{visible(look.settled.reason)}</bdi>
            </blockquote>
          )}
          <p>{t('repeat.settled.twice')}</p>
        </Notice>
      )}
      <section aria-labelledby="repeat-begins" className={CARD}>
        <h2 id="repeat-begins" className="text-lg font-semibold break-words">
          {t('repeat.begins', { step: begins })}
        </h2>
        {look.isEarlier && <p className="mt-1 text-label break-words">{t('repeat.begins.earlier', { step: quoted(t, run.names.steps[placeOf(step).id]?.title ?? placeOf(step).id) })}</p>}
        {look.run.id !== run.id && (
          <p className="mt-1 text-label break-words">
            {t('repeat.begins.outer')}{' '}
            <Link to={areaPath(area, 'runs', look.run.id)} className="underline underline-offset-2">
              {t('repeat.openRun')}
            </Link>
          </p>
        )}
        <Taken look={look} />
      </section>
      <section aria-labelledby="repeat-again" className={CARD}>
        <h2 id="repeat-again" className="text-lg font-semibold">
          {t('repeat.again')}
        </h2>
        <p className="mt-1 text-label text-secondary">{t(look.again.length === 0 ? 'repeat.again.nothing' : 'repeat.again.more')}</p>
        {look.again.length > 0 && (
          <ol className="mt-3 divide-y divide-subtle border-t border-subtle">
            {look.again.map((one) => (
              <Row key={[...one.inside, one.step].join(' ')} area={area} one={one} times={times} />
            ))}
          </ol>
        )}
      </section>
      {!why && <Decide area={area} run={run} step={step} look={look} refresh={known.refresh} onUnsure={setUnsure} times={times} />}
    </div>
  )
}

function Taken({ look: { taken, takenCount } }: { look: RepeatLook }) {
  const { t } = useTexts()
  if (takenCount === 0) return <p className="mt-1 text-label">{t('repeat.taken.none')}</p>
  return (
    <>
      <p className="mt-1 text-label">{t('repeat.taken', { count: takenCount })}</p>
      <details className="mt-2 text-label">
        <summary className="w-fit cursor-pointer rounded-sm py-1 font-medium">{t('repeat.taken.show')}</summary>
        <ul className="mt-1 max-h-72 overflow-y-auto border-l border-subtle pl-3" tabIndex={0} aria-label={t('repeat.taken.show')}>
          {taken.map((one) => (
            <li key={[...one.inside, one.key].join(' ')} className="py-0.5 break-words">
              {placed(t, one)} <span className="text-secondary">· {t(`runs.steps.state.${one.result}`)}</span>
            </li>
          ))}
          {takenCount > taken.length && <li className="py-0.5 text-secondary">{t('repeat.taken.rest', { count: takenCount - taken.length })}</li>}
        </ul>
      </details>
    </>
  )
}

/** One step that touches a system or a person, with everything that the run before has done there. */
function Row({ area, one, times }: { area: string; one: Again; times: Times }) {
  const { t } = useTexts()
  const { title, kind, places, actions, before, hasMore, step } = one
  const isAsk = kind === 'ask'
  return (
    <li className="py-3 text-label" data-again={step}>
      <p className="break-words">
        <span className="font-medium">{visible(title)}</span>
        <span className="text-secondary">{[kindWord(t, { known: kind as never, kind }), ...(places > 1 ? [t('repeat.again.places', { count: places })] : [])].map((text) => ` · ${text}`)}</span>
      </p>
      {asksPeople(one) && <p className="mt-1">{t(isAsk ? 'repeat.again.question' : 'repeat.again.asks')}</p>}
      {!isAsk && actions.length === 0 && <p className="mt-1">{t(before === null ? 'repeat.again.new' : 'repeat.again.none')}</p>}
      {actions.map((action) => {
        const { tone, text } = actionWords(t, action, times.moment)
        return (
          <div key={action.id} className="mt-1" data-action={action.state}>
            <p className="flex items-baseline gap-2 break-words">
              <Dot tone={tone} className="translate-y-[-1px]" />
              <span id={`look-${action.id}`} className="min-w-0">
                {(actions.length > 1 || action.title !== title) && `${visible(action.title)}: `}
                {text}
              </span>
            </p>
            {action.canLook && <LookNow area={area} action={action.id} wasDone={action.state === 'done'} times={times} of={`look-${action.id}`} />}
          </div>
        )
      })}
      {hasMore && <p className="mt-1 text-secondary">{t('repeat.again.hasMore')}</p>}
    </li>
  )
}

/** What a person can still choose, why they do it, and the button. */
function Decide({ area, run, step, look, refresh, onUnsure, times }: { area: string; run: Run; step: string; look: RepeatLook; refresh(): Promise<void>; onUnsure(isUnsure: boolean): void; times: Times }) {
  const texts = useTexts()
  const { t } = texts
  const { client, address, voice } = useConsole()
  const { state, send } = useSend(refresh)
  const element = useRef<HTMLFormElement>(null)
  const focusOn = useFocusAfterDrawing()
  const nameOf = useMemo(namesOfRequests, [])
  const [reason, setReason] = useState('')
  const [lacksReason, setLacksReason] = useState(false)
  const usable = look.releases.filter((one) => one.whyNot === null)
  const [asked, setRelease] = useState<string | null>(null)
  // another release can become the active one while somebody writes: the one that they have chosen is asked for, and the Runtime says that it is gone
  const release = asked ?? (usable.find(({ isSame }) => isSame) ?? usable[0])?.digest ?? null
  // what a person has written stays, whatever the page hears meanwhile
  const values = useRef(look.values).current
  const form = useMemo(() => (values.form && values.input && values.whyNot === null ? writable(values.form as unknown as ObjectData) : null), [values])
  const hasFields = form !== null && Object.keys(form.properties).length > 0
  const first = useMemo<GroupDraft>(() => (form ? firstDraft(form, values.input!) : {}), [form])
  const [isChanging, setChanging] = useState(false)
  const [draft, setDraft] = useState<GroupDraft>(first)
  const [problems, setProblems] = useState<ReadonlyMap<string, string>>(new Map())
  const isOff = state.kind === 'sends'
  const isUnsure = state.kind === 'unsure'
  useEffect(() => onUnsure(isUnsure), [isUnsure, onUnsure])
  const refusal = state.kind === 'error' ? state.error : null
  const begins = quoted(t, look.begins.title)

  const show = (found: ReadonlyMap<string, string>): void => {
    setProblems(found)
    if (found.size > 0) focusOn(() => element.current?.querySelector<HTMLElement>('[data-field] [aria-invalid="true"], [data-field][aria-invalid="true"] input') ?? null)
  }
  const submit = (event: FormEvent): void => {
    event.preventDefault()
    const why = reason.trim()
    setLacksReason(why === '')
    const { changed, unclear } = isChanging && form ? valuesOf(form, values.input!, first, draft) : { changed: null, unclear: [] }
    if (unclear.length > 0) return show(new Map(unclear.map((place) => [place, t('unsure.number')])))
    if (why === '') return focusOn(() => element.current?.querySelector<HTMLElement>('[name="reason"]'))
    if (release === null) return
    const body = { step, release, reason: why, ...(changed && { input: changed }) }
    void send(
      async () => {
        show(new Map())
        try {
          return await client('runs.repeat', { params: { area, run: run.id }, body }, { idempotencyKey: nameOf(body) })
        } catch (error) {
          if (error instanceof ApiError && form) {
            const places = placesOf(form, draft)
            show(new Map(error.fields.flatMap(({ field, code = 'not_possible', message }) => {
              const place = placeFor(places, { field, code })
              return place === null ? [] : [[place, fieldProblem(texts, code, places.get(place), message)] as const]
            })))
          }
          throw error
        }
      },
      ({ runId, waitsFor }) => {
        address.go(areaPath(area, 'runs', runId))
        voice.say(waitsFor ? toldSentence(texts, waitsFor, { does: 'waits', isTheirs: true, moment: times.moment }) : t('repeat.done'))
      },
    )
  }
  return (
    <form ref={element} onSubmit={submit} noValidate className={`${CARD} space-y-5`}>
      <div>
        <h2 className="text-lg font-semibold break-words">{t('repeat.values', { step: begins })}</h2>
        {hasFields ? (
          <>
            <label className="mt-2 flex w-fit items-center gap-2 text-label">
              <Switch isOn={isChanging} onTurn={setChanging} disabled={isOff} />
              {t('repeat.values.turn')}
            </label>
            {isChanging && (
              <div className="mt-3 space-y-4 border-l border-subtle pl-4">
                <p className="text-label">{t('repeat.values.more')}</p>
                <InputFields schema={form} draft={draft} onWrite={(next) => setDraft(next as GroupDraft)} problems={problems} isOff={isOff} forget={() => setProblems(new Map())} desk={null} />
                {Object.keys((values.form as unknown as ObjectData).properties).length > Object.keys(form.properties).length && <p className="text-label text-secondary">{t('repeat.values.files')}</p>}
              </div>
            )}
          </>
        ) : (
          <p className="mt-1 text-label">{t(values.whyNot === 'in_their_name' ? 'repeat.values.theirs' : 'repeat.values.none')}</p>
        )}
      </div>
      <fieldset>
        <legend className="mb-1 text-lg font-semibold">{t('repeat.release')}</legend>
        {look.releases.map(({ digest, version, isSame, whyNot }) => (
          <div key={digest} className="py-1 text-label">
            <label className="flex items-center gap-2">
              <input type="radio" name="release" className="size-4 shrink-0" checked={release === digest} disabled={isOff || whyNot !== null} onChange={() => setRelease(digest)} aria-describedby={whyNot ? `repeat-${digest}` : undefined} />
              <span className="min-w-0 break-words">{t(isSame ? 'repeat.release.same' : 'repeat.release.active', { release: visible(`${look.run.package} ${version}`) })}</span>
            </label>
            {whyNot && (
              <p id={`repeat-${digest}`} className="ms-6 break-words text-secondary">
                {whyWords(t, { reason: whyNot.reason, step: titleOf(run, whyNot.step) }) ?? visible(whyNot.message)}
              </p>
            )}
          </div>
        ))}
      </fieldset>
      <div>
        <label htmlFor="repeat-reason" className="mb-1 block text-label font-medium">
          {t('repeat.reason')}
        </label>
        <textarea
          id="repeat-reason" name="reason" rows={2} maxLength={2000} value={reason} aria-invalid={lacksReason} aria-describedby={lacksReason ? 'repeat-missing' : undefined} className={`${FIELD} py-1`}
          onChange={(event) => {
            setReason(event.target.value)
            if (event.target.value.trim() !== '') setLacksReason(false)
          }}
        />
        {lacksReason && (
          <p id="repeat-missing" role="alert" className="mt-1 text-label font-medium text-destructive">
            {t('reason.missing')}
          </p>
        )}
      </div>
      <Button type="submit" look="main" disabled={isOff || release === null}>
        {t('repeat.go', { step: begins })}
      </Button>
      <div role="alert" className="empty:hidden">
        {isUnsure && <Notice kind="bad">{t('repeat.unsure')}</Notice>}
        {refusal && <Refused error={refusal} budget={refusal.budget && toldSentence(texts, refusal.budget, { does: 'refused', isTheirs: true, moment: times.moment })} />}
      </div>
    </form>
  )
}

const titleOf = (run: Run, step: string | undefined): string | undefined => step && (run.names.steps[step]?.title ?? step)

/** The Runtime said no: what a check of the area says is in the words of the area. */
function Refused({ error, budget }: { error: ApiError; budget: string | null }): ReactNode {
  const { t } = useTexts()
  const why = budget ?? whyWords(t, { reason: error.reason })
  if (why === null) return <ErrorNotice error={error} />
  return (
    <Notice kind="bad" title={t('repeat.not')}>
      <p className="break-words">{why}</p>
      {error.reason === 'content_refused' && <p className="mt-1 break-words">{visible(error.message)}</p>}
    </Notice>
  )
}
