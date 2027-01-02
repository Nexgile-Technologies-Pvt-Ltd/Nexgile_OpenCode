/**
 * What of a request somebody does not see by themselves: that a letter behind it may say that somebody was hurt, or says that somebody has died, that somebody wants to be reached in another way, that only whoever writes says that it is so, that a letter of theirs still waits for its answer, the day by which a letter wants something in this matter, what else came for its case since the run began, that the same was done for a number that reads like
 * this one, that in an area for tests somebody outside would get it for real, that somebody has changed in the system what this would set once more, what of it the system will cut or change, that a colleague has answered the customer already, that nothing proves who has sent the email behind it, which day or number of it can be read in
 * two ways in the text that it comes from, which time goes by another clock there, which record of it is one of several that fit, that it waits for the morning
 * because it would wake somebody now, what
 * somebody writes that we have promised, for whom somebody else writes, what a letter says is attached and is not here, which text of it holds on other days than the one of the order, which day in it is another one than the one on which something came in, what else stands in the calendar at the time of its appointment, what in its text nobody has finished, belongs to somebody else or is in another language, which day in it is another one by now, which address of it nobody reads, which one the agent has
 * read nowhere, which telephone number of it has another country than the one that was read, and what of it is far above the
 * ones before it that got their yes.
 */
import { decimalIn, moneyIn, nameOf, wayOf } from '@nexgile/agent-spec/values'
import { CameNotice } from '../../came/pages/CameNotice.tsx'
import { isOnlyData, pathToDanger, saysIn } from '../../danger/danger.ts'
import { pathToDeath } from '../../requests/ask-paths.ts'
import type { Times } from '../../runs/times.ts'
import { areaPath } from '../../state/address.ts'
import { useTexts } from '../../state/console.tsx'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { asWrittenIn, cityOf, dayIn, fullDayIn, longDayIn } from '../../ui/time.ts'
import { isForReal, movedIn } from '../read-first.ts'
import type { Approval } from '../words.ts'
import { CameInThen } from './CameInThen.tsx'
import { NobodyReads } from './NobodyReads.tsx'
import { HoldsThen } from './HoldsThen.tsx'
import { NotHere } from './NotHere.tsx'
import { TakenTime } from './TakenTime.tsx'
import { OneOfSeveral } from './OneOfSeveral.tsx'
import { Confirms, Gives, NotForThem, noticesIn, OpenTexts, OtherAmount, SeesNothing } from './OpenTexts.tsx'
import { MovedDays } from './MovedDays.tsx'
import { ChangedBack } from './ChangedBack.tsx'
import { Elsewhere } from './Elsewhere.tsx'
import { KeptOtherwise } from './KeptOtherwise.tsx'
import { WantedBy } from './WantedBy.tsx'
import { WritesFor } from './WritesFor.tsx'
import { OnlyTheySay } from './OnlyTheySay.tsx'
import { StandsOtherwise } from './StandsOtherwise.tsx'
import { OtherWay } from './OtherWay.tsx'
import { LetterWaits } from './LetterWaits.tsx'
import { OddPhone } from './OddPhone.tsx'
import { InFile } from './InFile.tsx'
import { AnsweredAlready, type AnsweredAlreadyProps } from './AnsweredAlready.tsx'
import { MixedPapers } from './MixedPapers.tsx'
import { RealNow } from './RealNow.tsx'

export interface FarAboveProps {
  area: string
  view: Pick<Approval, 'checks' | 'input' | 'danger' | 'died' | 'askedOtherwise' | 'letterWaits' | 'farAbove' | 'elsewhere' | 'amount' | 'inputFields' | 'mailSender' | 'mailInCopy' | 'notNow' | 'state' | 'readsAlike' | 'putsBack' | 'keepsOtherwise' | 'twoWays' | 'oneOf' | 'promised' | 'otherDay' | 'notAttached' | 'cameIn' | 'speaksFor' | 'onlyClaimed' | 'standsOtherwise' | 'appointment' | 'nobodyReads' | 'unfinished' | 'papers' | 'files' | 'moving' | 'goesAt' | 'agent' | 'cameAgain' | 'wanted' | 'until' | 'countsAt' | 'run' | 'unread'> & AnsweredAlreadyProps['view']
  times: Times
  /** They may say that a message does not wait for the morning. Left out: no way leads from here to the page of the run. */
  mayLetOut?: boolean
}

/** So many are seen at once. */
const MOST_ALONE = 2

