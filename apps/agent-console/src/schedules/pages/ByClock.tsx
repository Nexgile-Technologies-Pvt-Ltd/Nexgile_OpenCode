/**
 * `areas/<area>/starts/clock`: what the clock starts, when each one comes next and what became of the last time, with Start now, Pause and Go on (docs/agents/schedules.md).
 * `?open=refunds.refund.nightly`: with one of them below the list, `?new=yes`: with a new one, `?new=call`: with a new one that calls a web address. The address has the search in it too.
 */
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { inWords } from '../../i18n/in-words.ts'
import type { TextKey } from '../../i18n/index.ts'
import type { AreaOfMe } from '../../pages/index.ts'
import { toldSentence } from '../../runs/budget.ts'
import { Box } from '../../starts/pages/Box.tsx'
import { OpenPage } from '../../shell/OpenPage.tsx'
import { areaPath } from '../../state/address.ts'
import { type Shown, useAnswer, useConsole, useNow, usePlace, useTexts, useWayOn } from '../../state/console.tsx'
import { nothingOn } from '../../ui/empty-page.ts'
import { FIELD } from '../../ui/field.ts'
import { Link, LinkButton } from '../../ui/Link.tsx'
import { ListField, ListForm, useIsLong } from '../../ui/ListForm.tsx'
import { ListPages } from '../../ui/ListPages.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { KnownPart, Page } from '../../ui/Page.tsx'
import { momentIn } from '../../ui/time.ts'
import { Segments } from '../../ui/Segments.tsx'
import { Said } from '../../ui/Voice.tsx'
import { type Asked, askedOf, listQuery, NOTHING, type Open, pathTo, STATES } from '../asked.ts'
import type { OneSchedule } from '../form.ts'
import { SCHEDULE_FORM } from '../form-page.ts'
import { dayTime } from '../clock.ts'
import { cityOf } from '../when.ts'
import { nameOf, wrongWords } from '../words.ts'
import { History } from './History.tsx'
import { LastCalls } from './LastCalls.tsx'
import { NoConnection } from './NoConnection.tsx'
import { soon, useAfter } from './use-soon.ts'
import { triesSoon } from '../../tries/soon.ts'
import type { DoneWith } from './ScheduleButtons.tsx'
import { ScheduleFacts } from './ScheduleFacts.tsx'
import type { ScheduleFormProps } from './ScheduleForm.tsx'
import { ScheduleList, type Schedules } from './ScheduleList.tsx'

const SCHEDULE_HEADING = 'schedule-heading'
/** More than these do not stand on one screen, so there is a search for them. */
const FEW = 10
const STATE_WORDS: Readonly<Record<(typeof STATES)[number], TextKey>> = { on: 'schedules.state.on', paused: 'schedules.state.paused', stopped: 'schedules.state.stopped', gone: 'schedules.state.gone', no_connection: 'schedules.state.noConnection' }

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
  const known = useAnswer('schedules.list', { params: { area: area.id }, query: listQuery(asked) }, { every: (last) => Math.min(soon(last?.schedules ?? []), triesSoon(last?.schedules.flatMap((one) => one.last?.series ?? []) ?? [])) })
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
  const nothing = nothingOn(t, asked.after, t(isSearched ? 'schedules.nothing' : mayChange ? 'schedules.none' : 'schedules.none.see'))
  return (
    <Page
      title={t('starts.title')} open={t('starts.tab.clock')}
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
                      {inWords(t, STATE_WORDS, state)}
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
        {open.kind === 'schedule' && last.current && <One key={open.schedule} area={area} me={me} id={open.schedule} asked={asked} changes={changes} mayAct={last.current.mayAct} refreshList={refresh} say={(text, at, done) => setDone({ text, at: pathTo(area.id, at), ...(done && { done }) })} />}
        {open.kind === 'new' && mayChange && <NewOne area={area} me={me} asked={asked} changes={changes} refreshList={refresh} say={(text, at) => setDone({ text, at: pathTo(area.id, at) })} />}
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
      {next && ` ${t('schedules.said.next', { at: `${momentIn(language, Date.parse(next.at), next.timeZone)}, ${cityOf(next.timeZone)}` })}`}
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
  changes: number
  refreshList(): void
  /** `at`: the address at which it is read. */
  say(text: TextKey, at: Asked, done?: DoneWith): void
}

