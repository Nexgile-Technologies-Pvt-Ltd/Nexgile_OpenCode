/** `areas/<area>/runs/recheck?…`: the runs of a filter or ticked ones, what was wrong with them, and the button that begins to look at them again (docs/agents/rechecks.md). */
import { serverNow } from '@nexgile/ui/server-clock'
import { type FormEvent, useEffect, useId, useRef, useState } from 'react'
import type { ApiError } from '../api/client.ts'
import { newUuid } from '../api/names-of-requests.ts'
import { API_ROUTES } from '../api/routes.ts'
import { type ConsolePageProps, maySee } from '../pages/index.ts'
import { filterWords } from '../runs/find-words.ts'
import { tagOf } from '../runs/lengths.ts'
import { areaPath } from '../state/address.ts'
import { useAnswer, useConsole, usePlace, useTexts, useWayOn } from '../state/console.tsx'
import { failureOf, isHeard, Lost } from '../state/lost.ts'
import { AreaClock } from '../ui/AreaClock.tsx'
import { Button } from '../ui/Button.tsx'
import { CARD } from '../ui/card.ts'
import { ErrorNotice } from '../ui/ErrorNotice.tsx'
import { FIELD } from '../ui/field.ts'
import { LinkButton } from '../ui/Link.tsx'
import { NoAnswer } from '../ui/NoAnswer.tsx'
import { Notice } from '../ui/Notice.tsx'
import { KnownPart, Page } from '../ui/Page.tsx'
import { momentIn } from '../ui/time.ts'
import { addressOf } from '../runs/filter.ts'
import { type Asked, askedOf } from './address.ts'
import { Refused, Ways } from './parts.tsx'
import { recheckPath } from './paths.ts'
import type { Found } from './words.ts'

/** The runs do not become others while somebody writes what was wrong. */
const EVERY_MS = 10 * 60_000
/** A filter can find a hundred thousand runs. */
const LONGEST_MS = 60_000
const LONGEST_WHY = 2_000

export function Begin({ area }: ConsolePageProps) {
  const texts = useTexts()
  const { t } = texts
  const { address } = useConsole()
  const leadOn = useWayOn()
  usePlace()
  const id = useId()
  const asked = askedOf(address.query())
  const mayBegin = maySee({ needs: 'rechecks.begin' }, area.roles)
  const isFilter = asked.runs === null
  const choices = useAnswer('runs.choices', { params: { area: area.id }, query: {} }, { waits: !isFilter || !mayBegin }).data
  const ofArea = useAnswer('area.get', { params: { area: area.id } }).data?.timeZone
  const zone = ofArea ?? 'UTC'
  return (
    <Page title={t('rechecks.begin.title')} above={<Ways area={area.id} runs={isFilter ? asked.filter : null} />}>
      {!mayBegin ? <ErrorNotice error={{ code: 'forbidden', requestId: null, roles: API_ROUTES['rechecks.begin'].roles }} isPage /> : (
        <>
          <p data-which className="-mt-2 mb-6 max-w-4xl text-secondary wrap-anywhere sm:-mt-5">
            {asked.runs !== null ? t('rechecks.which.named', { count: asked.runs.length }) : t('rechecks.which.filter', { filter: filterWords(texts, asked.filter, choices, zone) })}
          </p>
          <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,32rem)_minmax(0,24rem)]">
            <div className={CARD}><Look key={JSON.stringify(asked)} area={area.id} asked={asked} zone={zone} onBegun={(recheck) => leadOn(recheckPath(area.id, recheck))} /></div>
            <section aria-labelledby={id} className="text-label">
              <h2 id={id} className="mb-2 text-label-lg font-semibold">{t('rechecks.then')}</h2>
              <ol className="list-decimal space-y-1.5 ps-5">
                {([1, 2, 3, 4] as const).map((step) => <li key={step}>{t(`rechecks.then.${step}`)}</li>)}
              </ol>
            </section>
          </div>
          <AreaClock timeZone={ofArea} />
        </>
      )}
    </Page>
  )
}

const whichOf = ({ runs, filter }: Asked) => (runs ? { runs: [...runs] } : { filter: { ...filter } as Record<string, string> })

interface LookProps { area: string; asked: Asked; zone: string; onBegun(recheck: string): void }

function Look(props: LookProps) {
  const { area, asked } = props
  const { t, language } = useTexts()
  const known = useAnswer('rechecks.look', { params: { area }, body: whichOf(asked) }, { every: EVERY_MS, timeoutMs: LONGEST_MS })
  const found = known.data
  const number = (of: number): string => of.toLocaleString(tagOf(language))
  const back = <LinkButton to={areaPath(area, 'runs') + addressOf(asked.filter)} className="mt-2">{t('rechecks.choose')}</LinkButton>
  return (
    <KnownPart known={known} isSecond>
      {found && (found.able === 0 ? (
        <Notice title={t(found.found === 0 ? 'rechecks.nothing' : 'rechecks.nothing.able')}><LeftOut found={found} />{back}</Notice>
      ) : found.able > found.most ? (
        <Notice title={t('rechecks.tooMany', { count: found.able, most: number(found.most) })}><p>{t('rechecks.tooMany.what')}</p>{back}</Notice>
      ) : <Writing {...props} found={found} />)}
    </KnownPart>
  )
}

