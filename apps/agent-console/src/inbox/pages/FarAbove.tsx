/**
 * What of a request somebody does not see by themselves: what else came for its case since the run began, that the same was done for a number that reads like
 * this one, that a colleague has answered the customer already, that nothing proves who has sent the email behind it, which day or number of it can be read in
 * two ways in the text that it comes from, which time goes by another clock there, which record of it is one of several that fit, that it waits for the morning because it would wake somebody now, what in its text nobody has finished, which address of it the agent has
 * read nowhere, and what of it is far above the ones before it that got their yes.
 */
import { decimalIn, moneyIn, nameOf, wayOf } from '@nexgile/agent-spec/values'
import { CameNotice } from '../../came/pages/CameNotice.tsx'
import type { Times } from '../../runs/times.ts'
import { areaPath } from '../../state/address.ts'
import { useTexts } from '../../state/console.tsx'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { asWrittenIn, cityOf, fullDayIn, longDayIn, weekdayIn } from '../../ui/time.ts'
import type { Approval } from '../words.ts'
import { OneOfSeveral } from './OneOfSeveral.tsx'
import { AnsweredAlready, type AnsweredAlreadyProps } from './AnsweredAlready.tsx'

export interface FarAboveProps {
  area: string
  view: Pick<Approval, 'farAbove' | 'amount' | 'inputFields' | 'mailSender' | 'notNow' | 'state' | 'readsAlike' | 'twoWays' | 'oneOf' | 'unfinished' | 'agent' | 'cameAgain' | 'run' | 'unread'> & AnsweredAlreadyProps['view']
  times: Times
  /** They may say that a message does not wait for the morning. Left out: no way leads from here to the page of the run. */
  mayLetOut?: boolean
}

export function FarAbove({ area, view, times, mayLetOut = false }: FarAboveProps) {
  const { farAbove, amount, inputFields, mailSender, notNow, readsAlike, twoWays, oneOf, unfinished, agent, cameAgain, run, unread } = view
  const { t, language } = useTexts()
  const list = (words: readonly string[]): string => new Intl.ListFormat(language).format(words)
  const currency = amount?.currency ?? ''
  const far = farAbove.map(({ what, before, highest, half, since }) => {
    const size = (value: string): string | number => (what === 'amount' ? moneyIn(language, { value, currency }) : what === 'currency' ? visible(value) : Number(value))
    return (
      <Notice key={what} title={t(`inbox.far.${what}`, { currency: visible(currency) })}>
        <p>{t(`inbox.far.${what}.more`, { since: times.date(since), number: before, highest: size(highest), half: size(half ?? '') })}</p>
      </Notice>
    )
  })
  const isMadeUp = unfinished.every(({ kind }) => kind === 'nowhere' || kind === 'salutation')
  const isAddressed = unfinished.every(({ kind }) => kind === 'salutation')
  const isWorkedOut = unfinished.every(({ kind }) => kind === 'sum' || kind === 'weekday')
  return (
    <>
      {cameAgain !== null && <CameNotice area={area} came={cameAgain} isForYes mayOpen={run.mayOpen} times={times} />}
      {readsAlike !== null && <ReadsAlike area={area} before={readsAlike} times={times} />}
      {(view.isAnswer || view.answered.length > 0) && <AnsweredAlready area={area} view={view} times={times} />}
      {notNow !== null && <AtNight {...notNow} isGiven={view.state === 'given'} times={times} run={mayLetOut && run.mayOpen ? areaPath(area, 'runs', run.id) : null} />}
      {mailSender !== null && (
        <Notice title={t(`inbox.far.mail.${mailSender}`)}>
          <p>{t(`inbox.far.mail.${mailSender}.more`)}</p>
        </Notice>
      )}
      {twoWays.map((one) => (
        <Notice key={`${one.kind} ${one.path.join('/')}`} title={t(one.kind === 'moment' ? 'inbox.far.clock' : 'inbox.far.two', { field: visible(nameOf(wayOf(one.path), inputFields)) })}>
          <p className="break-words">
            <InTwoWays {...one} />
            {one.kind !== 'moment' && one.writtenOn === null && ` ${t(`inbox.far.two.${one.tells}`, { by: one.tells === 'language' && one.by !== null ? (new Intl.DisplayNames(language, { type: 'language' }).of(one.by) ?? one.by) : visible(one.by ?? '') })}`}
          </p>
        </Notice>
      ))}
      {oneOf.map((one) => <OneOfSeveral key={one.paths.join(' ')} one={one} times={times} />)}
      {unfinished.length > 0 && (
        <Notice title={t(isAddressed ? 'inbox.far.salutation' : isMadeUp ? 'inbox.far.nowhere' : isWorkedOut ? 'inbox.far.worked' : 'inbox.far.open')}>
          <ul className="list-disc ps-5">
            {unfinished.map(({ path, kind, written, read, is }) => (
              <li key={`${kind} ${path.join('/')} ${written}`} className="break-words">
                {t(read !== null ? 'inbox.far.open.salutation.read' : is === null && (kind === 'sum' || kind === 'weekday') ? `inbox.far.open.${kind}.unknown` : `inbox.far.open.${kind}`, {
                  field: visible(nameOf(wayOf(path), inputFields)), written: visible(written), read: visible(read ?? ''), is: is === null ? '' : kind === 'weekday' ? weekdayIn(language, `2024-01-0${is}`) : visible(is),
                })}
              </li>
            ))}
          </ul>
          {(agent !== null || isMadeUp || isWorkedOut) && <p>{t(!isMadeUp && !isWorkedOut ? 'inbox.far.open.agent' : `inbox.far.${isMadeUp ? 'nowhere' : 'worked'}.${agent === null ? 'step' : 'agent'}`)}</p>}
        </Notice>
      )}
      {unread.map(({ path, address, near }) => (
        <Notice key={path.join('/')} title={t('inbox.far.unread', { field: visible(nameOf(wayOf(path), inputFields)) })}>
          <p className="break-words">
            {near.length === 0 ? t('inbox.far.unread.none', { address: visible(address) }) : t('inbox.far.unread.near', { address: visible(address), near: list(near.map(visible)) })}
          </p>
        </Notice>
      ))}
      {far}
    </>
  )
}

