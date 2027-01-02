/** One finding (SCN-1): the lines, why it is weak, how somebody could use it, what to change, where it was seen, its history, and others like it. */
import { useId, useState, type ReactNode, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { ExternalLink } from 'lucide-react'
import { written } from '@nexgile/agent-spec/signs'
import { isEndedCoworkThread, type CodeFinding, type CodeFindingSaidState } from '@nexgile/platform-client'
import { isBetter, pairOf } from '@nexgile/shared/security-scan/measure'
import { formatDateTime, formatNumber } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { ShellLink } from '../../shell/ShellLink'
import { CARD, LINK, SeverityMark, StateMark } from './parts'
import { viewOf } from './asked'
import { canRepair } from './RepairDialog'
import { entryWords } from './scanner-words'
import { COUNTED_BY, countedWords, cweWords, eventWords, foundByWord, foundByWords, kindWord, measuredWords, pairWords, placeWords, repairWords, WAY_TITLES } from './words'

/** What a press on one of the buttons asks for. */
export type DetailStep = CodeFindingSaidState | 'assignee' | 'severity' | 'repair'

const EVENTS_SHOWN = 5
const PLACES_SHOWN = 4

function Section({ title, name, children }: { title: string; name: string; children: ReactNode }) {
  const id = useId()
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-1.5" data-finding-part={name}>
      <h3 id={id} className="text-label font-semibold">{title}</h3>
      {children}
    </section>
  )
}

function CodeLines({ code, startLine, endLine }: { code: NonNullable<CodeFinding['code']>; startLine: number | null; endLine: number | null }) {
  const { t } = useTranslation()
  const isMeant = (line: number) => startLine !== null && line >= startLine && line <= (endLine ?? startLine)
  return (
    <div tabIndex={0} role="group" aria-label={t('web.security.detail.code')} dir="ltr" className="max-h-80 min-w-0 overflow-auto rounded-lg border border-border bg-sunken py-2 font-mono text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent" data-finding-code="">
      <ol className="w-max min-w-full">
        {code.lines.map((text, n) => {
          const line = code.startLine + n
          return (
            <li key={line} className={`flex gap-3 pe-3 whitespace-pre ${isMeant(line) ? 'border-s-2 border-destructive bg-destructive-tint' : 'border-s-2 border-transparent'}`} data-line={line} {...(isMeant(line) && { 'data-is-meant': '' })}>
              <span className="w-12 shrink-0 text-end text-secondary select-none">{isMeant(line) && <span className="sr-only">{t('web.security.detail.thisLine')} </span>}{line}</span>
              <code>{text}</code>
            </li>
          )
        })}
      </ol>
    </div>
  )
}

/** What an agent does about it, or did: with the way to its thread and to its pull request. */
function RepairStands({ repair }: { repair: NonNullable<CodeFinding['repair']> }) {
  const { t } = useTranslation()
  const { pullRequest, thread, askedBy, askedAt, ended, findings } = repair
  const by = askedBy?.displayName ? written(askedBy.displayName) : t('web.security.somebody')
  return (
    <div className={`flex min-w-0 flex-col gap-1 rounded-lg px-3 py-2 text-label-sm ${ended ? 'bg-sunken' : 'bg-accent-tint'}`} data-repair={ended ?? thread?.state ?? 'waits'}>
      <p className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
        <span dir="auto" className="min-w-0 font-medium wrap-anywhere">{repairWords(t, repair)}</span>
        {pullRequest && (
          <a href={pullRequest.url} target="_blank" rel="noreferrer" className={`${LINK} inline-flex items-center gap-1`} data-repair-pull-request={pullRequest.number}>
            {t('web.security.repair.pullRequest', { number: pullRequest.number })}<ExternalLink aria-hidden="true" className="size-3 shrink-0" /><span className="sr-only">{t('web.security.detail.newTab')}</span>
          </a>
        )}
        {thread?.link && <a href={thread.link} className={LINK} data-repair-thread="">{t('web.security.repair.thread')}</a>}
      </p>
      {thread?.error && <p dir="auto" className="whitespace-pre-line wrap-anywhere" data-repair-error="">{written(thread.error)}</p>}
      <p dir="auto" className="text-secondary wrap-anywhere">
        {t('web.security.repair.asked', { name: by, time: formatDateTime(askedAt) })}{findings > 1 && ` ${t('web.security.repair.together', { count: findings - 1, number: formatNumber(findings - 1) })}`}
      </p>
    </div>
  )
}

