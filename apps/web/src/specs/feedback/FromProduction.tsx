/**
 * An alarm that the customer's monitoring sent (BTN-4), on the page of its feedback item: whether it goes on, how often it came and when
 * last with the line of the last hour, what was merged shortly before it began, its service and the parts of the design with that
 * name, its newest words, and the way back into the tool. "Many alarms at once" lists what came.
 *
 * Every word of it came from outside and is shown as text; its link was checked by the server (a plain https address).
 */
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ExternalLink, Siren } from 'lucide-react'
import type { FeedbackAlarm, FeedbackItem } from '@nexgile/platform-client'
import { relativeTime } from '../../cloud/agents/relative-time'
import { formatDateTime, formatList, formatNumber } from '../../format'
import { ShellLink } from '../components/parts'
import { SPECS_HEADING, SPECS_HEADING_ICON, SPECS_LINK_ACTION, SPECS_SECTION } from '../components/specs-styles'
import { feedbackItemPath } from '../paths'
import { ALARM_TOOL_NAMES, closesItself, comesWords, hourPoints, inLastHour, mergedBefore, PART_MINUTES } from './alarm-model'

const ROW = { width: 56, height: 14, room: 1.5 }

/** The small line of the last hour in a list. Nothing when nothing came: then the words say when it last did. */
export function HourLine({ lastHour }: { lastHour: readonly number[] }) {
  const { t } = useTranslation()
  const count = inLastHour(lastHour)
  if (count === 0) return null
  const points = hourPoints(lastHour, ROW.width, ROW.height, ROW.room)
  return (
    <svg width={ROW.width} height={ROW.height} viewBox={`0 0 ${ROW.width} ${ROW.height}`} role="img" aria-label={t('specs.feedback.alarm.inLastHour', { count, n: formatNumber(count) })} className="inline-block shrink-0 align-[-0.125em] text-accent rtl:-scale-x-100" data-alarm-hour={count}>
      <polyline points={points.map((p) => `${p.x},${p.y}`).join(' ')} fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  )
}

const CHART = { width: 360, height: 56, room: 5 }

/** The last hour as its own part of the item, while something came in it: the line, each five minutes under the pointer, and the same as a table for screen readers. */
function LastHour({ lastHour }: { lastHour: readonly number[] }) {
  const { t } = useTranslation()
  const [at, setAt] = useState<number | null>(null)
  const count = inLastHour(lastHour)
  if (count === 0) return null
  const points = hourPoints(lastHour, CHART.width, CHART.height, CHART.room)
  const partWords = (i: number) => {
    const to = (lastHour.length - 1 - i) * PART_MINUTES
    return to === 0 ? t('specs.feedback.alarm.lastPart', { minutes: PART_MINUTES }) : t('specs.feedback.alarm.part', { from: to + PART_MINUTES, to })
  }
  const shown = at ?? lastHour.length - 1
  const line = points.map((p) => `${p.x},${p.y}`).join(' ')
  const base = CHART.height - CHART.room
  return (
    <figure className="flex w-full max-w-sm min-w-0 flex-col gap-1" data-alarm-hour={count}>
      <figcaption className="flex min-w-0 flex-wrap justify-between gap-x-3 text-label-sm">
        <span>{t('specs.feedback.alarm.inLastHour', { count, n: formatNumber(count) })}</span>
        {at !== null && <span className="text-secondary" data-alarm-part={at}>{t('specs.feedback.alarm.inPart', { part: partWords(at), n: formatNumber(lastHour[at]!) })}</span>}
      </figcaption>
      <div aria-hidden="true">
        <svg viewBox={`0 0 ${CHART.width} ${CHART.height}`} className="block h-auto w-full text-accent rtl:-scale-x-100" onPointerLeave={(event) => event.pointerType !== 'touch' && setAt(null)}>
          <line x1={CHART.room} x2={CHART.width - CHART.room} y1={base} y2={base} className="stroke-border" strokeWidth="1" />
          <polygon points={`${points[0]!.x},${base} ${line} ${points.at(-1)!.x},${base}`} fill="currentColor" opacity="0.1" />
          <polyline points={line} fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
          <circle cx={points[shown]!.x} cy={points[shown]!.y} r="4" fill="currentColor" className="stroke-raised" strokeWidth="2" />
          {/* a finger or a pointer needs more than the line; what a finger chose stays when it is lifted */}
          {points.map((p, i) => <rect key={i} x={p.x - CHART.width / lastHour.length / 2} y="0" width={CHART.width / lastHour.length} height={CHART.height} fill="transparent" onPointerEnter={() => setAt(i)} onPointerDown={() => setAt(i)} data-alarm-hour-part={i} />)}
        </svg>
        <div className="flex justify-between gap-2 text-caption text-secondary">
          <span>{t('specs.feedback.alarm.hourAgo')}</span>
          <span>{t('specs.feedback.alarm.now')}</span>
        </div>
      </div>
      <div className="sr-only">
        <table>
          <caption>{t('specs.feedback.alarm.hourTable')}</caption>
          <thead><tr><th scope="col">{t('specs.feedback.alarm.when')}</th><th scope="col">{t('specs.feedback.alarm.howOften')}</th></tr></thead>
          <tbody>{lastHour.map((n, i) => <tr key={i}><th scope="row">{partWords(i)}</th><td>{formatNumber(n)}</td></tr>)}</tbody>
        </table>
      </div>
    </figure>
  )
}

