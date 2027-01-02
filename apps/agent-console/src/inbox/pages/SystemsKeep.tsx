/**
 * `problems/kept`: what business systems keep otherwise than it was sent, over all runs (docs/agents/kept-otherwise.md): which field of which action, how often, since when, and what to
 * change, for whoever looks after the package or the system. No value of a case stands here.
 */
import { useId, useState } from 'react'
import { ApiError, type Answer } from '../../api/client.ts'
import type { TextKey } from '../../i18n/index.ts'
import { maySee, type AreaOfMe } from '../../pages/index.ts'
import { useTimes } from '../../runs/pages/useTimes.ts'
import type { Times } from '../../runs/times.ts'
import { areaPath } from '../../state/address.ts'
import { useAnswer, useConsole, useTexts } from '../../state/console.tsx'
import { failureOf, Lost, useLostRemoval } from '../../state/lost.ts'
import { Button } from '../../ui/Button.tsx'
import { ErrorNotice } from '../../ui/ErrorNotice.tsx'
import { Link } from '../../ui/Link.tsx'
import { NoAnswer } from '../../ui/NoAnswer.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Page } from '../../ui/Page.tsx'
import { howKept } from '../how-kept.ts'
import { Section } from './parts.tsx'

type Kept = Answer<'kept_otherwise.list'>['kept'][number]

const EVERY_MS = 30_000
const LINK = 'font-medium underline underline-offset-2'

/** What to do about it. */
const ADVICE = {
  cut: 'otherwise.do.cut', letters: 'otherwise.do.letters', rounded: 'otherwise.do.rounded', digits: 'otherwise.do.digits', larger: 'otherwise.do.unit', smaller: 'otherwise.do.unit', day: 'otherwise.do.clock', time: 'otherwise.do.clock',
  day_month: 'otherwise.do.day_month', zeros: 'otherwise.do.zeros', empty: 'otherwise.do.empty', other: 'otherwise.do.other',
} as const satisfies Record<Kept['how'], TextKey>

export function SystemsKeep({ area }: { area: AreaOfMe }) {
  const { t } = useTexts()
  const { voice } = useConsole()
  const known = useAnswer('kept_otherwise.list', { params: { area: area.id } }, { every: EVERY_MS })
  const all = known.data?.kept ?? []
  const still = all.filter(({ state }) => state === 'now')
  const gone = all.filter(({ state }) => state !== 'now')
  const more = (known.data?.total ?? 0) - all.length
  const times = useTimes(all.map(({ firstAt }) => firstAt).toSorted()[0], all.map(({ lastAt, overAt }) => overAt ?? lastAt).toSorted().at(-1))
  const [onDone, onLost] = useLostRemoval<Kept>('', known.at, ({ id }) => known.data?.kept.some((one) => one.id === id && one.state === 'now') !== false, () => {
    // its button is not there any more
    document.querySelector<HTMLElement>('main h1')?.focus()
    voice.say(t('otherwise.ended'))
  })
  const list = (rows: readonly Kept[]) => (
    <ul className="divide-y divide-subtle rounded-lg border bg-paper">
      {rows.map((one) => (
        <OneKept key={one.id} area={area} kept={one} times={times} at={known.at} refresh={known.refresh} onDone={onDone} onLost={onLost} />
      ))}
    </ul>
  )
  return (
    <Page title={t('otherwise.title')} known={known}>
      <div className="max-w-3xl space-y-8">
        <p className="max-w-prose">{t('otherwise.what')}</p>
        {known.data && still.length === 0 && <Notice kind="good">{t('otherwise.none')}</Notice>}
        {still.length > 0 && <Section title={t('otherwise.now')}>{list(still)}</Section>}
        {gone.length > 0 && <Section title={t('otherwise.gone')}>{list(gone)}</Section>}
        {more > 0 && <p>{t('otherwise.further', { count: more })}</p>}
        <p className="text-label text-secondary">{t('runs.head.zone', { zone: times.timeZone })}</p>
        <p className="border-t border-subtle pt-4 text-label">
          <Link to={areaPath(area.id, 'problems')} className="underline underline-offset-2">
            {t('otherwise.back')}
          </Link>
        </p>
      </div>
    </Page>
  )
}

