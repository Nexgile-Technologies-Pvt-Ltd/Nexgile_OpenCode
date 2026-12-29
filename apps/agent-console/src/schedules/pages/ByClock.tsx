/**
 * `areas/<area>/starts/clock`: what the clock starts, when each one comes next and what became of the last time, with Start now, Pause and Go on (docs/agents/schedules.md).
 * `?open=refunds.refund.nightly`: with one of them below the list, `?new=yes`: with a new one. The address has the search in it too.
 */
import { type ReactNode, useEffect, useRef, useState } from 'react'
import type { TextKey } from '../../i18n/index.ts'
import type { AreaOfMe } from '../../pages/index.ts'
import { toldSentence } from '../../runs/budget.ts'
import { areaPath } from '../../state/address.ts'
import { type Shown, useAnswer, useConsole, useNow, usePlace, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { FIELD } from '../../ui/field.ts'
import { Link, LinkButton } from '../../ui/Link.tsx'
import { ListField, ListForm, useIsLong } from '../../ui/ListForm.tsx'
import { ListPages } from '../../ui/ListPages.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { KnownPart, Page } from '../../ui/Page.tsx'
import { momentIn } from '../../ui/time.ts'
import { Said } from '../../ui/Voice.tsx'
import { type Asked, askedOf, listQuery, NOTHING, type Open, pathTo, STATES } from '../asked.ts'
import type { OneSchedule } from '../form.ts'
import { dayTime, nameOf } from '../words.ts'
import { History } from './History.tsx'
import { soon, useAfter } from './use-soon.ts'
import type { DoneWith } from './ScheduleButtons.tsx'
import { ScheduleFacts } from './ScheduleFacts.tsx'
import { SCHEDULE_HEADING, ScheduleForm } from './ScheduleForm.tsx'
import { ScheduleList, type Schedules } from './ScheduleList.tsx'

/** More than these do not stand on one screen, so there is a search for them. */
const FEW = 10
const STATE_WORDS: Readonly<Record<(typeof STATES)[number], TextKey>> = { on: 'schedules.state.on', paused: 'schedules.state.paused', stopped: 'schedules.state.stopped', gone: 'schedules.state.gone' }

interface Said {
  text: TextKey
  done?: DoneWith
}

/** `tabs`: the ways to the other starts. They stand there also while the list is on its way. */
export function ByClock({ area, me, tabs }: { area: AreaOfMe; me: { id: string }; tabs: ReactNode }) {
  const texts = useTexts()
  const { t } = texts
  const { address } = useConsole()
  usePlace()
  const asked = askedOf(address.query())
  const known = useAnswer('schedules.list', { params: { area: area.id }, query: listQuery(asked) }, { every: (last) => soon(last?.schedules ?? []) })
  const { data } = known
  /** What the last list has said, while another one is on its way. */
  const last = useRef<Schedules | undefined>(undefined)
  if (data) last.current = data
  const mayChange = last.current?.mayChange === true
  const open: Open = asked.open.kind === 'new' && last.current && !mayChange ? { kind: 'nothing' } : asked.open
  /** What was done, and the address at which it is said: whoever goes on to another schedule reads it no longer. */
  const [done, setDone] = useState<(Said & { at: string }) | null>(null)
  const here = pathTo(area.id, asked)
  const said = done?.at === here ? done : null
  const go = (to: Partial<Asked>): void => address.go(pathTo(area.id, to))
  /** Goes up with everything that was done here, so that each part of the page hears of it at once. */
  const [changes, setChanges] = useState(0)
  const refresh = (): void => {
    void known.refresh()
    setChanges((before) => before + 1)
  }
  const isSearched = asked.search !== '' || asked.state !== ''
  const isLong = useIsLong(isSearched || (data?.count ?? 0) > FEW)
  const nothing = t(isSearched || asked.after !== '' ? 'schedules.nothing' : mayChange ? 'schedules.none' : 'schedules.none.see')
  return (
    <Page
      title={t('starts.title')}
      actions={
        mayChange &&
        open.kind !== 'new' && (
          <LinkButton look="main" to={pathTo(area.id, { ...asked, open: { kind: 'new' } })}>
            <span aria-hidden>+</span> {t('schedules.new')}
          </LinkButton>
        )
      }
    >
      {tabs}
      <div className="space-y-4">
        <Said when={said} className="empty:hidden">
          {said && <DoneNotice area={area.id} said={said} />}
        </Said>
        {mayChange && <WaitingOnes area={area.id} changes={changes} />}
        <section aria-label={t('schedules.title')} className="min-w-0">
          {isLong && (
            // it stays there while another list is on its way, and the keyboard with it
            <ListForm
              values={{ search: asked.search, state: asked.state }}
              from={asked.after}
              found={data ? { count: data.schedules.length, hasMore: data.next !== null, nothing } : null}
              send={t('runs.list.find')}
              onSend={({ search = '', state = '' }) => go({ ...asked, search, state, after: '' })}
              className="max-w-3xl"
            >
              <ListField label={t('schedules.search')} className="min-w-0 flex-1 basis-64">
                <input name="search" type="search" maxLength={200} className={FIELD} />
              </ListField>
              <ListField label={t('schedules.column.state')} className="basis-48">
                <select name="state" className={FIELD}>
                  <option value="">{t('schedules.state.any')}</option>
                  {STATES.map((state) => (
                    <option key={state} value={state}>
                      {t(STATE_WORDS[state])}
                    </option>
                  ))}
                </select>
              </ListField>
            </ListForm>
          )}
          <KnownPart known={known}>
            {data && (
              <>
                {data.schedules.length === 0 ? <Notice>{nothing}</Notice> : <ScheduleList data={data} asked={{ ...asked, open }} area={area.id} at={known.at} refresh={refresh} onDone={(done) => setDone({ text: done.text, done, at: here })} />}
                <ListPages
                  label={t('schedules.pages')}
                  back={asked.after ? { text: t('schedules.pages.first'), go: () => go({ ...asked, after: '' }) } : null}
                  on={data.next ? { text: t('schedules.pages.next'), go: () => go({ ...asked, after: data.next! }) } : null}
                />
              </>
            )}
          </KnownPart>
        </section>
        {open.kind === 'schedule' && last.current && <One key={open.schedule} area={area} me={me} id={open.schedule} asked={asked} changes={changes} refreshList={refresh} say={(text, at) => setDone({ text, at: pathTo(area.id, at) })} />}
        {open.kind === 'new' && mayChange && <NewOne area={area} me={me} asked={asked} refreshList={refresh} say={(text, at) => setDone({ text, at: pathTo(area.id, at) })} />}
      </div>
    </Page>
  )
}

/** New ones that a second administrator has to agree to are in no list yet. */
function WaitingOnes({ area, changes }: { area: string; changes: number }) {
  const { t } = useTexts()
  const known = useAnswer('settings.proposals', { params: { area } })
  useAfter(changes, known.refresh)
  const { data } = known
  const count = data?.proposals.filter(({ name }) => /^schedules\..*__[a-z0-9]{8}$/.test(name)).length ?? 0
  if (count === 0) return null
  return (
    <Notice>
      {t('schedules.waiting', { count })}{' '}
      <Link to={areaPath(area, 'changes')} className="font-medium underline underline-offset-2">
        {t('schedules.toChanges')}
      </Link>
    </Notice>
  )
}

function DoneNotice({ area, said: { text, done } }: { area: string; said: Said }) {
  const texts = useTexts()
  const { t, language } = texts
  const now = useNow()
  const { title = '', next = null, run = null } = done ?? {}
  return (
    <Notice kind={(run && !run.isNew) || text === 'schedules.said.gone' ? 'info' : 'good'}>
      {t(text, { title })}
      {next && ` ${t('schedules.said.next', { at: momentIn(language, Date.parse(next)) })}`}
      {run && text === 'schedules.said.wentOn' && ` ${t('schedules.said.alsoRun')}`}
      {run?.waitsFor && ` ${toldSentence(texts, run.waitsFor, { does: 'waits', isTheirs: false, moment: (at) => dayTime(texts, at, now, Intl.DateTimeFormat().resolvedOptions().timeZone) })}`}
      {run && (
        <>
          {' '}
          <Link to={areaPath(area, 'runs', run.runId)} className="font-medium underline underline-offset-2">
            {t('starts.form.toRun')}
          </Link>
        </>
      )}
    </Notice>
  )
}

interface BelowProps {
  area: AreaOfMe
  me: { id: string }
  asked: Asked
  refreshList(): void
  /** `at`: the address at which it is read. */
  say(text: TextKey, at: Asked): void
}

function One({ area, me, id, asked, changes, refreshList, say }: BelowProps & { id: string; changes: number }) {
  const { t } = useTexts()
  const { address } = useConsole()
  const known = useAnswer('schedules.get', { params: { area: area.id, schedule: id } })
  useAfter(changes, known.refresh)
  const { data, error } = known
  const without: Asked = { ...asked, open: { kind: 'nothing' } }
  const wasThere = useRef(false)
  if (data) wasThere.current = true
  /** Somebody is about to take it away on this page. Then it is no surprise that it is gone, also when the answer to that got lost. */
  const isGoing = useRef(false)
  const isGone = wasThere.current && error?.code === 'not_found'
  useEffect(() => {
    if (!isGone) return
    say(isGoing.current ? 'schedules.said.removed' : 'schedules.said.gone', without)
    address.go(pathTo(area.id, without))
    refreshList()
  }, [isGone])
  return (
    <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,6fr)_minmax(0,5fr)]">
      <Box title={data ? t('schedules.box.when', { title: nameOf(data.schedule) }) : t('schedules.form.when')} close={() => address.go(pathTo(area.id, without))}>
        <KnownPart known={known} isSecond>
          {data && (
            <>
              {data.schedule.state === 'gone' && <Notice kind="bad">{t(data.schedule.isOwn ? 'schedules.gone.own' : 'schedules.gone')}</Notice>}
              {data.schedule.state === 'stopped' && <Notice>{t('schedules.stopped')}</Notice>}
              <div className="mt-3 first:mt-0">
                {data.mayChange && data.setting?.may !== 'locked' ? (
                  <Changeable
                    area={area}
                    me={me}
                    one={data}
                    known={known}
                    refresh={refreshList}
                    onSaved={(text) => say(text, asked)}
                    onGoing={(is) => (isGoing.current = is)}
                    onRemoved={(text) => {
                      say(text, without)
                      address.go(pathTo(area.id, without))
                    }}
                  />
                ) : (
                  <ScheduleFacts one={data} isAdministrator={area.roles.includes('administrator')} />
                )}
              </div>
            </>
          )}
        </KnownPart>
      </Box>
      {data && <History area={area.id} schedule={data.schedule} changes={changes} />}
    </div>
  )
}