/** Which of the runs are not in it, and why. */
function LeftOut({ found: { leftOut } }: { found: Found }) {
  const { t } = useTexts()
  const lines = (['test', 'deleted'] as const).filter((why) => leftOut[why] > 0)
  return lines.length === 0 ? null : <ul data-left-out className="list-disc space-y-0.5 ps-5 text-label">{lines.map((why) => <li key={why}>{t(`rechecks.leftOut.${why}`, { count: leftOut[why] })}</li>)}</ul>
}

function Writing({ area, asked, zone, found, onBegun }: LookProps & { found: Found }) {
  const { t, language } = useTexts()
  const { client, voice } = useConsole()
  const id = useId()
  const [name, setName] = useState('')
  const [why, setWhy] = useState('')
  const [isMissing, setMissing] = useState(false)
  const field = useRef<HTMLTextAreaElement>(null)
  const [isSending, setSending] = useState(false)
  const isBusy = useRef(false)
  const [failure, setFailure] = useState<ApiError | Lost | null>(null)
  /** The Runtime makes one recheck of it, however often it hears of it. */
  const [recheck, setRecheck] = useState(newUuid)
  const usual = t('rechecks.name.usual', { at: momentIn(language, serverNow(), zone) })
  // only the answer got lost: whether it has begun, the Runtime says
  const lost = failure instanceof Lost ? failure : null
  const there = useAnswer('rechecks.get', { params: { area, recheck } }, { waits: lost === null, every: 5_000 })
  const hasArrived = lost !== null && there.data !== undefined
  const begun = (): void => {
    voice.say(t('rechecks.heard.begun'))
    onBegun(recheck)
  }
  useEffect(() => {
    if (hasArrived) begun()
  }, [hasArrived])
  const begin = async (event: FormEvent): Promise<void> => {
    event.preventDefault()
    if (isBusy.current) return
    setMissing(why.trim() === '')
    if (why.trim() === '') return field.current?.focus()
    isBusy.current = true
    setSending(true)
    setFailure(null)
    try {
      await client('rechecks.begin', { params: { area }, body: { ...(found.filter ? { filter: found.filter } : whichOf(asked)), id: recheck, name: name.trim() || usual, why: why.trim() } }, { timeoutMs: LONGEST_MS })
      begun()
    } catch (error) {
      const failed = failureOf(error)
      setFailure(failed)
      if (!(failed instanceof Lost)) setRecheck(newUuid())
      setSending(false)
    } finally {
      isBusy.current = false
    }
  }
  const number = (of: number): string => of.toLocaleString(tagOf(language))
  return (
    <form onSubmit={(event) => void begin(event)} aria-label={t('rechecks.begin.title')} data-begin-recheck className="space-y-3 text-label">
      <div className="space-y-1">
        <p><strong className="font-semibold tabular-nums">{number(found.able)}</strong> {t('rechecks.able', { count: found.able, found: number(found.found) })}</p>
        {found.working > 0 && <p className="text-secondary">{t('rechecks.working.some', { count: found.working })}</p>}
        {found.elsewhere > 0 && <p className="font-medium">{t('rechecks.elsewhere', { count: found.elsewhere })}</p>}
        <LeftOut found={found} />
      </div>
      <div>
        <label htmlFor={`${id}-why`} className="mb-1 block font-medium">{t('rechecks.why')}</label>
        <textarea ref={field} id={`${id}-why`} rows={4} maxLength={LONGEST_WHY} value={why} aria-required aria-invalid={isMissing} aria-describedby={`${isMissing ? `${id}-missing ` : ''}${id}-why-hint`} onChange={(event) => { setWhy(event.target.value); setMissing(false) }} className={FIELD} />
        {isMissing && <p id={`${id}-missing`} role="alert" className="font-medium text-destructive">{t('rechecks.why.missing')}</p>}
        <p id={`${id}-why-hint`} className="mt-1 text-secondary">{t('rechecks.why.what')}</p>
      </div>
      <div>
        <label htmlFor={`${id}-name`} className="mb-1 block font-medium">{t('rechecks.name')}</label>
        <input id={`${id}-name`} value={name} maxLength={200} autoComplete="off" placeholder={usual} onChange={(event) => setName(event.target.value)} className={FIELD} />
      </div>
      <div role="alert" className="empty:hidden">
        {failure && (failure instanceof Lost ? <NoAnswer text="rechecks.begin.unsure" at={isHeard(there.heardAt, failure.since) && there.data === undefined ? there.heardAt : null} lost={failure} /> : <Refused error={failure} />)}
      </div>
      <Button type="submit" look="main" disabled={isSending}>{isSending ? t('rechecks.begin.sends') : t('rechecks.begin.now', { count: found.able })}</Button>
    </form>
  )
}
