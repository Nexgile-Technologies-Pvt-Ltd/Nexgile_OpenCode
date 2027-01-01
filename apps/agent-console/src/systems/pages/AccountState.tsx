/** Whose account a connection has, whether somebody has agreed, and the ways to connect it, to connect it again and to take it back. */
import { useEffect, useRef, useState } from 'react'
import { ApiError, type Answer } from '../../api/client.ts'
import { useAnswer, useConsole, useTexts, type Shown } from '../../state/console.tsx'
import { failureOf, Lost } from '../../state/lost.ts'
import { Button, ButtonLink } from '../../ui/Button.tsx'
import { ErrorNotice } from '../../ui/ErrorNotice.tsx'
import { Lingers } from '../../ui/Lingers.tsx'
import { NoAnswer } from '../../ui/NoAnswer.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Failed, MayCome } from '../../ui/Page.tsx'
import { Question } from '../../ui/Question.tsx'
import { momentIn } from '../../ui/time.ts'
import { Said } from '../../ui/Voice.tsx'
import { connectHref } from '../address.ts'
import { type Connected, stateOf } from '../state.ts'
import { problemWords } from '../TestConnection.tsx'
import { Lacks } from './Lacks.tsx'
import { Whose } from './SystemPanel.tsx'
import type { OfSystemProps } from './SystemPage.tsx'

export interface AccountProps {
  area: string
  app: Pick<OfSystemProps['app'], 'name' | 'settings'>
  connection: Connected
  isAdministrator: boolean
  known: Shown<unknown>
  /** Of the area. */
  timeZone: string | undefined
}
/** Whose account it is, whether somebody has agreed, what is missing, and the ways to connect it and to take it back. */
export function AccountState({ area, app, connection, isAdministrator, known, timeZone }: AccountProps) {
  const { t, language } = useTexts()
  const { name, ready: { way, account, look, lacks, isMadeUp, actsFor } } = connection
  const state = stateOf(connection)
  // an account has a mailbox of its own, and a program has none
  const hasOwn = way === 'area' || way === 'person'
  const waitsFor = way === 'area' ? 'connections.account.waits' : way === 'channel' ? 'connections.account.waits.channel' : 'connections.account.waits.key'
  const at = account?.connectedAt == null ? null : momentIn(language, Date.parse(account.connectedAt), timeZone)
  return (
    <>
      <p className="text-label text-secondary">
        <Whose connection={connection} />
      </p>
      {isMadeUp && <p className="text-label">{t('connections.account.madeUp', { system: app.name })}</p>}
      {actsFor && <ActsFor addresses={actsFor} words={way === 'service_account' ? 'connections.account.actsFor' : hasOwn ? 'connections.account.mailboxes.beside' : 'connections.account.mailboxes'} />}
      {way === 'none' && <p className="text-label break-words">{t('connections.account.none', { system: app.name })}</p>}
      {look?.account && way !== 'none' && (!actsFor || hasOwn) && <p className="text-label break-words">{t('connections.account.name', { name: visible(look.account.name) })}</p>}
      {account?.state === 'ready' && at !== null && (
        <p className="text-label break-words">{account.agreedBy?.name ? t('connections.account.agreed', { name: visible(account.agreedBy.name), at }) : t('connections.account.agreed.unknown', { at })}</p>
      )}
      {state === 'waits' && <p className="text-label">{t(waitsFor)} {(way !== 'area' || !isAdministrator) && t(`${waitsFor}.ask`)}</p>}
      {look?.problem && state !== 'waits' && <Notice kind="bad">{problemWords(t, app.name, look.problem.code, look.problem.message)}</Notice>}
      {way === 'area' && isAdministrator && <OfArea area={area} system={app.name} connection={connection} known={known} />}
      {way === 'person' && <Own area={area} system={app.name} connection={name} refreshList={known.refresh} timeZone={timeZone} />}
      {lacks && <Lacks app={app} connection={name} lacks={lacks} />}
    </>
  )
}

/** In whose names a service account works, or in which mailboxes a program does or an account beside its own. A long list opens on demand. */
function ActsFor({ addresses, words }: { addresses: readonly string[]; words: 'connections.account.actsFor' | 'connections.account.mailboxes' | 'connections.account.mailboxes.beside' }) {
  const { t } = useTexts()
  const [isWhole, setWhole] = useState(false)
  const list = useRef<HTMLUListElement>(null)
  const isCut = !isWhole && addresses.length > FIRST_ADDRESSES + 1
  // the button goes away, and the reader goes on with what it has opened
  useEffect(() => {
    if (isWhole) (list.current?.children[FIRST_ADDRESSES] as HTMLElement | undefined)?.focus()
  }, [isWhole])
  return (
    <div className="space-y-1 text-label">
      <p>{t(words, { count: addresses.length })}</p>
      <ul ref={list} className="list-disc ps-5">
        {(isCut ? addresses.slice(0, FIRST_ADDRESSES) : addresses).map((one) => (
          <li key={one} tabIndex={-1} className="wrap-anywhere">
            {visible(one)}
          </li>
        ))}
      </ul>
      {isCut && (
        <Button onClick={() => setWhole(true)}>{t('connections.account.actsFor.all')}</Button>
      )}
    </div>
  )
}
const FIRST_ADDRESSES = 10