export function FarAbove({ area, view, times, mayLetOut = false }: FarAboveProps) {
  const { danger, died, askedOtherwise, letterWaits, farAbove, amount, inputFields, mailSender, mailInCopy, notNow, readsAlike, putsBack, keepsOtherwise, twoWays, oneOf, promised, otherDay, notAttached, appointment, papers, cameIn, speaksFor, onlyClaimed, standsOtherwise, nobodyReads, cameAgain, wanted, run, unread } = view
  const { t, language } = useTexts()
  const list = (words: readonly string[]): string => new Intl.ListFormat(language).format(words)
  const currency = amount?.currency ?? ''
  const letters = [...danger, ...died].map(({ file }) => file)
  const far = farAbove.map(({ what, before, highest, half, since }) => {
    const size = (value: string): string | number => (what === 'amount' ? moneyIn(language, { value, currency }) : what === 'currency' ? visible(value) : Number(value))
    return (
      <Notice key={what} title={t(`inbox.far.${what}`, { currency: visible(currency) })}>
        <p>{t(`inbox.far.${what}.more`, { since: times.date(since), number: before, highest: size(highest), half: size(half ?? '') })}</p>
      </Notice>
    )
  })
  const count = danger.length + [askedOtherwise, letterWaits, cameAgain, readsAlike, notNow, mailSender, promised, otherDay, notAttached, cameIn, speaksFor, onlyClaimed, standsOtherwise, appointment, wanted, putsBack, view.elsewhere].filter((one) => one !== null).length + Number(mailInCopy) + Number(view.answered.length > 0) + new Set(nobodyReads.map(({ why }) => why === 'colleague')).size + twoWays.length + oneOf.length + unread.length + farAbove.length + Number(papers?.isMixed === true) + Number(movedIn(view.moving).length > 0) + noticesIn(view.unfinished) + Number(isForReal(view))
  return (
    <>
      {count > MOST_ALONE && <p className="font-medium">{t('inbox.far.count', { count })}</p>}
      {danger.map((one, n) => <Danger key={one.id} area={area} danger={one} isAbove={letters.indexOf(one.file) < n} />)}
      {died.map((one, n) => <Died key={one.id} area={area} died={one} isAbove={letters.indexOf(one.file) < danger.length + n} />)}
      {askedOtherwise !== null && <OtherWay area={area} asked={askedOtherwise} isOpen={view.state === 'open'} />}
      <RealNow view={view} />
      {letterWaits !== null && <LetterWaits area={area} waits={letterWaits} isOpen={view.state === 'open'} times={times} />}
      {wanted !== null && <WantedBy wanted={wanted} until={view.goesAt ?? view.countsAt ?? view.until} goesOut={view.goesAt !== null} times={times} above={letters} />}
      {cameAgain !== null && <CameNotice area={area} came={cameAgain} isForYes mayOpen={run.mayOpen} times={times} />}
      {readsAlike !== null && <ReadsAlike area={area} before={readsAlike} times={times} />}
      {putsBack !== null && <ChangedBack area={area} back={putsBack} isOpen={view.state === 'open'} fields={inputFields} times={times} />}
      {keepsOtherwise.length > 0 && <KeptOtherwise kept={keepsOtherwise} isOpen={view.state === 'open'} fields={inputFields} times={times} />}
      {(view.isAnswer || view.answered.length > 0) && <AnsweredAlready area={area} view={view} times={times} />}
      {notNow !== null && <AtNight {...notNow} isGiven={view.state === 'given'} times={times} run={mayLetOut && run.mayOpen ? areaPath(area, 'runs', run.id) : null} />}
      {mailSender !== null && (
        <Notice title={t(`inbox.far.mail.${mailSender}`)}>
          <p>{t(`inbox.far.mail.${mailSender}.more`)}</p>
        </Notice>
      )}
      {mailInCopy && (
        <Notice title={t('inbox.far.mail.copy')}>
          <p>{t('inbox.far.mail.copy.more')}</p>
        </Notice>
      )}
      <Elsewhere view={view} times={times} />
      {unread.map(({ path, address, near, phone }) => (phone !== null ? <OddPhone key={path.join('/')} path={path} address={address} near={near} phone={phone} field={visible(nameOf(wayOf(path), inputFields))} /> :
        <Notice key={path.join('/')} title={t('inbox.far.unread', { field: visible(nameOf(wayOf(path), inputFields)) })}>
          <p className="break-words">
            {near.length === 0 ? t('inbox.far.unread.none', { address: visible(address) }) : t('inbox.far.unread.near', { address: visible(address), near: list(near.map(visible)) })}
          </p>
        </Notice>
      ))}
      {oneOf.map((one) => <OneOfSeveral key={one.paths.join(' ')} one={one} times={times} />)}
      <NotForThem view={view} />
      {speaksFor !== null && <WritesFor {...speaksFor} />}
      {onlyClaimed !== null && <OnlyTheySay claimed={onlyClaimed} mayChange={view.agent !== null} isOpen={view.state === 'open'} />}
      {standsOtherwise !== null && <StandsOtherwise stands={standsOtherwise} mayChange={view.agent !== null} isOpen={view.state === 'open'} times={times} />}
      {promised !== null && <SaidToBePromised promised={promised} />}
      <Confirms view={view} />
      <OtherAmount view={view} />
      <Gives view={view} />
      {otherDay !== null && <HoldsThen otherDay={otherDay} />}
      {notAttached !== null && <NotHere {...notAttached} />}
      <SeesNothing view={view} />
      {nobodyReads.length > 0 && <NobodyReads all={nobodyReads} fields={inputFields} />}
      {cameIn !== null && <CameInThen cameIn={cameIn} fields={inputFields} />}
      {appointment !== null && <TakenTime appointment={appointment} readersZone={times.timeZone} />}
      <MixedPapers view={view} />
      <MovedDays view={view} times={times} />
      {twoWays.map((one) => (
        <Notice key={`${one.kind} ${one.path.join('/')}`} title={t(one.kind === 'moment' ? 'inbox.far.clock' : 'inbox.far.two', { field: visible(nameOf(wayOf(one.path), inputFields)) })}>
          <p className="break-words">
            <InTwoWays {...one} />
            {one.kind !== 'moment' && one.writtenOn === null && ` ${t(`inbox.far.two.${one.tells}`, { by: one.tells === 'language' && one.by !== null ? (new Intl.DisplayNames(language, { type: 'language' }).of(one.by) ?? one.by) : visible(one.by ?? '') })}`}
          </p>
        </Notice>
      ))}
      <OpenTexts view={view} />
      {far}
    </>
  )
}

