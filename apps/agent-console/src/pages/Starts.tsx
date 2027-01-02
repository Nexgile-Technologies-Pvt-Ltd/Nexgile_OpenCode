/**
 * `areas/<area>/starts`: what starts runs, when a schedule comes next, and how many runs wait in a line (docs/agents/starts.md). The address
 * has the search in it.
 * `starts/<id>`: a person starts one by hand.
 * `starts/<id>/table`: they start a run for each line of a table, and `starts/lists` has the lists of them (`src/start-lists`).
 * In an area that looks after its schedules or its addresses for events, each way has a page of its own: `starts` by hand, `starts/clock` (`src/schedules`) and
 * `starts/systems` (`src/event-addresses`).
 */
import { lookedFor } from '@nexgile/agent-spec/signs'
import type { ReactNode } from 'react'
import type { Answer } from '../api/client.ts'
import { withLateTexts } from '../i18n/index.ts'
import { roleName } from '../ui/role-name.ts'
import { READY_CODE } from '../ready-code/page.ts'
import { CODE, codeOfStart, mayUseCode, startIn } from '../ready-code/place.ts'
import { NoSuchPage } from '../shell/NoSuchPage.tsx'
import { OpenPage } from '../shell/OpenPage.tsx'
import { LISTS, listsPath, TABLE } from '../start-lists/paths.ts'
import { areaPath } from '../state/address.ts'
import { type Shown, useAnswer, useConsole, useNow, usePlace, useTexts } from '../state/console.tsx'
import { FIELD } from '../ui/field.ts'
import { Link, LinkButton } from '../ui/Link.tsx'
import { ListField, ListForm, useIsLong } from '../ui/ListForm.tsx'
import { Notice } from '../ui/Notice.tsx'
import { visible } from '../ui/outside.ts'
import { KnownPart, Page } from '../ui/Page.tsx'
import { Tabs } from '../ui/Tabs.tsx'
import { momentIn } from '../ui/time.ts'
import { isHere, seesAllRuns, type AreaOfMe, type ConsolePageProps } from './index.ts'

/** Whoever looks for something in the list needs no form yet, and whoever starts by hand needs none of the other two. */
const BY_HAND = { path: 'starts/by-hand', load: async () => (await withLateTexts(import('../starts/pages/StartByHand.tsx'), 'files', 'files.password', 'inbox.field', 'runs.budget', 'sending', 'starts', 'starts.form', 'starts.refused', 'unsure')).StartByHand }
const CHOICES = { path: 'starts/choices', load: async () => (await withLateTexts(import('../choices/pages/BesideStart.tsx'), 'alerts', 'changes', 'choices', 'connect.kind', 'setting')).ChoicesBesideStart }
const CLOCK = { path: 'starts/clock', load: async () => (await withLateTexts(import('../schedules/pages/ByClock.tsx'), 'chosen', 'runs.budget', 'runs.list', 'schedules', 'schedules.call', 'schedules.calls', 'starts', 'starts.form', 'starts.refused', 'tries', 'tries.why')).ByClock }
/** What waits because one sender has sent so much. Most areas have none of it. */
const FROM_ONE = { path: 'starts/from-one', load: async () => (await withLateTexts(import('../starts/pages/FromOne.tsx'), 'files', 'inbox.files', 'inbox.values', 'runs.brought', 'starts.sender')).FromOne }
const OF_TABLE = { path: 'starts/table', load: async () => (await withLateTexts(import('../start-lists/OfTable.tsx'), 'inbox.field', 'lists', 'runs.budget', 'starts', 'starts.form', 'starts.refused', 'unsure')).OfTable }
const ALL_LISTS = { path: 'starts/lists', load: async () => (await withLateTexts(import('../start-lists/StartLists.tsx'), 'lists')).StartLists }
const ONE_LIST = { path: 'starts/list', load: async () => (await withLateTexts(import('../start-lists/StartListPage.tsx'), 'inbox.field', 'lists', 'starts', 'starts.refused')).StartListPage }
const SYSTEMS = { path: 'starts/systems', load: async () => (await withLateTexts(import('../event-addresses/pages/BySystems.tsx'), 'addresses', 'changes', 'chosen', 'inbox.field', 'runs.list', 'schedules', 'setting', 'starts', 'starts.form', 'unsure')).BySystems }

type Start = Answer<'starts.list'>['starts'][number]

