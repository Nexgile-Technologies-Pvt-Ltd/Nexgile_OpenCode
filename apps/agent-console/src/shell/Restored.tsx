/** What `AfterRestore.tsx` shows: that the actions of an area wait, how many nobody can tell about, what was done outside since, and the form with which an operator opens it. */
import { lookedFor } from '@nexgile/agent-spec/signs'
import { useId, useMemo, useRef, useState, type FormEvent } from 'react'
import { useLinesShown } from '@nexgile/ui/page-search'
import { ApiError, type Answer } from '../api/client.ts'
import { areaPath } from '../state/address.ts'
import { useConsole, useTexts } from '../state/console.tsx'
import { failureOf, Lost } from '../state/lost.ts'
import { useOpened } from '../state/use-opened.ts'
import { AreaClock } from '../ui/AreaClock.tsx'
import { Button } from '../ui/Button.tsx'
import { ErrorWords } from '../ui/ErrorNotice.tsx'
import { FIELD } from '../ui/field.ts'
import { Link } from '../ui/Link.tsx'
import { NoAnswer } from '../ui/NoAnswer.tsx'
import { Notice } from '../ui/Notice.tsx'
import { visible } from '../ui/outside.ts'
import { Cell, Row, RowName, Table } from '../ui/Table.tsx'
import { momentIn } from '../ui/time.ts'
import { Said } from '../ui/Voice.tsx'
import { SinceRestore } from './SinceRestore.tsx'

/** `OPEN`: the role that may open the area. The Runtime decides it with the request. */
const OPEN = 'operator'

interface RestoredProps {
  area: { id: string; roles: readonly string[] }
  known: Answer<'recovery.get'> & { recovery: object }
  /** When the page heard last whether the area is open. */
  at: number | null
  isWaiting: boolean
  refresh(): Promise<void>
  onSend(): void
}

export function Restored({ area, known: { recovery, waiting, otherRuns, since, changes, timeZone }, at, isWaiting, refresh, onSend }: RestoredProps) {
  const { t, language } = useTexts()
  return (
    <>
      <Said className="empty:hidden">{!isWaiting && <Notice kind="good">{t('restore.opened')}</Notice>}</Said>
      {isWaiting && (
        <section aria-labelledby="after-restore">
          <Notice kind="bad">
            <h2 id="after-restore" className="font-semibold">
              {t('restore.title')}
            </h2>
            <div className="max-w-prose space-y-1">
              <p>
                {t(`restore.why.${recovery.why}`)} {recovery.backTo !== null && t('restore.backTo', { at: momentIn(language, Date.parse(recovery.backTo), timeZone) })}
              </p>
              <p>{t('restore.more')}</p>
              {waiting !== null && waiting.notThere > 0 && <p>{t('restore.notThere', { count: waiting.notThere })}</p>}
              {waiting !== null && waiting.unclear > 0 && <p>{t('restore.unclear', { count: waiting.unclear })}</p>}
              {area.roles.includes(OPEN) && waiting !== null && waiting.notThere + waiting.unclear > 0 && (
                <p>
                  <Link to={areaPath(area.id, 'inbox')} className="underline">
                    {t('restore.toInbox')}
                  </Link>
                </p>
              )}
            </div>
            {since !== null && <Since since={since} timeZone={timeZone} />}
            {changes !== null && <SinceRestore changes={changes} timeZone={timeZone} />}
            {(recovery.backTo !== null || (since !== null && since.count > 0) || (changes !== null && changes.look.count + changes.again.count > 0)) && <AreaClock timeZone={timeZone} of="here" />}
            {area.roles.includes(OPEN) &&
              (otherRuns === 'no' ? (
                <OpenForm areaId={area.id} at={at} refresh={refresh} onSend={onSend} />
              ) : (
                <p className="mt-2 max-w-prose font-medium">{t(`restore.other.${otherRuns}`)}</p>
              ))}
          </Notice>
        </section>
      )}
    </>
  )
}

const COLUMNS = ['action', 'about', 'key', 'at', 'was'] as const
/** So many rows are added at a time. */
const STEP = 50

