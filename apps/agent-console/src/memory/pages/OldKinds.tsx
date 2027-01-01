/**
 * Entries from before the area had kinds (docs/agents/memory.md, "Kinds for entries from before"): how many nobody has looked at, what it costs at the
 * most to let a model say it, and how far that is. Nothing stands here when there are none.
 */
import { isUnclear } from '@nexgile/agent-spec/answers'
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { inWords } from '../../i18n/in-words.ts'
import type { TextKey } from '../../i18n/index.ts'
import { type AreaOfMe, maySee } from '../../pages/index.ts'
import { type Shown, useAnswer, useConsole, useTexts } from '../../state/console.tsx'
import { type Act, useActWith } from '../../ui/act.tsx'
import { Button } from '../../ui/Button.tsx'
import { dollarsIn } from '../../ui/dollars.ts'
import { ErrorWords } from '../../ui/ErrorNotice.tsx'
import { FIELD } from '../../ui/field.ts'
import { Notice } from '../../ui/Notice.tsx'
import { MayCome } from '../../ui/Page.tsx'
import { ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { clockIn } from '../../ui/time.ts'
import { goesOnFor, isUnderWay, looked, money, MOST_USD, type Old, type Work } from '../old-kinds.ts'
import { CARD, SOON_MS } from './AroundMemory.tsx'
import { NotDone } from './entry.tsx'

const WHY = { no_money: 'oldKinds.why.no_money', no_price: 'oldKinds.why.no_price', no_model: 'oldKinds.why.no_model', away: 'oldKinds.why.away' } as const satisfies Record<NonNullable<Work['why']>, TextKey>

export function OldKinds({ area, onNews }: { area: AreaOfMe; /** Entries have a kind now that had none before. */ onNews(): void }) {
  const { t } = useTexts()
  const { voice } = useConsole()
  const known = useAnswer('memory.old_kinds', { params: { area: area.id } }, { every: (last) => (last?.job?.state === 'open' ? SOON_MS : 30_000) })
  // this part of the page goes away when somebody ends it, so what is said about it belongs here
  const act = useActWith(known, { unsure: 'documents.unsure', refused: (error) => (error.code === 'conflict' ? <Notice kind="bad" title={t('oldKinds.faster')} /> : <ErrorWords error={error} />) })
  const { data } = known
  const job = data?.job ?? null
  const mayGive = maySee({ needs: 'memory.give_old_kinds' }, area.roles)
  const seen = useRef<{ said: number; state: Work['state'] | null } | null>(null)
  const now = data && { said: job ? job.byWords + job.byModel : 0, state: job?.state ?? null }
  useEffect(() => {
    if (!now) return
    const before = seen.current
    seen.current = now
    if (before === null) return
    if (now.said !== before.said) onNews()
    if (before.state === 'open' && now.state === 'done') voice.say(t('oldKinds.over'))
    if (before.state === 'open' && now.state === 'paused') voice.say(t('oldKinds.waits'))
  }, [now?.said, now?.state])
  if (!data) return <MayCome known={known} />
  const isOn = job !== null && isUnderWay(job)
  return (
    <>
      {isOn && <UnderWay area={area.id} old={data} job={job} act={act} mayGive={mayGive} />}
      {!isOn && data.entries > 0 && <NotYet area={area.id} old={data} known={known} mayGive={mayGive} />}
      {act.trouble && <div className="mb-4 max-w-4xl">{act.trouble}</div>}
    </>
  )
}

const toHeading = (): void => document.querySelector<HTMLElement>('main h1')?.focus()

interface PartProps {
  area: string
  old: Old
  mayGive: boolean
}

/** Nobody has looked at them yet, and somebody can say that it is to be done. */
function NotYet({ area, old, known, mayGive }: PartProps & { known: Shown<Old> }) {
  const { t, language } = useTexts()
  const { client } = useConsole()
  const id = useId()
  const number = old.entries.toLocaleString(language)
  const [usd, setUsd] = useState('')
  const [isWrong, setWrong] = useState(false)
  /** The dialog says what stood there when it opened. */
  const [seen, setSeen] = useState(old)
  const amount = seen.why === null ? money(usd) : 0
  return (
    <section aria-labelledby={id} className={`${CARD} mb-4 flex max-w-4xl flex-wrap items-center justify-between gap-x-6 gap-y-2`}>
      <div className="min-w-0 flex-1 basis-72 text-label">
        <h2 id={id} className="font-semibold">
          {t('oldKinds.count', { count: old.entries, number })}
        </h2>
        <p className="text-secondary">{t('oldKinds.more')}</p>
        {old.job?.state === 'done' && Number(old.job.mostUsd) === 0 && <p className="text-secondary">{t('oldKinds.words.last', { count: old.job.byWords, number: old.job.byWords.toLocaleString(language) })}</p>}
      </div>
      {mayGive && (
        <ReasonDialog
          label={t('oldKinds.give')}
          title={t('oldKinds.give.title', { count: seen.entries, number: seen.entries.toLocaleString(language) })}
          confirm={t('oldKinds.begin')}
          confirmLook="main"
          reasonLabel={null}
          isForm
          onOpen={() => {
            setSeen(old)
            setUsd(old.mostUsd === null ? '0' : language === 'de' ? old.mostUsd.replace('.', ',') : old.mostUsd)
            setWrong(false)
          }}
          isReady={() => {
            const wrong = amount === null || amount > MOST_USD
            setWrong(wrong)
            return !wrong
          }}
          send={() => client('memory.give_old_kinds', { params: { area }, body: { does: 'begin', mostUsd: amount! } })}
          failed={({ error, isHeard }) => (error?.code === 'conflict' ? <Notice kind="bad" title={t('oldKinds.faster')} /> : <NotDone failure={{ error, isHeard }} />)}
          refresh={() => void known.refresh()}
          at={known.at}
          hasArrived={() => (known.data?.job?.number ?? 0) > (seen.job?.number ?? 0)}
          said={() => t('oldKinds.begins')}
          onDone={() => void known.refresh()}
          goesAway
        >
          <p className="text-label">{t('oldKinds.how')}</p>
          <p className="text-label">{t('oldKinds.rights')}</p>
          {seen.why === null ? <Amount label={t('oldKinds.most')} hint={t('oldKinds.most.more', { usd: dollarsIn(language, seen.mostUsd ?? '0') })} value={usd} wrong={isWrong ? isUnclear(usd.trim()) ? t('inbox.field.unclear') : t('oldKinds.wrongUsd', { most: dollarsIn(language, String(MOST_USD)) }) : null} onWrite={setUsd} /> : <Notice>{t(`oldKinds.only.${seen.why}`)}</Notice>}
        </ReasonDialog>
      )}
    </section>
  )
}

function Amount({ label, hint, value, wrong, onWrite }: { label: string; hint: string; value: string; wrong: string | null; onWrite(value: string): void }) {
  const id = useId()
  return (
    <div className="text-label">
      <label htmlFor={id} className="mb-1 block font-medium">
        {label}
      </label>
      <p id={`${id}-hint`} className="mb-2 text-secondary">
        {hint}
      </p>
      <input id={id} inputMode="decimal" autoComplete="off" maxLength={10} value={value} aria-invalid={wrong !== null} aria-describedby={`${id}-hint${wrong ? ` ${id}-wrong` : ''}`} onChange={({ target }) => onWrite(target.value)} className={`${FIELD} max-w-40`} />
      {wrong && (
        <p id={`${id}-wrong`} role="alert" className="mt-1 font-medium text-destructive">
          {wrong}
        </p>
      )}
    </div>
  )
}

/** How far it is, or what it waits for. */
function UnderWay({ area, old, job, act, mayGive }: PartProps & { job: Work; act: Act<Old> }) {
  const { t, language } = useTexts()
  const { client } = useConsole()
  const id = useId()
  const part = useRef<HTMLElement>(null)
  // it can be over while somebody stands on one of its buttons
  useLayoutEffect(
    () => () => {
      if (part.current?.contains(document.activeElement)) toHeading()
    },
    [],
  )
  const isOfMoney = job.why === 'no_money'
  const [more, setMore] = useState<string | null>(null)
  const [isWrong, setWrong] = useState(false)
  const text = (value: number): string => value.toLocaleString(language)
  const offered = goesOnFor(old, job)
  const isAtWork = job.state === 'open' && job.restsUntil === null && !old.isStopped
  const written = more ?? (language === 'de' ? offered.replace('.', ',') : offered)
  const isStill = (now: Old): boolean => now.job?.number === job.number && isUnderWay(now.job)
  const end = (): void => void act.run(() => client('memory.give_old_kinds', { params: { area }, body: { does: 'stop' } }), { isDone: (now) => !isStill(now), said: t('oldKinds.ended'), onDone: toHeading })
  const goOn = (): void => {
    const amount = isOfMoney ? money(written) : Number(job.mostUsd)
    const wrong = amount === null || amount > MOST_USD || (isOfMoney && amount <= Number(job.mostUsd))
    setWrong(wrong)
    if (!wrong) void act.run(() => client('memory.give_old_kinds', { params: { area }, body: { does: 'go_on', mostUsd: amount } }), { isDone: (now) => now.job?.state !== 'paused', said: t('oldKinds.goesOn'), onDone: toHeading })
  }
  return (
    <section ref={part} aria-labelledby={id} className={`${CARD} mb-4 max-w-4xl space-y-2 text-label`}>
      <h2 id={id} className="font-semibold">
        {t(job.state === 'open' ? 'oldKinds.open' : 'oldKinds.paused')}
      </h2>
      <p id={`${id}-far`}>{t('oldKinds.far', { looked: text(looked(job)), count: job.entries, number: text(job.entries) })}</p>
      <div role="progressbar" aria-labelledby={`${id}-far`} aria-valuemin={0} aria-valuemax={Math.max(job.entries, 1)} aria-valuenow={Math.min(looked(job), Math.max(job.entries, 1))} className="h-1.5 overflow-hidden rounded-full bg-fill-selected">
        <div className="h-full rounded-full bg-accent-solid" style={{ width: `${Math.min(100, (100 * looked(job)) / Math.max(job.entries, 1))}%` }} />
      </div>
      <p className="text-secondary">
        {t('oldKinds.numbers', { words: text(job.byWords), model: text(job.byModel), without: text(job.without) })} {t(isAtWork ? 'oldKinds.spending' : 'oldKinds.spent', { usd: dollarsIn(language, job.usd), most: dollarsIn(language, job.mostUsd) })}
      </p>
      {job.state === 'open' && old.isStopped ? (
        <p className="font-medium">{t('oldKinds.stopped')}</p>
      ) : (
        job.restsUntil && <p className="font-medium">{t('oldKinds.rests', { time: clockIn(language, Date.parse(job.restsUntil), old.timeZone) })}</p>
      )}
      {job.why && <p className="font-medium">{inWords(t, WHY, job.why)}</p>}
      {mayGive && isOfMoney && (
        <Amount label={t('oldKinds.newMost')} hint={t('oldKinds.newMost.more', { usd: dollarsIn(language, job.usd) })} value={written} wrong={isWrong ? isUnclear(written.trim()) ? t('inbox.field.unclear') : t('oldKinds.wrongMore', { least: dollarsIn(language, job.mostUsd), most: dollarsIn(language, String(MOST_USD)) }) : null} onWrite={setMore} />
      )}
      {mayGive && (
        <div className="flex flex-wrap gap-2">
          {job.state === 'paused' && (
            <Button look="main" disabled={act.isBusy} onClick={goOn}>
              {t('oldKinds.goOn')}
            </Button>
          )}
          <Button disabled={act.isBusy} onClick={end}>
            {t('oldKinds.end')}
          </Button>
        </div>
      )}
    </section>
  )
}