/** `none`: nobody has connected one yet. */
type AccountState = Answer<'my_connections.list'>['connections'][number]['state']

function OfArea({ area, system, connection: { name, ready: { account } }, known }: { area: string; system: string; connection: Connected; known: Shown<unknown> }) {
  const { client } = useConsole()
  return (
    <Ways
      area={area}
      system={system}
      connection={name}
      whose="area"
      state={account?.state ?? 'none'}
      known={known}
      takeBack={() => client('connections.take_back_account', { params: { area, connection: name } })}
    />
  )
}

/** Each person sees only what is their own. */
export function Own({ area, system, connection, refreshList, timeZone }: { area: string; system: string; connection: string; refreshList(): Promise<void>; timeZone: string | undefined }) {
  const { t, language } = useTexts()
  const { client } = useConsole()
  const known = useAnswer('my_connections.list', { params: { area } })
  const own = known.data?.connections.find((one) => one.connection === connection)
  if (!own) return known.error ? <Failed error={known.error} /> : <MayCome known={known} />
  const refresh = async (): Promise<void> => void (await Promise.all([known.refresh(), refreshList()]))
  return (
    <div className="space-y-2 border-t border-subtle pt-3">
      <h3 className="text-label font-semibold">{t('connections.account.own')}</h3>
      <p className="text-label">{t(`connections.account.own.${own.state}`, own.state === 'ready' ? { at: own.connectedAt === null ? '' : momentIn(language, Date.parse(own.connectedAt), timeZone) } : {})}</p>
      <Ways
        area={area}
        system={system}
        connection={connection}
        whose="person"
        state={own.state}
        known={{ ...known, refresh }}
        takeBack={() => client('my_connections.take_back', { params: { area, connection } })}
      />
    </div>
  )
}

interface WaysProps {
  area: string
  system: string
  connection: string
  whose: 'area' | 'person'
  state: AccountState
  known: Pick<Shown<unknown>, 'at' | 'refresh'>
  takeBack(): Promise<unknown>
}
/** To the page of the Runtime on which somebody agrees, and back again. */
function Ways({ area, system, connection, whose, state: account, known: { at, refresh }, takeBack }: WaysProps) {
  const { t } = useTexts()
  const { address } = useConsole()
  const [state, setState] = useState<'idle' | 'asks' | 'sends' | 'done' | Lost | ApiError>('idle')
  const wasAsked = useRef(false)
  const isThere = account === 'ready' || account === 'over'
  // after a failure the question stays, so that nobody has to begin anew
  const isAsked = state !== 'idle' && state !== 'done'
  const [isOwn, names] = [whose === 'person', { connection, system }]
  // no answer came, and what the Runtime says now shows that it was done
  useEffect(() => {
    if (state instanceof Lost && account === 'taken_back') setState('done')
  }, [state, account])
  const send = async (): Promise<void> => {
    setState('sends')
    try {
      await takeBack()
    } catch (error) {
      // somebody else was faster: it is taken back, and that is what was wanted
      if (!(error instanceof ApiError && error.code === 'not_found')) {
        setState(failureOf(error))
        return void refresh()
      }
    }
    await refresh()
    setState('done')
  }
  const connect = t(account === 'over' || account === 'taken_back' ? 'connections.account.connect.again' : isThere ? 'connections.account.connect.other' : isOwn ? 'connections.account.own.connect' : 'connections.account.connect')
  return (
    <div className="flex flex-col items-start gap-3 pt-1">
      <div className="flex flex-wrap gap-3">
        <ButtonLink look={account === 'ready' ? 'usual' : 'main'} href={connectHref(address.base, { area, connection, whose, to: address.here() })} aria-label={`${connect}: ${connection}`}>
          {connect}
        </ButtonLink>
        {isThere && (
          <Lingers isShown={!isAsked}>
            <Button
              autoFocus={wasAsked.current}
              aria-label={t(isOwn ? 'connections.account.takeBack.own.of' : 'connections.account.takeBack.of', names)}
              onClick={() => {
                wasAsked.current = true
                setState('asks')
              }}
            >
              {t('connections.account.takeBack')}
            </Button>
          </Lingers>
        )}
      </div>
      {isThere && (
        <Lingers isShown={isAsked}>
          <Question
            text={t(isOwn ? 'connections.account.takeBack.own.more' : 'connections.account.takeBack.more', names)}
            sure={t('connections.account.takeBack.sure')}
            isSending={state === 'sends'}
            onSure={() => void send()}
            onBack={() => setState('idle')}
          />
        </Lingers>
      )}
      <Said when={state === 'done'} className="empty:hidden">
        {state === 'done' && account === 'taken_back' && <Notice kind="good">{t('connections.account.tookBack', names)}</Notice>}
      </Said>
      <div role="alert" className="empty:hidden">
        {isThere && state instanceof Lost && <NoAnswer text="connections.account.takeBack.unsure" at={at} lost={state} />}
      </div>
      {isThere && state instanceof ApiError && <ErrorNotice error={state} />}
    </div>
  )
}
