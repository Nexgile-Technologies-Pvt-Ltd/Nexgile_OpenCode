/**
 * `areas/<area>/starts`: what starts runs, when a schedule comes next, and how many runs wait in a line (docs/agents/starts.md).
 * `starts/<id>`: a person starts one by hand.
 */
import type { Answer } from '../api/client.ts'
import { API_ROUTES } from '../api/routes.ts'
import { StartByHand } from '../starts/pages/StartByHand.tsx'
import { areaPath } from '../state/address.ts'
import { useAnswer, useNow, useTexts } from '../state/console.tsx'
import { LinkButton } from '../ui/Link.tsx'
import { Notice } from '../ui/Notice.tsx'
import { visible } from '../ui/outside.ts'
import { Page } from '../ui/Page.tsx'
import { momentIn } from '../ui/time.ts'
import type { ConsolePageProps } from './index.ts'

type Start = Answer<'starts.list'>['starts'][number]

/** So long a schedule may take to begin, before the page says that something holds it. */
const SOON_MS = 60_000

export const Starts = ({ area, rest: [id] }: ConsolePageProps) => (id === undefined ? <StartsList area={area} /> : <StartByHand key={id} area={area} id={id} />)

function StartsList({ area }: Pick<ConsolePageProps, 'area'>) {
  const { t } = useTexts()
  const known = useAnswer('starts.list', { params: { area: area.id } })
  const mayStart = (API_ROUTES['runs.start'].roles as readonly string[]).some((role) => area.roles.includes(role))
  const workflows = Map.groupBy(known.data?.starts ?? [], (start) => `${start.package}.${start.workflow}`)
  return (
    <Page title={t('starts.title')} known={known}>
      {workflows.size === 0 && <Notice>{t('starts.none')}</Notice>}
      {[...workflows].map(([id, starts]) => (
        <section key={id} aria-labelledby={`starts-${id}`} className="mb-6 max-w-3xl">
          <h2 id={`starts-${id}`} className="mb-2 text-label-lg font-semibold break-words">
            {t('starts.workflow', { workflow: starts[0]!.workflow, package: starts[0]!.package })}
          </h2>
          <ul className="divide-y divide-subtle rounded-lg border bg-paper">
            {starts.map((start) => (
              <OneStart key={start.id} start={start} form={mayStart && start.kind === 'manual' ? areaPath(area.id, 'starts', start.id) : null} />
            ))}
          </ul>
        </section>
      ))}
    </Page>
  )
}

/** `form`: the page where this person starts it. */
function OneStart({ start: { name, title, kind, limit, line, event, schedule }, form }: { start: Start; form: string | null }) {
  const { t, language } = useTexts()
  const limits = [limit.atOnce !== null && t('starts.atOnce', { count: limit.atOnce }), limit.perHour !== null && t('starts.perHour', { count: limit.perHour })].filter((text) => text !== false)
  return (
    <li className="px-4 py-3">
      <h3 className="font-medium break-words">{title ?? name}</h3>
      <p className="text-label">{t(`starts.kind.${kind}`)}</p>
      {schedule && <Times schedule={schedule} />}
      {event && (
        <div className="mt-1 text-label">
          <p>
            {t(`starts.proof.${event.proof}`)} {t('starts.address')}
          </p>
          <code className="font-mono text-mono-ui break-all">{event.address}</code>
          {!event.hasSecret && (
            <div className="mt-2">
              <Notice kind="bad">{t('starts.noSecret')}</Notice>
            </div>
          )}
        </div>
      )}
      {limits.length > 0 && <p className="text-label text-secondary">{t('starts.limit', { limits: limits.join(', ') })}</p>}
      {line && <p className="text-label font-medium">{t('starts.waiting', { count: line.waiting, at: momentIn(language, Date.parse(line.since)) })}</p>}
      {form && (
        <LinkButton to={form} className="mt-2" aria-label={t('starts.start.of', { title: visible(title ?? name) })}>
          {t('starts.start')}
        </LinkButton>
      )}
    </li>
  )
}

/** The times are those of the zone of the schedule, as its file says them. */
function Times({ schedule: { cron, timeZone, isNeverLate, nextAt, lastAt } }: { schedule: NonNullable<Start['schedule']> }) {
  const { t, language } = useTexts()
  const now = useNow()
  const next = nextAt === null ? null : Date.parse(nextAt)
  return (
    <div className="text-label">
      <p>
        <code className="font-mono text-mono-ui">{cron}</code> {t('starts.zone', { zone: timeZone })}
        {isNeverLate && ` · ${t('starts.neverLate')}`}
      </p>
      <p>
        {next === null ? t('starts.noNext') : t(next < now - SOON_MS ? 'starts.held' : 'starts.next', { at: momentIn(language, next, timeZone) })}
        {lastAt !== null && ` · ${t('starts.last', { at: momentIn(language, Date.parse(lastAt), timeZone) })}`}
      </p>
    </div>
  )
}
