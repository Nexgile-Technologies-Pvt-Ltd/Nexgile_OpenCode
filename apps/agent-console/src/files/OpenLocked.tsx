/** The password of a file that opens only with one: typed in once, used at once and forgotten (docs/agents/locked-files.md). The Runtime opens the file, and this page never sees what is in it. */
import { serverNow } from '@nexgile/ui/server-clock'
import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { type Answer, ApiError } from '../api/client.ts'
import type { TextKey } from '../i18n/index.ts'
import { useAnswer, useConsole, useTexts } from '../state/console.tsx'
import { failureOf, isHeard, Lost } from '../state/lost.ts'
import { Button } from '../ui/Button.tsx'
import { ErrorNotice } from '../ui/ErrorNotice.tsx'
import { NoAnswer } from '../ui/NoAnswer.tsx'
import { visible } from '../ui/outside.ts'
import { Field } from '../ui/PageField.tsx'
import { useKeptFocus } from '../ui/use-kept-focus.ts'

const LONGEST = 500
export type OpenedFile = Answer<'files.open'>
export interface OpenLockedProps {
  area: string
  file: { id: string; name: string; /** An archive of which a part is open. */ isPartly: boolean }
  isOff?: boolean
  onOpened(file: OpenedFile): void
}

/** What the Runtime says of a file that stays closed. */
const WHY: Readonly<Record<string, TextKey>> = {
  password_wrong: 'files.locked.wrong',
  password_rests: 'files.locked.rests',
  file_rights: 'files.locked.rights',
  file_other_way: 'files.locked.otherWay',
  file_elsewhere: 'files.locked.elsewhere',
  file_damaged: 'files.locked.damaged',
  file_too_much: 'files.locked.tooMuch',
  file_refused: 'files.locked.refused',
  not_looked_at: 'files.locked.notNow',
}

export function OpenLocked({ area, file, isOff = false, onOpened }: OpenLockedProps) {
  const { t } = useTexts()
  const { client, voice } = useConsole()
  const [text, setText] = useState('')
  const [isShown, setShown] = useState(false)
  const [isPartly, setPartly] = useState(file.isPartly)
  const [state, setState] = useState<'sends' | ApiError | Lost | null>(null)
  /** When the file is open, the field goes away, and the heading of its part gets the keyboard. */
  const input = useKeptFocus<HTMLInputElement>(isOff)
  const name = visible(file.name)
  const failure = state === 'sends' ? null : state
  const why = failure instanceof ApiError ? (WHY[failure.reason ?? ''] ?? null) : null
  const lost = failure instanceof Lost ? failure : null
  /** An answer that never came: the file itself says whether it is open. */
  const asked = useAnswer('files.get', { params: { area, file: file.id } }, { waits: lost === null })
  const sentAt = useRef(0)
  const say = (now: OpenedFile): void => voice.say(t(now.hasPassword ? 'files.locked.opened.partly' : 'files.locked.opened', { name }))
  const isOpened = (now: OpenedFile): void => {
    setState(null)
    setText('')
    setPartly(now.hasPassword)
    say(now)
    onOpened(now)
    if (now.hasPassword) input.current?.focus()
  }
  const wasDone = ({ lock }: OpenedFile): boolean => lock !== null && (lock.state === 'open' || (lock.state === 'partly' && (!isPartly || Date.parse(lock.openedAt ?? '') >= sentAt.current)))
  useEffect(() => {
    if (lost !== null && isHeard(asked.at, lost.since) && asked.data && wasDone(asked.data)) isOpened(asked.data)
  }, [lost, asked.at])
  /** The page can hear it first and take the field away, and then somebody still waits for the word. */
  const waits = useRef<(() => void) | null>(null)
  waits.current = lost && (() => void client('files.get', { params: { area, file: file.id } }).then((now) => wasDone(now) && say(now)).catch(() => {}))
  useEffect(() => () => waits.current?.(), [])
  const open = async (): Promise<void> => {
    if (state === 'sends') return
    if (text === '') return input.current?.focus()
    setState('sends')
    sentAt.current = serverNow()
    try {
      isOpened(await client('files.open', { params: { area, file: file.id }, body: { password: text } }))
    } catch (error) {
      setState(failureOf(error))
      if (!(error instanceof ApiError)) void asked.refresh()
      input.current?.focus()
      input.current?.select()
    }
  }
  // it stands inside other forms, which a press of Enter here must not send
  const keyed = (event: KeyboardEvent): void => {
    if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
    event.preventDefault()
    void open()
  }
  return (
    <div role="group" aria-label={t('files.locked.of', { name })} className="my-2 max-w-xl space-y-2">
      <Field field="password" label={t(isPartly ? 'files.locked.label.partly' : 'files.locked.label')} hint={t('files.locked.hint')} error={why && t(why)}>
        {(shared) => (
          <div className="flex flex-wrap gap-2">
            <div className="min-w-40 flex-1">
              <input {...shared} ref={input} type={isShown ? 'text' : 'password'} autoComplete="new-password" enterKeyHint="go" autoCapitalize="none" spellCheck={false} maxLength={LONGEST} disabled={isOff} value={text} onKeyDown={keyed} onChange={(event) => setText(event.target.value)} />
            </div>
            <Button aria-pressed={isShown} disabled={isOff} onClick={() => setShown(!isShown)}>
              {t('files.locked.show')}
            </Button>
            <Button look="main" aria-label={t('files.locked.open.of', { name })} disabled={isOff || state === 'sends' || text === ''} onClick={() => void open()}>
              {t('files.locked.open')}
            </Button>
          </div>
        )}
      </Field>
      <div role="alert" className="empty:hidden">
        {lost && <NoAnswer text="files.locked.unsure" at={asked.at} lost={lost} />}
      </div>
      {failure instanceof ApiError && why === null && <ErrorNotice error={failure} />}
    </div>
  )
}