type Measured = NonNullable<CodeFinding['repair']>['measured']
/** What proves the repair: a number that a program counted before it and after it, with what counted it. Or why there is none. */
function Proof({ measured }: { measured: Measured }) {
  const { t } = useTranslation()
  if (measured.length === 0) return null
  const pair = pairOf(measured)
  const rest = measured.filter((one) => one !== pair?.before && one !== pair?.after)
  const by = pair && (pair.after.by ?? pair.before.by)
  const line = (one: Measured[number], n: number) => (
    <li key={n} dir="auto" className="min-w-0 wrap-anywhere" data-measured={one.moment} data-way={one.way}>{measuredWords(t, one)}{one.missing === null && one.by && <> <code className="font-mono">{written(one.by)}</code></>}</li>
  )
  return (
    <Section title={t('web.security.proof.title')} name="proof">
      {pair && (
        <div className="flex min-w-0 flex-col gap-0.5" data-proof={isBetter(pair) ? 'better' : 'not_better'}>
          <p dir="auto" className="text-label font-medium wrap-anywhere tabular-nums">{pairWords(t, pair)}{!isBetter(pair) && <span className="font-normal"> {t('web.security.proof.notBetter')}</span>}</p>
          {by && <p dir="auto" className="text-label-sm text-secondary wrap-anywhere">{t(COUNTED_BY[pair.after.way])} <code className="font-mono" dir="ltr">{written(by)}</code></p>}
        </div>
      )}
      {rest.length > 0 && <ul role="list" className="flex min-w-0 flex-col gap-0.5 text-label-sm text-secondary">{rest.map(line)}</ul>}
    </Section>
  )
}

const WAYS_SHOWN = 5
/** Whether the program reaches the weak place: a hint, which hides nothing. */
function Reach({ reach: { reach, by, from, at } }: { reach: NonNullable<CodeFinding['reach']> }) {
  const { t } = useTranslation()
  const isReached = reach === 'reached'
  return (
    <Section title={t(isReached ? 'web.security.reach.reached' : 'web.security.reach.notSeen')} name="reach">
      <p dir="auto" className="text-label-sm text-secondary wrap-anywhere" data-reach={reach}>
        {t(isReached ? 'web.security.reach.reachedAbout' : 'web.security.reach.notSeenAbout')} {by ? t('web.security.reach.by', { name: written(by), time: formatDateTime(at) }) : t('web.security.reach.byGraph', { time: formatDateTime(at) })}
      </p>
      {from.length > 0 && (
        <ul role="list" className="flex min-w-0 flex-col gap-0.5 font-mono text-label-sm" dir="ltr">
          {from.slice(0, WAYS_SHOWN).map((way) => <li key={way} className="min-w-0 wrap-anywhere">{written(way)}</li>)}
          {from.length > WAYS_SHOWN && <li className="font-sans text-secondary">{t('web.security.reach.more', { count: from.length - WAYS_SHOWN, number: formatNumber(from.length - WAYS_SHOWN) })}</li>}
        </ul>
      )}
    </Section>
  )
}

