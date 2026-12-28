/** What `AfterRestore.tsx` shows: that the actions of an area wait, how many nobody can tell about, and the form with which an operator opens it. */
import { useId, useRef, useState, type FormEvent } from 'react'
import { ApiError, type Answer } from '../api/client.ts'
import { areaPath } from '../state/address.ts'
import { useConsole, useTexts } from '../state/console.tsx'
import { failureOf, Lost } from '../state/lost.ts'
import { Button } from '../ui/Button.tsx'
import { ErrorWords } from '../ui/ErrorNotice.tsx'
import { FIELD } from '../ui/field.ts'
import { Link } from '../ui/Link.tsx'
import { NoAnswer } from '../ui/NoAnswer.tsx'
import { Notice } from '../ui/Notice.tsx'
import { momentIn } from '../ui/time.ts'
import { Said } from '../ui/Voice.tsx'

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

export function Restored({ area, known: { recovery, waiting, otherRuns }, at, isWaiting, refresh, onSend }: RestoredProps) {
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
                {t(`restore.why.${recovery.why}`)} {recovery.backTo !== null && t('restore.backTo', { at: momentIn(language, Date.parse(recovery.backTo)) })}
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
        {state instanceof ApiError && <ErrorWords error={state} />}
      </div>
    </form>
  )
}
