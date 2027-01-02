/**
 * `areas/<area>/starts/systems`: the addresses to which other systems send events, how each one signs, and what arrived there (docs/agents/event-addresses.md).
 * `?open=refunds.refund.shop`: with one of them below the list, `&event=…` with one of what arrived there, `?new=yes`: with a new one. The address has the search in it too.
 */
import { type ReactNode, useEffect, useRef, useState } from 'react'
import type { TextKey } from '../../i18n/index.ts'
import type { AreaOfMe } from '../../pages/index.ts'
import { useAfter } from '../../schedules/pages/use-soon.ts'
import { Box } from '../../starts/pages/Box.tsx'
import { areaPath } from '../../state/address.ts'
import { type Shown, useAnswer, useConsole, usePlace, useTexts, useWayOn } from '../../state/console.tsx'
import { nothingOn } from '../../ui/empty-page.ts'
import { FIELD } from '../../ui/field.ts'
import { ErrorWords } from '../../ui/ErrorNotice.tsx'
import { Link, LinkButton } from '../../ui/Link.tsx'
import { ListField, ListForm, useIsLong } from '../../ui/ListForm.tsx'
import { ListPages } from '../../ui/ListPages.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { KnownPart, Page } from '../../ui/Page.tsx'
import { useFocusAfterDrawing } from '../../ui/use-focus.ts'
import { Said } from '../../ui/Voice.tsx'
import { type Asked, askedOf, listQuery, NOTHING, type Open, pathTo, STATES } from '../asked.ts'
import type { OneAddress } from '../form.ts'
import { isBad, lacksWords, nameOf, whyWords } from '../words.ts'
import { AddressFacts } from './AddressFacts.tsx'
import { ADDRESS_HEADING, AddressForm, type AddressFormProps } from './AddressForm.tsx'
import { AddressList, type Addresses } from './AddressList.tsx'
import { Arrived } from './Arrived.tsx'
import { OneEvent } from './OneEvent.tsx'
import { SendExample, type Sent } from './SendExample.tsx'
import type { TakenAgain } from './TakeAgain.tsx'
import { useArrived, usePasted } from './TryWith.tsx'

/** More than these do not stand on one screen, so there is a search for them. */
const FEW = 10

/** What came of a message that somebody sent or had read once more. */
interface Became {
  result: Pick<Extract<TakenAgain, { result: unknown }>['result'], 'outcome' | 'why' | 'place' | 'field' | 'runId' | 'cameAs'> | null
}
type Done = { text: TextKey } | (Became & { isExample: boolean }) | Extract<TakenAgain, { error: unknown }>