/** How it is called at other scanners, and how it stands there. */
function Entries({ entries, isAll, more }: { entries: CodeFinding['entries']; isAll: boolean; more: ReactNode }) {
  const { t } = useTranslation()
  return (
    <Section title={t('web.security.entry.title')} name="entries">
      <ul role="list" className="flex min-w-0 flex-col gap-1.5 text-label-sm">
        {(isAll ? entries : entries.slice(0, PLACES_SHOWN)).map((one, n) => {
          const name = written([one.source, one.number].filter(Boolean).join(' '))
          return (
            <li key={n} dir="auto" className="min-w-0 wrap-anywhere" data-entry={one.number ?? ''} data-entry-state={one.state}>
              {one.url ? <a href={one.url} target="_blank" rel="noreferrer" className={LINK}>{name}<ExternalLink aria-hidden="true" className="ms-1 inline size-3 shrink-0" /><span className="sr-only"> {t('web.security.detail.newTab')}</span></a> : <span className="font-medium">{name}</span>}{' '}
              <span className="text-secondary">{entryWords(t, one)}</span>
            </li>
          )
        })}
      </ul>
      {more}
    </Section>
  )
}

export interface FindingDetailProps {
  finding: CodeFinding
  /** Another one is on its way. */
  isOther: boolean
  mayWrite: boolean
  /** An agent of theirs may repair it. */
  mayRepair: boolean
  /** Of one person alone: nobody else could look after it. */
  isPersonal: boolean
  myId: string | null
  busy: boolean
  hrefOf(id: string): string
  likeHref: string
  heading?: RefObject<HTMLHeadingElement>
  onStep(step: DetailStep): void
  onTake(): void
}