function StateChip({ state }: { state: FeedbackAlarm['state'] }) {
  const { t } = useTranslation()
  return <span className={`inline-flex w-fit shrink-0 items-center rounded-full px-2 py-0.5 text-label-sm ${state === 'firing' ? 'bg-info-tint text-info' : 'bg-success-tint text-success'}`} data-alarm-state={state}>{t(state === 'firing' ? 'specs.feedback.alarm.goesOn' : 'specs.feedback.alarm.over')}</span>
}

/** When it began, and after which merge: the first thing to look at, and no more than that. */
function Beginning({ alarm }: { alarm: FeedbackAlarm }) {
  const { t } = useTranslation()
  const { merges, service } = alarm
  return (
    <div className="flex min-w-0 flex-col gap-1.5 text-label-sm" data-alarm-began="">
      <p>{t(alarm.resolvedAt ? 'specs.feedback.alarm.beganAndOver' : 'specs.feedback.alarm.began', { when: formatDateTime(alarm.beganAt), over: alarm.resolvedAt ? formatDateTime(alarm.resolvedAt) : '' })}</p>
      {merges && merges.length > 0 && (
        <>
          <ul className="flex min-w-0 flex-col divide-y divide-border rounded-md border border-border" aria-label={t('specs.feedback.alarm.mergedBefore')}>
            {merges.map((merge) => {
              const words = mergedBefore(merge)
              const sentence = t(words.key, words.values)
              return (
                <li key={`${merge.repository}#${merge.number}`} className="flex min-w-0 flex-col gap-0.5 px-3 py-2" data-alarm-merge={merge.number}>
                  {merge.url ? <a href={merge.url} target="_blank" rel="noreferrer noopener nofollow" className="w-fit font-medium underline underline-offset-2">{sentence}</a> : <span className="font-medium">{sentence}</span>}
                  <span className="wrap-anywhere text-secondary" dir="auto">{merge.title ? `${merge.title}, ${merge.repository}` : merge.repository}</span>
                </li>
              )
            })}
          </ul>
          <p className="text-secondary">{t('specs.feedback.alarm.notWhy')}</p>
        </>
      )}
      {merges?.length === 0 && service && <p className="text-secondary" data-alarm-no-merge="">{t('specs.feedback.alarm.noMerge', { service })}</p>}
    </div>
  )
}

function Many({ many, now }: { many: NonNullable<FeedbackAlarm['many']>; now: number }) {
  const { t, i18n } = useTranslation()
  return (
    <div className="flex min-w-0 flex-col gap-1.5" data-alarm-many={many.alarms.length + many.more}>
      <h4 id="alarm-many" className="text-label-sm font-medium">{t('specs.feedback.alarm.many')}</h4>
      <ul aria-labelledby="alarm-many" className="flex max-h-96 min-w-0 flex-col divide-y divide-border overflow-y-auto rounded-md border border-border" tabIndex={0}>
        {many.alarms.map((alarm, i) => (
          <li key={i} className="flex min-w-0 flex-col gap-0.5 px-3 py-2 text-label-sm">
            <span className="wrap-anywhere" dir="auto">{alarm.title}</span>
            <span className="text-secondary">{alarm.state === 'resolved' ? t('specs.feedback.alarm.listedOver', { comes: comesWords(alarm, now, i18n.language, t) }) : comesWords(alarm, now, i18n.language, t)}</span>
          </li>
        ))}
      </ul>
      {many.more > 0 && <p className="text-label-sm text-secondary">{t('specs.feedback.alarm.manyMore', { count: many.more, n: formatNumber(many.more) })}</p>}
    </div>
  )
}