/** After an answer: whoever has opened another one by then stays with it, and reads there what was done. */
function useGoOn(area: AreaOfMe, say: BelowProps['say']): (to: Asked, text: TextKey) => void {
  const { address } = useConsole()
  const leadOn = useWayOn()
  return (to, text) => say(text, leadOn(pathTo(area.id, to)) ? to : askedOf(address.query()))
}

function One({ area, me, id, asked, changes, mayAct, refreshList, say }: BelowProps & { id: string; mayAct: boolean }) {
  const { t } = useTexts()
  const { address } = useConsole()
  const known = useAnswer('schedules.get', { params: { area: area.id, schedule: id } })
  useAfter(changes, known.refresh)
  const { data, error } = known
  const goOn = useGoOn(area, say)
  const without: Asked = { ...asked, open: { kind: 'nothing' } }
  const wasThere = useRef(false)
  if (data) wasThere.current = true
  /** Somebody is about to take it away on this page. Then it is no surprise that it is gone, also when the answer to that got lost. */
  const isGoing = useRef(false)
  const isGone = wasThere.current && error?.code === 'not_found'
  /** Said once: when the page finds out, or when the answer comes, whichever is first. */
  const isSaid = useRef(false)
  const leave = (text: TextKey): void => {
    if (isSaid.current) return
    isSaid.current = true
    goOn(without, text)
  }
  useEffect(() => {
    if (!isGone) return
    leave(isGoing.current ? 'schedules.said.removed' : 'schedules.said.gone')
    refreshList()
  }, [isGone])
  const isCall = data?.schedule.call != null
  /** Beside the form of a call stand its last calls, and below them what the form itself puts there. */
  const [beside, setBeside] = useState<HTMLElement | null>(null)
  const onDone = ({ text, run }: { text: TextKey; run: string | null }): void => {
    say(text, asked, { text, title: data ? nameOf(data.schedule) : '', run: run === null ? null : { runId: run, isNew: true } })
    // the list says how the last time stands, so it hears of a try that was begun or stopped too
    refreshList()
  }
  const isForm = data !== undefined && data.mayChange && data.setting?.may !== 'locked'
  return (
    <div className={`grid items-start gap-4 ${!data?.schedule.call && (data?.schedule.tryAgain?.times ?? 0) > 0 ? 'xl:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]' : 'xl:grid-cols-[minmax(0,6fr)_minmax(0,5fr)]'}`}>
      <Box id={SCHEDULE_HEADING} title={data ? (isCall ? nameOf(data.schedule) : t('schedules.box.when', { title: nameOf(data.schedule) })) : t('schedules.form.when')} close={() => address.go(pathTo(area.id, without))}>
        <KnownPart known={isGone ? { ...known, error: null } : known} isSecond>
          {data && (
            <>
              {data.schedule.state === 'gone' && <Notice kind="bad">{t(data.schedule.isOwn ? 'schedules.gone.own' : 'schedules.gone')}</Notice>}
              {data.schedule.call?.trouble && <Notice kind="bad">{t(`schedules.call.trouble.${data.schedule.call.trouble}.now`, { connection: data.schedule.call.connection })}</Notice>}
              {data.schedule.state === 'stopped' && <Notice>{t('schedules.stopped')}</Notice>}
              {data.schedule.wrong && <Notice kind="bad">{t('schedules.wrong.now', { why: wrongWords({ t }, data.schedule.wrong) })}</Notice>}
              <div className="mt-3 first:mt-0">
                {isForm ? (
                  <Changeable
                    area={area}
                    me={me}
                    one={data}
                    known={known}
                    beside={beside}
                    refresh={refreshList}
                    onCalled={refreshList}
                    onSaved={(text) => say(text, asked)}
                    onGoing={(is) => (isGoing.current = is)}
                    onRemoved={leave}
                  />
                ) : (
                  <ScheduleFacts one={data} isAdministrator={area.roles.includes('administrator')} />
                )}
              </div>
            </>
          )}
        </KnownPart>
      </Box>
      {data && !isCall && <History area={area} schedule={data.schedule} changes={changes} onDone={onDone} />}
      {data && isCall && (
        <div className="min-w-0 space-y-4">
          <LastCalls area={area} id={id} schedule={data.schedule} timeZone={data.schedule.timeZone} changes={changes} buttons={mayAct ? { hasStart: !isForm, at: known.at, refresh: refreshList, onDone: (done) => say(done.text, asked, done) } : null} onDone={onDone} />
          <div ref={setBeside} className="space-y-4 empty:hidden" />
        </div>
      )}
    </div>
  )
}