/** The same invoice can come twice, once by email and once on paper, with another sign in its number. */
function ReadsAlike({ area, before: { at, key, amount, isDone, runId }, times }: { area: string; before: NonNullable<Approval['readsAlike']>; times: Times }) {
  const { t, language } = useTexts()
  const what = [...(key === null ? [] : [visible(key)]), ...(amount === null ? [] : [moneyIn(language, amount)])]
  return (
    <Notice title={t('inbox.far.alike')}>
      <p className="break-words">
        {t('inbox.far.alike.at', { at: times.moment(at) })} <bdi className="font-semibold">{what.length > 0 ? what.join(', ') : t('inbox.far.alike.hidden')}</bdi>
        {runId !== null && <> <Link to={areaPath(area, 'runs', runId)} className="font-medium underline underline-offset-2">{t('inbox.far.alike.run')}</Link></>}
      </p>
      {!isDone && <p>{t('inbox.far.alike.open')}</p>}
      <p>{t('inbox.far.alike.more')}</p>
    </Notice>
  )
}

function InTwoWays({ kind, written, took, other, writtenOn, timeZone }: Approval['twoWays'][number]) {
  const { t, language } = useTexts()
  if (kind === 'moment')
    return t(other === took ? 'inbox.far.clock.whose' : 'inbox.far.clock.other', { written: visible(written), zone: timeZone ?? '', other: asWrittenIn(language, other), took: asWrittenIn(language, took) })
  if (writtenOn !== null) return t('inbox.far.two.counted', { written: visible(written), from: fullDayIn(language, writtenOn), other: fullDayIn(language, other), took: fullDayIn(language, took) })
  if (kind === 'day') return t('inbox.far.two.day', { written: visible(written), took: longDayIn(language, took), other: longDayIn(language, other) })
  const isWhole = !took.includes('.')
  return t(isWhole ? 'inbox.far.two.whole' : 'inbox.far.two.part', { written: visible(written), whole: isWhole ? took : other, part: decimalIn(language, isWhole ? other : took) })
}

/** It is ready, and the telephone over there would ring at night. */
/** `run`: the page of the run, for whoever can send it from there at once. */
function AtNight({ until, because, zone, zones, isGiven, times, run }: NonNullable<Approval['notNow']> & { isGiven: boolean; times: Times; run: string | null }) {
  const { t, language } = useTexts()
  const place = cityOf(zone)
  const there = new Intl.DateTimeFormat(language === 'en' ? 'en-GB' : 'de-DE', { timeZone: zone, weekday: 'long', hour: '2-digit', minute: '2-digit' }).format(new Date(until))
  return (
    <Notice title={t('inbox.far.notNow', { at: times.moment(until) })}>
      <p className="break-words">
        {t(`inbox.far.notNow.${because}`, { place })} {t(isGiven ? 'inbox.far.notNow.given' : 'inbox.far.notNow.open')}
        {zone !== times.timeZone && ` ${t('inbox.far.notNow.there', { time: there })}`}
        {zones > 1 && ` ${t('inbox.far.notNow.clocks', { count: zones })}`}
      </p>
      {isGiven && run !== null && <Link to={run} className="font-medium underline underline-offset-2">{t('inbox.far.notNow.run')}</Link>}
    </Notice>
  )
}