/** Who looks after connections sees where each choice leads, in a table of its own. */
const SEE_CHOICES: readonly string[] = ['operator', 'builder', 'auditor', 'administrator']

/** So long a schedule may take to begin, before the page says that something holds it. */
const SOON_MS = 60_000

/** More than these do not stand on one screen, so the page has a search for them. */
const FEW = 10

const hasWords = ({ workflow, workflowTitle, package: from, name, title, app }: Start, search: string): boolean =>
  [workflow, workflowTitle, from, name, title, app?.system, app?.what?.en, app?.what?.de].some((text) => lookedFor(text ?? '').includes(lookedFor(search)))

/** What each page has. `all`: the area has one page for them, as before it looked after any of them. */
const KINDS = { all: null, hand: ['manual'], clock: ['schedule'], systems: ['api', 'app', 'event'], others: ['api', 'app'] } as const satisfies Record<string, ReadonlyArray<Start['kind']> | null>
type Kinds = keyof typeof KINDS

export function Starts({ area, me, rest }: ConsolePageProps) {
  const [id, part] = rest
  const { t } = useTexts()
  const start = id !== undefined && part === CODE ? startIn(id) : null
  if (start) {
    if (!mayUseCode(area)) return <NoSuchPage />
    const { package: name, workflow, trigger } = start
    return (
      <OpenPage
        page={READY_CODE} key={`${id}/${CODE}`} area={area} me={me} of={{ kind: 'workflow' as const, package: name, name: workflow }} trigger={trigger} here={codeOfStart(area.id, id!)}
        back={trigger === null ? { to: areaPath(area.id, 'starts'), words: t('starts.title') } : { to: areaPath(area.id, 'starts', id!) }}
      />
    )
  }
  // no start has the name `lists`: that of each has two dots in it
  if (isHere({ feature: 'start_lists' }, area) && (id === LISTS || (id !== undefined && part === TABLE))) {
    const page = id !== LISTS ? OF_TABLE : part === undefined ? ALL_LISTS : ONE_LIST
    return <OpenPage key={`${area.id}/${rest.join('/')}`} page={page} area={area} me={me} rest={rest} />
  }
  const seesAll = seesAllRuns(area.roles)
  const hasClock = seesAll && isHere({ feature: 'schedules' }, area)
  const hasAddresses = seesAll && isHere({ feature: 'event_addresses' }, area)
  // no start has one of these names: that of each has two dots in it
  if (id === undefined || id === 'clock' || id === 'systems') {
    if (!hasClock && !hasAddresses) return <StartsList area={area} shown="all" />
    const shown = id ?? 'hand'
    const own = { area, me, tabs: <StartTabs area={area} shown={shown} /> }
    if (shown === 'clock' && hasClock) return <OpenPage page={CLOCK} key={area.id} {...own} />
    if (shown === 'systems' && hasAddresses) return <OpenPage page={SYSTEMS} key={area.id} {...own} tabs={<>{own.tabs}<HeldEvents area={area} /></>} others={<OtherWays area={area} />} />
    return <StartsList key={shown} area={area} shown={shown} />
  }
  const tables = !area.roles.some((role) => SEE_CHOICES.includes(role)) ? undefined : ({ package: from, connections }: Answer<'starts.form'>, refresh: () => void) => <OpenPage page={CHOICES} area={area} me={me} from={from} connections={connections} refresh={refresh} />
  return <OpenPage key={id} page={BY_HAND} area={area} id={id} tables={tables} />
}

const TABS = [['hand', []], ['clock', ['clock']], ['systems', ['systems']]] as const
function StartTabs({ area, shown }: { area: AreaOfMe; shown: (typeof TABS)[number][0] }) {
  const { t } = useTexts()
  return <Tabs label={t('starts.tabs')} tabs={TABS.map(([id, path]) => ({ to: areaPath(area.id, 'starts', ...path), name: t(`starts.tab.${id}`), isShown: id === shown }))} />
}