/** `tabs`: the ways to the other starts. `others`: what other systems start in another way, such as with an access key. */
export function BySystems({ area, me, tabs, others }: { area: AreaOfMe; me: { id: string }; tabs: ReactNode; others: ReactNode }) {
  const { t } = useTexts()
  const { address } = useConsole()
  usePlace()
  const asked = askedOf(address.query())
  const known = useAnswer('event_addresses.list', { params: { area: area.id }, query: listQuery(asked) })
  const { data } = known
  /** What the last list has said, while another one is on its way. */
  const last = useRef<Addresses | undefined>(undefined)
  if (data) last.current = data
  const mayChange = last.current?.mayChange === true
  const open: Open = asked.open.kind === 'new' && last.current && !mayChange ? { kind: 'nothing' } : asked.open
  /** What was done, and the address at which it is said: whoever goes on to another one reads it no longer. */
  const [done, setDone] = useState<{ done: Done; at: string } | null>(null)
  const here = withoutEvent(area.id, asked)
  const said = done?.at === here ? done.done : null
  const say = (what: Done, at: Asked): void => setDone({ done: what, at: withoutEvent(area.id, at) })
  const go = (to: Partial<Asked>): void => address.go(pathTo(area.id, to))
  /** Goes up with everything that was done here, so that each part of the page hears of it at once. */
  const [changes, setChanges] = useState(0)
  const refresh = (): void => {
    void known.refresh()
    setChanges((before) => before + 1)
  }
  const isSearched = asked.search !== '' || asked.state !== ''
  const isLong = useIsLong(isSearched || (data?.count ?? 0) > FEW)
  const nothing = nothingOn(t, asked.after, t(isSearched ? 'addresses.nothing' : mayChange ? 'addresses.none' : 'addresses.none.see'))
  const below = { area, me, asked, refreshList: refresh, say }
  return (
    <Page
      title={t('starts.title')} open={t('starts.tab.systems')}
      actions={
        mayChange &&
        open.kind !== 'new' && (
          <LinkButton look="main" to={pathTo(area.id, { ...asked, open: { kind: 'new' } })}>
            <span aria-hidden>+</span> {t('addresses.new')}
          </LinkButton>
        )
      }
    >
      {tabs}
      <div className="space-y-4">
        <Said when={said} className="empty:hidden">
          {said && <DoneNotice area={area.id} done={said} />}
        </Said>
        {mayChange && <WaitingOnes area={area.id} changes={changes} />}
        <section aria-label={t('addresses.title')} className="min-w-0">
          {isLong && (
            // it stays there while another list is on its way, and the keyboard with it
            <ListForm
              values={{ search: asked.search, state: asked.state }}
              from={asked.after}
              found={data ? { count: data.addresses.length, hasMore: data.next !== null, nothing } : null}
              send={t('runs.list.find')}
              onSend={({ search = '', state = '' }) => go({ ...asked, search, state, after: '' })}
              className="max-w-3xl"
            >
              <ListField label={t('addresses.search')} className="min-w-0 flex-1 basis-64">
                <input name="search" type="search" maxLength={200} className={FIELD} />
              </ListField>
              <ListField label={t('schedules.column.state')} className="basis-48">
                <select name="state" className={FIELD}>
                  <option value="">{t('schedules.state.any')}</option>
                  {STATES.map((state) => (
                    <option key={state} value={state}>
                      {t(`addresses.state.${state}`)}
                    </option>
                  ))}
                </select>
              </ListField>
            </ListForm>
          )}
          <KnownPart known={known}>
            {data && (
              <>
                {data.addresses.length === 0 ? <Notice>{nothing}</Notice> : <AddressList data={data} area={area.id} asked={{ ...asked, open }} />}
                <ListPages
                  label={t('addresses.pages')}
                  back={asked.after ? { text: t('schedules.pages.first'), go: () => go({ ...asked, after: '' }) } : null}
                  on={data.next ? { text: t('schedules.pages.next'), go: () => go({ ...asked, after: data.next! }) } : null}
                />
              </>
            )}
          </KnownPart>
        </section>
        {open.kind === 'address' && last.current && <One key={open.address} {...below} id={open.address} event={open.event} changes={changes} />}
        {open.kind === 'new' && mayChange && <NewOne {...below} />}
        {others}
      </div>
    </Page>
  )
}

/** Whoever looks at one event after another still reads what was done. */
const withoutEvent = (area: string, asked: Asked): string => pathTo(area, { ...asked, open: asked.open.kind === 'address' ? { ...asked.open, event: '' } : asked.open })

/** New ones that a second administrator has to agree to are in no list yet. */
function WaitingOnes({ area, changes }: { area: string; changes: number }) {
  const { t } = useTexts()
  const known = useAnswer('settings.proposals', { params: { area } })
  useAfter(changes, known.refresh)
  const count = known.data?.proposals.filter(({ name }) => /^eventAddresses\..*__[a-z0-9]{8}$/.test(name)).length ?? 0
  if (count === 0) return null
  return (
    <Notice>
      {t('addresses.waiting', { count })}{' '}
      <Link to={areaPath(area, 'changes')} className="font-medium underline underline-offset-2">
        {t('schedules.toChanges')}
      </Link>
    </Notice>
  )
}

const NOT_AGAIN: Readonly<Record<string, TextKey>> = { not_proven: 'addresses.again.notProven', over: 'addresses.message.over', not_kept: 'addresses.message.notKept', no_key: 'addresses.message.noKey' }

