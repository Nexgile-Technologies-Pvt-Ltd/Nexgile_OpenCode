/** Small parts that the pages of the inbox share. */
import { useId, type ReactNode } from 'react'
import { areaPath } from '../../state/address.ts'
import { useConsole, useTexts } from '../../state/console.tsx'
import { isHeard } from '../../state/lost.ts'
import { nameOfRun } from '../../runs/name.ts'
import { PartOf } from '../../runs/pages/PartOf.tsx'
import type { Times } from '../../runs/times.ts'
import { API_ROUTES } from '../../api/routes.ts'
import { Button } from '../../ui/Button.tsx'
import { ErrorWords } from '../../ui/ErrorNotice.tsx'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { aheadIn } from '../../ui/time.ts'
import { visible } from '../../ui/outside.ts'
import type { Sending } from '../use-send.ts'
import type { Approval } from '../words.ts'

/** What the pages get from `src/pages/Inbox.tsx`. */
export interface InboxPlace {
  area: { id: string; roles: readonly string[] }
  me: { id: string; name: string }
  /** The search of the list from which the person came, with its "?": "back" and "the next one" keep to it. */
  search: string
  /** Opens the next one that waits for the person, with a sentence about the last. `done`: what is not to be opened. */
  goOn(text: string, done: readonly string[]): Promise<void>
}

export function Section({ title, children }: { title: string; children: ReactNode }) {
  const id = useId()
  return (
    <section aria-labelledby={id}>
      <h2 id={id} className="mb-2 text-label-lg font-semibold">
        {title}
      </h2>
      {children}
    </section>
  )
}

const mayOpenRuns = (roles: readonly string[]): boolean => (API_ROUTES['runs.get'].roles as readonly string[]).some((role) => roles.includes(role))

/** The case, with the way to its run for whoever may open it. */
export function CaseLine({ area, run }: Pick<InboxPlace, 'area'> & { run: Approval['run'] }) {
  const { t } = useTexts()
  const key = <bdi className="font-medium break-words">{visible(nameOfRun(run))}</bdi>
  return (
    <p className="break-words">
      {t('inbox.case')}{' '}
      {mayOpenRuns(area.roles) ? (
        <Link to={areaPath(area.id, 'runs', run.id)} className="underline underline-offset-2">
          {key}
        </Link>
      ) : (
        key
      )}
      <PartOf run={run} /> · {run.package}
      {run.isTest && ` · ${t('runs.test')}`}
    </p>
  )
}

/** `Until 27 Dec 2026, 10:02 (in 2 days)` */
export function Until({ until, times, now }: { until: string; times: Times; now: number }) {
  const { t, language } = useTexts()
  const at = Date.parse(until)
  return <time dateTime={until}>{t('inbox.until', { at: times.moment(until), ahead: aheadIn(language, at - now) })}</time>
}

export interface SendingNoticeProps {
  state: Sending
  /** When the page heard last what holds. */
  at: number | null
  /** What was sent: an answer with what the person wrote, or something else, such as a question. */
  sent?: 'answer' | 'other'
  /** What the page knows now of something whose answer got lost: it is there, it is too late for it (with the sentence that says so), or neither. */
  became: 'arrived' | { late: string } | 'nothing'
  /** What to say when it is there, instead of "Your answer arrived." Null: the page says it already. */
  arrived?: string | null
}

/**
 * What became of something that the person sent, when the Runtime did not say it: an error, or a connection that broke. The place around it reads out
 * what comes into it (`role="alert"` or `role="status"`), because it has other sentences too.
 */
export function SendingNotice({ state, at, sent = 'answer', became, arrived }: SendingNoticeProps) {
  const { t } = useTexts()
  if (state.kind === 'error') return <ErrorWords error={state.error} />
  if (state.kind !== 'unsure') return null
  if (!isHeard(at, state.since)) return <Notice kind="bad">{t(sent === 'answer' ? 'inbox.unsure' : 'inbox.unsure.other')}</Notice>
  if (became === 'arrived') return arrived === null ? null : <Notice kind="good">{arrived ?? t('inbox.arrived')}</Notice>
  return <Notice kind="bad">{became === 'nothing' ? t(sent === 'answer' ? 'inbox.notArrived' : 'inbox.notArrived.other') : became.late}</Notice>
}

/** At the end of a page: the next one, and the list. */
export function Ways({ place, id }: { place: InboxPlace; id: string }) {
  const { t } = useTexts()
  const { address } = useConsole()
  return (
    <div className="flex flex-wrap items-center gap-3 border-t border-subtle pt-4">
      <Button onClick={() => void place.goOn('', [id])}>{t('inbox.openNext')}</Button>
      <Button onClick={() => address.go(areaPath(place.area.id, 'inbox') + place.search)}>{t('inbox.toList')}</Button>
    </div>
  )
}