/** What the Runtime did outside after the moment to which it went back: what an operator looks for in the business systems. */
function Since({ since: { count, actions }, timeZone }: { since: NonNullable<Answer<'recovery.get'>['since']>; timeZone: string }) {
  const { t, language } = useTexts()
  const [soMany, setShown] = useOpened('restored', STEP)
  const shown = useLinesShown(soMany)
  const [words, setWords] = useState('')
  const wanted = lookedFor(words.trim())
  const found = useMemo(() => (wanted === '' ? actions : actions.filter(({ action, about, key }) => [action, about.join(', '), key ?? ''].some((one) => lookedFor(one).includes(wanted)))), [actions, wanted, language])
  const columns = useMemo(() => COLUMNS.map((id) => ({ id, name: t(`restore.since.${id}`) })), [t])
  if (count === 0) return <p className="mt-2 max-w-prose">{t('restore.since.none')}</p>
  return (
    <details className="mt-2">
      <summary className="min-h-8 cursor-pointer font-medium">{t('restore.since', { count })}</summary>
      <div className="mt-2 space-y-2 text-foreground">
        <p className="max-w-prose">{t('restore.since.more')}</p>
        {actions.length > STEP && (
          <label className="block w-full text-label sm:w-80">
            <span className="mb-1 block">{t('restore.since.find')}</span>
            <input
              type="search"
              autoComplete="off"
              maxLength={200}
              value={words}
              onChange={(event) => {
                setWords(event.target.value)
                setShown(STEP)
              }}
              className={FIELD}
            />
          </label>
        )}
        <Said when={wanted} className="empty:hidden">
          {wanted === '' ? null : t('restore.since.found', { count: found.length })}
        </Said>
        {found.length > 0 && (
          <Table label={t('restore.since', { count })} columns={columns}>
            {found.slice(0, shown).map(({ at, action, about, key, runId, isSure }) => (
              <Row key={`${runId} ${action} ${about.join(' ')}`}>
                <RowName className="font-medium wrap-anywhere">{visible(action)}</RowName>
                <Cell of="about">
                  <span className="wrap-anywhere">{about.map(visible).join(', ')}</span>
                </Cell>
                <Cell of="key">
                  <span className="wrap-anywhere">{key === null ? t('restore.since.no_key') : visible(key)}</span>
                </Cell>
                <Cell of="at">{momentIn(language, Date.parse(at), timeZone)}</Cell>
                <Cell>{t(isSure ? 'restore.since.done' : 'restore.since.unclear')}</Cell>
              </Row>
            ))}
          </Table>
        )}
        {shown < found.length ? <Button onClick={() => setShown(shown + STEP)}>{t('restore.since.further')}</Button> : count > actions.length && <p>{t('restore.since.cut', { count: actions.length })}</p>}
      </div>
    </details>
  )
}

/** Why it stays closed, as the page says it above too, once it has heard of it. */
const NOT_OPENED: Readonly<Record<string, 'yes' | 'unknown' | 'not_done'>> = { other_runs: 'yes', not_known_yet: 'unknown', not_done_yet: 'not_done' }

/** `at`: when the page heard last whether the area is open. */
function OpenForm({ areaId, at, refresh, onSend }: { areaId: string; at: number | null; refresh(): Promise<void>; onSend(): void }) {
  const { t } = useTexts()
  const { client } = useConsole()
  const id = useId()
  const [isShown, setShown] = useState(false)
  const [reason, setReason] = useState('')
  const [isMissing, setMissing] = useState(false)
  const [state, setState] = useState<'asked' | 'sends' | Lost | ApiError>('asked')
  const field = useRef<HTMLTextAreaElement>(null)
  const notOpened = state instanceof ApiError ? NOT_OPENED[state.reason ?? ''] : undefined
  if (!isShown) {
    return (
      <Button className="mt-3" onClick={() => setShown(true)}>
        {t('restore.open')}
      </Button>
    )
  }
  const open = async (event: FormEvent): Promise<void> => {
    event.preventDefault()
    setMissing(reason.trim() === '')
    if (reason.trim() === '') return field.current?.focus()
    setState('sends')
    onSend()
    try {
      await client('recovery.open', { params: { area: areaId }, body: { reason: reason.trim() } })
    } catch (error) {
      setState(failureOf(error))
    }
    await refresh()
  }
  return (
    <form onSubmit={(event) => void open(event)} noValidate className="mt-3 max-w-prose">
      <label htmlFor={id} className="font-medium">
        {t('restore.reason')}
      </label>
      <p id={`${id}-hint`} className="mb-1">
        {t('restore.reason.hint')}
      </p>
      <textarea
        ref={field}
        id={id}
        rows={2}
        maxLength={1000}
        autoFocus
        value={reason}
        onChange={(event) => setReason(event.target.value)}
        aria-describedby={isMissing ? `${id}-hint ${id}-error` : `${id}-hint`}
        aria-invalid={isMissing}
        className={`${FIELD} py-1`}
      />
      {isMissing && (
        <p id={`${id}-error`} className="font-medium">
          {t('restore.reason.missing')}
        </p>
      )}
      <div className="mt-2 flex flex-wrap gap-2">
        <Button type="submit" look="danger" disabled={state === 'sends'}>
          {t('restore.open.now')}
        </Button>
        <Button onClick={() => setShown(false)}>{t('restore.cancel')}</Button>
      </div>
      <div role="alert" className="mt-2 empty:hidden">
        {state instanceof Lost && <NoAnswer text="restore.unsure" at={at} lost={state} />}
        {notOpened ? <Notice kind="bad">{t(`restore.other.${notOpened}`)}</Notice> : state instanceof ApiError && <ErrorWords error={state} />}
      </div>
    </form>
  )
}