export function FromProduction({ item, orgSlug, projectKey, now }: { item: FeedbackItem; orgSlug: string; projectKey: string; now: number }) {
  const { t, i18n } = useTranslation()
  const { alarm } = item
  if (!alarm) return null
  const tool = ALARM_TOOL_NAMES[alarm.tool]
  const rows: Array<[name: string, label: string, value: ReactNode]> = [
    ['service', t('specs.feedback.alarm.service'), alarm.service],
    ['parts', t('specs.feedback.alarm.parts'), alarm.parts.length > 0 ? formatList(alarm.parts.map((p) => p.name)) : null],
    ['environment', t('specs.feedback.alarm.environment'), alarm.environment],
    ['severity', t('specs.feedback.alarm.severity'), alarm.severity],
    ['tool', t('specs.feedback.alarm.sentBy'), tool ?? t('specs.feedback.alarm.ownTool')],
  ]
  return (
    <section className={SPECS_SECTION} aria-label={t('specs.feedback.alarm.title')} data-feedback-section="alarm">
      <h3 className={SPECS_HEADING}><Siren aria-hidden="true" className={SPECS_HEADING_ICON} />{t('specs.feedback.alarm.title')}</h3>
      <div className="flex min-w-0 flex-wrap items-center gap-2 text-label">
        <StateChip state={alarm.state} />
        <span title={formatDateTime(item.lastAt)} data-alarm-comes={item.times}>{item.times > 1 ? comesWords(item, now, i18n.language, t) : t('specs.feedback.alarm.once', { when: relativeTime(item.lastAt, now, i18n.language) ?? item.lastAt })}</span>
      </div>
      <LastHour lastHour={alarm.lastHour} />
      {closesItself(item) && <p className="text-label-sm text-secondary" data-alarm-closes="">{t('specs.feedback.alarm.closesItself')}</p>}
      <Beginning alarm={alarm} />
      {alarm.many && <Many many={alarm.many} now={now} />}
      {!alarm.many && (
        <dl className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-label-sm">
          {rows.filter(([, , value]) => value !== null).map(([name, label, value]) => (
            <div key={name} className="contents" data-alarm-fact={name}>
              <dt className="text-foreground/70">{label}</dt>
              <dd className="min-w-0 break-words [overflow-wrap:anywhere]" dir="auto">{value}</dd>
            </div>
          ))}
        </dl>
      )}
      {alarm.text && (
        <div className="flex min-w-0 flex-col gap-1.5" data-alarm-text="">
          <h4 className="text-label-sm font-medium">{t('specs.feedback.alarm.newestWords')}</h4>
          <p className="max-h-60 overflow-y-auto whitespace-pre-wrap rounded-md border border-border px-3 py-2 text-label-sm [overflow-wrap:anywhere]" dir="auto" tabIndex={0}>{alarm.text}</p>
        </div>
      )}
      {(alarm.link || alarm.follows) && (
        <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 text-label-sm">
          {alarm.link && <a href={alarm.link} target="_blank" rel="noreferrer noopener nofollow" className={`${SPECS_LINK_ACTION} inline-flex items-center gap-1.5 pointer-coarse:min-h-11`} data-alarm-link=""><ExternalLink aria-hidden="true" className="size-4" />{tool ? t('specs.feedback.alarm.open', { tool }) : t('specs.feedback.alarm.openOwn')}</a>}
          {alarm.follows && <span data-alarm-follows="">{t('specs.feedback.alarm.follows')} <ShellLink href={feedbackItemPath(orgSlug, projectKey, alarm.follows.key)} className="font-mono underline underline-offset-2">{alarm.follows.key}</ShellLink></span>}
        </div>
      )}
    </section>
  )
}