interface ChangeableProps extends Pick<BelowProps, 'area' | 'me'> {
  one: OneSchedule
  known: Shown<OneSchedule>
  beside: HTMLElement | null
  refresh(): void
  onCalled(): void
  onSaved(text: TextKey): void
  onGoing(is: boolean): void
  onRemoved(text: TextKey): void
}

function Changeable({ area, me, one, known, ...rest }: ChangeableProps) {
  const choices = useAnswer('schedules.choices', { params: { area: area.id } })
  return (
    <KnownPart known={choices} isSecond>
      {choices.data && <OpenPage<ScheduleFormProps> page={SCHEDULE_FORM} area={area} me={me} choices={choices.data} one={one} at={known.at} {...rest} />}
    </KnownPart>
  )
}

const WAYS = ['workflow', 'call'] as const

function NewOne({ area, me, asked, changes, refreshList, say }: BelowProps) {
  const { t } = useTexts()
  const { address } = useConsole()
  const choices = useAnswer('schedules.choices', { params: { area: area.id } })
  const goOn = useGoOn(area, say)
  const without: Asked = { ...asked, open: { kind: 'nothing' } }
  const isCall = asked.open.kind === 'new' && asked.open.isCall === true
  const isPossible = choices.data ? (isCall ? choices.data.connections.length > 0 : choices.data.workflows.some(({ whyNot }) => whyNot === null)) : false
  const [beside, setBeside] = useState<HTMLElement | null>(null)
  /** What the form says was called, before anybody has kept it. */
  const [called, setCalled] = useState<string | null>(null)
  const box = (
    <Box id={SCHEDULE_HEADING} title={t(isCall ? 'schedules.call.title' : 'schedules.new')} close={() => address.go(pathTo(area.id, without))} className={isCall ? '' : 'max-w-3xl'}>
      <div className="mb-4">
        <Segments label={t('schedules.new.what')} field="what" options={WAYS.map((way) => ({ id: way, name: t(`schedules.new.${way}`) }))} chosen={isCall ? 'call' : 'workflow'} onChoose={(way) => address.go(pathTo(area.id, { ...asked, open: { kind: 'new', isCall: way === 'call' } }))} />
      </div>
      <KnownPart known={choices} isSecond>
        {choices.data &&
          (isPossible ? (
            <OpenPage<ScheduleFormProps>
              page={SCHEDULE_FORM}
              key={isCall ? 'call' : 'workflow'}
              area={area}
              me={me}
              choices={choices.data}
              one={null}
              isNewCall={isCall}
              beside={beside}
              onCalled={(id) => {
                setCalled(id)
                refreshList()
              }}
              at={null}
              refresh={refreshList}
              onSaved={(text, id) => {
                // among a thousand others it would not be seen, so the list begins anew
                const to: Asked = text === 'schedules.said.waits' ? without : { ...NOTHING, open: { kind: 'schedule', schedule: id } }
                goOn(to, text)
              }}
              onRemoved={() => undefined}
            />
          ) : isCall ? (
            <NoConnection area={area} />
          ) : (
            <p className="text-label">{t('schedules.new.noWorkflow')}</p>
          ))}
      </KnownPart>
    </Box>
  )
  // the same element for both ways, so that whoever chooses one with the keyboard goes on where they are
  return (
    <div className={isCall ? 'grid items-start gap-4 xl:grid-cols-[minmax(0,6fr)_minmax(0,5fr)]' : ''}>
      {box}
      {isCall && (
        <div className="min-w-0 space-y-4 empty:hidden">
          {called !== null && <LastCalls area={area} id={called} schedule={null} timeZone={choices.data?.timeZone ?? 'UTC'} changes={changes} buttons={null} onDone={() => refreshList()} />}
          <div ref={setBeside} className="space-y-4 empty:hidden" />
        </div>
      )}
    </div>
  )
}