interface OneKeptProps {
  area: AreaOfMe
  kept: Kept
  times: Times
  /** When the list came. */
  at: number | null
  refresh(): Promise<void>
  onDone(kept: Kept): void
  onLost(kept: Kept): void
}

function OneKept({ area, kept, times, at, refresh, onDone, onLost }: OneKeptProps) {
  const texts = useTexts()
  const { t } = texts
  const { client } = useConsole()
  const [sending, setSending] = useState<'idle' | 'sends' | Lost | ApiError>('idle')
  const own = useId()
  const { id, state, package: name, action, title, field, fieldTitle, connection, how, by, most, times: count, firstAt, lastAt, lastRun, lastAction, overAt, overBy } = kept
  const end = async (): Promise<void> => {
    setSending('sends')
    try {
      await client('kept_otherwise.end', { params: { area: area.id, id } })
      onDone(kept)
      setSending('idle')
    } catch (error) {
      const failure = failureOf(error)
      setSending(failure)
      if (failure instanceof Lost) onLost(kept)
    }
    await refresh()
  }
  return (
    <li className="px-4 py-3">
      <h3 id={own} className="font-medium break-words">
        {t('otherwise.of', { field: visible(fieldTitle ?? field), action: visible(title ?? action) })}
      </h3>
      <p className="my-1 font-medium">{howKept(texts, { how, by })}</p>
      <p className="text-label break-words text-secondary">
        {t('otherwise.where', { connection: visible(connection), package: visible(name), field: visible(field) })} {t(count === 1 ? 'otherwise.once' : 'otherwise.often', { number: count, at: times.moment(lastAt), first: times.moment(firstAt) })}
      </p>
      {state === 'now' ? (
        <p className="mt-1 text-label break-words">
          {t(ADVICE[how], { number: by ?? 0 })} {how === 'cut' && most !== null && t('otherwise.do.cut.most', { number: most })}
        </p>
      ) : (
        <p className="mt-1 text-label break-words">
          {state === 'fits' ? t('otherwise.state.fits', { number: most ?? 0 }) : state === 'old' ? t('otherwise.state.old') : t(overBy === null ? 'otherwise.state.over' : 'otherwise.state.ended', { at: times.moment(overAt!), person: visible(overBy ?? '') })}
        </p>
      )}
      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2 text-label">
        {maySee({ needs: 'unknown_results.get' }, area.roles) && (
          <Link to={areaPath(area.id, 'inbox', 'unknown', lastAction)} aria-describedby={own} className={LINK}>
            {t('otherwise.last')}
          </Link>
        )}
        {maySee({ needs: 'runs.get' }, area.roles) && (
          <Link to={areaPath(area.id, 'runs', lastRun)} aria-describedby={own} className={LINK}>
            {t('otherwise.run')}
          </Link>
        )}
        {state === 'now' && maySee({ needs: 'kept_otherwise.end' }, area.roles) && (
          <Button disabled={sending === 'sends'} aria-describedby={own} onClick={() => void end()}>
            {t('otherwise.end')}
          </Button>
        )}
      </div>
      <div role="alert" className="mt-2 empty:hidden">
        {sending instanceof Lost && state === 'now' && <NoAnswer text="otherwise.end.unsure" at={at} lost={sending} />}
        {sending instanceof ApiError && sending.code === 'conflict' && <Notice kind="bad">{t('otherwise.end.over')}</Notice>}
      </div>
      {sending instanceof ApiError && sending.code !== 'conflict' && <ErrorNotice error={sending} />}
    </li>
  )
}