export function FindingDetail({ finding, isOther, mayWrite, mayRepair, isPersonal, myId, busy, hrefOf, likeHref, heading, onStep, onTake }: FindingDetailProps) {
  const { t } = useTranslation()
  const id = useId()
  const [all, setAll] = useState({ events: false, places: false, entries: false })
  const { state, places, events, similar, dependency, assignee, mayAccept, repair, entries } = finding
  const place = placeWords(finding)
  const isLeft = state === 'not_a_problem' || state === 'accepted'
  const isOpen = canRepair(finding)
  const view = viewOf(finding)
  const measured = repair?.measured.filter((one) => one.findingId === finding.id) ?? []
  const step = (name: DetailStep, words: string, isMain = false) => {
    const Button = isMain ? PrimaryButton : SecondaryButton
    return <Button onClick={() => onStep(name)} disabled={busy} className="min-h-9" data-step={name}>{words}</Button>
  }
  const shown = { events: all.events ? events : events.slice(0, EVENTS_SHOWN), places: all.places ? places : places.slice(0, PLACES_SHOWN) }
  const more = (what: 'events' | 'places' | 'entries', count: number) => count > 0 && (
    <button type="button" className={`${LINK} self-start`} onClick={() => setAll({ ...all, [what]: true })} data-show-all={what}>{t('web.security.detail.showAll', { count, number: formatNumber(count) })}</button>
  )
  return (
    <article aria-labelledby={`${id}-title`} aria-busy={isOther || undefined} className={`flex min-w-0 flex-col gap-3 ${isOther ? 'opacity-60' : ''}`} data-finding-detail={finding.id}>
      <div className={`${CARD} flex flex-col gap-4 p-4 sm:p-5`}>
        <header className="flex min-w-0 flex-col gap-1.5">
          <div className="flex min-w-0 flex-wrap items-start justify-between gap-2">
            <h2 id={`${id}-title`} ref={heading} tabIndex={-1} dir="auto" className="min-w-0 flex-1 basis-56 text-label-lg font-semibold outline-none wrap-anywhere">{written(finding.title)}</h2>
            <span className="flex flex-wrap items-center gap-1.5"><SeverityMark severity={finding.severity} /><StateMark finding={finding} /></span>
          </div>
          <p dir="auto" className="text-label-sm text-secondary wrap-anywhere">
            {written(finding.repository.fullName)}
            {place && <> · {finding.fileUrl ? <a href={finding.fileUrl} target="_blank" rel="noreferrer" className={`${LINK} inline-flex items-center gap-1`} data-file-link="">{place}<ExternalLink aria-hidden="true" className="size-3 shrink-0" /><span className="sr-only">{t('web.security.detail.newTab')}</span></a> : place}</>}
          </p>
          <p dir="auto" className="text-label-sm text-secondary wrap-anywhere">{[kindWord(t, finding.kind), cweWords(finding.cwe), finding.advisories.map((one) => written(one)).join(', '), t(`web.security.confidence.${finding.confidence}`), foundByWords(t, finding.foundBy)].filter(Boolean).join(' · ')}</p>
        </header>
        {finding.stateReason && (
          <p dir="auto" className="rounded-lg bg-sunken px-3 py-2 text-label-sm wrap-anywhere whitespace-pre-wrap" data-state-reason="">
            {finding.stateBy ? t('web.security.detail.said', { name: finding.stateBy.displayName ? written(finding.stateBy.displayName) : t('web.security.somebody') }) : t('web.security.detail.reason')} {written(finding.stateReason)}
          </p>
        )}
        {finding.amount && <p dir="auto" className="text-label font-medium wrap-anywhere" data-amount={finding.amount.value}>{t(finding.amount.unit === 'percent' ? 'web.security.detail.covered' : finding.amount.unit === 'lines' ? 'web.security.detail.size' : 'web.security.detail.counted', { amount: countedWords(t, finding.amount) })}</p>}
        {finding.description && <p dir="auto" className="text-label wrap-anywhere whitespace-pre-wrap" data-finding-why="">{written(finding.description)}</p>}
        {dependency && <p dir="auto" className="text-label wrap-anywhere" data-dependency="">{dependency.fixedIn ? t('web.security.detail.fixedIn', { name: written(dependency.name), version: written(dependency.fixedIn) }) : t('web.security.detail.notFixed', { name: written(dependency.name) })}</p>}
        {finding.code && <CodeLines code={finding.code} startLine={finding.startLine} endLine={finding.endLine} />}
        {finding.steps.length > 0 && (
          <Section title={t(view ? WAY_TITLES[view] : 'web.security.detail.howIn')} name="steps">
            <ol className="flex min-w-0 flex-col gap-1.5">
              {finding.steps.map((one, n) => (
                <li key={n} className="flex min-w-0 items-start gap-2 text-label"><span aria-hidden="true" className="mt-px inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-sunken text-label-sm">{formatNumber(n + 1)}</span><span dir="auto" className="min-w-0 wrap-anywhere">{written(one)}</span></li>
              ))}
            </ol>
          </Section>
        )}
        {finding.reach && <Reach reach={finding.reach} />}
        {finding.proposal && <Section title={t('web.security.detail.proposal')} name="proposal"><p dir="auto" className="text-label wrap-anywhere whitespace-pre-wrap">{written(finding.proposal)}</p></Section>}
        {repair && <RepairStands repair={repair} />}
        <Proof measured={measured} />
        {mayWrite && (
          <div className="flex flex-wrap gap-2 empty:hidden" data-finding-steps="">
            {isOpen && mayRepair && step('repair', t('web.security.repair.button'), true)}
            {state === 'new' && step('confirmed', t('web.security.step.confirm'), !mayRepair)}
            {isLeft || state === 'repaired' ? step('new', t('web.security.step.openAgain')) : null}
            {/* the thread is over, and nobody wants to wait for its pull request */}
            {state === 'in_repair' && (!repair?.thread || isEndedCoworkThread(repair.thread.state)) && step('new', t('web.security.step.openAgain'))}
            {(isOpen || state === 'in_repair') && step('not_a_problem', t('web.security.step.notAProblem'))}
            {(isOpen || state === 'in_repair') && mayAccept && step('accepted', t('web.security.step.accept'))}
            {(isOpen || state === 'in_repair') && step('repaired', t('web.security.step.repaired'))}
          </div>
        )}
        {(mayWrite || !isPersonal) && <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 border-t border-border pt-3 text-label-sm">
          {!isPersonal && <span dir="auto" className="min-w-0 wrap-anywhere" data-assignee={assignee?.userId ?? ''}>{assignee ? t('web.security.detail.assignee', { name: assignee.displayName ? written(assignee.displayName) : t('web.security.somebody') }) : t('web.security.detail.nobody')}</span>}
          {mayWrite && !isPersonal && myId !== null && assignee?.userId !== myId && <button type="button" className={LINK} disabled={busy} onClick={onTake} data-step="take">{t('web.security.step.take')}</button>}
          {mayWrite && !isPersonal && <button type="button" className={LINK} disabled={busy} onClick={() => onStep('assignee')} data-step="assignee">{t('web.security.step.assign')}</button>}
          {mayWrite && <button type="button" className={LINK} disabled={busy} onClick={() => onStep('severity')} data-step="severity">{t('web.security.step.severity')}</button>}
        </div>}
      </div>
      <div className={`${CARD} flex flex-col gap-4 bg-sunken p-4 sm:p-5`}>
        <Section title={t('web.security.detail.history')} name="history">
          <ol className="flex min-w-0 flex-col gap-1.5 text-label-sm">
            {shown.events.map((event) => (
              <li key={event.id} className="min-w-0" data-event={event.what}>
                <span dir="auto" className="wrap-anywhere">{eventWords(t, event)}</span> <time dateTime={event.at} className="text-secondary">{formatDateTime(event.at)}</time>
                {event.reason && <span dir="auto" className="block text-secondary wrap-anywhere whitespace-pre-wrap">{written(event.reason)}</span>}
              </li>
            ))}
          </ol>
          {more('events', events.length - shown.events.length)}
        </Section>
        {entries.length > 0 && <Entries entries={entries} isAll={all.entries} more={more('entries', all.entries ? 0 : entries.length - PLACES_SHOWN)} />}
        <Section title={t('web.security.detail.places')} name="places">
          <ul role="list" className="flex min-w-0 flex-col gap-1.5 text-label-sm">
            {shown.places.map((one, n) => (
              <li key={n} dir="auto" className="min-w-0 wrap-anywhere" data-place={one.branch}>
                {t(one.goneAt ? 'web.security.detail.placeGone' : 'web.security.detail.place', { branch: written(one.branch), source: foundByWord(t, one.source), time: formatDateTime(one.goneAt ?? one.lastSeenAt) })}
                {one.url && <> <a href={one.url} target="_blank" rel="noreferrer" className={LINK}>{t('web.security.detail.atSource')}<span className="sr-only"> {t('web.security.detail.newTab')}</span></a></>}
              </li>
            ))}
          </ul>
          {more('places', places.length - shown.places.length)}
        </Section>
        {similar.total > 0 && (
          <Section title={t('web.security.detail.similar', { count: similar.total, number: formatNumber(similar.total) })} name="similar">
            <ul role="list" className="flex min-w-0 flex-col gap-1.5">
              {similar.items.map((one) => (
                <li key={one.id} className="min-w-0 text-label-sm">
                  <ShellLink href={hrefOf(one.id)} dir="auto" className={`${LINK} wrap-anywhere`} aria-describedby={`similar-${one.id}-where`}>{written(one.title)}</ShellLink>
                  <span id={`similar-${one.id}-where`} dir="auto" className="block text-secondary wrap-anywhere">{[written(one.repository.fullName), placeWords(one)].filter(Boolean).join(' · ')}</span>
                </li>
              ))}
            </ul>
            {similar.total > similar.items.length && <ShellLink href={likeHref} className={`${LINK} self-start`} data-all-similar="">{t('web.security.detail.allSimilar')}</ShellLink>}
          </Section>
        )}
      </div>
    </article>
  )
}
