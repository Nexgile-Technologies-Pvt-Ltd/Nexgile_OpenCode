/**
 * One request, in the order in which somebody works on it: who asks and how that is proven, where something of the person is and what becomes of it, the
 * places in which the program cannot look, and the answer. What cannot be done yet says what is missing.
 */
import { type ReactNode, useEffect, useId, useRef, useState } from 'react'
import { addressOf } from '../../api/client.ts'
import type { AreaOfMe } from '../../pages/index.ts'
import { useAnswer, useConsole, usePlace, useTexts } from '../../state/console.tsx'
import { type Act, useActWith } from '../../ui/act.tsx'
import { Button, ButtonLink } from '../../ui/Button.tsx'
import { ErrorWords } from '../../ui/ErrorNotice.tsx'
import { FIELD } from '../../ui/field.ts'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Page } from '../../ui/Page.tsx'
import { Choices } from '../../ui/PageField.tsx'
import { type Failure, ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { dayIn, momentIn } from '../../ui/time.ts'
import type { ApiError } from '../../api/client.ts'
import { pathToRequests } from '../asked.ts'
import { isAtWork, lawNames, linesOf, type OneRequest, PROVEN_HOW, whoIn } from '../words.ts'
import { AnswerPart } from './AnswerPart.tsx'
import { DuesList } from './Dues.tsx'
import { HandPlaces } from './HandPlaces.tsx'
import { HeldBack } from './HeldBack.tsx'
import { RequestState } from './RequestList.tsx'
import { WhereItIs } from './WhereItIs.tsx'

const [USUAL_MS, WORKS_MS] = [5_000, 1_500]
export interface PartProps { area: AreaOfMe; request: OneRequest; act: Act<OneRequest>; at: number | null; refresh(): Promise<void> }

const REFUSED = {
  changed: 'requests.no.changed', over: 'requests.no.over', not_proven: 'requests.no.not_proven', not_looked: 'requests.no.not_looked', undecided: 'requests.no.undecided', not_gone: 'requests.no.not_gone', stays: 'requests.no.stays',
  by_hand: 'requests.no.by_hand', was_deleted: 'requests.no.was_deleted', not_longer: 'requests.no.not_longer', not_yours: 'requests.no.not_yours', too_short: 'requests.wrong.texts', needs_why: 'requests.wrong.why',
} as const
export function Refused({ error }: { error: ApiError }) {
  const { t } = useTexts()
  return error.reason && Object.hasOwn(REFUSED, error.reason) ? <Notice kind="bad" title={t(REFUSED[error.reason as keyof typeof REFUSED])} data-no={error.reason} /> : <ErrorWords error={error} />
}

/** In a dialog: why the Runtime said no, that nobody knows yet whether it was done, or that it was not. */
export function NotDone({ error, isHeard }: Failure) {
  const { t } = useTexts()
  return error ? <Refused error={error} /> : <Notice kind="bad" title={t(isHeard ? 'shell.notDone' : 'requests.unsure')} />
}

export function RequestPage({ area, number }: { area: AreaOfMe; number: number }) {
  const { t, language } = useTexts()
  usePlace()
  const known = useAnswer('person_requests.get', { params: { area: area.id, request: number } }, { every: (last) => (last && isAtWork(last) ? WORKS_MS : USUAL_MS) })
  const { data: request, at } = known
  const act = useActWith(known, { unsure: 'requests.unsure', refused: (error) => <Refused error={error} /> })
  const { refresh } = known
  const what = request && t(`requests.what.${request.what}`)
  const title = request ? (request.who ? t('requests.name', { what: what!, who: whoIn(t, request) }) : t('requests.name.over', { what: what!, number: String(number) })) : t('requests.number', { number: String(number) })
  const parts = request && { area, request, act, at, refresh }
  return (
    <Page title={title} of={t('requests.title')} known={known} above={<Link to={pathToRequests(area.id)} className="mb-3 inline-block text-label underline underline-offset-2">{t('requests.toList')}</Link>}>
      {parts && request && (
        <div className="max-w-4xl space-y-5" data-request={String(number)} data-state={request.state} data-version={String(request.version)}>
          <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
            <RequestState request={request} />
            <span className="text-label text-secondary">{t('requests.number', { number: String(number) })} · {lawNames(t, request.laws)}</span>
          </div>
          <TheDays {...parts} />
          {act.trouble}
          {request.state === 'over' && <Over request={request} />}
          {request.state !== 'over' && request.needsProof && <WhoAsks {...parts} />}
          {request.state !== 'over' && request.places && request.proof && <WhereItIs {...parts} />}
          {request.places && request.proof && <HandPlaces {...parts} />}
          <HeldBack area={area} request={request} />
          {request.state !== 'over' && <AnswerPart {...parts} />}
          <p className="text-label text-secondary">{t('requests.notedBy', { who: request.notedBy.name === null ? t('shell.somebody') : visible(request.notedBy.name), at: momentIn(language, Date.parse(request.notedAt)) })}</p>
        </div>
      )}
    </Page>
  )
}

/** One step of the way, in a card with its name. */
export function Step({ id, name, more, children }: { id: string; name: string; more?: ReactNode; children: ReactNode }) {
  return (
    <section aria-labelledby={`request-${id}`} className="space-y-3 rounded-lg border bg-paper px-4 py-4" data-step={id}>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <h2 id={`request-${id}`} tabIndex={-1} className="min-w-0 text-label-lg font-semibold">{name}</h2>
        {more}
      </div>
      {children}
    </section>
  )
}

function TheDays({ area, request, at, refresh }: PartProps) {
  const { t, language } = useTexts()
  const { client } = useConsole()
  const { came, by, due, wasDue, latest, state, isLate, mayChange, version, number } = request
  return (
    <Step
      id="days" name={state === 'open' ? t('requests.days.due', { day: dayIn(language, due) }) : t('requests.days')}
      more={latest !== null && mayChange && (
        <ReasonDialog
          label={t('requests.longer')} title={t('requests.longer.title', { day: dayIn(language, latest) })} confirm={t('requests.longer.now')} confirmLook="main" reasonLabel={null}
          send={() => client('person_requests.longer', { params: { area: area.id, request: number }, body: { version } })}
          failed={(failure) => <NotDone {...failure} />}
          refresh={refresh} at={at} hasArrived={() => request.wasDue !== null} said={() => t('requests.longer.done')} onDone={refresh} goesAway
        >
          <p className="text-label">{t('requests.longer.more', { day: dayIn(language, due) })}</p>
        </ReasonDialog>
      )}
    >
      {isLate && <Notice kind="bad" title={t('requests.late.one', { day: dayIn(language, due) })} data-late="" />}
      <p className="text-label">{t('requests.cameOn', { day: dayIn(language, came), by: t(`requests.by.${by}`) })}{wasDue !== null && ` ${t('requests.wasDue', { day: dayIn(language, wasDue) })}`}</p>
      {state === 'open' && <div className="text-label"><DuesList {...request} /></div>}
    </Step>
  )
}

/** Before it is known who asks, nothing is looked for, given out or deleted. */
function WhoAsks({ area, request, act }: PartProps) {
  const { t, language } = useTexts()
  const { client } = useConsole()
  const { who, proof, mayChange, version, number } = request
  const [how, setHow] = useState<(typeof PROVEN_HOW)[number] | null>(null)
  const [isMissing, setMissing] = useState(false)
  const prove = (): void => {
    if (how === null) return setMissing(true)
    void act.run(() => client('person_requests.prove', { params: { area: area.id, request: number }, body: { version, how } }), { isDone: (now) => now.proof !== null, said: t('requests.proof.done') })
  }
  return (
    <Step id="who" name={t('requests.step.who')}>
      {who && (
        <dl className="grid gap-x-6 gap-y-1 text-label sm:grid-cols-[max-content_minmax(0,1fr)]">
          <dt className="text-secondary">{t('requests.who')}</dt><dd dir="auto" className="min-w-0 wrap-anywhere">{visible(who.name)}</dd>
          {who.contact !== null && <><dt className="text-secondary">{t('requests.contact')}</dt><dd dir="auto" className="min-w-0 wrap-anywhere">{visible(who.contact)}</dd></>}
          <dt className="text-secondary">{t('requests.texts')}</dt><dd className="min-w-0">{who.texts.map((text) => <bdi key={text} className="block wrap-anywhere">{visible(text)}</bdi>)}</dd>
        </dl>
      )}
      {proof ? <p className="text-label" data-proven={proof.how}>{t('requests.proof.is', { how: t(`requests.proof.${proof.how}`), at: momentIn(language, Date.parse(proof.at)) })}</p> : !mayChange ? <p className="text-label">{t('requests.proof.none')}</p> : (
        <div className="space-y-3">
          <Choices field="how" label={t('requests.proof.question')} hint={t('requests.proof.more')} error={isMissing && how === null ? t('requests.proof.missing') : null}>
            {PROVEN_HOW.map((one) => (
              <label key={one} className="flex min-h-8 items-center gap-2 text-label pointer-coarse:min-h-11">
                <input type="radio" name="how" className="size-4 shrink-0" checked={how === one} onChange={() => setHow(one)} />
                <span className="min-w-0 break-words">{t(`requests.proof.${one}`)}</span>
              </label>
            ))}
          </Choices>
          <Button look="main" disabled={act.isBusy} onClick={prove}>{t('requests.prove')}</Button>
        </div>
      )}
    </Step>
  )
}

/** What the person was told, and when nothing of it was open any more. Who it was is gone. */
function Over({ request: { answer, why, words, answered, done } }: { request: OneRequest }) {
  const { t, language } = useTexts()
  return (
    <Step id="over" name={t(`requests.answer.${answer!}`)}>
      <div className="space-y-1 text-label">
        {why !== null && <p>{t('requests.why.is', { why: t(`requests.why.${why}`) })}</p>}
        {words !== null && <p dir="auto" className="break-words whitespace-pre-line">{visible(words)}</p>}
        <p>{t('requests.overOn', { answered: dayIn(language, answered!), done: dayIn(language, done!) })}</p>
        <p className="text-secondary">{t('requests.who.gone.more')}</p>
      </div>
    </Step>
  )
}

/** Looks through every place once more, also by other texts. */
export function LookAgain({ area, request, at, refresh }: PartProps) {
  const { t } = useTexts()
  const { client } = useConsole()
  const [texts, setTexts] = useState('')
  const [isEmpty, setEmpty] = useState(false)
  const version = useRef(request.version)
  return (
    <ReasonDialog
      label={t('requests.again')} title={t('requests.again.title')} confirm={t('requests.again.now')} confirmLook="main" reasonLabel={null} isForm
      onOpen={() => {
        version.current = request.version
        setTexts(request.who?.texts.join('\n') ?? '')
        setEmpty(false)
      }}
      isReady={() => {
        setEmpty(linesOf(texts).length === 0)
        return linesOf(texts).length > 0
      }}
      send={() => client('person_requests.look', { params: { area: area.id, request: request.number }, body: { version: version.current, texts: linesOf(texts) } })}
      failed={(failure) => <NotDone {...failure} />}
      refresh={refresh} at={at} hasArrived={() => request.version > version.current && JSON.stringify(request.who?.texts) === JSON.stringify(linesOf(texts))} said={() => t('requests.again.done')} onDone={refresh}
    >
      <Texts value={texts} write={setTexts} isWrong={isEmpty && linesOf(texts).length === 0} />
    </ReasonDialog>
  )
}
function Texts({ value, write, isWrong }: { value: string; write(text: string): void; isWrong: boolean }) {
  const { t } = useTexts()
  const id = useId()
  return (
    <label className="block text-label">
      <span className="mb-1 block font-medium">{t('requests.texts')}</span>
      <span className="mb-1 block text-secondary">{t('requests.texts.more')}</span>
      <textarea dir="auto" rows={4} maxLength={2_100} spellCheck={false} aria-invalid={isWrong} aria-describedby={isWrong ? `${id}-problem` : undefined} value={value} onChange={(event) => write(event.target.value)} className={`${FIELD} py-1`} />
      {isWrong && <span id={`${id}-problem`} className="mt-1 block font-medium text-destructive">{t('requests.wrong.texts')}</span>}
    </label>
  )
}

/** Everything that was found of the person, for whoever answers. The browser saves it. */
export function CopyLink({ area, request: { number } }: Pick<PartProps, 'area' | 'request'>) {
  const { t } = useTexts()
  const { address } = useConsole()
  return <ButtonLink href={address.base + addressOf('person_requests.copy', { area: area.id, request: String(number) })} download>{t('requests.copy.save')}</ButtonLink>
}