function StartsList({ area, shown }: Pick<ConsolePageProps, 'area'> & { shown: Exclude<Kinds, 'others'> }) {
  const { t } = useTexts()
  const { address } = useConsole()
  usePlace()
  const search = address.query().get('search')?.trim() ?? ''
  const known = useAnswer('starts.list', { params: { area: area.id } })
  const seesAll = seesAllRuns(area.roles)
  const kinds: ReadonlyArray<Start['kind']> | null = KINDS[shown]
  const all = known.data?.starts.filter(({ kind }) => kinds?.includes(kind) ?? true) ?? []
  const isLong = useIsLong(search !== '' || all.length > FEW)
  const found = all.filter((start) => hasWords(start, search))
  const nothing = t(all.length > 0 ? 'starts.nothing' : shown !== 'all' ? `starts.none.${shown}` : seesAll ? 'starts.none' : 'starts.none.open')
  const path = shown === 'systems' || shown === 'clock' ? areaPath(area.id, 'starts', shown) : areaPath(area.id, 'starts')
  return (
    <Page title={t('starts.title')} actions={shown !== 'clock' && shown !== 'systems' && isHere({ feature: 'start_lists' }, area) && <LinkButton to={listsPath(area.id)}>{t('starts.lists')}</LinkButton>}>
      {shown !== 'all' && <StartTabs area={area} shown={shown} />}
      <KnownPart known={known}>
        {isLong && (
          <ListForm
            values={{ search }}
            from=""
            found={known.data ? { count: found.length, hasMore: false, nothing } : null}
            send={t('runs.list.find')}
            onSend={({ search = '' }) => address.go(path + (search && `?${new URLSearchParams({ search })}`))}
            className="max-w-3xl"
          >
            <ListField label={t('starts.search')} className="min-w-0 flex-1 basis-64">
              <input name="search" type="search" maxLength={200} className={FIELD} />
            </ListField>
          </ListForm>
        )}
        {found.length === 0 && <Notice>{nothing}</Notice>}
        <ByWorkflow area={area} starts={found} known={known} />
      </KnownPart>
    </Page>
  )
}

/** Beside the addresses for events: what other systems start with an access key, or in a ready connection. Nothing where there is none of it. */
function OtherWays({ area }: Pick<ConsolePageProps, 'area'>): ReactNode {
  const { t } = useTexts()
  const { address } = useConsole()
  usePlace()
  const search = address.query().get('search')?.trim() ?? ''
  const known = useAnswer('starts.list', { params: { area: area.id } })
  const found = known.data?.starts.filter((start) => (KINDS.others as readonly string[]).includes(start.kind) && hasWords(start, search)) ?? []
  return found.length > 0 && (
    <section aria-labelledby="other-ways" className="border-t pt-4">
      <h2 id="other-ways" className="mb-3 text-title">
        {t('addresses.others')}
      </h2>
      <ByWorkflow area={area} starts={found} known={known} level={3} />
    </section>
  )
}

type KnownStarts = Shown<Answer<'starts.list'>>

/** What waits at this start because one sender has sent so much. */
const Held = ({ area, start: { id, held }, known }: Pick<ConsolePageProps, 'area'> & { start: Start; known: KnownStarts }): ReactNode =>
  held.length > 0 && <OpenPage page={FROM_ONE} isQuiet area={area.id} id={id} held={held} mayDecide={area.roles.includes('operator')} at={known.at} refresh={() => void known.refresh()} />

/** The same above the addresses for events, whose list knows nothing of it. */
function HeldEvents({ area }: Pick<ConsolePageProps, 'area'>): ReactNode {
  const known = useAnswer('starts.list', { params: { area: area.id } })
  return known.data?.starts.filter(({ kind, held }) => kind === 'event' && held.length > 0).map((start) => (
    <section key={start.id} aria-labelledby={`held-${start.id}`} className="mb-4 max-w-3xl">
      <h2 id={`held-${start.id}`} className="text-label-lg font-semibold break-words">
        {visible(start.title ?? start.name)}
      </h2>
      <Held area={area} start={start} known={known} />
    </section>
  ))
}