function DoneNotice({ area, done }: { area: string; done: Done }) {
  const texts = useTexts()
  const { t } = texts
  if ('text' in done) return <Notice kind={done.text === 'addresses.said.gone' ? 'info' : 'good'}>{t(done.text)}</Notice>
  if ('error' in done) {
    const { error } = done
    if (error === null) return <Notice kind="bad">{t('addresses.again.unsure')}</Notice>
    const known = error.reason !== null && Object.hasOwn(NOT_AGAIN, error.reason) ? NOT_AGAIN[error.reason]! : null
    return known ? <Notice kind="bad">{t(known)}</Notice> : <ErrorWords error={error} />
  }
  const { result, isExample } = done
  const lead = t(isExample ? 'addresses.said.sent' : 'addresses.said.again')
  if (result === null) return <Notice>{`${lead} ${t('addresses.became.question')}`}</Notice>
  const why = whyWords(texts, result)
  const words = isBad(result) ? t('addresses.became.refused', { why: why ?? '' }) : result.why === 'only_thanks' ? t('addresses.became.only_thanks') : t(`addresses.became.${result.outcome === 'joined' && result.cameAs !== null ? 'joined.new' : (result.outcome as 'started' | 'again' | 'joined' | 'not_wanted' | 'hello')}`)
  return (
    <Notice kind={isBad(result) ? 'bad' : result.outcome === 'started' ? 'good' : 'info'}>
      {`${lead} ${words}`}
      {result.runId && (
        <>
          {' '}
          <Link to={areaPath(area, 'runs', result.runId)} className="font-medium underline underline-offset-2">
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
  say(what: Done, at: Asked): void
}

/** After an answer: whoever has opened another one by then stays with it, and reads there what was done. */
function useGoOn(area: AreaOfMe, say: BelowProps['say']): (to: Asked, text: TextKey) => void {
  const { address } = useConsole()
  const leadOn = useWayOn()
  return (to, text) => say({ text }, leadOn(pathTo(area.id, to)) ? to : askedOf(address.query()))
}

function One({ area, me, id, event, asked, changes, refreshList, say }: BelowProps & { id: string; event: string; changes: number }) {
  const { t } = useTexts()
  const { address } = useConsole()
  const focusOn = useFocusAfterDrawing()
  const known = useAnswer('event_addresses.get', { params: { area: area.id, address: id } })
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
    leave(isGoing.current ? 'addresses.said.removed' : 'addresses.said.gone')
    refreshList()
  }, [isGone])
  const closeEvent = (): void => {
    address.go(pathTo(area.id, { ...asked, open: { kind: 'address', address: id, event: '' } }))
    // back to its line, which may be on another page of the list by now
    focusOn(() => document.querySelector<HTMLElement>(`[data-arrival="${CSS.escape(event)}"] a`) ?? document.getElementById('arrived'))
  }
  const onTaken = (taken: TakenAgain): void => {
    say('error' in taken ? taken : { result: taken.result, isExample: false }, asked)
    refreshList()
  }
  const lacks = data ? lacksWords({ t }, data.address) : null
  const onSent = ({ results }: Sent): void => say({ result: results[0] ?? null, isExample: true }, asked)
  return (
    <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] min-[88rem]:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
      <Box id={ADDRESS_HEADING} title={data ? nameOf(data.address) : t('addresses.title')} close={() => address.go(pathTo(area.id, without))}>
        <KnownPart known={isGone ? { ...known, error: null } : known} isSecond>
          {data && (
            <>
              {data.address.state === 'gone' && <Notice kind="bad">{t(data.address.isOwn ? 'addresses.gone.own' : 'addresses.gone')}</Notice>}
              {lacks !== null && <Notice kind="bad">{t(data!.address.lacks === null ? 'addresses.lacks.choice' : 'addresses.lacks', { why: lacks })}</Notice>}
              <div className="mt-3 first:mt-0">
                {data.mayChange && data.setting?.may !== 'locked' ? (
                  <Changeable
                    area={area}
                    me={me}
                    one={data}
                    known={known}
                    open={event}
                    refresh={refreshList}
                    onSaved={(text) => say({ text }, asked)}
                    onSent={onSent}
                    onGoing={(is) => (isGoing.current = is)}
                    onRemoved={leave}
                  />
                ) : (
                  <div className="space-y-4">
                    <AddressFacts area={area} one={data} isAdministrator={area.roles.includes('administrator')} at={known.at} refresh={refreshList} />
                    {data.mayAct && data.example && (
                      <div className="flex flex-wrap items-center gap-2">
                        <SendExample area={area.id} one={data} example={data.example} isChanged={false} refresh={refreshList} onSent={onSent} />
                      </div>
                    )}
                  </div>
                )}
              </div>
            </>
          )}
        </KnownPart>
      </Box>
      {data && (
        <div className="min-w-0 space-y-4">
          <Arrived area={area.id} address={data.address} asked={asked} open={event} mayAct={data.mayAct} changes={changes} onTaken={onTaken} />
          {event !== '' && <TheEvent area={area.id} address={id} event={event} changes={changes} close={closeEvent} onTaken={onTaken} />}
        </div>
      )}
    </div>
  )
}

