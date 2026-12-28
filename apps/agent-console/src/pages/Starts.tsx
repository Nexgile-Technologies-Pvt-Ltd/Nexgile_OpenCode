/**
 * `areas/<area>/starts`: what starts runs, when a schedule comes next, and how many runs wait in a line (docs/agents/starts.md). The address
 * has the search in it.
 * `starts/<id>`: a person starts one by hand.
 */
import type { Answer } from '../api/client.ts'
import { roleName } from '../inbox/words.ts'
import { StartByHand } from '../starts/pages/StartByHand.tsx'
import { areaPath } from '../state/address.ts'
import { useAnswer, useConsole, useNow, usePlace, useTexts } from '../state/console.tsx'
import { FIELD } from '../ui/field.ts'
import { LinkButton } from '../ui/Link.tsx'
import { ListField, ListForm, useIsLong } from '../ui/ListForm.tsx'
import { Notice } from '../ui/Notice.tsx'
import { visible } from '../ui/outside.ts'
import { Page } from '../ui/Page.tsx'
import { momentIn } from '../ui/time.ts'
import { seesAllRuns, type ConsolePageProps } from './index.ts'

type Start = Answer<'starts.list'>['starts'][number]

/** So long a schedule may take to begin, before the page says that something holds it. */
const SOON_MS = 60_000

/** More than these do not stand on one screen, so the page has a search for them. */
const FEW = 10

const hasWords = ({ workflow, workflowTitle, package: from, name, title, app }: Start, search: string): boolean =>
  [workflow, workflowTitle, from, name, title, app?.system, app?.what?.en, app?.what?.de].some((text) => text?.toLowerCase().includes(search.toLowerCase()))

export const Starts = ({ area, rest: [id] }: ConsolePageProps) => (id === undefined ? <StartsList area={area} /> : <StartByHand key={id} area={area} id={id} />)

function StartsList({ area }: Pick<ConsolePageProps, 'area'>) {
  const { t } = useTexts()
  const { address } = useConsole()
  usePlace()
  const search = address.query().get('search')?.trim() ?? ''
  const known = useAnswer('starts.list', { params: { area: area.id } })
  const seesAll = seesAllRuns(area.roles)
  const all = known.data?.starts ?? []
  const isLong = useIsLong(search !== '' || all.length > FEW)
  const found = all.filter((start) => hasWords(start, search))
  const workflows = Map.groupBy(found, (start) => `${start.package}.${start.workflow}`)
  const nothing = t(all.length > 0 ? 'starts.nothing' : seesAll ? 'starts.none' : 'starts.none.open')
  return (
    <Page title={t('starts.title')} known={known}>
      {isLong && (
        <ListForm
          values={{ search }}
          from=""
          found={known.data ? { count: found.length, hasMore: false, nothing } : null}
          send={t('runs.list.find')}
          onSend={({ search = '' }) => address.go(areaPath(area.id, 'starts') + (search && `?${new URLSearchParams({ search })}`))}
          className="max-w-3xl"
        >
          <ListField label={t('starts.search')} className="min-w-0 flex-1 basis-64">
            <input name="search" type="search" maxLength={200} className={FIELD} />
          </ListField>
        </ListForm>
      )}
      {found.length === 0 && <Notice>{nothing}</Notice>}
      {[...workflows].map(([id, starts]) => (
        <section key={id} aria-labelledby={`starts-${id}`} className="mb-6 max-w-3xl">
          <h2 id={`starts-${id}`} className="mb-2 text-label-lg font-semibold break-words">
            {t('starts.workflow', { workflow: visible(starts[0]!.workflowTitle ?? starts[0]!.workflow), package: starts[0]!.package })}
          </h2>
          <ul className="divide-y divide-subtle rounded-lg border bg-paper">
            {starts.map((start) => (
              <OneStart key={start.id} start={start} form={start.isForYou ? areaPath(area.id, 'starts', start.id) : null} seesAll={seesAll} />
            ))}
          </ul>
        </section>
      ))}
    </Page>
  )
}

/** `form`: the page where this person starts it. */
function OneStart({ start: { name, title, kind, openTo, limit, line, app, event, schedule }, form, seesAll }: { start: Start; form: string | null; seesAll: boolean }) {
  const texts = useTexts()
  const { t, language } = texts
  const limits = [limit.atOnce !== null && t('starts.atOnce', { count: limit.atOnce }), limit.perHour !== null && t('starts.perHour', { count: limit.perHour })].filter((text) => text !== false)
  return (
    <li className="px-4 py-3">
      <h3 className="font-medium break-words">{title ?? name}</h3>
      <p className="text-label">{t(`starts.kind.${kind}`)}</p>
      {seesAll && openTo.length > 0 && <p className="text-label">{t('starts.openTo', { roles: new Intl.ListFormat(language, { type: 'disjunction' }).format(openTo.map((role) => roleName(texts, role))) })}</p>}
      {schedule && <Times schedule={schedule} />}
      {app && <InApp app={app} />}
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

const PROBLEMS = { no_secret: 'starts.app.problem.no_secret', sign_in_needed: 'starts.app.problem.sign_in_needed', right_missing: 'starts.app.problem.right_missing', release_revoked: 'starts.app.problem.release_revoked' } as const

/** What has to happen in a ready connection, how the Runtime hears of it, and what holds that up. */
function InApp({ app: { connection, system, start, what, everySeconds, askedAt, eventAt, problem, events } }: { app: NonNullable<Start['app']> }) {
  const { t, language } = useTexts()
  const at = (time: string) => momentIn(language, Date.parse(time))
  const known = problem && Object.hasOwn(PROBLEMS, problem.code) ? PROBLEMS[problem.code as keyof typeof PROBLEMS] : 'starts.app.problem.other'
  return (
    <div className="text-label">
      <p className="break-words">{what ? t('starts.app.what', { system, what: what[language], connection }) : t('starts.app.unknown', { system, start, connection })}</p>
      <p>
        {t('starts.app.every', { system, count: Math.max(1, Math.round(everySeconds / 60)) })} {askedAt === null ? t('starts.app.notAsked') : t('starts.app.asked', { at: at(askedAt) })}
      </p>
      {problem && (
        <div className="mt-2">
          <Notice kind="bad">{t(known, { system, reason: visible(problem.message) })}</Notice>
        </div>
      )}
      {events && (
        <div className="mt-1">
          <p>{t('starts.app.events', { system })}</p>
          <code className="font-mono text-mono-ui break-all">{events.address}</code>
          <p>
            <a href={events.page} target="_blank" rel="noreferrer" className="underline underline-offset-2">
              {t('starts.app.page', { system })}
            </a>
            {eventAt !== null && ` · ${t('starts.app.event', { system, at: at(eventAt) })}`}
          </p>
          {!events.hasSecret && (
            <div className="mt-2">
              <Notice>{t('starts.app.noSecret')}</Notice>
            </div>
          )}
        </div>
      )}
    </div>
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
