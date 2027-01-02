/**
 * AUT-6 (docs/cloud/alerts-and-incidents.md): on the page of an alarm, what an agent found out about it: the incidents that it belongs or belonged to, each with its
 * most likely cause and a way to its report. Nothing as long as nobody looks into alarms here. What an agent wrote is shown as text.
 */
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { SearchCheck } from 'lucide-react'
import type { IncidentRow, PlatformClient } from '@nexgile/platform-client'
import { written } from '@nexgile/agent-spec/signs'
import { relativeTime } from '../../cloud/agents/relative-time'
import { incidentPath, incidentsPath } from '../../cloud/incident-paths'
import { formatDateTime, formatNumber } from '../../format'
import { useFlagOffByDefault } from '../../shell/flags'
import { ShellLink } from '../components/parts'
import { SPECS_HEADING, SPECS_HEADING_ICON, SPECS_LINK_ACTION, SPECS_SECTION } from '../components/specs-styles'

/** The newest ones: the page of the incidents has all. */
const SHOWN = 3

export function wordsOf(t: (key: string, values?: Record<string, unknown>) => string, { state, found, cause }: Pick<IncidentRow, 'state' | 'found' | 'cause'>): string {
  if (found && cause) return t('specs.feedback.alarm.incident.mostLikely', { cause: written(cause) })
  if (found === false) return t('specs.feedback.alarm.incident.notKnown')
  if (state === 'not_looked') return t('specs.feedback.alarm.incident.notLooked')
  if (state === 'failed') return t('specs.feedback.alarm.incident.failed')
  return t('specs.feedback.alarm.incident.looks')
}

export function AlarmIncidents({ client, orgId, orgSlug, itemId, seen, now }: { client: Pick<PlatformClient, 'call'>; orgId: string; orgSlug: string; itemId: string; /** Changes when the alarm was read again. */ seen: string; now: number }) {
  const { t, i18n } = useTranslation()
  const isOn = useFlagOffByDefault('cloud.incident_agent', orgId) === 'on'
  const [read, setRead] = useState<{ itemId: string; rows: readonly IncidentRow[]; total: number } | null>(null)
  useEffect(() => {
    if (!isOn) return
    const stop = new AbortController()
    client.call('incidents.list', { params: { orgId }, query: { item: itemId, limit: SHOWN } }, { signal: stop.signal })
      // it stands beside the alarm: when it does not come, the page of the alarm is whole without it
      .then(({ items, total }) => { if (!stop.signal.aborted) setRead({ itemId, rows: items, total }) }, () => {})
    return () => stop.abort()
  }, [isOn, client, orgId, itemId, seen])
  const rows = isOn && read?.itemId === itemId ? read.rows : []
  if (rows.length === 0) return null
  const more = read!.total - rows.length
  return (
    <section className={SPECS_SECTION} aria-label={t('specs.feedback.alarm.incident.title')} data-feedback-section="incidents">
      <h3 className={SPECS_HEADING}><SearchCheck aria-hidden="true" className={SPECS_HEADING_ICON} />{t('specs.feedback.alarm.incident.title')}</h3>
      <ul role="list" className="flex min-w-0 flex-col divide-y divide-border">
        {rows.map((row) => (
          <li key={row.id} className="flex min-w-0 flex-col gap-0.5 py-2 text-label-sm" data-alarm-incident={row.number}>
            <span className="min-w-0 text-label font-medium wrap-anywhere"><bdi>{written(row.title)}</bdi></span>
            <span className="min-w-0 wrap-anywhere" dir="auto">{wordsOf(t, row)}</span>
            <span className="flex flex-wrap items-center gap-x-3 text-secondary">
              <time dateTime={row.beganAt} title={formatDateTime(row.beganAt)}>{relativeTime(row.beganAt, now, i18n.language) ?? formatDateTime(row.beganAt)}</time>
              <ShellLink href={incidentPath(orgSlug, row.id)} className={`${SPECS_LINK_ACTION} pointer-coarse:min-h-11 inline-flex items-center`} data-open-incident="">{t('specs.feedback.alarm.incident.open', { number: row.number })}</ShellLink>
            </span>
          </li>
        ))}
        {more > 0 && (
          <li className="py-2 text-label-sm">
            <ShellLink href={incidentsPath(orgSlug)} className={`${SPECS_LINK_ACTION} pointer-coarse:min-h-11 inline-flex items-center`} data-alarm-incidents-more={more}>{t('common.andMore', { count: more, formatted: formatNumber(more) })}</ShellLink>
          </li>
        )}
      </ul>
    </section>
  )
}