/** "Your colleague promised me 200 euros back": whoever decides reads that it is the word of whoever wants it, and whether anybody else has said the amount. */
function SaidToBePromised({ promised: { sentences, more, isTheirs, amounts } }: { promised: NonNullable<Approval['promised']> }) {
  const { t, language } = useTexts()
  const money = amounts.map(({ value, currency }) => (currency === null ? decimalIn(language, value) : moneyIn(language, { value, currency })))
  return (
    <Notice title={t('inbox.far.promised')}>
      {sentences.map((one) => <blockquote key={one} className="my-1 border-s-2 border-strong ps-3 break-words"><bdi>{visible(one)}</bdi></blockquote>)}
      {more > 0 && <p>{t('inbox.far.promised.more', { count: more })}</p>}
      {isTheirs && <p>{t('inbox.far.promised.theirs')}</p>}
      <p className="break-words">{money.length > 0 ? t('inbox.far.promised.amount', { amounts: new Intl.ListFormat(language).format(money) }) : t('inbox.far.promised.look')}</p>
    </Notice>
  )
}

/** A letter that may say that somebody was hurt or can be, or that data is in the wrong hands. It stands above everything else. */
function Danger({ area, danger: { id, says, came, sentences, file, state, mayOpen }, isAbove }: { area: string; danger: Approval['danger'][number]; isAbove: boolean }) {
  const { t, language } = useTexts()
  return (
    <Notice kind="bad" title={t('inbox.far.danger', { says: saysIn(t, says) })} data-danger={id}>
      {came === null ? <p>{t('inbox.far.danger.gone')}</p> : sentences === null ? <p>{t('inbox.far.danger.hidden', { day: dayIn(language, came) })}</p> : (
        <>
          <p>{t('inbox.far.danger.of', { day: dayIn(language, came) })}</p>
          {sentences.map((one, n) => <blockquote key={n} className="break-words"><bdi>{t('runs.quoted', { text: visible(one) })}</bdi></blockquote>)}
        </>
      )}
      <InFile file={file} isAbove={isAbove} />
      {state !== null && (
        <p className="mt-1">
          {t(state === 'none' && isOnlyData(says) ? 'inbox.far.danger.none.data' : `inbox.far.danger.${state}`)}
          {mayOpen && <> <Link to={pathToDanger(area, id)} className="font-medium underline underline-offset-2">{t('inbox.far.danger.to')}</Link></>}
        </p>
      )}
      {!isOnlyData(says) && <p>{t('inbox.far.danger.more')}</p>}
      {says.includes('data') && <p>{t('inbox.far.danger.more.data')}</p>}
    </Notice>
  )
}

/** A letter that says that somebody has died: what goes out because of it is for the family, and says nothing that hurts them. */
function Died({ area, died: { id, came, sentence, file, state, mayOpen }, isAbove }: { area: string; died: Approval['died'][number]; isAbove: boolean }) {
  const { t, language } = useTexts()
  return (
    <Notice title={t('inbox.far.died')} data-died={id}>
      {came === null ? <p>{t('inbox.far.danger.gone')}</p> : sentence === null ? <p>{t('inbox.far.danger.hidden', { day: dayIn(language, came) })}</p> : (
        <>
          <p>{t('inbox.far.danger.of', { day: dayIn(language, came) })}</p>
          <blockquote className="break-words"><bdi>{t('runs.quoted', { text: visible(sentence) })}</bdi></blockquote>
        </>
      )}
      <InFile file={file} isAbove={isAbove} />
      {state !== null && (
        <p className="mt-1">
          {t(`inbox.far.died.${state}`)}
          {mayOpen && <> <Link to={pathToDeath(area, id)} className="font-medium underline underline-offset-2">{t('inbox.far.danger.to')}</Link></>}
        </p>
      )}
      <p>{t('inbox.far.died.more')}</p>
    </Notice>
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