function ByWorkflow({ area, starts, known, level = 2 }: Pick<ConsolePageProps, 'area'> & { starts: readonly Start[]; known: KnownStarts; level?: 2 | 3 }) {
  const { t } = useTexts()
  const Heading = `h${level}` as const
  return [...Map.groupBy(starts, (start) => `${start.package}.${start.workflow}`)].map(([id, starts]) => (
    <section key={id} aria-labelledby={`starts-${id}`} className="mb-6 max-w-3xl">
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <Heading id={`starts-${id}`} className="min-w-0 text-label-lg font-semibold break-words">
          {t('starts.workflow', { workflow: visible(starts[0]!.workflowTitle ?? starts[0]!.workflow), package: starts[0]!.package })}
        </Heading>
        {mayUseCode(area) && (
          <Link to={codeOfStart(area.id, id)} aria-label={t('starts.code.of', { workflow: visible(starts[0]!.workflowTitle ?? starts[0]!.workflow) })} className="inline-flex min-h-6 items-center text-label underline underline-offset-2 pointer-coarse:min-h-11">
            {t('starts.code')}
          </Link>
        )}
      </div>
      <ul className="divide-y divide-subtle rounded-lg border bg-paper">
        {starts.map((start) => (
          <OneStart key={start.id} start={start} form={start.isForYou ? areaPath(area.id, 'starts', start.id) : null} seesAll={seesAllRuns(area.roles)} level={level} held={<Held area={area} start={start} known={known} />} />
        ))}
      </ul>
    </section>
  ))
}

/** Who starts by hand whatever a package says. The Runtime decides it (`isForYou`), and this only says it. */
const MAY_START = ['operator', 'builder'] as const

/** `form`: the page where this person starts it. */
function OneStart({ start: { name, title, kind, openTo, limit, line, app, event, schedule, thanks }, form, seesAll, level, held }: { start: Start; form: string | null; seesAll: boolean; /** Of the heading above it. */ level: 2 | 3; held: ReactNode }) {
  const Heading = level === 2 ? 'h3' : 'h4'
  const texts = useTexts()
  const { t, language } = texts
  const anyOf = (roles: readonly string[]): string => new Intl.ListFormat(language, { type: 'disjunction' }).format([...new Set(roles)].map((role) => roleName(texts, role)))
  /** Somebody sees it who may not start it, such as an approver. */
  const isForOthers = kind === 'manual' && form === null
  const limits = [limit.atOnce !== null && t('starts.atOnce', { count: limit.atOnce }), limit.perHour !== null && t('starts.perHour', { count: limit.perHour }), limit.perSender !== null && t('starts.perSender', { count: limit.perSender })].filter((text) => text !== false)
  return (
    <li className="px-4 py-3">
      <Heading className="font-medium break-words">{title ?? name}</Heading>
      <p className="text-label">{t(`starts.kind.${kind}`)}</p>
      {seesAll && openTo.length > 0 && !isForOthers && <p className="text-label">{t('starts.openTo', { roles: anyOf(openTo) })}</p>}
      {isForOthers && <p className="text-label">{t('starts.notForYou', { roles: anyOf([...MAY_START, ...openTo]) })}</p>}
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
      {thanks && (
        <p data-only-thanks={thanks.letters} className="mt-1 text-label text-secondary">
          {thanks.lastAt === null ? t('starts.thanks.none') : t('starts.thanks.some', { count: thanks.letters, at: momentIn(language, Date.parse(thanks.lastAt)) })}
        </p>
      )}
      {line && <p className="text-label font-medium">{t('starts.waiting', { count: line.waiting, at: momentIn(language, Date.parse(line.since)) })}</p>}
      {held}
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
          <p>{t(events.page === null ? 'starts.app.tells' : 'starts.app.events', { system })}</p>
          <code className="font-mono text-mono-ui break-all">{events.address}</code>
          <p>
            {events.page !== null && (
              <a href={events.page} target="_blank" rel="noreferrer" className="underline underline-offset-2">
                {t('starts.app.page', { system })}
              </a>
            )}
            {events.page !== null && eventAt !== null && ' · '}
            {eventAt !== null && t('starts.app.event', { system, at: at(eventAt) })}
          </p>
          {!events.hasSecret && (
            <div className="mt-2">
              <Notice>{events.page === null ? t('starts.app.tells.noSecret', { system, connection }) : t('starts.app.noSecret')}</Notice>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

/** The times are those of the zone of the schedule, as its file says them. */
function Times({ schedule: { cron, timeZone, isNeverLate, nextAt, lastAt, pausedAt } }: { schedule: NonNullable<Start['schedule']> }) {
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
        {pausedAt !== null ? t('starts.paused') : next === null ? t('starts.noNext') : t(next < now - SOON_MS ? 'starts.held' : 'starts.next', { at: momentIn(language, next, timeZone) })}
        {lastAt !== null && ` · ${t('starts.last', { at: momentIn(language, Date.parse(lastAt), timeZone) })}`}
      </p>
    </div>
  )
}
