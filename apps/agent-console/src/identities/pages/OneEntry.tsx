/** An agent or a workflow in the list: who answers for it, until when, what it may use, and for administrators the ways to change that. */
import { useId, useRef, useState } from 'react'
import { ApiError } from '../../api/client.ts'
import { useConsole, useTexts } from '../../state/console.tsx'
import { failureOf, Lost } from '../../state/lost.ts'
import { Button } from '../../ui/Button.tsx'
import { ErrorNotice } from '../../ui/ErrorNotice.tsx'
import { NoAnswer } from '../../ui/NoAnswer.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { dayIn, momentIn } from '../../ui/time.ts'
import { isNearTheEnd, type Entry } from '../draft.ts'
import { GiveAccess } from './GiveAccess.tsx'

export interface OneEntryProps {
  area: string
  entry: Entry
  now: number
  mayChange: boolean
  /** The address names this one. */
  isAsked: boolean
  /** The person who looks at the page. */
  me: string
  /** When the list came. */
  at: number | null
  refresh(): Promise<void>
  /** It may use nothing any more. */
  onTaken(entry: Entry): void
  /** No answer came: the list says whether it may use something. */
  onLost(): void
}

type Shows = 'words' | 'form' | 'takeAway'

export function OneEntry({ area, entry, now, mayChange, isAsked, me, at, refresh, onTaken, onLost }: OneEntryProps) {
  const { t, language } = useTexts()
  const [opened, setOpened] = useState<Shows>(isAsked && mayChange ? 'form' : 'words')
  const [isKept, setIsKept] = useState(false)
  // whoever closes a form goes on where they began
  const last = useRef<Shows>(opened)
  const { identity, lacks, shares, package: name, title } = entry
  // there is nothing left to take away
  const shows = opened === 'takeAway' && identity === null ? 'words' : opened
  const shown = visible(title ?? entry.id)
  const open = (what: Shows): void => {
    last.current = what
    setIsKept(false)
    setOpened(what)
  }
  const list = (names: readonly string[]): string => new Intl.ListFormat(language).format(names)
  const uses = Object.entries(identity?.connections ?? {}).map(([connection, account]) => (connection === account ? connection : t('identities.uses.account', { connection, account })))
  return (
    <li className="px-4 py-3">
      <h3 className="font-medium break-words">{shown}</h3>
      <p className="text-label break-words text-secondary">{t(entry.kind === 'agent' ? 'identities.of.agent' : 'identities.of.workflow', { package: name })}</p>
      <StateLine entry={entry} now={now} />
      {uses.length > 0 && <p className="text-label break-words">{t('identities.uses', { systems: list(uses) })}</p>}
      {lacks.length > 0 && <p className="text-label font-medium break-words text-destructive">{t('identities.lacks', { systems: list(lacks) })}</p>}
      {shares.map(({ account, with: others }) => (
        <p key={account} className="text-label break-words">
          {t('identities.shares', { account, others: list(others.map(visible)) })}
        </p>
      ))}
      {title === null && <p className="text-label">{t('identities.notActive')}</p>}
      {identity && <p className="text-label text-secondary">{t('identities.changed', { who: identity.changedBy.name === null ? t('undo.somebody') : visible(identity.changedBy.name), at: momentIn(language, Date.parse(identity.changedAt)) })}</p>}
      <div role="status" className="mt-2 empty:hidden">
        {isKept && <Notice kind="good">{t('identities.kept')}</Notice>}
      </div>
      {mayChange && shows === 'words' && (
        <div className="mt-2 flex flex-wrap gap-3">
          <Button autoFocus={last.current === 'form'} aria-label={t(identity ? 'identities.change.of' : 'identities.give.of', { name: shown })} onClick={() => open('form')}>
            {t(identity ? 'identities.change' : 'identities.give')}
          </Button>
          {identity && (
            <Button autoFocus={last.current === 'takeAway'} aria-label={t('identities.takeAway.of', { name: shown })} onClick={() => open('takeAway')}>
              {t('identities.takeAway')}
            </Button>
          )}
        </div>
      )}
      {mayChange && shows === 'form' && (
        <GiveAccess
          area={area}
          entry={entry}
          me={me}
          at={at}
          refresh={refresh}
          close={(isNew) => {
            setIsKept(isNew)
            setOpened('words')
          }}
        />
      )}
      {mayChange && shows === 'takeAway' && <TakeAway area={area} entry={entry} at={at} refresh={refresh} close={() => setOpened('words')} onTaken={onTaken} onLost={onLost} />}
    </li>
  )
}

function StateLine({ entry: { identity }, now }: { entry: Entry; now: number }) {
  const { t, language } = useTexts()
  const bad = 'text-label font-medium break-words text-destructive'
  if (identity === null) return <p className={bad}>{t('identities.nobody')}</p>
  const { sponsor, until, state, pausesAt } = identity
  const day = dayIn(language, until)
  const name = visible(sponsor.name)
  if (state === 'sponsor_gone' && pausesAt) return <p className={bad}>{t('identities.gone', { name, at: momentIn(language, Date.parse(pausesAt)) })}</p>
  if (state === 'paused') return <p className={bad}>{t(sponsor.isHere ? 'identities.over' : 'identities.pausedGone', { name, day })}</p>
  return (
    <>
      <p className="text-label break-words">{t('identities.answers', { name, day })}</p>
      {isNearTheEnd(until, new Date(now)) && <p className={bad}>{t('identities.near')}</p>}
    </>
  )
}

function TakeAway({ area, entry, at, refresh, close, onTaken, onLost }: Pick<OneEntryProps, 'area' | 'entry' | 'at' | 'refresh' | 'onTaken' | 'onLost'> & { close(): void }) {
  const { t } = useTexts()
  const { client } = useConsole()
  const own = useId()
  const { kind, package: name, id } = entry
  const [state, setState] = useState<'asks' | 'sends' | Lost | ApiError>('asks')
  const takeAway = async (): Promise<void> => {
    setState('sends')
    try {
      await client('identities.remove', { params: { area, kind, package: name, id } })
    } catch (error) {
      // somebody else was faster, and that is what was wanted
      if (!(error instanceof ApiError && error.code === 'not_found')) {
        const failure = failureOf(error)
        setState(failure)
        if (failure instanceof Lost) onLost()
        return void refresh()
      }
    }
    // the list knows it first, so that nothing that goes away gets the focus
    await refresh()
    close()
    onTaken(entry)
  }
  return (
    <div role="group" aria-labelledby={`${own}-more`} className="mt-2 space-y-3">
      <p id={`${own}-more`} className="text-label font-medium">
        {t('identities.takeAway.more')}
      </p>
      <div className="flex flex-wrap gap-3">
        <Button autoFocus look="danger" disabled={state === 'sends'} onClick={() => void takeAway()}>
          {t('identities.takeAway.sure')}
        </Button>
        <Button disabled={state === 'sends'} onClick={close}>
          {t('reason.back')}
        </Button>
      </div>
      <div role="alert" className="empty:hidden">
        {state instanceof Lost && <NoAnswer text="identities.unsure" at={at} lost={state} />}
      </div>
      {state instanceof ApiError && <ErrorNotice error={state} />}
    </div>
  )
}