interface ChangeableProps extends Pick<BelowProps, 'area' | 'me'> {
  one: OneSchedule
  known: Shown<OneSchedule>
  refresh(): void
  onSaved(text: TextKey): void
  onGoing(is: boolean): void
  onRemoved(text: TextKey): void
}

function Changeable({ area, me, one, known, ...rest }: ChangeableProps) {
  const choices = useAnswer('schedules.choices', { params: { area: area.id } })
  return (
    <KnownPart known={choices} isSecond>
      {choices.data && <ScheduleForm area={area} me={me} choices={choices.data} one={one} at={known.at} {...rest} />}
    </KnownPart>
  )
}

function NewOne({ area, me, asked, refreshList, say }: BelowProps) {
  const { t } = useTexts()
  const { address } = useConsole()
  const choices = useAnswer('schedules.choices', { params: { area: area.id } })
  const without: Asked = { ...asked, open: { kind: 'nothing' } }
  const mayStart = choices.data?.workflows.some(({ whyNot }) => whyNot === null) ?? false
  return (
    <Box title={t('schedules.new')} close={() => address.go(pathTo(area.id, without))} className="max-w-3xl">
      <KnownPart known={choices} isSecond>
        {choices.data &&
          (mayStart ? (
            <ScheduleForm
              area={area}
              me={me}
              choices={choices.data}
              one={null}
              at={null}
              refresh={refreshList}
              onSaved={(text, id) => {
                // among a thousand others it would not be seen, so the list begins anew
                const to: Asked = text === 'schedules.said.waits' ? without : { ...NOTHING, open: { kind: 'schedule', schedule: id } }
                say(text, to)
                address.go(pathTo(area.id, to))
              }}
              onRemoved={() => undefined}
            />
          ) : (
            <p className="text-label">{t('schedules.new.noWorkflow')}</p>
          ))}
      </KnownPart>
    </Box>
  )
}

/** What stands below the list. */
function Box({ title, close, className = '', children }: { title: string; close(): void; className?: string; children: ReactNode }) {
  const { t } = useTexts()
  const { address } = useConsole()
  const heading = useRef<HTMLHeadingElement>(null)
  // whoever opens it from the list goes on in it. Whoever comes by a link begins at the top of the page
  useEffect(() => {
    if (address.hasMoved) heading.current?.focus()
  }, [])
  return (
    <section aria-labelledby={SCHEDULE_HEADING} className={`min-w-0 rounded-lg border bg-paper p-4 ${className}`}>
      <div className="mb-4 flex flex-wrap items-start justify-between gap-2">
        <h2 ref={heading} tabIndex={-1} id={SCHEDULE_HEADING} className="min-w-0 flex-1 text-title wrap-anywhere">
          {title}
        </h2>
        <Button onClick={close}>{t('schedules.close')}</Button>
      </div>
      {children}
    </section>
  )
}