function TheEvent({ area, address, event, changes, close, onTaken }: { area: string; address: string; event: string; changes: number; close(): void; onTaken(done: TakenAgain): void }) {
  const { t } = useTexts()
  const known = useAnswer('event_addresses.arrival', { params: { area, address, arrival: event } })
  useAfter(changes, known.refresh)
  if (known.error?.code === 'not_found') return <Notice>{t('addresses.event.gone')}</Notice>
  return (
    <KnownPart known={known} isSecond>
      {known.data && <OneEvent key={event} area={area} address={address} one={known.data} close={close} onTaken={onTaken} />}
    </KnownPart>
  )
}

interface ChangeableProps extends Pick<AddressFormProps, 'area' | 'me' | 'refresh' | 'onSaved' | 'onSent' | 'onRemoved' | 'onGoing'> {
  one: OneAddress
  known: Shown<OneAddress>
  /** The line that is looked at, or empty. */
  open: string
}

function Changeable({ area, one, known, open, ...rest }: ChangeableProps) {
  const choices = useAnswer('event_addresses.choices', { params: { area: area.id } })
  const tried = useArrived(area.id, one.address.id, open)
  return (
    <KnownPart known={choices} isSecond>
      {choices.data && <AddressForm area={area} choices={choices.data} one={one} tried={tried} at={known.at} {...rest} />}
    </KnownPart>
  )
}

function NewOne({ area, me, asked, refreshList, say }: BelowProps) {
  const { t } = useTexts()
  const { address } = useConsole()
  const choices = useAnswer('event_addresses.choices', { params: { area: area.id } })
  const tried = usePasted()
  const goOn = useGoOn(area, say)
  const without: Asked = { ...asked, open: { kind: 'nothing' } }
  const mayStart = choices.data?.workflows.some(({ whyNot }) => whyNot === null) ?? false
  return (
    <Box id={ADDRESS_HEADING} title={t('addresses.new')} close={() => address.go(pathTo(area.id, without))} className="max-w-3xl">
      <KnownPart known={choices} isSecond>
        {choices.data &&
          (mayStart ? (
            <AddressForm
              area={area}
              me={me}
              choices={choices.data}
              one={null}
              tried={tried}
              at={null}
              refresh={refreshList}
              onSaved={(text, id) => {
                // among a thousand others it would not be seen, so the list begins anew
                const to: Asked = text === 'addresses.said.waits' ? without : { ...NOTHING, open: { kind: 'address', address: id, event: '' } }
                goOn(to, text)
              }}
              onSent={() => undefined}
              onRemoved={() => undefined}
            />
          ) : (
            <p className="text-label">{t('addresses.new.noWorkflow')}</p>
          ))}
      </KnownPart>
    </Box>
  )
}
